import { spawn } from 'node:child_process';
export function parseTesseractTsv(tsv: string) {
  if(tsv.length>2*1024*1024)throw Error('OCR 结果超过预算');
  const groups=new Map<string,Array<{text:string;x:number;y:number;width:number;height:number}>>();let count=0;
  for(const row of tsv.split(/\r?\n/).slice(1)){
    const cells=row.split('\t');if(cells[0]!=='5')continue;
    const [x,y,width,height]=cells.slice(6,10).map(Number),text=cells.slice(11).join('\t').trim();
    if(!text)continue;
    if(++count>10000||text.length>2000||![x,y,width,height].every(Number.isFinite)||x<0||y<0||width<=0||height<=0)throw Error('OCR 文字或坐标超过预算');
    const key=cells.slice(1,5).join(':');if(!groups.has(key))groups.set(key,[]);groups.get(key)!.push({text,x,y,width,height});
    if(groups.size>1500)throw Error('OCR 行数超过预算');
  }
  const lines=[...groups.values()].map(words=>({text:words.map(w=>w.text).join(' ').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu,''),words}));
  return {available:true,text:lines.map(line=>line.text).join('\n'),lines};
}
export function recognizeLinuxImage(file:string,timeout:number,signal:AbortSignal){
  return new Promise<ReturnType<typeof parseTesseractTsv>|{available:false;text:string;message:string}>((resolve,reject)=>{
    if(signal.aborted){reject(Error('脚本已停止'));return;}
    let text='',settled=false;
    const child=spawn('tesseract',[file,'stdout','-l','chi_sim+eng','--psm','11','tsv'],{stdio:['ignore','pipe','ignore'],env:{...process.env,OMP_THREAD_LIMIT:'1'}});
    const finish=(error?:Error,value?:any)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);child.kill();error?reject(error):resolve(value);};
    const unavailable=(message:string)=>finish(undefined,{available:false,text:'',message});
    const abort=()=>finish(Error('脚本已停止'));
    const timer=setTimeout(()=>unavailable('本机 OCR 超时，请手动核对输入'),Math.max(1,timeout));
    signal.addEventListener('abort',abort,{once:true});
    child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{text+=chunk;if(text.length>2*1024*1024)unavailable('OCR 结果超过预算');});
    child.on('error',()=>unavailable('本机 Tesseract OCR 不可用，请手动核对输入'));
    child.on('close',code=>{if(settled)return;if(code!==0){unavailable('本机 OCR 执行失败，请手动核对输入');return;}try{finish(undefined,parseTesseractTsv(text));}catch{unavailable('无法读取本机 OCR 结果');}});
    if(signal.aborted)abort();
  });
}
