(() => {
  const cfg = window.NEARBY_RADAR_CONFIG;
  const API = cfg.API_BASE_URL.replace(/\/$/, "");
  const $ = id => document.getElementById(id);
  let apiKey = "";
  let centerMode = "live";
  let liveCenter = null;
  let map, centerMarker, radiusCircle;
  let deviceMarkers = [];
  let deviceId = localStorage.getItem("nearby-radar-device-id");
  if (!deviceId) {
    deviceId = (crypto.randomUUID ? crypto.randomUUID() : "nr-" + Date.now() + "-" + Math.random().toString(36).slice(2));
    localStorage.setItem("nearby-radar-device-id", deviceId);
  }

  map = L.map("map", {zoomControl:true}).setView([27.7172,85.3240], 16);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 20, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  // Live TomTom traffic-flow overlay; the API key remains on the backend.
  const trafficLayer = L.tileLayer(API + "/api/traffic/tiles/{z}/{x}/{y}.png", {
    opacity: 0.88, maxZoom: 18, tileSize: 256, attribution: "Traffic data © TomTom"
  }).addTo(map);

  // Start near the dashboard operator; this does not locate other phones.
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(pos => {
      liveCenter = {latitude:pos.coords.latitude,longitude:pos.coords.longitude};
      map.setView([liveCenter.latitude, liveCenter.longitude], 13);
      drawCenters();
      setStatus("Map centered on your location. Live traffic overlay enabled.");
    }, () => setStatus("Location unavailable. Showing the default map; use the map to navigate."),
    {enableHighAccuracy:true,timeout:12000,maximumAge:60000});
  }

  function getFixed() {
    const lat = Number($("fixedLat").value), lon = Number($("fixedLon").value);
    return Number.isFinite(lat) && Number.isFinite(lon) && $("fixedLat").value && $("fixedLon").value &&
      lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? {latitude:lat,longitude:lon} : null;
  }
  function centers() {
    const out = [];
    if ((centerMode === "live" || centerMode === "both") && liveCenter) out.push({name:"My live location", ...liveCenter});
    if ((centerMode === "fixed" || centerMode === "both") && getFixed()) out.push({name:"Fixed location", ...getFixed()});
    return out;
  }
  function drawCenters() {
    if (centerMarker) map.removeLayer(centerMarker);
    if (radiusCircle) map.removeLayer(radiusCircle);
    const c = centers()[0];
    if (!c) return;
    centerMarker = L.marker([c.latitude,c.longitude]).addTo(map).bindPopup(c.name);
    radiusCircle = L.circle([c.latitude,c.longitude], {radius:Number($("radius").value),color:"#53d8e8",fillColor:"#53d8e8",fillOpacity:.08,weight:2}).addTo(map);
    map.setView([c.latitude,c.longitude], 13);
  }
  async function request(path, options={}) {
    const headers = Object.assign({"Content-Type":"application/json"}, options.headers || {});
    if (apiKey) headers["X-API-Key"] = apiKey;
    const res = await fetch(API + path, {...options, headers});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }
  function setStatus(message, error=false) {
    $("status").textContent = message;
    $("status").style.color = error ? "#ff9b9b" : "";
  }
  function renderDevices(devices) {
    deviceMarkers.forEach(m => map.removeLayer(m)); deviceMarkers = [];
    const rows = $("deviceRows"); rows.innerHTML = "";
    $("nearbyCount").textContent = devices.length;
    $("deviceBadge").textContent = `${devices.length} devices`;
    if (!devices.length) {
      rows.innerHTML = '<tr><td colspan="4" class="empty">No participating phones detected in this radius.</td></tr>';
      return;
    }
    devices.forEach((d, i) => {
      const marker = L.circleMarker([d.latitude,d.longitude], {radius:8,color:"#ffb85c",fillColor:"#ffb85c",fillOpacity:.9,weight:2}).addTo(map)
        .bindPopup(`<b>Participating phone ${i+1}</b><br>${d.distance_m} m away<br>GPS accuracy: ±${Math.round(d.accuracy_m || 0)} m`);
      deviceMarkers.push(marker);
      const tr = document.createElement("tr");
      [d.label || "Participating phone", `${d.distance_m} m`, d.accuracy_m == null ? "Unknown" : `±${Math.round(d.accuracy_m)} m`, new Date(d.recorded_at).toLocaleTimeString()].forEach(value => {
        const td = document.createElement("td"); td.textContent = value; tr.appendChild(td);
      });
      rows.appendChild(tr);
    });
  }
  async function refresh() {
    trafficLayer.redraw();
    $("lastRefresh").textContent = new Date().toLocaleTimeString();
    const cs = centers();
    if (!apiKey) return setStatus("Traffic map refreshed. Dashboard API key is optional and only used for legacy opt-in device records.");
    if (!cs.length) return setStatus("Set your live GPS location or fixed coordinates first.", true);
    try {
      const scan = await request("/api/radar/scan", {method:"POST", body:JSON.stringify({
        centers:cs.map(c => ({name:c.name, latitude:c.latitude, longitude:c.longitude})),
        radius_m:Number($("radius").value)
      })});
      const devices = scan.devices || [];
      renderDevices(devices);
      if (scan.telegram_status === "error") {
        setStatus(`Updated ${devices.length} participating device(s), but Telegram send failed: ${scan.telegram_error}`, true);
      } else if (scan.telegram_status === "not_configured") {
        setStatus(`Updated ${devices.length} participating device(s). Telegram is not configured on the backend.`, true);
      }
      const stats = await request("/api/devices/stats");
      $("onlineCount").textContent = stats.online;
      $("lastRefresh").textContent = new Date().toLocaleTimeString();
      $("connection").textContent = "API CONNECTED";
      if (scan.telegram_status === "sent") setStatus(`Updated ${devices.length} participating device(s). Telegram report sent.`);
      else if (scan.telegram_status === "throttled") setStatus(`Updated ${devices.length} participating device(s). Telegram summary was sent less than 60 seconds ago.`);
      else if (scan.telegram_status !== "error" && scan.telegram_status !== "not_configured") setStatus(`Updated ${devices.length} participating device(s).`);
    } catch (e) { setStatus(e.message, true); $("connection").textContent = "API ISSUE"; }
  }
  function locateMe() {
    if (!navigator.geolocation) return setStatus("Geolocation is not supported by this browser.", true);
    setStatus("Requesting your location permission…");
    navigator.geolocation.getCurrentPosition(pos => {
      liveCenter = {latitude:pos.coords.latitude,longitude:pos.coords.longitude};
      drawCenters(); refresh(); setStatus(`Live center set. GPS accuracy ±${Math.round(pos.coords.accuracy)} m.`);
    }, err => setStatus(err.message || "Location permission was denied.", true), {enableHighAccuracy:true,timeout:15000,maximumAge:10000});
  }
  document.querySelectorAll("[data-center]").forEach(btn => btn.addEventListener("click", () => {
    centerMode = btn.dataset.center;
    document.querySelectorAll("[data-center]").forEach(b => b.classList.toggle("selected", b===btn));
    $("fixedFields").classList.toggle("hidden", centerMode === "live");
    drawCenters(); refresh();
  }));
  $("apiKey").addEventListener("input", e => { apiKey = e.target.value.trim(); });
  $("radius").addEventListener("change", () => { drawCenters(); refresh(); });
  $("fixedLat").addEventListener("change", () => { drawCenters(); refresh(); });
  $("fixedLon").addEventListener("change", () => { drawCenters(); refresh(); });
  $("useMapCenter").addEventListener("click", () => {
    const c = map.getCenter(); $("fixedLat").value = c.lat.toFixed(6); $("fixedLon").value = c.lng.toFixed(6); drawCenters(); refresh();
  });
  $("locateBtn").addEventListener("click", locateMe);
  $("refreshBtn").addEventListener("click", refresh);

  $("saveTrafficAlerts").addEventListener("click", async () => {
    if (!apiKey) return $("trafficAlertStatus").textContent = "Enter Dashboard API Key first to save settings.";
    const fixed = getFixed();
    if (centerMode === "live" || !fixed) return $("trafficAlertStatus").textContent = "Select Fixed point and set coordinates first.";
    $("trafficAlertStatus").textContent = "Saving fixed area…";
    try {
      const result = await request("/api/traffic/alert-settings", {method:"POST", body:JSON.stringify({
        latitude:fixed.latitude, longitude:fixed.longitude, radius_m:Number($("radius").value),
        severe_ratio:Number($("severeRatio").value), enabled:true
      })});
      $("trafficAlertStatus").textContent = "Saved. Telegram alerts are enabled; the scheduled checker will monitor this area even when this page is closed.";
    } catch(e) { $("trafficAlertStatus").textContent = "Could not save: " + e.message; }
  });
  async function loadAlertSettings() {
    if (!apiKey) return;
    try {
      const s = await request("/api/traffic/alert-settings");
      if (s.configured) {
        $("fixedLat").value = s.latitude; $("fixedLon").value = s.longitude;
        $("radius").value = String(s.radius_m); $("severeRatio").value = String(s.severe_ratio);
        $("trafficAlertStatus").textContent = s.enabled ? "Saved fixed area is enabled." : "Saved fixed area is disabled.";
        if (centerMode === "fixed") drawCenters();
      }
    } catch(e) { /* settings are optional until an API key is entered */ }
  }
  $("apiKey").addEventListener("change", loadAlertSettings);
  $("telegramTestBtn").addEventListener("click", async () => {
    if (!apiKey) return setStatus("Enter the dashboard API key first.", true);
    try {
      await request("/api/telegram/test", {method:"POST", body:"{}"});
      setStatus("Telegram test message sent successfully.");
    } catch (e) { setStatus(`Telegram test failed: ${e.message}`, true); }
  });

  async function sendPosition(pos) {
    const body = {device_id:deviceId,latitude:pos.coords.latitude,longitude:pos.coords.longitude,accuracy_m:pos.coords.accuracy};
    await request("/api/location/update", {method:"POST",body:JSON.stringify(body)});
    $("joinStatus").textContent = `Sharing active · accuracy ±${Math.round(pos.coords.accuracy)} m · updated ${new Date().toLocaleTimeString()}`;
  }
  async function join() {
    if (!$("consent").checked) { $("joinStatus").textContent = "Please check the consent box first."; return; }
    if (!navigator.geolocation) { $("joinStatus").textContent = "Geolocation is not supported."; return; }
    try {
      await request("/api/devices/register", {method:"POST",body:JSON.stringify({device_id:deviceId})});
      navigator.geolocation.getCurrentPosition(async pos => {
        try { await sendPosition(pos); refresh(); } catch(e) { $("joinStatus").textContent = e.message; }
      }, err => $("joinStatus").textContent = err.message || "Location permission denied.", {enableHighAccuracy:true,timeout:15000});
    } catch(e) { $("joinStatus").textContent = e.message; }
  }
  $("joinBtn").addEventListener("click", join);
  $("stopBtn").addEventListener("click", async () => {
    try {
      await request("/api/consent/revoke", {method:"POST",body:JSON.stringify({device_id:deviceId})});
      $("joinStatus").textContent = "Sharing stopped. Consent revoked.";
      $("consent").checked = false;
    } catch(e) { $("joinStatus").textContent = e.message; }
  });
  setInterval(() => {
    if (!$("consent").checked || document.hidden) return;
    navigator.geolocation?.getCurrentPosition(async pos => {
      try { await sendPosition(pos); } catch(e) { $("joinStatus").textContent = e.message; }
    }, () => {}, {enableHighAccuracy:true,timeout:12000,maximumAge:15000});
  }, cfg.REFRESH_INTERVAL_MS);
  setInterval(() => { if (!document.hidden) refresh(); }, cfg.REFRESH_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

  let installPrompt;
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt=e; $("installBtn").classList.remove("hidden"); });
  $("installBtn").addEventListener("click", async () => { if (installPrompt) { installPrompt.prompt(); installPrompt=null; } });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(()=>{});
})();