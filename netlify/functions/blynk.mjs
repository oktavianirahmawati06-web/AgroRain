const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS
  });
}

async function getBlynk(url) {
  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    signal: AbortSignal.timeout(8000)
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      "Blynk HTTP " + response.status
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export default async function handler(request) {

  if (request.method !== "GET") {
    return jsonResponse(405, {
      ok: false,
      message: "Metode tidak diizinkan."
    });
  }

  const token = process.env.BLYNK_AUTH_TOKEN?.trim();

  if (!token) {
    return jsonResponse(500, {
      ok: false,
      error: "MISSING_CONFIG",
      message: "BLYNK_AUTH_TOKEN belum diatur."
    });
  }

  const server = (
    process.env.BLYNK_SERVER || "blynk.cloud"
  )
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");

  if (!/^[a-z0-9.-]+$/i.test(server)) {
    return jsonResponse(500, {
      ok: false,
      message: "Format BLYNK_SERVER tidak valid."
    });
  }

  const base = `https://${server}/external/api`;
  const auth = encodeURIComponent(token);

  try {

    // Memeriksa status ESP32
    const hardware = await getBlynk(
      `${base}/isHardwareConnected?token=${auth}`
    );

    const status = String(hardware)
      .trim().toLowerCase();

    if (status !== "true" && status !== "false") {
      throw new Error("Status perangkat tidak valid.");
    }

    const online = status === "true";
    const fetchedAt = new Date().toISOString();

    if (!online) {
      return jsonResponse(200, {
        ok: true,
        isHardwareConnected: false,
        fetchedAt,
        sensors: {
          rainValue: null,
          rainCondition: null,
          waterDistanceCm: null,
          distanceStatus: null,
          distanceDetected: false
        },
        message: "ESP32 sedang offline."
      });
    }

    // Mengambil datastream Blynk
    const data = await getBlynk(
      `${base}/getAll?token=${auth}`
    );

    if (!data || typeof data !== "object" ||
        Array.isArray(data)) {
      throw new Error("Format data Blynk tidak valid.");
    }

    function numeric(value) {
      if (
        value === undefined ||
        value === null ||
        value === ""
      ) return null;

      const number = Number(value);
      return Number.isFinite(number)
        ? number
        : null;
    }

    const rainValue = numeric(data.v0 ?? data.V0);

const rainRaw = data.v1 ?? data.V1;
const rainCondition = rainRaw == null
  ? null
  : String(rainRaw);

const distance = numeric(data.v2 ?? data.V2);

const distanceStatus = String(
  data.v3 ?? data.V3 ?? ""
).trim();

    const validStatus = /^(terdeteksi|kurang stabil)$/i
      .test(distanceStatus);

    const detected =
      distance !== null &&
      distance >= 2 &&
      distance <= 400 &&
      validStatus;

    return jsonResponse(200, {
      ok: true,
      isHardwareConnected: true,
      fetchedAt,
      sensors: {
        rainValue: rainValue,
        rainCondition: rainCondition,
        waterDistanceCm: detected
          ? Number(distance.toFixed(2))
          : null,
        distanceStatus: distanceStatus ||
          "Tidak terdeteksi",
        distanceDetected: detected
      }
    });

  } catch (error) {

    const safeMessage = String(
      error.message || "Unknown error"
    ).split(token).join("[REDACTED]")
     .split(auth).join("[REDACTED]");

    console.error("Blynk error:", safeMessage);

    return jsonResponse(502, {
      ok: false,
      error: "BLYNK_API_FAILED",
      message: "Gagal mengambil data Blynk.",
      detail: safeMessage,
      server: server
    });
  }
}
