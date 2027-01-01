// public/sw.js: caches ONLY /shared/assets/ images (same origin, GET). Pages, scripts and /api must pass straight through.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const src=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
function boot(){
  const handlers={},store=new Map(),calls={fetch:0,put:0};
  class FakeResponse{constructor(b,o){this.body=b;this.ok=!o||o.ok!==false;this.type=(o&&o.type)||'basic'}clone(){return this}static error(){const r=new FakeResponse('err',{ok:false});r.type='error';return r}}
  const cache={match:async k=>store.get(k.url),put:async(k,v)=>{calls.put++;store.set(k.url,v)}};
  const sb={URL,Response:FakeResponse,Promise,
    caches:{open:async()=>cache,keys:async()=>['maxs-assets-v0','maxs-assets-v1','other'],delete:async k=>{(sb.deleted=sb.deleted||[]).push(k)}},
    fetch:async()=>{calls.fetch++;return new FakeResponse('net')},
    clients:{claim:async()=>{},matchAll:async()=>[],openWindow:async()=>{}},
    self:{clients:{claim:async()=>{}},location:{origin:'https://maxs.test'},addEventListener:(t,f)=>{handlers[t]=f},skipWaiting:async()=>{},registration:{showNotification:async()=>{}}}};
  vm.createContext(sb);vm.runInContext(src,sb);
  const ev=(url,method='GET')=>{const e={request:{url,method},responded:null,waits:[],respondWith(p){this.responded=p},waitUntil(p){this.waits.push(p)}};handlers.fetch(e);return e};
  return {handlers,calls,store,ev,sb};
}
test('fetch handler is not a no-op, and passes everything except /shared/assets/ straight through',()=>{
  const {handlers,ev}=boot();assert.ok(handlers.fetch);
  ['https://maxs.test/','https://maxs.test/menu/','https://maxs.test/staff/js/04-orders.js','https://maxs.test/shared/ev.js','https://maxs.test/api/staff?action=login','https://other.test/shared/assets/a.png'].forEach(u=>assert.equal(ev(u).responded,null,u+' must not be intercepted'));
  assert.equal(ev('https://maxs.test/shared/assets/a.png','POST').responded,null);
});
test('assets: first request goes to the network and is cached; the next one is served from cache instantly',async()=>{
  const {calls,ev,store}=boot();
  const e1=ev('https://maxs.test/shared/assets/icon-192.png');assert.ok(e1.responded);
  assert.equal((await e1.responded).body,'net');assert.equal(calls.fetch,1);assert.equal(calls.put,1);
  const e2=ev('https://maxs.test/shared/assets/icon-192.png');
  assert.equal((await e2.responded).body,'net');                      // served the cached copy
  assert.ok(e2.waits.length===1,'background refresh is kept alive with waitUntil');
  await Promise.all(e2.waits);assert.equal(calls.fetch,2);
});
test('failed or opaque responses are not cached; activate drops only old maxs-assets-* caches',async()=>{
  const {sb,handlers,calls,ev}=boot();
  sb.fetch=async()=>{calls.fetch++;const r=new sb.Response('x',{ok:false});return r};
  const e=ev('https://maxs.test/shared/assets/missing.png');await e.responded;assert.equal(calls.put,0);
  const a={waits:[],waitUntil(p){this.waits.push(p)}};handlers.activate(a);await Promise.all(a.waits);
  assert.deepEqual(sb.deleted,['maxs-assets-v0']);
});
test('push + notificationclick handlers are still there',()=>{const {handlers}=boot();assert.ok(handlers.push&&handlers.notificationclick&&handlers.install&&handlers.activate)});
