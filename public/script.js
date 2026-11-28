/**
 * AgroRain Frontend Controller
 * - Terintegrasi dengan Blynk Cloud melalui /.netlify/functions/blynk
 * - Auto-refresh setiap 5 detik saat halaman aktif
 * - Tanpa data simulasi, tanpa Auth Token di frontend
 */

const POLL_INTERVAL_MS = 5000;
const API_ENDPOINT = "/.netlify/functions/blynk";
const MAX_CHART_POINTS = 120;

const state = {
  pollTimerId: null,
  isFetching: false,
  chartMode: "both", // "both" | "rain" | "distance"
  history: [], // { timestamp, label, rainValue, rainCondition, waterDistanceCm }
  deferredInstallPrompt: null,
  hoverIndex: null,
  lastDrawnPoints: [],
};

const el = {
  espBadge: document.getElementById("espBadge"),
  espBadgeText: document.getElementById("espBadgeText"),
  lastFetchedTime: document.getElementById("lastFetchedTime"),
  pollingIndicator: document.getElementById("pollingIndicator"),
  pollingStateText: document.getElementById("pollingStateText"),
  refreshNowBtn: document.getElementById("refreshNowBtn"),
  retryFetchBtn: document.getElementById("retryFetchBtn"),

  offlineAlert: document.getElementById("offlineAlert"),
  errorAlert: document.getElementById("errorAlert"),
  errorAlertMessage: document.getElementById("errorAlertMessage"),
  distanceAlert: document.getElementById("distanceAlert"),
  distanceAlertMessage: document.getElementById("distanceAlertMessage"),

  rainValueDisplay: document.getElementById("rainValueDisplay"),
  rainMeterFill: document.getElementById("rainMeterFill"),
  rainValueMeta: document.getElementById("rainValueMeta"),

  rainConditionDisplay: document.getElementById("rainConditionDisplay"),
  rainConditionMeta: document.getElementById("rainConditionMeta"),
  rainStages: Array.from(document.querySelectorAll("[data-rain-stage]")),

  waterDistanceDisplay: document.getElementById("waterDistanceDisplay"),
  waterLevelBar: document.getElementById("waterLevelBar"),
  waterDistanceMeta: document.getElementById("waterDistanceMeta"),

  distanceStatusBadge: document.getElementById("distanceStatusBadge"),
  distanceStatusDisplay: document.getElementById("distanceStatusDisplay"),
  espCardBadge: document.getElementById("espCardBadge"),
  espConnectionDetail: document.getElementById("espConnectionDetail"),

  sensorChart: document.getElementById("sensorChart"),
  chartEmptyState: document.getElementById("chartEmptyState"),
  chartPointCount: document.getElementById("chartPointCount"),
  chartTooltip: document.getElementById("chartTooltip"),
  resetChartBtn: document.getElementById("resetChartBtn"),
  chartModeButtons: Array.from(document.querySelectorAll("[data-chart-mode]")),

  dikwTabs: Array.from(document.querySelectorAll("[data-dikw]")),
  dikwCards: Array.from(document.querySelectorAll("[data-dikw-card]")),

  installPwaBtn: document.getElementById("installPwaBtn"),
  installGuideBtn: document.getElementById("installGuideBtn"),
  installGuideModal: document.getElementById("installGuideModal"),
  installGuideStatus: document.getElementById("installGuideStatus"),
  closeInstallModalBtn: document.getElementById("closeInstallModalBtn"),
};

function formatDateTime(isoString) {
  if (!isoString) return "Belum ada data";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Waktu tidak valid";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatShortTime(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function setEspBadge(variant, text) {
  el.espBadge.className = `status-pill status-pill--${variant}`;
  el.espBadgeText.textContent = text;
}

function setMiniBadge(element, variant, text) {
  element.className = `mini-badge mini-badge--${variant}`;
  element.textContent = text;
}

/**
 * Mencocokkan string V1 ke 4 kategori standar AgroRain secara aman.
 */
