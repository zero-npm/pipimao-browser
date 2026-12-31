import {checkTemplatePng} from '../../src/shared/template-png.mjs';
import RFB from '@novnc/novnc';
import {setupAuth} from './auth-ui.js';
import {contacts,copyContact} from '../../src/shared/contact.mjs';
const screen=document.getElementById('screen'),status=document.getElementById('status'),inputs=document.getElementById('inputs');
let rfb,stopped=false,inputNodes=[],inputQueue=Promise.resolve(),pendingText=null,polling=false,reconnectTimer;
function fit(){if(rfb)rfb.scaleViewport=screen.clientWidth<420||screen.clientHeight<820;}
async function request(route,data){const response=await fetch('/api/'+route,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});const value=await response.json();if(!response.ok)throw Error(value.error||'连接失败');return value;}
const enqueue=fn=>{pendingText=null;const connection=rfb;inputQueue=inputQueue.then(()=>{if(connection&&connection===rfb)return fn();}).catch(error=>{console.warn(error.message);});return inputQueue;};
function key(symbol){rfb?.sendKey(symbol);}
// noVNC 1.7 snaps nearby taps to the previous target for a whole second.
// Preserve its gesture recognition, button mapping and viewport conversion.
class TouchViewer extends RFB {
  _handleTapEvent(event, mask) {
    this._gestureLastTapTime = null;
    this.sendTap(() => super._handleTapEvent(event, mask));
  }
}
function openViewer(url) {
  const channel = new WebSocket(url);
  const send = channel.send.bind(channel);
  let packets = null;
  channel.send = data => {
    if (packets) packets.push(data.slice());
    else send(data);
  };
  const viewer = new TouchViewer(screen, channel);
  viewer.sendTap = action => {
    packets = [];
    try { action(); }
    finally {
      const parts = packets;
      packets = null;
      // RFB is a byte stream. Move, press and release reach the remote desktop
      // together, in their original order, without waiting for the next frame.
      const bytes = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
      let offset = 0;
      for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
      if (bytes.length) send(bytes);
    }
  };
  return viewer;
}
function geometry(rect,canvas){const bounds=canvas.getBoundingClientRect();return{left:bounds.x+rect.x/420*bounds.width,top:bounds.y+rect.y/820*bounds.height,width:rect.width/420*bounds.width,height:rect.height/820*bounds.height};}
function editable(rect){
  if(rect.copy && Object.hasOwn(contacts,rect.copy)){
    const node=document.createElement('button');node.className='ime';node.setAttribute('aria-label','复制'+contacts[rect.copy].label);
    node.onclick=async()=>{if(await copyContact(rect.copy)){
      const note=document.createElement('div');note.className='copy-notice';note.setAttribute('role','status');note.textContent='已复制';
      document.body.append(note);setTimeout(()=>note.remove(),1200);
    }node.blur();};
    inputs.append(node);return{node,rect};
  }
  if(rect.scriptPicker){
    const node=document.createElement('input');node.type='file';node.multiple=true;node.accept='.zds,.json,.txt,.zdjs,.js,.zip';node.className='ime';node.setAttribute('aria-label','导入参考脚本及依赖文件');
    node.onchange=async()=>{const selected=Array.from(node.files||[]);node.value='';if(!selected.length)return;try{
      if(selected.length>32||selected.reduce((n,f)=>n+f.size,0)>4*1024*1024)throw Error('最多32个文件，合计4 MiB');const files=[];
      for(const file of selected){const bytes=new Uint8Array(await file.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));files.push({name:file.name,base64:btoa(raw)});}
      await request('scripts',{picker:rect.scriptPicker,files});
    }catch(error){window.alert(error.message);}};
    inputs.append(node);return{node,rect};
  }
  if(rect.picker){
    const node=document.createElement('input');node.type='file';node.accept='image/png';node.className='ime';node.setAttribute('aria-label','导入 PNG 模板');
    node.onchange=async()=>{
      const file=node.files[0];node.value='';if(!file)return;
      try{
        if(file.size>524288)throw Error('模板文件超过 512 KiB');
        const bytes=new Uint8Array(await file.arrayBuffer());
        checkTemplatePng(bytes);
        let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
        await request('template',{picker:rect.picker,png:btoa(raw)});
      }catch(error){window.alert(error.message);}
    };
    inputs.append(node);return{node,rect};
  }
  const node=document.createElement('textarea');node.className='ime';node.setAttribute('aria-label','远程文字输入');node.setAttribute('autocomplete','off');node.setAttribute('autocapitalize','off');node.spellcheck=false;
  let target=null,requested=false,followKeyboard=false;
  const select=(x,y)=>{
    requested=true;
    enqueue(async()=>{followKeyboard=false;target=null;target=(await request('focus',{x,y})).target;});
  };
  node.addEventListener('focus',()=>{if(!requested)select(rect.x+rect.width/2,rect.y+rect.height/2);});
  node.addEventListener('pointerdown',event=>{
    event.stopPropagation();const bounds=screen.querySelector('canvas').getBoundingClientRect();
    const x=Math.max(0,Math.min(420,(event.clientX-bounds.x)/bounds.width*420)),y=Math.max(0,Math.min(820,(event.clientY-bounds.y)/bounds.height*820));
    select(x,y);
  });
  const commit=()=>{
    const text=node.value;if(!text)return;node.value='';
    // While focus or a previous edit is in flight, join consecutive commits for this field.
    // Key, paste and focus events go through enqueue and end the batch.
    if(pendingText?.node===node && pendingText.text.length+text.length<=5000){pendingText.text+=text;return;}
    const batch={node,text};
    enqueue(async()=>{
      if(pendingText===batch)pendingText=null;
      if(!target && !followKeyboard)throw Error('请重新选择输入框');
      await request('text',followKeyboard?{text:batch.text}:{text:batch.text,target});
    });
    pendingText=batch;
  };
  node.addEventListener('input',event=>{if(!event.isComposing)commit();});node.addEventListener('compositionend',commit);
  node.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    const symbols={Enter:0xff0d,Backspace:0xff08,Tab:0xff09,Escape:0xff1b,ArrowLeft:0xff51,ArrowUp:0xff52,ArrowRight:0xff53,ArrowDown:0xff54,Delete:0xffff};
    if(symbols[event.key]){event.preventDefault();enqueue(()=>{
      if(event.key==='Tab' || event.key==='Enter' || event.key==='Escape')followKeyboard=true;
      key(symbols[event.key]);
    });}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();enqueue(()=>{rfb?.sendKey(0xffe3,null,true);key(0x61);rfb?.sendKey(0xffe3,null,false);});}
  });
  inputs.append(node);return{node,rect};
}
async function poll(){
  if(polling||document.hidden||!rfb)return;polling=true;
  try{
    const connection=rfb,meta=await request('meta');const canvas=screen.querySelector('canvas');if(!canvas||rfb!==connection)return;
    // Reuse a still-visible editor during IME. Remove obsolete hit targets even
    // if the previous input is focused (navigation can replace it with a link).
    {
      const previous=inputNodes;
      inputNodes=(meta.inputs||[]).map((rect,index)=>{
        const existing=previous[index];
        if(existing && ['x','y','width','height','picker','scriptPicker','copy'].every(k=>existing.rect[k]===rect[k]))return existing;
        const picker=(rect.picker && previous.find(item=>item.rect.picker===rect.picker)) || (rect.scriptPicker && previous.find(item=>item.rect.scriptPicker===rect.scriptPicker));
        if(picker){picker.rect=rect;return picker;}
        return editable(rect);
      });
      previous.filter(item=>!inputNodes.includes(item)).forEach(item=>item.node.remove());
    }
    for(const item of inputNodes){const r=geometry(item.rect,canvas);Object.assign(item.node.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});}
  }catch{}finally{polling=false;}
}
function connect(){
  if(document.hidden)return;
  status.hidden=false;status.textContent='正在连接应用…';rfb?.disconnect();
  rfb=openViewer(location.origin.replace(/^http/,'ws')+'/rfb');rfb.scaleViewport=true;rfb.resizeSession=false;rfb.background='#faf9f6';rfb.clipViewport=false;rfb.qualityLevel=6;
  const mine=rfb;
  rfb.addEventListener('connect',()=>{if(mine===rfb){fit();status.hidden=true;void poll();}});
  rfb.addEventListener('disconnect',()=>{if(mine!==rfb||stopped||document.hidden)return;inputNodes.forEach(item=>item.node.remove());inputNodes=[];status.hidden=false;status.textContent='连接已断开，正在重新连接…';reconnectTimer=setTimeout(()=>void reconnect(),2000);});
  rfb.addEventListener('securityfailure',()=>{status.hidden=false;status.textContent='应用连接验证失败，请刷新重试';});
}
screen.addEventListener('paste',event=>{const text=event.clipboardData?.getData('text/plain');if(text){event.preventDefault();enqueue(()=>request('text',{text}));}});
window.addEventListener('beforeunload',()=>{stopped=true;rfb?.disconnect();});
window.addEventListener('resize',()=>{fit();void poll();});
setInterval(()=>void poll(),500);
function leave(){clearTimeout(reconnectTimer);document.body.classList.add('auth-open');const old=rfb;rfb=null;old?.disconnect();inputNodes.forEach(item=>item.node.remove());inputNodes=[];}
const auth=setupAuth({enter:()=>{leave();document.body.classList.remove('auth-open');connect();},leave});
async function reconnect(){
  if(stopped||document.hidden||!document.querySelector('#auth').hidden)return;
  try{await auth.refresh({reconnect:true});}catch{reconnectTimer=setTimeout(()=>void reconnect(),2000);}
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){clearTimeout(reconnectTimer);const old=rfb;rfb=null;old?.disconnect();inputNodes.forEach(item=>item.node.remove());inputNodes=[];}
  else if(document.querySelector('#auth').hidden&&!stopped)void reconnect();
});
await auth.refresh();
