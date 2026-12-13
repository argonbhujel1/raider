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

  async function domainLookup(){
    const domain=$("domainInput").value.trim();if(!domain)return;
    $("domainLookup").disabled=true;$("domainResult").textContent="Looking up "+domain+"…";
    try{
      const r=await fetch("/api/domain/lookup?domain="+encodeURIComponent(domain),{cache:"no-store"}),d=await r.json();
      if(!r.ok)throw Error(d.error||"Lookup failed");
      const lines=[d.domain+" · "+d.lookup_type];
      if(d.registrar)lines.push("Registrar: "+d.registrar);
      if(d.created)lines.push("Registered: "+d.created);
      if(d.expires)lines.push("Expiry: "+d.expires);
      if(d.updated)lines.push("Updated: "+d.updated);
      if(d.nameservers?.length)lines.push("Nameservers: "+d.nameservers.join(", "));
      if(d.statuses?.length)lines.push("Status: "+d.statuses.join(", "));
      if(d.addresses?.length)lines.push("DNS IP: "+d.addresses.join(", "));
      if(d.dns_status)lines.push("DNS: "+d.dns_status);
      if(d.availability)lines.push("Availability: "+d.availability);
      if(d.registration_data)lines.push(d.registration_data);
      $("domainResult").textContent=lines.join(" · ");
      if(d.registrar_url){
        const link=document.createElement("a");link.href=d.registrar_url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open official .np registry lookup ↗";link.style.cssText="display:inline-block;margin-top:9px;color:var(--mint);font-size:11px";
        $("domainResult").append(document.createElement("br"),link);
      }
    }catch(e){$("domainResult").textContent="Lookup failed: "+e.message;}
    finally{$("domainLookup").disabled=false;}
  }
  $("domainLookup").addEventListener("click",domainLookup);
  $("domainInput").addEventListener("keydown",e=>{if(e.key==="Enter")domainLookup();});


  const oltButton=$("oltMasterCheck");
  const oltKey=()=>$("oltAccessKey").value.trim();
  async function refreshBridgeStatus(){
    const key=oltKey();
    if(!key)return;
    try{
      const r=await fetch("/api/bridge/status",{headers:{"Authorization":"Bearer "+key},cache:"no-store"});
      const d=await r.json();
      if(r.ok){
        const state=d.online?"Bridge online · "+(d.agent_id||"Windows agent"):"Bridge offline · Start the Windows agent on the ISP PC";
        $("oltMasterStatus").textContent=state;
      }
    }catch(_){}
  }
  if(oltButton)oltButton.addEventListener("click",async()=>{
    const key=oltKey();
    if(!key){$("oltMasterStatus").textContent="Enter the Raider OLT access key.";return;}
    oltButton.disabled=true;
    $("oltMasterOutput").hidden=true;
    $("oltMasterStatus").textContent="Checking local bridge availability…";
    try{
      const headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"};
      const statusResponse=await fetch("/api/bridge/status",{headers,cache:"no-store"});
      const bridge=await statusResponse.json();
      if(!statusResponse.ok)throw Error(bridge.error||"Bridge status unavailable");
      if(!bridge.online)throw Error("Bridge offline. Turn on the Windows ISP PC and run the Raider Bridge Agent.");
      $("oltMasterStatus").textContent="Bridge online · Sending read-only ONT request…";
      const r=await fetch("/api/olt/master-check",{method:"POST",headers,body:"{}"});
      const job=await r.json();
      if(!r.ok)throw Error(job.error||"Could not create OLT check");
      const deadline=Date.now()+90000;
      while(Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,2000));
        const poll=await fetch("/api/olt/master-check/"+encodeURIComponent(job.job_id),{headers,cache:"no-store"});
        const result=await poll.json();
        if(result.status==="completed"&&result.output){
          $("oltMasterOutput").textContent=result.output;
          $("oltMasterOutput").hidden=false;
          $("oltMasterStatus").textContent="OLT query completed via local bridge · "+new Date().toLocaleString();
          return;
        }
        if(result.status==="failed"||!poll.ok)throw Error(result.error||"OLT bridge job failed");
        $("oltMasterStatus").textContent="Bridge connected · OLT query "+(result.status||"running")+"…";
      }
      throw Error("OLT query timed out. Check the Windows bridge agent log.");
    }catch(e){$("oltMasterStatus").textContent=e.message;}
    finally{oltButton.disabled=false;refreshBridgeStatus();}
  });
  $("oltAccessKey").addEventListener("change",refreshBridgeStatus);
  refreshBridgeStatus();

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