function normalizeRainStage(conditionText) {
  const normalized = String(conditionText || "").trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes("tidak hujan") || normalized === "cerah" || normalized === "kering") {
    return "tidak hujan";
  }
  if (normalized.includes("gerimis") || normalized.includes("hujan ringan")) {
    return "gerimis";
  }
  if (normalized.includes("hujan sedang") || normalized === "sedang") {
    return "hujan sedang";
  }
  if (normalized.includes("hujan lebat") || normalized.includes("deras") || normalized === "lebat") {
    return "hujan lebat";
  }
  return null;
}

function applyRainConditionUI(conditionText) {
  const stage = normalizeRainStage(conditionText);

  el.rainStages.forEach((node) => {
    node.classList.toggle("is-active", stage !== null && node.dataset.rainStage === stage);
  });

  if (!conditionText) {
    el.rainConditionDisplay.textContent = "—";
    el.rainConditionDisplay.className = "condition-badge condition-badge--neutral";
    return;
  }

  el.rainConditionDisplay.textContent = conditionText;
  const badgeVariantMap = {
    "tidak hujan": "condition-badge--clear",
    gerimis: "condition-badge--drizzle",
    "hujan sedang": "condition-badge--moderate",
    "hujan lebat": "condition-badge--heavy",
  };
  const variant = badgeVariantMap[stage] || "condition-badge--drizzle";
  el.rainConditionDisplay.className = `condition-badge ${variant}`;
}

function clearMeasurementCards(reasonText) {
  el.rainValueDisplay.textContent = "—";
  el.rainMeterFill.style.width = "0%";
  el.rainValueMeta.textContent = reasonText;

  applyRainConditionUI(null);
  el.rainConditionMeta.textContent = reasonText;

  el.waterDistanceDisplay.textContent = "—";
  el.waterLevelBar.style.width = "0%";
  el.waterDistanceMeta.textContent = reasonText;
}

function renderOfflineState(payload) {
  el.offlineAlert.hidden = false;
  el.errorAlert.hidden = true;
  el.distanceAlert.hidden = true;

  setEspBadge("offline", "ESP32 Offline");
  setMiniBadge(el.espCardBadge, "warn", "Offline");
  el.espConnectionDetail.textContent =
    "Perangkat tidak terhubung ke Blynk Cloud. Data tidak diperbarui.";

  setMiniBadge(el.distanceStatusBadge, "warn", "Tidak Diperbarui");
  el.distanceStatusDisplay.textContent =
    "Pembacaan HC-SR04 dihentikan sementara karena ESP32 offline.";

  el.lastFetchedTime.textContent = `${formatDateTime(payload.fetchedAt)} (Perangkat Offline)`;
  clearMeasurementCards("Data tidak diperbarui karena perangkat ESP32 offline.");
}

function renderErrorState(message) {
  el.errorAlert.hidden = false;
  el.errorAlertMessage.textContent = message;
  el.offlineAlert.hidden = true;
  el.distanceAlert.hidden = true;

  setEspBadge("error", "Koneksi Gagal");
  setMiniBadge(el.espCardBadge, "error", "Gagal");
  el.espConnectionDetail.textContent = message;

  setMiniBadge(el.distanceStatusBadge, "error", "Tidak Tersedia");
  el.distanceStatusDisplay.textContent =
    "Tidak ada data sensor yang dapat diambil dari server.";

  clearMeasurementCards("Gagal mengambil data dari Blynk Cloud. Tidak ada data simulasi.");
}

