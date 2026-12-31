import { isolatedActions } from '../../core/browser/isolated-actions.ts';
import { installRecorder } from '../../core/browser/recorder.ts';

declare const PipimaoCapture: {postMessage(text: string): void};
type Controller = (event: unknown, value: {command: string; token: string}) => void;
const page = globalThis as typeof globalThis & { pipimaoCompatRecord?: (command:string)=>void };
if (!page.pipimaoCompatRecord) {
  let control: Controller | undefined;
  installRecorder({
    send(channel, _token, payload) {
      if(channel==='recorder:flushed') PipimaoCapture.postMessage(JSON.stringify({flushed:true}));
      if(channel==='recorder:event') PipimaoCapture.postMessage(JSON.stringify(payload));
    },
    on(_channel, listener){control=listener;},
    invoke:async()=>null,
  });
  Object.defineProperty(page,'pipimaoCompatRecord',{value:(command:string)=>control?.(null,{command,token:'page'})});
  Object.defineProperty(page,'pipimaoIsolatedActions',{value:isolatedActions});
}
