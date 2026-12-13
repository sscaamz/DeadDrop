(() => {
"use strict";
const $=id=>document.getElementById(id);
const state={room:null,role:null,socket:null,pc:null,channel:null,files:[],incoming:null,busy:false,peerPresent:false,offerStarted:false,pendingCandidates:[]};
const rtcConfig={iceServers:[{urls:"stun:stun.l.google.com:19302"}]};
const chunkSize=64*1024;
function status(message,connected=false){$("status").textContent=message;$("status").classList.toggle("connected",connected)}
function error(message){$("connection-error").textContent=message;$("connection-error").hidden=false}
function clearError(){$("connection-error").hidden=true;$("connection-error").textContent=""}
function makeRoom(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("")}
function roomURL(room){const u=new URL(location.href);u.searchParams.set("room",room);return u.toString()}
function displayRoom(room){$("room-area").hidden=false;$("room-link").value=roomURL(room);$("qrcode").replaceChildren();if(window.QRCode)new QRCode($("qrcode"),{text:roomURL(room),width:86,height:86});else $("qrcode").textContent="QR unavailable"}
function signal(message){if(state.socket?.readyState===WebSocket.OPEN)state.socket.send(JSON.stringify(message))}
function connect(room,role){
clearError();state.room=room;state.role=role;$("create-room").disabled=true;$("join-room").disabled=true;displayRoom(room);status("Connecting to room…");
const protocol=location.protocol==="https:"?"wss:":"ws:";
const socket=new WebSocket(protocol+"//"+location.host+"/signal?room="+encodeURIComponent(room));state.socket=socket;
socket.addEventListener("open",()=>{status("Waiting for other device…");$("room-hint").textContent=role==="sender"?"Share the link or QR code with the other device.":"Joined. Waiting for the connection…";setupPeer().catch(e=>error("Could not initialize WebRTC: "+e.message))});
socket.addEventListener("message",async event=>{
let msg;try{msg=JSON.parse(event.data)}catch{return}
try{
if(msg.type==="error"){error(msg.message||"Room unavailable");status("Room unavailable")}
else if(msg.type==="peer-joined"){state.peerPresent=true;if(state.role==="sender")await makeOffer()}
else if(msg.type==="offer"){await state.pc.setRemoteDescription(msg.sdp);await flushCandidates();const answer=await state.pc.createAnswer();await state.pc.setLocalDescription(answer);signal({type:"answer",sdp:state.pc.localDescription})}
else if(msg.type==="answer"){await state.pc.setRemoteDescription(msg.sdp);await flushCandidates()}
else if(msg.type==="candidate"&&msg.candidate){if(state.pc.remoteDescription)await state.pc.addIceCandidate(msg.candidate);else state.pendingCandidates.push(msg.candidate)}
}catch(e){error("Connection negotiation failed: "+e.message)}
});
socket.addEventListener("close",()=>{if(!state.channel||state.channel.readyState!=="open")status("Signaling disconnected")});
socket.addEventListener("error",()=>error("Could not reach the signaling server."));
}
async function setupPeer(){
const pc=new RTCPeerConnection(rtcConfig);state.pc=pc;
pc.addEventListener("icecandidate",e=>{if(e.candidate)signal({type:"candidate",candidate:e.candidate})});
pc.addEventListener("connectionstatechange",()=>{if(pc.connectionState==="failed"){error("The devices could not connect. This network may require a TURN server.");status("Connection failed")}else if(pc.connectionState==="disconnected")status("Connection interrupted")});
if(state.role==="sender"){configureChannel(pc.createDataChannel("deaddrop-files",{ordered:true}));if(state.peerPresent)await makeOffer()}
else pc.addEventListener("datachannel",e=>configureChannel(e.channel),{once:true});
}
async function makeOffer(){if(state.offerStarted||!state.pc)return;state.offerStarted=true;const offer=await state.pc.createOffer();await state.pc.setLocalDescription(offer);signal({type:"offer",sdp:state.pc.localDescription})}
async function flushCandidates(){for(const candidate of state.pendingCandidates.splice(0))await state.pc.addIceCandidate(candidate)}
function configureChannel(channel){
state.channel=channel;channel.binaryType="arraybuffer";channel.bufferedAmountLowThreshold=1024*1024;
channel.addEventListener("open",()=>{status("Device connected",true);$("file-input").disabled=false;updateSend()});
channel.addEventListener("close",()=>{status("Device disconnected");$("file-input").disabled=true;updateSend()});
channel.addEventListener("message",receiveData);
}
function bytes(n){if(n<1024)return n+" B";const units=["KB","MB","GB","TB"];let v=n/1024,i=0;while(v>=1024&&i<units.length-1){v/=1024;i++}return v.toFixed(v>=100?0:1)+" "+units[i]}
function updateSelection(){const total=state.files.reduce((s,f)=>s+f.size,0);$("selected-files").hidden=!state.files.length;$("selected-files").textContent=state.files.length?state.files.length+" file(s) · "+bytes(total):"";updateSend()}
function updateSend(){$("send-files").disabled=!state.files.length||!state.channel||state.channel.readyState!=="open"||state.busy}
async function waitForBuffer(ch){if(ch.bufferedAmount<=4*1024*1024)return;await new Promise(resolve=>{const done=()=>{ch.removeEventListener("bufferedamountlow",done);resolve()};ch.addEventListener("bufferedamountlow",done)})}
async function sendFiles(){
if(state.busy||!state.channel||state.channel.readyState!=="open")return;state.busy=true;updateSend();
try{
for(const file of state.files.slice()){
state.channel.send(JSON.stringify({type:"file-start",name:file.name,size:file.size,mime:file.type||"application/octet-stream"}));
let sent=0;$("progress-area").hidden=false;$("progress-name").textContent="Sending "+file.name;
while(sent<file.size){await waitForBuffer(state.channel);if(state.channel.readyState!=="open")throw Error("Peer disconnected");const part=await file.slice(sent,sent+chunkSize).arrayBuffer();state.channel.send(part);sent+=part.byteLength;const pct=Math.round(sent/file.size*100);$("progress-value").textContent=pct+"%";$("progress-bar").style.width=pct+"%"}
state.channel.send(JSON.stringify({type:"file-end"}));
}
$("progress-name").textContent="Transfer sent";$("progress-value").textContent="100%";$("progress-bar").style.width="100%";state.files=[];$("file-input").value="";updateSelection();
}catch(e){error("Transfer stopped: "+e.message)}
finally{state.busy=false;updateSend()}
}
function receiveData(event){
if(typeof event.data!=="string"){if(!state.incoming)return;state.incoming.parts.push(event.data);state.incoming.received+=event.data.byteLength;const pct=state.incoming.size?Math.round(state.incoming.received/state.incoming.size*100):100;$("progress-area").hidden=false;$("progress-name").textContent="Receiving "+state.incoming.name;$("progress-value").textContent=pct+"%";$("progress-bar").style.width=pct+"%";return}
let msg;try{msg=JSON.parse(event.data)}catch{return}
if(msg.type==="file-start"){state.incoming={name:msg.name||"download",size:Number(msg.size)||0,mime:msg.mime||"application/octet-stream",received:0,parts:[]};$("progress-area").hidden=false;$("progress-name").textContent="Receiving "+state.incoming.name;$("progress-value").textContent="0%";$("progress-bar").style.width="0%"}
else if(msg.type==="file-end"&&state.incoming){const f=state.incoming;state.incoming=null;const blob=new Blob(f.parts,{type:f.mime});const url=URL.createObjectURL(blob);const row=document.createElement("div");row.className="received-file";const label=document.createElement("span");label.textContent=f.name+" · "+bytes(blob.size);const link=document.createElement("a");link.href=url;link.download=f.name;link.textContent="Download";row.append(label,link);$("received-area").hidden=false;$("received-area").prepend(row);$("progress-name").textContent="Received "+f.name;$("progress-value").textContent="100%";$("progress-bar").style.width="100%"}
}
$("create-room").addEventListener("click",()=>connect(makeRoom(),"sender"));
$("join-room").addEventListener("click",()=>{const room=new URL(location.href).searchParams.get("room");if(room&&/^[a-f0-9]{32}$/i.test(room))connect(room,"receiver")});
$("copy-link").addEventListener("click",async()=>{try{await navigator.clipboard.writeText($("room-link").value);$("copy-link").textContent="Copied";setTimeout(()=>$("copy-link").textContent="Copy",1500)}catch{$("room-link").select();document.execCommand("copy")}});
$("file-input").addEventListener("change",e=>{state.files=Array.from(e.target.files||[]);updateSelection()});
$("send-files").addEventListener("click",sendFiles);
const drop=$("dropzone");
["dragenter","dragover"].forEach(n=>drop.addEventListener(n,e=>{e.preventDefault();drop.classList.add("dragging")}));
["dragleave","drop"].forEach(n=>drop.addEventListener(n,e=>{e.preventDefault();drop.classList.remove("dragging")}));
drop.addEventListener("drop",e=>{state.files=Array.from(e.dataTransfer.files||[]);updateSelection()});
const initial=new URL(location.href).searchParams.get("room");
if(initial&&/^[a-f0-9]{32}$/i.test(initial)){$("join-room").hidden=false;$("create-room").hidden=true;$("join-room").textContent="Join shared room";$("room-link").value=roomURL(initial);status("Room link detected")}
})();
