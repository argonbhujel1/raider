(() => {
  const $ = id => document.getElementById(id);
  const KEY = "raider_diagnostics_v1";
  const MAX = 120;
  let running = false, timer = null, reportTimer = null, samples = [];
  try { samples = JSON.parse(localStorage.getItem(KEY) || "[]"); if (!Array.isArray(samples)) samples=[]; } catch (_) { samples=[]; }
  const npt = value => new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kathmandu",dateStyle:"medium",timeStyle:"medium"}).format(new Date(value))+" NPT";
  const save = item => { samples.unshift(item); samples=samples.slice(0,MAX); localStorage.setItem(KEY,JSON.stringify(samples)); render(); };
  const log = (type, detail) => save({time:new Date().toISOString(),type,detail});
  function render(){
    const el=$("eventLog"), count=$("eventCount");
    if(!el||!count)return;
    count.textContent=samples.length;el.replaceChildren();
    if(!samples.length){el.className="event-list empty";el.textContent="No network events recorded on this device.";return;}
    el.className="event-list";
    samples.slice(0,12).forEach(item=>{
      const row=document.createElement("div");row.className="event-row";
      const left=document.createElement("div"),name=document.createElement("b"),meta=document.createElement("small");
      name.textContent=item.type;meta.textContent=item.detail+" · "+npt(item.time);left.append(name,meta);
      row.append(left);el.append(row);
    });
  }
  function connectionInfo(){
    const c=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
    $("connType").textContent=c?.effectiveType||"Not exposed";
    $("connDownlink").textContent=Number.isFinite(c?.downlink)?c.downlink+" Mbps":"Not exposed";
    $("connRtt").textContent=Number.isFinite(c?.rtt)?c.rtt+" ms":"Not exposed";
    $("connSaveData").textContent=c?.saveData?"Enabled":"Not reported";
    $("connOnline").textContent=navigator.onLine?"Online":"Offline";
  }
  function scoreFor(avg,jitter){
    if(!navigator.onLine)return 0;
    if(!Number.isFinite(avg))return null;
    let score=100;
    if(avg>50)score-=Math.min(35,(avg-50)*.5);
    if(avg>120)score-=Math.min(25,(avg-120)*.25);
    if(jitter>10)score-=Math.min(30,(jitter-10)*1.2);
    return Math.max(0,Math.round(score));
  }
  async function sample(){
    if(!navigator.onLine){$("livePing").textContent="Offline";$("qualityScore").textContent="0";$("qualityLabel").textContent="No internet connection";return;}
    const start=performance.now();
    try{
      const r=await fetch("/api/ping?diag="+Date.now(),{cache:"no-store"});
      if(!r.ok)throw Error("HTTP "+r.status);
      await r.json();const ms=performance.now()-start;
      const vals=window.__raiderPings||(window.__raiderPings=[]);vals.push(ms);if(vals.length>10)vals.shift();
      const avg=vals.reduce((a,b)=>a+b,0)/vals.length;
      const jitter=vals.length>1?vals.slice(1).reduce((a,b,i)=>a+Math.abs(b-vals[i]),0)/(vals.length-1):0;
      $("livePing").textContent=ms.toFixed(1)+" ms";$("liveJitter").textContent=jitter.toFixed(1)+" ms";
      $("qualityScore").textContent=scoreFor(avg,jitter)??"—";
      $("qualityLabel").textContent=avg<60&&jitter<10?"Stable connection":avg<120?"Fair connection":"High latency detected";
      $("lastPing").textContent=npt(new Date());
      if(Math.round(ms/10)!==Math.round((window.__raiderPreviousPing||ms)/10)){}
      window.__raiderPreviousPing=ms;
    }catch(e){$("livePing").textContent="Failed";$("qualityScore").textContent="—";$("qualityLabel").textContent="Raider server unreachable";}
  }
  async function sendMinuteReport(){
    if(!running || !navigator.onLine)return;
    const pings=window.__raiderPings||[];
    const avg=pings.length?pings.reduce((a,b)=>a+b,0)/pings.length:null;
    const jitter=pings.length>1?pings.slice(1).reduce((a,b,i)=>a+Math.abs(b-pings[i]),0)/(pings.length-1):null;
    const conn=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
    const latest=samples[0]||null;
    const payload={
      type:"diagnostics",
      online:navigator.onLine,
      latency_avg_ms:avg===null?null:Number(avg.toFixed(1)),
      latency_last_ms:pings.length?Number(pings[pings.length-1].toFixed(1)):null,
      jitter_ms:jitter===null?null:Number(jitter.toFixed(1)),
      quality_score:scoreFor(avg,jitter??0),
      connection_type:conn?.effectiveType||"Not exposed",
      downlink_mbps:Number.isFinite(conn?.downlink)?conn.downlink:null,
      browser_rtt_ms:Number.isFinite(conn?.rtt)?conn.rtt:null,
      data_saver:conn?.saveData===true,
      event_count:samples.length,
      latest_event:latest?latest.type+" — "+latest.detail:"No events yet",
      device:/iPhone|iPad|iPod/i.test(navigator.userAgent)?"iPhone / iOS":/Android/i.test(navigator.userAgent)?"Android":"Desktop / other"
    };
    try{
      const r=await fetch("/api/report",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const d=await r.json();
      if(!r.ok||!d.telegram_sent)throw Error(d.error||"Telegram delivery failed");
      log("1-minute Telegram report sent","Diagnostics summary delivered");
    }catch(e){log("1-minute Telegram report failed",e.message);}
  }
  function start(){
    if(running)return;
    running=true;$("monitorToggle").textContent="Pause monitoring";
    sample();timer=setInterval(sample,5000);
    reportTimer=setInterval(sendMinuteReport,60000);
  }
  function stop(){
    running=false;clearInterval(timer);clearInterval(reportTimer);timer=null;reportTimer=null;
    $("monitorToggle").textContent="Resume monitoring";
  }
  $("monitorToggle").addEventListener("click",()=>running?stop():start());
  addEventListener("online",()=>{connectionInfo();log("Internet reconnected","Browser reports online");if(running)sample();});
  addEventListener("offline",()=>{connectionInfo();log("Internet disconnected","Browser reports offline");});
  const c=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
  c?.addEventListener?.("change",()=>{connectionInfo();log("Connection changed",c.effectiveType||"Connection details updated");});
  $("exportEvents").addEventListener("click",()=>{
    const rows=[["Time NPT","Event","Details"],...samples.map(x=>[npt(x.time),x.type,x.detail])];
    const csv=rows.map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
    const blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download="raider-network-events.csv";a.click();URL.revokeObjectURL(url);
  });
  $("clearEvents").addEventListener("click",()=>{if(confirm("Clear this device's network event history?")){samples=[];localStorage.removeItem(KEY);render();}});
  connectionInfo();render();log("Raider opened","Diagnostics session started");start();
})();