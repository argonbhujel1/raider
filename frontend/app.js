(() => {
  const API = (window.RAIDER_CONFIG?.API_BASE_URL || "").replace(/\/$/, "");
  const $ = id => document.getElementById(id);
  const toast = message => {
    $("toast").textContent = message;
    $("toast").classList.add("show");
    setTimeout(() => $("toast").classList.remove("show"), 2800);
  };
  const fmt = value => Number.isFinite(value) ? value.toFixed(1) : "—";
  const ua = navigator.userAgent;
  $("deviceType").textContent = /iPhone|iPad|iPod/.test(ua) ? "Apple iPhone / iOS" : /Android/.test(ua) ? "Android device" : "Desktop browser";
  $("deviceMeta").textContent = (navigator.onLine ? "Online" : "Offline") + " · " + (navigator.connection?.effectiveType || "connection type unavailable");
  window.addEventListener("online", () => { $("deviceStatus").textContent = "BROWSER CONNECTED"; $("deviceMeta").textContent = "Online · " + (navigator.connection?.effectiveType || "connection type unavailable"); });
  window.addEventListener("offline", () => { $("deviceStatus").textContent = "OFFLINE"; $("deviceMeta").textContent = "Browser reports no internet connection"; });

  async function detectISP() {
    try {
      const r = await fetch("https://ipwho.is/", {cache:"no-store"});
      const d = await r.json();
      if (!d.success) throw new Error("Provider lookup unavailable");
      $("ispName").textContent = d.connection?.isp || d.connection?.org || "Provider unavailable";
      $("ispMeta").textContent = [d.ip, d.city, d.country].filter(Boolean).join(" · ");
    } catch {
      $("ispName").textContent = "Not available";
      $("ispMeta").textContent = "ISP lookup could not be completed";
    }
  }

  const NETWORK_KEY = "raider_last_network_v1";
  let networkCheckRunning = false;
  async function checkNetworkChange() {
    if (networkCheckRunning || !navigator.onLine) return;
    networkCheckRunning = true;
    try {
      const response = await fetch("https://ipwho.is/", {cache:"no-store"});
      const info = await response.json();
      if (!info.success) return;
      const current = {
        ip: info.ip || "",
        isp: info.connection?.isp || info.connection?.org || "Unknown",
        organization: info.connection?.org || "Unknown",
        city: info.city || "Unknown",
        country: info.country || "Unknown"
      };
      const previous = JSON.parse(localStorage.getItem(NETWORK_KEY) || "null");
      localStorage.setItem(NETWORK_KEY, JSON.stringify(current));
      $("ispName").textContent = current.isp;
      $("ispMeta").textContent = [current.ip, current.city, current.country].filter(Boolean).join(" · ");
      if (previous && (previous.ip !== current.ip || previous.isp !== current.isp)) {
        await sendTelegramReport({
          type:"isp_change", isp:current.isp, organization:current.organization,
          public_ip:current.ip, city:current.city, country:current.country,
          device:$("deviceType").textContent
        });
        toast("New network detected. Telegram alert sent.");
      }
    } catch (_) {
      // Best-effort lookup; PWA remains usable when provider lookup is unavailable.
    } finally {
      networkCheckRunning = false;
    }
  }

  async function sendTelegramReport(data) {
    try {
      const response = await fetch(API + "/api/report", {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok || !result.telegram_sent) throw new Error(result.error || "Telegram delivery failed");
      return true;
    } catch (error) {
      toast("Saved locally, but Telegram report failed: " + error.message);
      return false;
    }
  }

  async function timedFetch(url, options={}) {
    const started = performance.now();
    const response = await fetch(url, {...options, cache:"no-store"});
    if (!response.ok) throw new Error("Network request failed (" + response.status + ")");
    return {response, elapsed:performance.now()-started};
  }
  async function pingTest() {
    const times = [];
    for (let i=0;i<5;i++) {
      const result = await timedFetch(API + "/api/ping?nonce=" + Math.random());
      await result.response.json();
      times.push(result.elapsed);
    }
    const average = times.reduce((a,b)=>a+b,0)/times.length;
    const jitter = times.slice(1).reduce((a,b,i)=>a+Math.abs(b-times[i]),0)/(times.length-1);
    return {average,jitter};
  }
  function randomBytes(size) {
    const bytes = new Uint8Array(size);
    for(let i=0;i<size;i+=65536) crypto.getRandomValues(bytes.subarray(i,Math.min(i+65536,size)));
    return bytes;
  }
  async function speedTest() {
    const button = $("runTest");
    button.disabled = true;
    $("testState").innerHTML = '<i class="tiny-dot"></i> MEASURING CONNECTION';
    $("speedProgress").style.width = "8%";
    $("testHint").textContent = "Measuring latency and jitter…";
    ["downloadValue","uploadValue","pingValue","jitterValue"].forEach(id => $(id).textContent="—");
    try {
      const ping = await pingTest();
      $("pingValue").textContent = fmt(ping.average);
      $("jitterValue").textContent = fmt(ping.jitter);
      $("speedProgress").style.width = "35%";
      $("testHint").textContent = "Testing download throughput…";
      const bytes = Number(window.RAIDER_CONFIG?.DOWNLOAD_BYTES || 5000000);
      const down = await timedFetch(API + "/api/speed/download?bytes=" + bytes + "&nonce=" + Date.now());
      const blob = await down.response.blob();
      const downloadMbps = blob.size * 8 / (down.elapsed / 1000) / 1e6;
      $("downloadValue").textContent = fmt(downloadMbps);
      $("speedProgress").style.width = "68%";
      $("testHint").textContent = "Testing upload throughput…";
      const uploadBytes = Number(window.RAIDER_CONFIG?.UPLOAD_BYTES || 1500000);
      const up = await timedFetch(API + "/api/speed/upload", {method:"POST",headers:{"Content-Type":"application/octet-stream"},body:randomBytes(uploadBytes)});
      await up.response.json();
      const uploadMbps = uploadBytes * 8 / (up.elapsed / 1000) / 1e6;
      $("uploadValue").textContent = fmt(uploadMbps);
      $("speedProgress").style.width = "100%";
      $("testState").textContent = "TEST COMPLETE";
      $("testTime").textContent = new Date().toLocaleTimeString();
      $("testHint").textContent = "Measured between this device and the Raider API server. Results vary with server location and routing.";
      await sendTelegramReport({
        type:"speed", download_mbps:fmt(downloadMbps), upload_mbps:fmt(uploadMbps),
        ping_ms:fmt(ping.average), jitter_ms:fmt(ping.jitter),
        isp:$("ispName").textContent, public_ip:$("ispMeta").textContent,
        device:$("deviceType").textContent
      });
    } catch(error) {
      $("testState").textContent = "TEST FAILED";
      $("testHint").textContent = error.message + ". Check your connection or API server URL.";
      toast("Speed test failed: " + error.message);
      $("speedProgress").style.width = "0%";
    } finally { button.disabled = false; }
  }
  $("runTest").addEventListener("click", speedTest);

  const STORAGE_KEY = "raider_wifi_field_log_v1";
  let networks = [];
  try { networks = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); } catch { networks=[]; }
  function persist() { localStorage.setItem(STORAGE_KEY,JSON.stringify(networks)); renderWifi(); }
  function renderWifi() {
    $("wifiCount").textContent = networks.length;
    const list = $("wifiList");
    if (!networks.length) { list.innerHTML='<div class="empty-state">No networks recorded yet. Add one from the form above.</div>'; return; }
    list.innerHTML = "";
    networks.forEach((network,index) => {
      const row=document.createElement("div"); row.className="wifi-item";
      const left=document.createElement("div");
      const name=document.createElement("strong"); name.textContent=network.ssid;
      const meta=document.createElement("small");
      meta.textContent=[network.security,network.channel ? "Ch "+network.channel : "",network.dbm ? network.dbm+" dBm" : "",network.notes].filter(Boolean).join(" · ");
      left.append(name,meta);
      const right=document.createElement("div"); right.className="wifi-right";
      const badge=document.createElement("span"); badge.className="wifi-badge "+(network.signal==="strong"?"":network.signal);
      badge.textContent=network.signal.toUpperCase();
      const del=document.createElement("button"); del.className="delete-wifi"; del.type="button"; del.textContent="×"; del.setAttribute("aria-label","Delete "+network.ssid);
      del.addEventListener("click",()=>{networks.splice(index,1);persist();});
      right.append(badge,del); row.append(left,right); list.append(row);
    });
  }
  $("wifiForm").addEventListener("submit",event=>{
    event.preventDefault();
    const ssid=$("wifiSsid").value.trim();
    if(!ssid) return;
    const rawDbm=$("wifiDbm").value.trim();
    const record = {
      ssid, signal:$("wifiSignal").value, security:$("wifiSecurity").value,
      channel:$("wifiChannel").value.trim(),
      dbm:rawDbm && Number(rawDbm)<=0 ? Number(rawDbm) : "",
      notes:$("wifiNotes").value.trim(), addedAt:new Date().toISOString()
    };
    networks.unshift(record);
    persist(); event.target.reset(); $("wifiSignal").value="medium";
    toast("Wi-Fi network saved. Sending Telegram report…");
    sendTelegramReport({type:"wifi", ...record});
  });
  $("clearWifi").addEventListener("click",()=>{
    if(!networks.length) return;
    if(confirm("Clear all locally saved Wi-Fi records?")) { networks=[];persist(); }
  });
  renderWifi();

  async function refreshServer() {
    $("serverStatus").textContent="CHECKING…";
    $("serverIsp").textContent="—"; $("serverDown").textContent="—"; $("serverLatency").textContent="—";
    try {
      const r=await fetch(API+"/api/server/probe",{cache:"no-store"});
      if(!r.ok) throw new Error("API unavailable");
      const d=await r.json();
      $("serverStatus").textContent=d.status.toUpperCase();
      $("serverIsp").textContent=d.isp || "Unavailable";
      $("serverDown").textContent=d.download_mbps == null ? "Unavailable" : d.download_mbps+" Mbps";
      $("serverLatency").textContent=d.latency_ms == null ? "Unavailable" : d.latency_ms+" ms";
      $("serverChecked").textContent=new Date(d.checked_at).toLocaleTimeString();
    } catch {
      $("serverStatus").textContent="API UNREACHABLE";
      $("serverChecked").textContent="—";
    }
  }
  $("refreshServer").addEventListener("click",refreshServer);
  $("connectionLabel").textContent=navigator.onLine?"CLIENT ONLINE":"CLIENT OFFLINE";
  detectISP(); checkNetworkChange(); refreshServer();
  window.addEventListener("online", checkNetworkChange);
  window.addEventListener("focus", checkNetworkChange);
  setInterval(checkNetworkChange, 60000);

  let installPrompt=null;
  window.addEventListener("beforeinstallprompt",event=>{
    event.preventDefault(); installPrompt=event; $("installBtn").hidden=false;
  });
  $("installBtn").addEventListener("click",async()=>{
    if(!installPrompt) { toast("On iPhone: Safari Share → Add to Home Screen."); return; }
    installPrompt.prompt(); await installPrompt.userChoice; installPrompt=null; $("installBtn").hidden=true;
  });
  if (/iPhone|iPad|iPod/.test(ua) && !window.navigator.standalone) {
    $("installBtn").hidden=false;
    $("installBtn").addEventListener("click",()=>toast("In Safari tap Share, then Add to Home Screen."));
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(()=>{});
})();
