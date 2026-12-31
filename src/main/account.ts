import {spawnSync} from 'node:child_process';
import {app,safeStorage} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {PreferenceAccount,portablePreferences} from '../core/account/preferences.ts';
import type {Settings} from '../shared/types.ts';
import type {AccountPort} from '../core/account/preferences.ts';

export function desktopAccount(managed:boolean, settings:()=>Settings, persist:()=>void,books:NonNullable<AccountPort['books']>,windowIdentityChanged:()=>void,beforeWindowLogout:()=>Promise<void>,afterWindowLogout:()=>void) {
  const publicOrigin='https://browser.example.invalid';
  const origin=managed?'http://portal:3000':(!app.isPackaged && process.env.PIPIMAO_ACCOUNT_TEST_ORIGIN) || publicOrigin;
  if(!managed && origin!==publicOrigin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('账号服务地址无效');
  const file=path.join(app.getPath('userData'), 'account-'+new URL(origin).port+'-v1.json');
  return new PreferenceAccount({deviceOnly:!managed,
    managed,books,windowIdentityChanged,beforeWindowLogout,afterWindowLogout,
    synchronousWindows(payload,token){
      if(!managed)throw Error('本机窗口无需联网授权');
      const url=origin+'/internal/account/windows';
      const program="let text='';process.stdin.setEncoding('utf8');process.stdin.on('data',s=>text+=s);process.stdin.on('end',async()=>{try{const [url,token,body]=JSON.parse(text);const r=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});process.stdout.write(JSON.stringify(await r.json()));}catch{process.exitCode=1;}})";
      const child=spawnSync(process.execPath,['-e',program],{input:JSON.stringify([url,managed?process.env.PIPIMAO_TOKEN:token,payload]),encoding:'utf8',timeout:3000,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
      if(child.status!==0)throw Error('弹窗未获得联网授权，请重试');
      const value=JSON.parse(child.stdout);if(value.error)throw Error(value.error);return value;
    },
    current:()=>portablePreferences(settings()),
    apply:async value=>{Object.assign(settings(),value);persist();},
    async request(action,input,token){
      if(!managed && !['login','logout','register','promotions'].includes(action))throw Error('本机数据仅在此设备读写');
      const endpoint=(managed?'/internal/account/':'/api/device/')+action;
      const credential=managed?process.env.PIPIMAO_TOKEN:token;
      const response=await fetch(origin+endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
        headers:{'Content-Type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{})},
        body:JSON.stringify(input)});
      return {status:response.status,value:await response.json()};
    },
    async load(){
      let text;
      try{text=await fs.readFile(file,'utf8');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
      const saved=JSON.parse(text);
      if(saved.sealed){saved.token=safeStorage.decryptString(Buffer.from(saved.sealed,'base64'));delete saved.sealed;}
      return saved;
    },
    async save(value){
      if(!value){await fs.rm(file,{force:true});return;}
      const {token,...rest}=value;
      const saved=token?{...rest,sealed:safeStorage.encryptString(token).toString('base64')}:rest;
      await fs.writeFile(file+'.next',JSON.stringify(saved),{mode:0o600});
      await fs.rename(file+'.next',file);
    },
  });
}
