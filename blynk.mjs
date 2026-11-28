/**
 * Netlify Function: AgroRain Blynk Cloud Proxy
 * Mengambil status perangkat ESP32 dan datastream V0-V3 dari Blynk External API
 * tanpa mengekspos BLYNK_AUTH_TOKEN ke kode frontend.
 */

const NO_CACHE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

const REQUEST_TIMEOUT_MS = 8000;

/**
 * Menormalkan nilai BLYNK_SERVER agar selalu berupa host HTTPS yang valid.
 * Contoh input yang diterima: "blynk.cloud", "sgp1.blynk.cloud", "https://sgp1.blynk.cloud/"
 */
function normalizeBlynkServer(rawServer) {
  const fallback = "blynk.cloud";
  const value = (rawServer || fallback).trim();
  if (!value) {
    return `https://${fallback}`;
  }

  const withoutProtocol = value.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!/^[a-zA-Z0-9.-]+(:\d+)?$/.test(withoutProtocol)) {
    throw new Error("Format BLYNK_SERVER tidak valid.");
  }

  return `https://${withoutProtocol}`;
}

/**
 * Mengambil resource JSON/teks dengan timeout agar serverless function tidak menggantung.
 */
async function fetchWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json, text/plain",
      },
      cache: "no-store",
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mem-parsing respons Blynk /external/api/isHardwareConnected menjadi boolean.
 */
function parseHardwareStatus(rawText) {
  const normalized = String(rawText || "").trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error("Respons status perangkat dari Blynk tidak dikenali.");
}

/**
 * Mem-parsing angka dengan aman; mengembalikan null jika tidak valid.
 */
function parseNumericOrNull(value, { integer = false } = {}) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return null;
  }
  return integer ? Math.round(num) : num;
}

/**
 * Menentukan apakah sensor jarak HC-SR04 terdeteksi berdasarkan V3 dan V2.
 */
function evaluateDistanceSensor(distanceValue, distanceStatusText) {
  const statusStr = String(distanceStatusText ?? "").trim();
  const lowered = statusStr.toLowerCase();

  const undetectedKeywords = [
    "tidak terdeteksi",
    "not detected",
    "undetected",
    "error",
    "gagal",
    "timeout",
    "out of range",
    "di luar jangkauan",
    "invalid",
    "putus",
    "terputus",
    "disconnected",
    "offline",
    "rusak",
    "nan",
    "none",
    "null",
    "no echo",
  ];

  const hasNegativeStatus = undetectedKeywords.some((kw) => lowered.includes(kw));

  if (hasNegativeStatus) {
    return {
      detected: false,
      distanceCm: null,
      statusText: statusStr || "Tidak terdeteksi",
    };
  }

  if (distanceValue === null || !Number.isFinite(distanceValue) || distanceValue < 0) {
    return {
      detected: false,
      distanceCm: null,
      statusText: statusStr || "Sensor jarak tidak terdeteksi",
    };
  }

  return {
    detected: true,
    distanceCm: Number(distanceValue.toFixed(2)),
    statusText: statusStr || "Terdeteksi",
  };
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: NO_CACHE_HEADERS,
  });
}

export default async function handler(request) {
  if (request.method !== "GET") {
    return jsonResponse(405, {
      ok: false,
      error: "METHOD_NOT_ALLOWED",
      message: "Metode HTTP tidak diizinkan. Gunakan GET.",
    });
  }

  const token = process.env.BLYNK_AUTH_TOKEN?.trim();
  if (!token) {
    return jsonResponse(500, {
      ok: false,
      error: "MISSING_CONFIG",
      message:
        "Konfigurasi server belum lengkap: BLYNK_AUTH_TOKEN belum diatur di environment variables Netlify.",
    });
  }

  let baseUrl;
  try {
    baseUrl = normalizeBlynkServer(process.env.BLYNK_SERVER);
  } catch (err) {
    return jsonResponse(500, {
      ok: false,
      error: "INVALID_CONFIG",
      message: err.message,
    });
  }

  const encodedToken = encodeURIComponent(token);
  const statusUrl = `${baseUrl}/external/api/isHardwareConnected?token=${encodedToken}`;
  const datastreamUrl = `${baseUrl}/external/api/get?token=${encodedToken}&V0&V1&V2&V3`;

  try {
    const [hwResponse, dataResponse] = await Promise.all([
      fetchWithTimeout(statusUrl),
      fetchWithTimeout(datastreamUrl),
    ]);

    if (!hwResponse.ok) {
      const detail = await hwResponse.text().catch(() => "");
      return jsonResponse(502, {
        ok: false,
        error: "BLYNK_API_ERROR",
        message: `Gagal memeriksa status perangkat Blynk (HTTP ${hwResponse.status}).`,
        detail: detail.slice(0, 200),
      });
    }

    if (!dataResponse.ok) {
      const detail = await dataResponse.text().catch(() => "");
      return jsonResponse(502, {
        ok: false,
        error: "BLYNK_API_ERROR",
        message: `Gagal mengambil data sensor dari Blynk (HTTP ${dataResponse.status}).`,
        detail: detail.slice(0, 200),
      });
    }

    const hwRawText = await hwResponse.text();
    const isHardwareConnected = parseHardwareStatus(hwRawText);
    const datastreams = await dataResponse.json();

    const fetchedAt = new Date().toISOString();

    const rawRainValue = parseNumericOrNull(datastreams?.V0, { integer: true });
    const rawRainCondition =
      datastreams?.V1 !== undefined && datastreams?.V1 !== null
        ? String(datastreams.V1).trim()
        : "";
    const rawWaterDistance = parseNumericOrNull(datastreams?.V2, { integer: false });
    const rawDistanceStatus =
      datastreams?.V3 !== undefined && datastreams?.V3 !== null
        ? String(datastreams.V3).trim()
        : "";

    // Jika perangkat offline, jangan kirimkan nilai sensor lama seolah-olah pengukuran terbaru.
    if (!isHardwareConnected) {
      return jsonResponse(200, {
        ok: true,
        isHardwareConnected: false,
        fetchedAt,
        sensors: {
          rainValue: null,
          rainCondition: null,
          waterDistanceCm: null,
          distanceStatus: null,
          distanceDetected: false,
        },
        message: "Perangkat ESP32 offline. Data tidak diperbarui.",
      });
    }

    const distanceEval = evaluateDistanceSensor(rawWaterDistance, rawDistanceStatus);

    return jsonResponse(200, {
      ok: true,
      isHardwareConnected: true,
      fetchedAt,
      sensors: {
        rainValue: rawRainValue,
        rainCondition: rawRainCondition || null,
        waterDistanceCm: distanceEval.distanceCm,
        distanceStatus: distanceEval.statusText,
        distanceDetected: distanceEval.detected,
      },
    });
  } catch (error) {
    const isTimeout = error?.name === "AbortError";
    return jsonResponse(504, {
      ok: false,
      error: isTimeout ? "BLYNK_TIMEOUT" : "BLYNK_CONNECTION_FAILED",
      message: isTimeout
        ? "Koneksi ke server Blynk Cloud melebihi batas waktu (timeout)."
        : "Tidak dapat terhubung ke server Blynk Cloud.",
    });
  }
}
