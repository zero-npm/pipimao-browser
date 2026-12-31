import {spawn} from 'node:child_process';
import {access} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
if(process.env.PIPIMAO_TEST_MODE!=='1')throw Error('Isolated display required');
const display=':82';
const x=spawn('Xvfb',[display,'-screen','0','1000x900x24','-nolisten','tcp'],{stdio:'ignore'});
let client;
try{
  for(let attempt=0;;attempt++){
    if(x.exitCode!==null || attempt>=100)throw Error('Temporary display unavailable');
    if(await access('/tmp/.X11-unix/X82').then(()=>true,()=>false))break;
    await sleep(50);
  }
  client=spawn('/app/cloud/desktop/node_modules/electron/dist/electron',[
    '--disable-gpu','--disable-background-timer-throttling','/app/cloud/desktop/capacity-viewer-client.cjs'],
    {env:{...process.env,DISPLAY:display},stdio:'inherit'});
  process.once('SIGTERM',()=>client.kill('SIGTERM'));
  process.exitCode=await new Promise(resolve=>client.once('exit',code=>resolve(code??1)));
}finally{x.kill();}

