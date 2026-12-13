(() => {
  const API = (window.RAIDER_CONFIG?.API_BASE_URL || "").replace(/\/$/, "");
  const $ = id => document.getElementById(id);
  const toast = message => { $("toast").textContent=message; $("toast").classList.add("show"); setTimeout(()=>$("toast").classList.remove("show"),3200); };
  const fmt = value => Number.isFinite(value) ? value.toFixed(1) : "—";
  const ua=navigator.userAgent;
  const isApple=/iPhone|iPad|iPod/.test(ua), isAndroid=/Android/i.test(ua);
  $("deviceType").textContent=isApple?"APPLE / IOS BROWSER":isAndroid?"ANDROID BROWSER":"DESKTOP BROWSER";
  const npt=()=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kathmandu",year:"numeric",month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date())+" NPT";
  const clock=()=>$("nepalClock").textContent=npt();
  clock(); setInterval(clock,1000);
  $("connectionLabel").textContent=navigator.onLine?"CLIENT ONLINE":"CLIENT OFFLINE";
  $("deviceStatus").textContent=navigator.onLine?"ONLINE":"OFFLINE";
  $("deviceMeta").textContent=navigator.connection?.effectiveType||"Connection type unavailable";
  addEventListener("online",()=>{$("connectionLabel").textContent="CLIENT ONLINE";$("deviceStatus").textContent="ONLINE";checkNetworkChange();});
  addEventListener("offline",()=>{$("connectionLabel").textContent="CLIENT OFFLINE";$("deviceStatus").textContent="OFFLINE";});

  async function sendTelegramReport(data){
    try{const r=await fetch(API+"/api/report",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});const d=await r.json();if(!r.ok||!d.telegram_sent)throw Error(d.error||"Telegram delivery failed");return true;}
    catch(e){toast("Telegram report failed: "+e.message);return false;}
  }
  const NETWORK_KEY="raider_last_network_v1";let networkCheckRunning=false;
  async function checkNetworkChange(){
    if(networkCheckRunning||!navigator.onLine)return;networkCheckRunning=true;
    try{
      const r=await fetch("https://ipwho.is/",{cache:"no-store"});const d=await r.json();if(!d.success)throw Error("lookup unavailable");
      const current={ip:d.ip||"",isp:d.connection?.isp||d.connection?.org||"Unknown",org:d.connection?.org||"Unknown",city:d.city||"Unknown",country:d.country||"Unknown"};
      const previous=JSON.parse(localStorage.getItem(NETWORK_KEY)||"null");localStorage.setItem(NETWORK_KEY,JSON.stringify(current));
      $("ispName").textContent=current.isp;$("ispMeta").textContent="Provider / organization";
      $("publicIp").textContent=current.ip||"Unavailable";$("networkLocation").textContent=[current.city,current.country].filter(Boolean).join(" · ");
      if(previous&&(previous.ip!==current.ip||previous.isp!==current.isp)){
        const sent=await sendTelegramReport({type:"isp_change",isp:current.isp,organization:current.org,public_ip:current.ip,city:current.city,country:current.country,device:$("deviceType").textContent});
        toast(sent?"Network changed · Telegram notified":"Network changed · Telegram delivery failed");
      }
    }catch(_){$("ispName").textContent="Lookup unavailable";$("ispMeta").textContent="Public provider lookup could not complete";}
    finally{networkCheckRunning=false;}
  }

  // A standard web page has no browser API for nearby Wi-Fi scans or raw LAN/MAC discovery.
  function checkWifiSupport(){
    const secure=window.isSecureContext;
    $("wifiCapability").textContent=isAndroid
      ?"Android browser detected. Chrome does not expose a general nearby Wi-Fi scan API to websites."
      :isApple?"iPhone browser detected. iOS Safari does not expose nearby SSID or RSSI scanning to websites."
      :"This browser does not expose a standard nearby Wi-Fi scanning API.";
    return {secure,android:isAndroid,apple:isApple};
  }
  checkWifiSupport();
  $("wifiScanBtn").addEventListener("click",()=>{
    const c=checkWifiSupport();
    toast(c.secure?"No supported browser Wi-Fi scan API is available. Use OS Wi-Fi settings and record observations.":"Open Raider over HTTPS to use supported PWA features; Wi-Fi scanning is still restricted.");
  });
  $("lanScanBtn").addEventListener("click",()=>{
    $("deviceScanResult").innerHTML='<span class="result-dot"></span><div><b>Browser LAN scan unavailable</b><p>A cloud-hosted website cannot probe your private router network. Mobile browsers restrict local-network requests and MAC discovery. Use a supported router API integration or a trusted local scanner on your own network.</p></div>';
  });
  $("routerGuideBtn").addEventListener("click",()=>{
    $("deviceScanResult").innerHTML='<span class="result-dot"></span><div><b>Router model required for integration</b><p>Find the router make and exact model on its label or admin page. Supported integrations vary by vendor and firmware. Never submit your router password to an unverified website.</p></div>';
  });

  const STORAGE_KEY="raider_wifi_field_log_v2";let networks=[];
  try{networks=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");}catch(_){networks=[];}
  function persist(){localStorage.setItem(STORAGE_KEY,JSON.stringify(networks));renderWifi();}
  function renderWifi(){
    $("wifiCount").textContent=networks.length;const list=$("wifiList");list.innerHTML="";
    if(!networks.length){list.className="list empty";list.textContent="No Wi-Fi observations saved on this device.";return;}
    list.className="list";
    networks.forEach((item,index)=>{
      const row=document.createElement("div");row.className="wifi-row";
      const left=document.createElement("div"),name=document.createElement("strong"),meta=document.createElement("small");
      name.textContent=item.ssid;meta.textContent=[item.security,item.channel?"Channel "+item.channel:"",item.dbm?item.dbm+" dBm":"",item.signal.toUpperCase(),item.addedAt?nptFrom(item.addedAt):""].filter(Boolean).join(" · ");left.append(name,meta);
      const del=document.createElement("button");del.type="button";del.textContent="×";del.setAttribute("aria-label","Delete "+item.ssid);del.onclick=()=>{networks.splice(index,1);persist();};row.append(left,del);list.append(row);
    });
  }
  function nptFrom(value){try{return new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kathmandu",dateStyle:"medium",timeStyle:"short"}).format(new Date(value))+" NPT";}catch(_){return "";}}
  $("showWifiForm").onclick=()=>$("wifiForm").hidden=false;$("closeWifiForm").onclick=()=>$("wifiForm").hidden=true;
  $("wifiForm").addEventListener("submit",async e=>{
    e.preventDefault();const raw=$("wifiDbm").value.trim();
    const record={ssid:$("wifiSsid").value.trim(),signal:$("wifiSignal").value,security:$("wifiSecurity").value,channel:$("wifiChannel").value.trim(),dbm:raw&&Number(raw)<=0?Number(raw):"",notes:$("wifiNotes").value.trim(),addedAt:new Date().toISOString()};
    networks.unshift(record);persist();e.target.reset();$("wifiSignal").value="medium";$("wifiForm").hidden=true;
    toast("Wi-Fi observation saved. Sending Telegram report…");await sendTelegramReport({type:"wifi",...record});
  });
  $("clearWifi").onclick=()=>{if(networks.length&&confirm("Clear all locally saved Wi-Fi observations?")){networks=[];persist();}};
  renderWifi();

  async function timedFetch(url,options={}){const start=performance.now();const response=await fetch(url,{...options,cache:"no-store"});if(!response.ok)throw Error("Request failed ("+response.status+")");return{response,elapsed:performance.now()-start};}
  async function pingTest(){const values=[];const target="https://www.cloudflare.com/cdn-cgi/trace";for(let i=0;i<7;i++){const start=performance.now();const response=await fetch(target+"?raider="+Date.now()+"-"+i,{mode:"no-cors",cache:"no-store"});if(response.type!=="opaque"&&!response.ok)throw Error("Ping endpoint unavailable");values.push(performance.now()-start);}values.sort((a,b)=>a-b);const trimmed=values.slice(1,-1);return{average:trimmed.reduce((a,b)=>a+b,0)/trimmed.length,jitter:trimmed.slice(1).reduce((a,b,i)=>a+Math.abs(b-trimmed[i]),0)/Math.max(1,trimmed.length-1)};}
  function randomBytes(size){const a=new Uint8Array(size);for(let i=0;i<size;i+=65536)crypto.getRandomValues(a.subarray(i,Math.min(i+65536,size)));return a;}
  async function speedTest(){
    const btn=$("runTest");btn.disabled=true;$("testState").textContent="MEASURING…";$("speedProgress").style.width="8%";$("testHint").textContent="Measuring nearby Cloudflare edge latency and jitter…";
    ["downloadValue","uploadValue","pingValue","jitterValue"].forEach(id=>$(id).textContent="—");
    try{
      const ping=await pingTest();$("pingValue").textContent=fmt(ping.average);$("jitterValue").textContent=fmt(ping.jitter);$("speedProgress").style.width="34%";
      const bytes=Number(window.RAIDER_CONFIG?.DOWNLOAD_BYTES||5000000);$("testHint").textContent="Testing download…";
      const down=await timedFetch(API+"/api/speed/download?bytes="+bytes+"&nonce="+Date.now());const blob=await down.response.blob();const downMbps=blob.size*8/(down.elapsed/1000)/1e6;
      $("downloadValue").textContent=fmt(downMbps);$("speedProgress").style.width="68%";$("testHint").textContent="Testing upload…";
      const upBytes=Number(window.RAIDER_CONFIG?.UPLOAD_BYTES||1500000);const up=await timedFetch(API+"/api/speed/upload",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:randomBytes(upBytes)});await up.response.json();const upMbps=upBytes*8/(up.elapsed/1000)/1e6;
      $("uploadValue").textContent=fmt(upMbps);$("speedProgress").style.width="100%";$("testState").textContent="TEST COMPLETE";$("testTime").textContent=npt();
      $("testHint").textContent="Ping is an HTTPS round-trip to a nearby Cloudflare edge, not ICMP ping. Download/upload are measured against the Raider server.";
      await sendTelegramReport({type:"speed",download_mbps:fmt(downMbps),upload_mbps:fmt(upMbps),ping_ms:fmt(ping.average),jitter_ms:fmt(ping.jitter),isp:$("ispName").textContent,public_ip:$("publicIp").textContent,device:$("deviceType").textContent});
    }catch(e){$("testState").textContent="TEST FAILED";$("testHint").textContent=e.message+" · Check connection and API server.";toast("Speed test failed: "+e.message);$("speedProgress").style.width="0%";}
    finally{btn.disabled=false;}
  }
  $("runTest").onclick=speedTest;

  async function refreshServer(){
    $("serverStatus").textContent="CHECKING";try{const r=await fetch(API+"/api/server/probe",{cache:"no-store"});if(!r.ok)throw Error();const d=await r.json();$("serverStatus").textContent=d.status.toUpperCase();$("serverIsp").textContent=d.isp||"Unavailable";$("serverDown").textContent=d.download_mbps==null?"Unavailable":d.download_mbps+" Mbps";$("serverLatency").textContent=d.latency_ms==null?"Unavailable":d.latency_ms+" ms";$("serverChecked").textContent=nptFrom(d.checked_at);}catch(_){$("serverStatus").textContent="API OFFLINE";$("serverChecked").textContent="—";}
  }
  $("refreshServer").onclick=refreshServer;
  checkNetworkChange();refreshServer();addEventListener("focus",checkNetworkChange);addEventListener("online",checkNetworkChange);setInterval(checkNetworkChange,60000);
  let installPrompt=null;addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;$("installBtn").hidden=false;});
  $("installBtn").onclick=async()=>{if(installPrompt){installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$("installBtn").hidden=true;}else toast("On iPhone: Safari Share → Add to Home Screen. On Android: browser menu → Install app.");};
  if(isApple&&!navigator.standalone)$("installBtn").hidden=false;
  if("serviceWorker"in navigator)navigator.serviceWorker.register("/sw.js").catch(()=>{});
})();