function renderLiveData(payload) {
  el.offlineAlert.hidden = true;
  el.errorAlert.hidden = true;

  setEspBadge("online", "ESP32 Online");
  setMiniBadge(el.espCardBadge, "ok", "Online");
  el.espConnectionDetail.textContent =
    "Perangkat ESP32 terhubung aktif ke Blynk Cloud.";

  el.lastFetchedTime.textContent = formatDateTime(payload.fetchedAt);

  const sensors = payload.sensors || {};

  // V0: Nilai Sensor Hujan
  if (typeof sensors.rainValue === "number" && Number.isFinite(sensors.rainValue)) {
    el.rainValueDisplay.textContent = String(sensors.rainValue);
    const adcMax = sensors.rainValue > 1023 ? 4095 : 1023;
    const pct = Math.max(0, Math.min(100, (sensors.rainValue / adcMax) * 100));
    el.rainMeterFill.style.width = `${pct.toFixed(1)}%`;
    el.rainValueMeta.textContent = `Nilai mentah sensor FC-37 terbaru (skala 0–${adcMax}).`;
  } else {
    el.rainValueDisplay.textContent = "—";
    el.rainMeterFill.style.width = "0%";
    el.rainValueMeta.textContent = "Datastream V0 belum memiliki nilai numerik yang valid.";
  }

  // V1: Kondisi Hujan
  if (sensors.rainCondition) {
    applyRainConditionUI(sensors.rainCondition);
    el.rainConditionMeta.textContent =
      "Status kondisi hujan terkini berdasarkan datastream V1.";
  } else {
    applyRainConditionUI(null);
    el.rainConditionMeta.textContent =
      "Datastream V1 belum mengirimkan keterangan kondisi hujan.";
  }

  // V2 & V3: Jarak Permukaan Air & Status Sensor Jarak
  const distanceStatusText = sensors.distanceStatus || "Tidak diketahui";
  el.distanceStatusDisplay.textContent = `Status HC-SR04: ${distanceStatusText}`;

  if (
    sensors.distanceDetected &&
    typeof sensors.waterDistanceCm === "number" &&
    Number.isFinite(sensors.waterDistanceCm)
  ) {
    el.distanceAlert.hidden = true;
    el.waterDistanceDisplay.textContent = sensors.waterDistanceCm.toFixed(2);
    // Visual bar: asumsi rentang umum HC-SR04 2 cm - 400 cm
    const clampedPct = Math.max(
      4,
      Math.min(100, (sensors.waterDistanceCm / 200) * 100)
    );
    el.waterLevelBar.style.width = `${clampedPct.toFixed(1)}%`;
    el.waterDistanceMeta.textContent =
      "Jarak vertikal antara sensor HC-SR04 dan permukaan air.";
    setMiniBadge(el.distanceStatusBadge, "ok", distanceStatusText);
  } else {
    // PENTING: Jangan tampilkan nilai lama jika sensor jarak tidak terdeteksi!
    el.waterDistanceDisplay.textContent = "—";
    el.waterLevelBar.style.width = "0%";
    el.waterDistanceMeta.textContent =
      "Sensor jarak tidak terdeteksi — nilai pengukuran lama tidak ditampilkan.";
    setMiniBadge(el.distanceStatusBadge, "warn", "Tidak Terdeteksi");

    el.distanceAlert.hidden = false;
    el.distanceAlertMessage.textContent = `Sensor HC-SR04 melaporkan status "${distanceStatusText}". Nilai lama disembunyikan agar tidak dianggap sebagai hasil pengukuran terbaru.`;
  }

  // Catat titik pengamatan ke grafik sesi aktif
  state.history.push({
    timestamp: payload.fetchedAt,
    label: formatShortTime(payload.fetchedAt),
    rainValue:
      typeof sensors.rainValue === "number" && Number.isFinite(sensors.rainValue)
        ? sensors.rainValue
        : null,
    rainCondition: sensors.rainCondition || "—",
    waterDistanceCm:
      sensors.distanceDetected &&
      typeof sensors.waterDistanceCm === "number" &&
      Number.isFinite(sensors.waterDistanceCm)
        ? sensors.waterDistanceCm
        : null,
  });

  if (state.history.length > MAX_CHART_POINTS) {
    state.history.shift();
  }

  renderChart();
}

async function fetchBlynkData() {
  if (state.isFetching) return;
  state.isFetching = true;
  el.refreshNowBtn.disabled = true;

  try {
    const response = await fetch(API_ENDPOINT, {
      method: "GET",
      cache: "no-store",
      headers: {
        Accept: "application/json",
      },
    });

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(
        `Respons server tidak valid (HTTP ${response.status}). Pastikan Netlify Functions berjalan.`
      );
    }

    const payload = await response.json();

    if (!response.ok || !payload.ok) {
      throw new Error(
        payload?.message || `Gagal mengambil data dari server (HTTP ${response.status}).`
      );
    }

    if (!payload.isHardwareConnected) {
      renderOfflineState(payload);
      return;
    }

    renderLiveData(payload);
  } catch (error) {
    const isOfflineBrowser = typeof navigator !== "undefined" && navigator.onLine === false;
    const message = isOfflineBrowser
      ? "Perangkat Anda sedang tidak memiliki koneksi internet. Pembaruan data dari Blynk Cloud gagal."
      : error?.message || "Tidak dapat menghubungi endpoint Netlify Functions.";
    renderErrorState(message);
  } finally {
    state.isFetching = false;
    el.refreshNowBtn.disabled = false;
  }
}

