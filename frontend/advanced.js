(() => {
  const $=id=>document.getElementById(id);
  const KEY="raider_analytics_v1", DAILY="raider_daily_summary_npt_v1";
  let history=[];
  try{history=JSON.parse(localStorage.getItem(KEY)||"[]");if(!Array.isArray(history))history=[];}catch(_){history=[];}
  let total=0,failed=0,latencies=[],active=true;
  const nptDate=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kathmandu",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const stamp=()=>new Date().toISOString();
  const save=()=>{history=history.slice(-1000);localStorage.setItem(KEY,JSON.stringify(history));render();};
  function render(){
    $("historyCount").textContent=history.length;
    if(!history.length){$("analyticsBars").textContent="Waiting for probe history…";$("packetLoss").textContent="—";$("uptimePercent").textContent="—";return;}
    const ok=history.filter(x=>x.ok).length,loss=100*(history.length-ok)/history.length;
    $("packetLoss").textContent=loss.toFixed(1)+"%";
    $("uptimePercent").textContent=(100-loss).toFixed(1)+"%";
    $("uptimeSummary").textContent=ok+" successful probes / "+history.length+" total probes in this browser session.";
    const recent=history.slice(-24);$("analyticsBars").replaceChildren();
    recent.forEach(x=>{const b=document.createElement("i");b.title=new Date(x.t).toLocaleTimeString()+" · "+(x.ok?x.ms+" ms":"failed");b.style.height=x.ok?Math.max(8,Math.min(100,100-x.ms/8))+"%":"5%";b.dataset.status=x.ok?"ok":"fail";$("analyticsBars").append(b);});
  }
  async function probe(){
    total++;
    try{
      const start=performance.now(),r=await fetch("/api/ping?analytics="+Date.now(),{cache:"no-store"});
      if(!r.ok)throw Error("HTTP "+r.status);
      await r.json();const ms=Number((performance.now()-start).toFixed(1));latencies.push(ms);
      history.push({t:stamp(),ok:true,ms});
    }catch(e){failed++;history.push({t:stamp(),ok:false,ms:null});}
    save();
  }
  async function dns(){
    const host=$("dnsHost").value.trim();if(!host)return;
    $("dnsCheck").disabled=true;$("dnsResult").textContent="Resolving "+host+"…";
    try{const r=await fetch("/api/dns/check?host="+encodeURIComponent(host),{cache:"no-store"}),d=await r.json();
      if(!r.ok)throw Error(d.error||"DNS lookup failed");
      $("dnsResult").textContent="Resolved in "+d.response_ms+" ms · "+d.addresses.join(", ");
    }catch(e){$("dnsResult").textContent="DNS lookup failed: "+e.message;}
    finally{$("dnsCheck").disabled=false;}
  }
  $("dnsCheck").addEventListener("click",dns);
  $("refreshIp").addEventListener("click",()=>{if(typeof window.refreshNetworkInfo==="function")window.refreshNetworkInfo();else location.reload();});
  $("exportAnalytics").addEventListener("click",()=>{
    const rows=[["Timestamp UTC","Status","Latency ms"],...history.map(x=>[x.t,x.ok?"success":"failed",x.ms??""])];
    const csv=rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(",")).join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv"})),a=document.createElement("a");a.href=url;a.download="raider-analytics.csv";a.click();URL.revokeObjectURL(url);
  });
  addEventListener("online",()=>{active=true;probe();});
  addEventListener("offline",()=>{active=false;history.push({t:stamp(),ok:false,ms:null});save();});
  async function dailySummary(){
    if(!navigator.onLine||!active)return;
    const day=nptDate();if(localStorage.getItem(DAILY)===day)return;
    const ok=history.filter(x=>x.ok).length,loss=history.length?((history.length-ok)/history.length*100):null;
    try{
      const r=await fetch("/api/report",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"daily_summary",date_npt:day,probes:history.length,successful:ok,packet_loss_pct:loss===null?null:Number(loss.toFixed(2)),avg_latency_ms:latencies.length?Number((latencies.reduce((a,b)=>a+b,0)/latencies.length).toFixed(1)):null,device:/iPhone|iPad|iPod/i.test(navigator.userAgent)?"iOS":/Android/i.test(navigator.userAgent)?"Android":"Desktop"})});
      const d=await r.json();if(!r.ok||!d.telegram_sent)throw Error(d.error||"Telegram failed");
      localStorage.setItem(DAILY,day);
    }catch(e){$("uptimeSummary").textContent="Daily Telegram summary pending: "+e.message;}
  }
  render();probe();setInterval(()=>{if(active&&navigator.onLine)probe();},10000);
  setInterval(dailySummary,60000);dailySummary();
})();