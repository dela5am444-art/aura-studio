"use strict";

const key=new URLSearchParams(location.search).get("studio");
const channel=key&&typeof BroadcastChannel==="function"&&new BroadcastChannel("aura-presenter-"+key);
if (channel) {
  const reconnect=setTimeout(()=>{
    document.getElementById("product").textContent="No se encontró el estudio. Abrí el guion otra vez desde la sesión activa.";
  },2800);
  channel.onmessage=({data})=>{
    if(!data||typeof data!=="object"||!("counter" in data)) return;
    clearTimeout(reconnect);
    for (const id of ["product","counter","hook","script","notes","current","next","objection"]) {
      document.getElementById(id).textContent=data?.[id]??"";
    }
  };
  document.querySelector(".presenter-remote").addEventListener("click",event=>{
    const action=event.target.closest("button")?.dataset.action;
    if(action) channel.postMessage({action});
  });
  channel.postMessage("ready");
} else document.getElementById("product").textContent="Abrí el guion desde la ventana del estudio.";
