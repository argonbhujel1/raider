(() => {
  const API = window.NEARBY_RADAR_CONFIG.API_BASE_URL.replace(/\/$/, "");
  const $ = id => document.getElementById(id);
  let apiKey = "";
  let map, trafficLayer, zone, pin;
  const initial = [27.7172,85.3240];
  map = L.map("map", {zoomControl:true}).setView(initial, 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom:20, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  trafficLayer = L.tileLayer(API + "/api/traffic/tiles/{z}/{x}/{y}.png", {
    opacity:.9, maxZoom:18, attribution:"Traffic data © TomTom"
  }).addTo(map);

  function fixedPoint() {
    const lat = Number($("fixedLat").value), lon = Number($("fixedLon").value);
    if (!$("fixedLat").value || !$("fixedLon").value || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return {lat,lon};
  }
  function drawZone() {
    if (zone) map.removeLayer(zone);
    if (pin) map.removeLayer(pin);
    const p = fixedPoint();
    if (!p) return;
    const radius = Number($("radius").value);
    zone = L.circle([p.lat,p.lon], {radius,color:"#5de2c2",weight:2,fillColor:"#5de2c2",fillOpacity:.09}).addTo(map);
    pin = L.marker([p.lat,p.lon]).addTo(map).bindPopup("Your saved traffic alert area");
  }
  function setStatus(message, error=false) {
    $("trafficAlertStatus").textContent = message;
    $("trafficAlertStatus").classList.toggle("error", error);
  }
  async function request(path, options={}) {
    const headers = {...(options.headers || {})};
    if (apiKey) headers["X-API-Key"] = apiKey;
    if (options.body) headers["Content-Type"] = "application/json";
    const response = await fetch(API + path, {...options,headers});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || "Request failed (" + response.status + ")");
    return data;
  }
  async function loadSettings() {
    apiKey = $("apiKey").value.trim();
    if (!apiKey) return;
    try {
      const s = await request("/api/traffic/alert-settings");
      if (s.configured) {
        $("fixedLat").value = s.latitude; $("fixedLon").value = s.longitude;
        $("radius").value = String(s.radius_m); $("severeRatio").value = String(s.severe_ratio);
        drawZone();
        setStatus(s.enabled ? "Your saved monitoring area is enabled. Background checks are active." : "Your saved area is currently disabled.");
      } else setStatus("No saved area yet. Choose a point and save to enable alerts.");
    } catch(e) { setStatus("Could not load settings: " + e.message, true); }
  }
  $("apiKey").addEventListener("change", loadSettings);
  $("apiKey").addEventListener("keydown", e => { if (e.key === "Enter") loadSettings(); });
  $("useMapCenter").addEventListener("click", () => {
    const c = map.getCenter();
    $("fixedLat").value = c.lat.toFixed(6); $("fixedLon").value = c.lng.toFixed(6);
    drawZone(); setStatus("Map center selected. Save to activate this monitoring area.");
  });
  map.on("click", e => {
    $("fixedLat").value = e.latlng.lat.toFixed(6); $("fixedLon").value = e.latlng.lng.toFixed(6);
    drawZone(); setStatus("Map point selected. Save to activate this monitoring area.");
  });
  ["fixedLat","fixedLon","radius"].forEach(id => $(id).addEventListener("change",drawZone));
  $("saveTrafficAlerts").addEventListener("click", async () => {
    apiKey = $("apiKey").value.trim();
    const p = fixedPoint();
    if (!apiKey) return setStatus("Enter your Dashboard API Key first.",true);
    if (!p) return setStatus("Select a valid point on the map or enter coordinates.",true);
    setStatus("Saving your traffic alert area…");
    try {
      const result = await request("/api/traffic/alert-settings", {method:"POST",body:JSON.stringify({
        latitude:p.lat,longitude:p.lon,radius_m:Number($("radius").value),
        severe_ratio:Number($("severeRatio").value),enabled:true
      })});
      drawZone();
      setStatus("Saved successfully. The scheduled checker will monitor this area and send severe-traffic alerts to Telegram.");
    } catch(e) { setStatus("Save failed: " + e.message,true); }
  });
  $("telegramTestBtn").addEventListener("click", async () => {
    apiKey = $("apiKey").value.trim();
    if (!apiKey) return setStatus("Enter your Dashboard API Key first.",true);
    setStatus("Sending Telegram test…");
    try {
      await request("/api/telegram/test",{method:"POST",body:"{}"});
      setStatus("Telegram test message sent. Check your Telegram chat.");
    } catch(e) { setStatus("Telegram test failed: " + e.message,true); }
  });
  function refreshMap() {
    trafficLayer.redraw();
    $("mapUpdated").textContent = "Updated " + new Date().toLocaleTimeString();
  }
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(pos => {
      map.setView([pos.coords.latitude,pos.coords.longitude],13);
      refreshMap();
    }, () => refreshMap(), {enableHighAccuracy:true,timeout:10000,maximumAge:60000});
  } else refreshMap();
  setInterval(() => { if (!document.hidden) refreshMap(); },60000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshMap();});
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(()=>{});
})();