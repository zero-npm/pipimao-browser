import {timingSafeEqual} from 'node:crypto';
export const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function json(response,status,value){response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});response.end(JSON.stringify(value));}
export async function body(request,max=1024*1024){let n=0;const chunks=[];for await(const chunk of request){n+=chunk.length;if(n>max)throw Error('请求过大');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}
export const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function until(fn,ms=30000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(error){last=error;}await sleep(100);}throw Error('启动等待超时'+(last?': '+last.message:''));}
