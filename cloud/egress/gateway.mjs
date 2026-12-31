// Per-user network edge: fixed worker ingress plus a restricted public-web egress proxy.
// This edge joins the outside bridge; the browser worker stays on an internal-only bridge.
import './proxy.mjs';
import http from 'node:http';
import net from 'node:net';
const worker=process.env.PIPIMAO_WORKER;
if(!/^worker-[a-z0-9-]+$/.test(worker||''))throw Error('Missing fixed worker hostname');
const gateway=http.createServer((request,response)=>{
  const upstream=http.request({host:worker,port:3000,path:request.url,method:request.method,headers:request.headers,timeout:40000},remote=>{
    response.writeHead(remote.statusCode||502,remote.headers);remote.pipe(response);
  });
  upstream.on('timeout',()=>upstream.destroy());
  upstream.on('error',()=>{if(!response.headersSent)response.writeHead(502,{'Content-Type':'application/json'});response.end('{"error":"环境尚未就绪"}');});
  request.on('aborted',()=>upstream.destroy());response.on('close',()=>upstream.destroy());request.pipe(upstream);
});
gateway.requestTimeout=45000;gateway.headersTimeout=10000;gateway.maxConnections=128;
gateway.on('upgrade',(request,socket,head)=>{
  if(request.url!=='/api/stream'){socket.end('HTTP/1.1 404 Not Found\r\n\r\n');return;}
  const upstream=net.connect({host:worker,port:3000});
  upstream.once('connect',()=>{
    let headers=`GET /api/stream HTTP/1.1\r\n`;
    for(let i=0;i<request.rawHeaders.length;i+=2)headers+=request.rawHeaders[i]+': '+request.rawHeaders[i+1]+'\r\n';
    upstream.write(headers+'\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);
  });
  upstream.setTimeout(60000,()=>upstream.destroy());socket.setTimeout(60000,()=>socket.destroy());
  upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());
  socket.on('close',()=>upstream.destroy());upstream.on('close',()=>socket.destroy());
});
gateway.on('clientError',(_error,socket)=>socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
gateway.listen(3000,'0.0.0.0',()=>console.log('Fixed worker ingress ready'));
