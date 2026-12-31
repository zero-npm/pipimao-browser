import {isIP} from 'node:net';
import {equal} from './http-utils.mjs';

export class IngressPolicy {
  constructor(origin,proxyKey='') {
    this.origin=origin;this.proxyKey=proxyKey;
    this.public=!(origin.protocol==='http:'&&['127.0.0.1','localhost'].includes(origin.hostname));
    if(origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('Origin must contain only scheme and host');
    if(this.public&&(origin.protocol!=='https:'||proxyKey.length<32))throw Error('Public origin requires HTTPS and a private reverse-proxy key');
  }
  allowed(request) {
    return request.headers.host===this.origin.host&&(!request.headers.origin||request.headers.origin===this.origin.origin)&&(!this.public||equal(request.headers['x-pipimao-proxy'],this.proxyKey));
  }
  clientIp(request) {
    const value=request.headers['x-forwarded-for'];
    return this.public&&this.allowed(request)&&typeof value==='string'&&isIP(value)?value:request.socket.remoteAddress;
  }
}
