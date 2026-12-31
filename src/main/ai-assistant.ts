import {app,safeStorage,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {AiAssistant} from '../core/ai-assistant.ts';
import type {AiConfigurationInput} from '../core/ai-assistant.ts';

export function desktopAiAssistant(){
  const file=path.join(app.getPath('userData'),'ai-settings-v1.json');
  async function read(){
    try{
      const value=JSON.parse(await fs.readFile(file,'utf8'));
      return {...value,apiKey:value.sealed?safeStorage.decryptString(Buffer.from(value.sealed,'base64')):value.apiKey||''};
    }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return {endpoint:'',model:'',apiKey:''};throw Error('AI 设置读取失败，请重新保存配置');}
  }
  let connection:Promise<Electron.Session>|undefined;
  function connectionSession(){
    return connection??=(async()=>{
      const value=session.fromPartition('ai-assistant');
      if(process.env.PIPIMAO_CLOUD_DESKTOP==='1'&&process.env.PIPIMAO_CLOUD_PROXY)
        await value.setProxy({mode:'fixed_servers',proxyRules:process.env.PIPIMAO_CLOUD_PROXY,proxyBypassRules:'<-loopback>'});
      return value;
    })();
  }
  return new AiAssistant({
    async load(){const value=await read();return {endpoint:value.endpoint,model:value.model,hasKey:!!value.apiKey};},
    async save(value:AiConfigurationInput){
      const old=await read(),apiKey=value.apiKey===undefined?old.apiKey:value.apiKey;
      const secret=apiKey&&safeStorage.isEncryptionAvailable()?{sealed:safeStorage.encryptString(apiKey).toString('base64')}:{apiKey};
      await fs.writeFile(file+'.next',JSON.stringify({endpoint:value.endpoint,model:value.model,...secret}),{mode:0o600});
      await fs.rename(file+'.next',file);
    },
    async send(endpoint,body,signal){
      const value=await read();
      if(value.endpoint!==endpoint)throw Error("AI 配置已变化，请重新分析");
      let response:Response;
      try{response=await (await connectionSession()).fetch(endpoint,{credentials:'omit',method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+value.apiKey},body});}
      catch{throw Error('AI 接口连接失败，请检查地址和网络');}
      const reader=response.body?.getReader();if(!reader)return {status:response.status,text:''};
      const parts:Uint8Array[]=[],limit=1024*1024;let size=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('AI 响应超过1MiB');parts.push(value);}}
      finally{await reader.cancel().catch(()=>{});}
      return {status:response.status,text:Buffer.concat(parts).toString('utf8')};
    }
  });
}
