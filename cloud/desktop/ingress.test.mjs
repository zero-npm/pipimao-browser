import test from 'node:test';
import assert from 'node:assert/strict';
import {IngressPolicy} from './ingress.mjs';
const key='k'.repeat(64),origin=new URL('https://browser.example.invalid');
const request=(headers={})=>({headers:{host:origin.host,origin:origin.origin,...headers},socket:{remoteAddress:'172.18.0.1'}});
test('public ingress requires TLS, a private proxy key and a canonical origin',()=>{
  assert.throws(()=>new IngressPolicy(new URL('http://browser.example.invalid'),key));
  assert.throws(()=>new IngressPolicy(origin));
  for(const url of ['https://user:pass@browser.example.invalid','https://browser.example.invalid/path','https://browser.example.invalid/?x=1'])assert.throws(()=>new IngressPolicy(new URL(url),key));
  assert.equal(new IngressPolicy(new URL('http://127.0.0.1:18080')).public,false);
});
test('untrusted direct requests and origins cannot impersonate the TLS gateway',()=>{
  const ingress=new IngressPolicy(origin,key);
  assert.equal(ingress.allowed(request()),false);
  assert.equal(ingress.allowed(request({'x-pipimao-proxy':key})),true);
  assert.equal(ingress.allowed(request({'x-pipimao-proxy':key,origin:'https://wrong.example'})),false);
  assert.equal(ingress.allowed(request({'x-pipimao-proxy':key,host:'wrong.example'})),false);
});
test('rate limits use a validated IP only from the authenticated reverse proxy',()=>{
  const ingress=new IngressPolicy(origin,key);
  assert.equal(ingress.clientIp(request({'x-forwarded-for':'198.51.100.5'})),'172.18.0.1');
  assert.equal(ingress.clientIp(request({'x-pipimao-proxy':key,'x-forwarded-for':'198.51.100.5'})),'198.51.100.5');
  assert.equal(ingress.clientIp(request({'x-pipimao-proxy':key,'x-forwarded-for':'198.51.100.5, 1.2.3.4'})),'172.18.0.1');
  const local=new IngressPolicy(new URL('http://127.0.0.1:18080'));
  assert.equal(local.clientIp(request({'x-forwarded-for':'198.51.100.5'})),'172.18.0.1');
});
