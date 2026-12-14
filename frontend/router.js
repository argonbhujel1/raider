(() => {
  const $ = id => document.getElementById(id);
  const bridge = "http://127.0.0.1:8765";
  const gateway = () => $("routerGateway").value.trim();
  const result = (title, message, ok=false) => {
    $("deviceScanResult").innerHTML = "";
    const dot=document.createElement("span");dot.className="result-dot";dot.style.background=ok?"#16a36a":"#d69b35";
    const box=document.createElement("div"),b=document.createElement("b"),p=document.createElement("p");
    b.textContent=title;p.textContent=message;box.append(b,p);$("deviceScanResult").append(dot,box);
  };
  $("routerGateway").addEventListener("input",()=>{$("routerGatewayLabel").textContent=gateway()||"—";});
  $("bridgeCheckBtn").addEventListener("click",async()=>{
    const btn=$("bridgeCheckBtn");btn.disabled=true;btn.textContent="Checking…";
    $("bridgeState").textContent="CHECKING LOCAL BRIDGE";
    try{
      const r=await fetch(bridge+"/health",{cache:"no-store"});
      if(!r.ok)throw Error("Bridge returned HTTP "+r.status);
      const d=await r.json();if(!d.ok)throw Error("Bridge did not respond correctly");
      $("bridgeState").textContent="BRIDGE CONNECTED";
      $("routerProbeBtn").disabled=false;
      result("Windows bridge connected","Raider can now ask the local bridge to check "+gateway()+". No router login has been attempted.",true);
    }catch(e){
      $("bridgeState").textContent="BRIDGE NOT CONNECTED";$("routerProbeBtn").disabled=true;
      result("Cannot reach Windows bridge","Start local_bridge.py on the Windows PC, keep its terminal open, then retry. Details: "+e.message);
    }finally{btn.disabled=false;btn.textContent="Check Windows Bridge ↗";}
  });
  $("routerProbeBtn").addEventListener("click",async()=>{
    const btn=$("routerProbeBtn");btn.disabled=true;btn.textContent="Probing…";
    $("routerGatewayLabel").textContent=gateway();
    try{
      const r=await fetch(bridge+"/router/probe?gateway="+encodeURIComponent(gateway()),{cache:"no-store"});
      const d=await r.json();
      if(!r.ok||!d.ok)throw Error(d.error||"Probe failed");
      $("routerReachability").textContent=d.reachable?"Reachable":"No response";
      $("routerWebTitle").textContent=d.title||"—";
      $("routerHttpStatus").textContent=d.http_status||"—";
      if(d.reachable){
        const details=[d.login_page_detected?"Login form appears present":"Login form not identified",d.server?"Server: "+d.server:"",d.authentication_header?"HTTP authentication challenge detected":""].filter(Boolean).join(" · ");
        result("Router web interface responded","Gateway "+d.gateway+" returned HTTP "+d.http_status+". "+details+". This is a read-only reachability check; supported login/device APIs still need firmware-specific validation.",true);
      }else{
        result("Router did not respond",d.error||"Check that this PC is connected to the router and that the gateway address is correct.");
      }
    }catch(e){
      $("routerReachability").textContent="Probe failed";result("Router probe failed",e.message+" · Confirm the gateway and keep the bridge running.");
    }finally{btn.disabled=false;btn.textContent="Probe router";}
  });
})();
