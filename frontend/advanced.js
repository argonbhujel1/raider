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

  // IPv4 subnet calculator (client-side; no external service required)
  const ipToInt = value => {
    const parts=value.split(".");
    if(parts.length!==4 || parts.some(p=>!/^\\d{1,3}$/.test(p) || Number(p)>255)) return null;
    return parts.reduce((n,p)=>((n*256)+Number(p))>>>0,0)>>>0;
  };
  const intToIp = n => [n>>>24,(n>>>16)&255,(n>>>8)&255,n&255].join(".");
  function calculateSubnet(){
    const raw=$("subnetInput").value.trim(),m=raw.match(/^([^/]+)\\/(\\d{1,2})$/);
    if(!m){$("subnetResult").textContent="Use IPv4/CIDR format, for example 192.168.1.10/24.";return;}
    const ip=ipToInt(m[1]),prefix=Number(m[2]);
    if(ip===null || prefix<0 || prefix>32){$("subnetResult").textContent="Invalid IPv4 address or CIDR prefix (0–32).";return;}
    const mask=prefix===0?0:(0xffffffff << (32-prefix))>>>0;
    const network=(ip&mask)>>>0,broadcast=(network|(~mask))>>>0;
    const total=Math.pow(2,32-prefix),usable=prefix>=31?total:Math.max(0,total-2);
    const first=prefix>=31?network:network+1,last=prefix>=31?broadcast:broadcast-1;
    const lines=[
      "Network: "+intToIp(network)+"/"+prefix,
      "Subnet mask: "+intToIp(mask),
      "Broadcast: "+intToIp(broadcast),
      "Usable hosts: "+usable.toLocaleString(),
      "Host range: "+(usable?intToIp(first)+" – "+intToIp(last):"No usable host addresses"),
      "Total addresses: "+total.toLocaleString()
    ];
    $("subnetResult").textContent=lines.join(" · ");
  }
  $("subnetCalc").addEventListener("click",calculateSubnet);
  $("subnetInput").addEventListener("keydown",e=>{if(e.key==="Enter")calculateSubnet();});
  function inspectIp(){
    const value=$("ipInspectInput").value.trim();
    let family="",scope="Public / globally routable (provisional)",detail="";
    const v4=ipToInt(value);
    if(v4!==null){
      family="IPv4";
      const a=v4>>>24,b=(v4>>>16)&255;
      if(a===10 || (a===172&&b>=16&&b<=31) || (a===192&&b===168)) scope="Private RFC1918";
      else if(a===127) scope="Loopback";
      else if(a===169&&b===254) scope="Link-local";
      else if(a===100&&b>=64&&b<=127) scope="Shared / CGNAT";
      else if(a===0 || a>=224) scope="Special-use / multicast";
      detail="First octet: "+a;
    } else {
      const valid6=/^(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}$/i.test(value) || value==="::" || value==="::1" || (value.includes("::") && value.split(":").every(x=>!x || /^[0-9a-f]{1,4}$/i.test(x)));
      if(!valid6){$("ipInspectResult").textContent="Invalid IP address. Check IPv4 octets or IPv6 notation.";return;}
      family="IPv6";
      const lower=value.toLowerCase();
      if(lower==="::1")scope="Loopback";
      else if(lower==="::")scope="Unspecified";
      else if(lower.startsWith("fe8")||lower.startsWith("fe9")||lower.startsWith("fea")||lower.startsWith("feb"))scope="Link-local";
      else if(lower.startsWith("fc")||lower.startsWith("fd"))scope="Unique-local (private)";
      else if(lower.startsWith("ff"))scope="Multicast";
      detail="IPv6 address notation";
    }
    $("ipInspectResult").textContent=family+" · "+scope+" · "+detail;
  }
  $("ipInspect").addEventListener("click",inspectIp);
  $("ipInspectInput").addEventListener("keydown",e=>{if(e.key==="Enter")inspectIp();});
\n  render();probe();setInterval(()=>{if(active&&navigator.onLine)probe();},10000);
  setInterval(dailySummary,60000);dailySummary();
})();