function clearPollTimer() {
  if (state.pollTimerId !== null) {
    clearTimeout(state.pollTimerId);
    state.pollTimerId = null;
  }
}

function scheduleNextPoll() {
  clearPollTimer();
  if (document.visibilityState !== "visible") {
    el.pollingIndicator.classList.add("is-paused");
    el.pollingStateText.textContent = "Pembaruan dijeda saat halaman tidak aktif";
    return;
  }

  el.pollingIndicator.classList.remove("is-paused");
  el.pollingStateText.textContent = "Pembaruan otomatis setiap 5 detik saat halaman aktif";

  state.pollTimerId = setTimeout(async () => {
    if (document.visibilityState === "visible") {
      await fetchBlynkData();
      scheduleNextPoll();
    }
  }, POLL_INTERVAL_MS);
}

async function runImmediateRefresh() {
  clearPollTimer();
  await fetchBlynkData();
  scheduleNextPoll();
}

/* ===========================
 * Grafik Pengamatan Sesi Aktif (Canvas HiDPI tanpa dependensi eksternal)
 * =========================== */
function getNiceBounds(values, fallbackMin, fallbackMax) {
  const valid = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (valid.length === 0) {
    return { min: fallbackMin, max: fallbackMax };
  }
  let min = Math.min(...valid);
  let max = Math.max(...valid);
  if (min === max) {
    const pad = Math.max(1, Math.abs(min) * 0.15);
    min = Math.max(0, min - pad);
    max = max + pad;
  } else {
    const pad = (max - min) * 0.14;
    min = Math.max(0, min - pad);
    max = max + pad;
  }
  return { min, max };
}

