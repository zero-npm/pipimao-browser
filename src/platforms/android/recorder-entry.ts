import { installRecorder } from '../../core/browser/recorder.ts';
import { isolatedActions } from '../../core/browser/isolated-actions.ts';
Object.defineProperty(globalThis,'pipimaoIsolatedActions',{value:isolatedActions});
declare const PipimaoDom: { postMessage(value: string): void; onmessage: (event: {data: string}) => void };
const listeners=new Map<string,Function>(),pending=new Map<string,(value:unknown)=>void>();let sequence=0;
PipimaoDom.onmessage=event=>{
  const message=JSON.parse(event.data);
  if(message.invoke){pending.get(message.invoke)?.(message.value);pending.delete(message.invoke);}
  if(message.channel)listeners.get(message.channel)?.(null,message.value);
};
installRecorder({
  send:(channel,...args)=>PipimaoDom.postMessage(JSON.stringify({type:'recorder',channel,args})),
  on:(channel,callback)=>{listeners.set(channel,callback);},
  invoke:channel=>new Promise(resolve=>{const invoke=String(++sequence);pending.set(invoke,resolve);PipimaoDom.postMessage(JSON.stringify({type:'recorder',channel,invoke}));}),
});
// Native onPageStarted and document-start injection can arrive in either order.
const announceDocument = () => PipimaoDom.postMessage('ready');
announceDocument();
document.addEventListener('DOMContentLoaded', announceDocument, { once: true });
addEventListener('pageshow', () => {
  announceDocument();
  PipimaoDom.postMessage(JSON.stringify({type:'document-loaded',url:location.href}));
});
