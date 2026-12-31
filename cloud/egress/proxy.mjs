// Public-address egress for a worker attached ONLY to its private internal Docker network.
// Resolve once, reject non-public IPv4 addresses, then connect to the checked numeric address.
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import {readFile} from 'node:fs/promises';

const blocked = [[0,8],[10,8],[100,10],[127,8],[169*2**24+254*2**16,16],
  [172*2**24+16*2**16,12],[192*2**24,24],[192*2**24+168*2**16,16],
  [192*2**24+2*2**8,24],[198*2**24+18*2**16,15],[198*2**24+51*2**16+100*2**8,24],
  [203*2**24+113*2**8,24],[224*2**24,3]];
// The first four abbreviated ranges above are expanded explicitly here.
blocked[1][0]=10*2**24; blocked[2][0]=100*2**24+64*2**16; blocked[3][0]=127*2**24;
export function publicIPv4(address) {
  if(net.isIP(address)!==4)return false;
  const value=address.split('.').reduce((n,p)=>n*256+Number(p),0);
  return !blocked.some(([base,bits])=>Math.floor(value/2**(32-bits))===Math.floor(base/2**(32-bits)));
}
export async function destination(host,port) {
  if(!Number.isInteger(port)||port<1||port>65535||!host||host.length>253||/[\s\x00-\x1f]/.test(host))throw Error('destination denied');
  const records=await dns.lookup(host,{all:true,family:4});
  if(!records.length||records.some(r=>!publicIPv4(r.address)))throw Error('destination denied');
  return records[0].address;
}
if(process.env.PIPIMAO_PROXY_TEST!=='1') {
  const proxy=http.createServer((request,response)=>{void forward(request,response).catch(()=>{
    if(!response.headersSent)response.writeHead(403);response.end('Destination unavailable');
  });});
  proxy.requestTimeout=30000;proxy.headersTimeout=10000;proxy.maxConnections=128;
  async function forward(request,response) {
    const url=new URL(request.url);
    if(url.protocol!=='http:'||url.username||url.password)throw Error('protocol denied');
    if(process.env.PIPIMAO_TEST_MODE==='1'&&url.hostname==='demo.pipimao.test'){
      if(url.pathname.startsWith('/static-capacity/')){
        const {serveTextFixture}=await import('../desktop/static-capacity-fixture.mjs');
        serveTextFixture(url,request,response);return;
      }
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
      response.end(await readFile('/app/cloud/desktop/'+(url.pathname==='/capacity'?'capacity-fixture.html':url.pathname==='/vision'?'vision-fixture.html':'fixture.html')));return;
    }
    const port=Number(url.port||80),address=await destination(url.hostname,port);
    const headers={...request.headers,host:url.host};
    for(const key of ['proxy-authorization','proxy-connection','connection','upgrade'])delete headers[key];
    const upstream=http.request({host:address,port,method:request.method,path:url.pathname+url.search,headers,timeout:20000},remote=>{
      response.writeHead(remote.statusCode||502,remote.headers);remote.pipe(response);
    });
    upstream.on('timeout',()=>upstream.destroy());
    upstream.on('error',()=>{if(!response.headersSent)response.writeHead(502);response.end('Upstream unavailable');});
    request.on('aborted',()=>upstream.destroy());response.on('close',()=>upstream.destroy());
    request.pipe(upstream);
  }
  proxy.on('connect',(request,socket,head)=>{void (async()=>{
    const target=new URL('https://'+request.url);
    if(target.username||target.password||target.pathname!=='/')throw Error('invalid tunnel');
    const port=Number(target.port||443),address=await destination(target.hostname,port);
    const upstream=net.connect({host:address,port});
    const connecting=setTimeout(()=>upstream.destroy(),15000);connecting.unref();
    upstream.once('connect',()=>{clearTimeout(connecting);socket.setTimeout(0);socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);});
    upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());
    socket.on('close',()=>upstream.destroy());upstream.on('close',()=>{clearTimeout(connecting);socket.destroy();});
  })().catch(()=>socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'));});
  proxy.on('clientError',(_error,socket)=>socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
  proxy.listen(3128,'0.0.0.0',()=>console.log('Public-web egress ready'));
}
