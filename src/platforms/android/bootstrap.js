const timers=new Map();let timerSequence=0;
function arm(timer,delay){
  PipimaoNative.postMessage(JSON.stringify({method:'timer.schedule',data:{timer,delay}}));
}
globalThis.pipimaoAndroidTimer=id=>{
  const timer=timers.get(id);if(!timer)return;
  if(!timer.repeat)timers.delete(id);
  try{timer.fn(...timer.args);}
  finally{if(timer.repeat && timers.has(id))arm(id,timer.delay);}
};
const schedule=(repeat,fn,delay,args)=>{
  if(typeof fn!=='function')throw Error('只允许函数计时器');
  const id=String(++timerSequence),ms=Math.max(1,Number(delay)||1);
  timers.set(id,{fn,args,repeat,delay:ms});arm(id,ms);return id;
};
globalThis.setTimeout=(fn,delay,...args)=>schedule(false,fn,delay,args);
globalThis.setInterval=(fn,delay,...args)=>schedule(true,fn,delay,args);
globalThis.clearTimeout=globalThis.clearInterval=id=>{
  if(timers.delete(String(id)))PipimaoNative.postMessage(JSON.stringify({method:'timer.cancel',data:{timer:String(id)}}));
};