function drawSeriesLine(ctx, coords, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();

  let drawingSegment = false;
  for (const pt of coords) {
    if (!pt) {
      drawingSegment = false;
      continue;
    }
    if (!drawingSegment) {
      ctx.moveTo(pt.x, pt.y);
      drawingSegment = true;
    } else {
      ctx.lineTo(pt.x, pt.y);
    }
  }
  ctx.stroke();

  ctx.fillStyle = color;
  for (const pt of coords) {
    if (!pt) continue;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

function renderChart() {
  const canvas = el.sensorChart;
  const wrap = canvas.parentElement;
  const width = wrap.clientWidth;
  const height = wrap.clientHeight;
  if (!width || !height) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const points = state.history;
  el.chartPointCount.textContent = `${points.length} titik pengamatan`;
  el.chartEmptyState.hidden = points.length > 0;
  state.lastDrawnPoints = [];

  if (points.length === 0) {
    return;
  }

  const showRain = state.chartMode === "both" || state.chartMode === "rain";
  const showDist = state.chartMode === "both" || state.chartMode === "distance";

  const pad = { top: 22, right: showDist ? 56 : 22, bottom: 34, left: showRain ? 56 : 22 };
  const plotW = Math.max(40, width - pad.left - pad.right);
  const plotH = Math.max(40, height - pad.top - pad.bottom);

  const rainBounds = getNiceBounds(
    points.map((p) => p.rainValue),
    0,
    4095
  );
  const distBounds = getNiceBounds(
    points.map((p) => p.waterDistanceCm),
    0,
    100
  );

  // Grid horizontal
  const gridRows = 4;
  ctx.save();
  ctx.strokeStyle = "rgba(2, 132, 199, 0.12)";
  ctx.lineWidth = 1;
  ctx.font = "11px Inter, Segoe UI, sans-serif";

  for (let i = 0; i <= gridRows; i++) {
    const ratio = i / gridRows;
    const y = pad.top + plotH * ratio;

    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();

    if (showRain) {
      const val = rainBounds.max - (rainBounds.max - rainBounds.min) * ratio;
      ctx.fillStyle = "#0369a1";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(Math.round(val).toString(), pad.left - 8, y);
    }

    if (showDist) {
      const val = distBounds.max - (distBounds.max - distBounds.min) * ratio;
      ctx.fillStyle = "#047857";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`${val.toFixed(1)}`, pad.left + plotW + 8, y);
    }
  }
  ctx.restore();

  const rainCoords = [];
  const distCoords = [];

  points.forEach((pt, idx) => {
    const xRatio = points.length === 1 ? 0.5 : idx / (points.length - 1);
    const x = pad.left + plotW * xRatio;

    let rainY = null;
    if (showRain && pt.rainValue !== null) {
      const norm = (pt.rainValue - rainBounds.min) / (rainBounds.max - rainBounds.min || 1);
      rainY = pad.top + plotH * (1 - norm);
      rainCoords.push({ x, y: rainY });
    } else {
      rainCoords.push(null);
    }

    let distY = null;
    if (showDist && pt.waterDistanceCm !== null) {
      const norm = (pt.waterDistanceCm - distBounds.min) / (distBounds.max - distBounds.min || 1);
      distY = pad.top + plotH * (1 - norm);
      distCoords.push({ x, y: distY });
    } else {
      distCoords.push(null);
    }

    state.lastDrawnPoints.push({ x, index: idx, pt });
  });

  // Label waktu sumbu X (maksimal ~5 label agar tidak bertumpuk)
  ctx.save();
  ctx.fillStyle = "#64748b";
  ctx.font = "11px Inter, Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const step = Math.max(1, Math.ceil(points.length / 5));
  for (let i = 0; i < points.length; i += step) {
    const x = state.lastDrawnPoints[i].x;
    ctx.fillText(points[i].label, x, pad.top + plotH + 10);
  }
  if (points.length > 1 && (points.length - 1) % step !== 0) {
    const last = state.lastDrawnPoints[points.length - 1];
    ctx.fillText(last.pt.label, last.x, pad.top + plotH + 10);
  }
  ctx.restore();

  if (showRain) {
    drawSeriesLine(ctx, rainCoords, "#0284c7");
  }
  if (showDist) {
    drawSeriesLine(ctx, distCoords, "#059669");
  }

  // Garis panduan hover
  if (
    state.hoverIndex !== null &&
    state.lastDrawnPoints[state.hoverIndex]
  ) {
    const targetX = state.lastDrawnPoints[state.hoverIndex].x;
    ctx.save();
    ctx.strokeStyle = "rgba(15, 23, 42, 0.28)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(targetX, pad.top);
    ctx.lineTo(targetX, pad.top + plotH);
    ctx.stroke();
    ctx.restore();
  }
}

function handleChartPointerMove(clientX, clientY) {
  if (state.lastDrawnPoints.length === 0) {
    el.chartTooltip.hidden = true;
    return;
  }

  const rect = el.sensorChart.getBoundingClientRect();
  const relX = clientX - rect.left;
  const relY = clientY - rect.top;

  let nearest = state.lastDrawnPoints[0];
  let bestDist = Math.abs(relX - nearest.x);

  for (const item of state.lastDrawnPoints) {
    const d = Math.abs(relX - item.x);
    if (d < bestDist) {
      bestDist = d;
      nearest = item;
    }
  }

  if (state.hoverIndex !== nearest.index) {
    state.hoverIndex = nearest.index;
    renderChart();
  }

  const p = nearest.pt;
  const rainStr = p.rainValue !== null ? String(p.rainValue) : "—";
  const distStr =
    p.waterDistanceCm !== null ? `${p.waterDistanceCm.toFixed(2)} cm` : "Tidak terdeteksi";

  el.chartTooltip.replaceChildren();
  const lines = [
    ["Waktu", p.label],
    ["Hujan (V0)", rainStr],
    ["Kondisi (V1)", p.rainCondition],
    ["Jarak Air (V2)", distStr],
  ];
  lines.forEach(([label, value], idx) => {
    const row = document.createElement("div");
    if (idx === 0) {
      const strong = document.createElement("strong");
      strong.textContent = value;
      row.appendChild(strong);
    } else {
      row.append(`${label}: `);
      const strong = document.createElement("strong");
      strong.textContent = value;
      row.appendChild(strong);
    }
    el.chartTooltip.appendChild(row);
  });
  el.chartTooltip.hidden = false;

  const tooltipW = el.chartTooltip.offsetWidth || 180;
  const tooltipH = el.chartTooltip.offsetHeight || 86;
  const left = Math.min(Math.max(8, relX + 12), rect.width - tooltipW - 8);
  const top = Math.min(Math.max(8, relY - tooltipH - 10), rect.height - tooltipH - 8);
  el.chartTooltip.style.left = `${left}px`;
  el.chartTooltip.style.top = `${top}px`;
}

function hideChartTooltip() {
  if (state.hoverIndex !== null) {
    state.hoverIndex = null;
    renderChart();
  }
  el.chartTooltip.hidden = true;
}

/* ===========================
 * Interaksi DIKW & PWA
 * =========================== */
function selectDikwTier(tier) {
  el.dikwTabs.forEach((tab) => {
    const active = tab.dataset.dikw === tier;
    tab.classList.toggle("is-selected", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });

  el.dikwCards.forEach((card) => {
    card.classList.toggle("is-highlighted", card.dataset.dikwCard === tier);
  });
}

function isRunningStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function openInstallModal() {
  if (isRunningStandalone()) {
    el.installGuideStatus.textContent =
      "AgroRain sudah berjalan dalam mode aplikasi terpasang (PWA Standalone).";
  } else if (state.deferredInstallPrompt) {
    el.installGuideStatus.textContent =
      "Browser mendukung instalasi langsung. Klik tombol 'Install Aplikasi' di header untuk memasang AgroRain.";
  } else {
    el.installGuideStatus.textContent =
      "Gunakan langkah di bawah sesuai perangkat Anda untuk memasang AgroRain ke layar utama.";
  }
  el.installGuideModal.hidden = false;
}

function setupPwa() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/service-worker.js").catch((err) => {
        console.warn("Gagal mendaftarkan service worker:", err);
      });
    });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    if (!isRunningStandalone()) {
      el.installPwaBtn.hidden = false;
    }
  });

  window.addEventListener("appinstalled", () => {
    state.deferredInstallPrompt = null;
    el.installPwaBtn.hidden = true;
  });

  el.installPwaBtn.addEventListener("click", async () => {
    if (!state.deferredInstallPrompt) {
      openInstallModal();
      return;
    }
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    el.installPwaBtn.hidden = true;
  });

  el.installGuideBtn.addEventListener("click", openInstallModal);
  el.closeInstallModalBtn.addEventListener("click", () => {
    el.installGuideModal.hidden = true;
  });
  el.installGuideModal.addEventListener("click", (event) => {
    if (event.target === el.installGuideModal) {
      el.installGuideModal.hidden = true;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.installGuideModal.hidden) {
      el.installGuideModal.hidden = true;
    }
  });
}

function initEvents() {
  el.refreshNowBtn.addEventListener("click", runImmediateRefresh);
  el.retryFetchBtn.addEventListener("click", runImmediateRefresh);

  el.resetChartBtn.addEventListener("click", () => {
    state.history = [];
    state.hoverIndex = null;
    renderChart();
  });

  el.chartModeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.chartMode = btn.dataset.chartMode;
      el.chartModeButtons.forEach((b) =>
        b.classList.toggle("is-active", b === btn)
      );
      renderChart();
    });
  });

  el.dikwTabs.forEach((tab) => {
    tab.addEventListener("click", () => selectDikwTier(tab.dataset.dikw));
  });

  el.sensorChart.addEventListener("mousemove", (e) => {
    handleChartPointerMove(e.clientX, e.clientY);
  });
  el.sensorChart.addEventListener("mouseleave", hideChartTooltip);
  el.sensorChart.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches[0]) {
        handleChartPointerMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    },
    { passive: true }
  );

  window.addEventListener("resize", renderChart);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      runImmediateRefresh();
    } else {
      scheduleNextPoll();
    }
  });

  window.addEventListener("online", runImmediateRefresh);
  window.addEventListener("offline", () => {
    renderErrorState(
      "Koneksi internet perangkat terputus. Menunggu jaringan kembali aktif."
    );
  });
}

function init() {
  setupPwa();
  initEvents();
  renderChart();
  runImmediateRefresh();
}

init();
