const test=require('node:test'),assert=require('node:assert');
process.env.SUPABASE_URL='http://sb.test';process.env.SUPABASE_SERVICE_ROLE_KEY='k';process.env.MAXS_TOKEN_SECRET='x'.repeat(32);
const calls=[];
global.fetch=async(url,opts={})=>{
  const u=String(url),m=opts.method||'GET',R=(st,b)=>({ok:st<300,status:st,json:async()=>b,text:async()=>JSON.stringify(b)});
  calls.push([m,u,opts.body]);
  if(u.includes('/storage/v1/object/sign/maxs-private')&&m==='POST'){const b=JSON.parse(opts.body);return R(200,b.paths.map(p=>({path:p,signedURL:'/object/sign/maxs-private/'+p+'?token=t'})));}
  return R(200,{});
};
const L=require('../api/_lib');
const P='http://sb.test/storage/v1/object/public/maxs-media/';
function fakeRes(){const r={headers:{},setHeader(k,v){this.headers[k]=v},end(b){this.body=b;this.done&&this.done()}};r.finished=new Promise(ok=>r.done=ok);return r;}

test('private upload stores in maxs-private and returns only the path',async()=>{
  calls.length=0;
  const ref=await L.privateUpload('receipts/1-abc.jpg',Buffer.from('x'),'image/jpeg');
  assert.equal(ref,'receipts/1-abc.jpg');
  assert.ok(calls.some(c=>c[1].endsWith('/object/maxs-private/receipts/1-abc.jpg')));
  assert.ok(!calls.some(c=>c[1].includes('maxs-media')));
});
test('private upload refuses non-private folders',async()=>{
  await assert.rejects(()=>L.privateUpload('products/a.jpg',Buffer.from('x'),'image/jpeg'));
});
test('storageUpload can never put a receipt in the public bucket',async()=>{
  calls.length=0; const r=await L.storageUpload('receipts/2-b.jpg',Buffer.from('x'),'image/jpeg');
  assert.equal(r,'receipts/2-b.jpg'); assert.ok(!calls.some(c=>c[1].includes('/object/maxs-media/')));
});
test('menu pictures still go to the public bucket',async()=>{
  const r=await L.storageUpload('products/a.jpg',Buffer.from('x'),'image/jpeg');
  assert.equal(r,P+'products/a.jpg');
});
test('mediaRef: accepts paths + old public links, honours folder limit, rejects the rest',()=>{
  assert.equal(L.mediaRef('receipts/a.jpg'),'receipts/a.jpg');
  assert.equal(L.mediaRef(P+'reviews/b.jpg'),'reviews/b.jpg');
  assert.equal(L.mediaRef('complaints/c.jpg',['complaints']),'complaints/c.jpg');
  assert.equal(L.mediaRef('receipts/a.jpg',['complaints']),null);          // customer cannot point a complaint at someone's receipt
  assert.equal(L.mediaRef(P+'products/menu.jpg'),null);
  assert.equal(L.mediaRef('../receipts/a.jpg'),null);
  assert.equal(L.mediaRef('https://evil.test/receipts/a.jpg'),null);
});
test('json() swaps paths for 24h signed links and leaves other data alone',async()=>{
  calls.length=0; const res=fakeRes();
  L.json(res,200,{data:[{id:1,payment_screenshot_url:'receipts/9-z.jpg',name:'x'},{id:2,chat:[{kind:'image',media_url:P+'complaints/q.jpg'}]},{logo:P+'products/menu.jpg'}]});
  await res.finished; const out=JSON.parse(res.body);
  assert.ok(out.data[0].payment_screenshot_url.startsWith('http://sb.test/storage/v1/object/sign/maxs-private/receipts/9-z.jpg?token='));
  assert.ok(out.data[1].chat[0].media_url.includes('/sign/maxs-private/complaints/q.jpg'));
  assert.equal(out.data[2].logo,P+'products/menu.jpg');
  const sign=calls.find(c=>c[1].includes('/object/sign/')); assert.equal(JSON.parse(sign[2]).expiresIn,86400); assert.equal(JSON.parse(sign[2]).paths.length,2);
});
test('json() without private paths stays synchronous and makes no storage call',()=>{
  calls.length=0; const res=fakeRes(); L.json(res,200,{data:[{id:1,name:'a'}]});
  assert.ok(res.body); assert.equal(calls.length,0);
});
test('same path reuses the cached link (stable image URL while polling)',async()=>{
  const a=fakeRes(); L.json(a,200,{u:'receipts/cache-1.jpg'}); await a.finished;
  calls.length=0; const b=fakeRes(); L.json(b,200,{u:'receipts/cache-1.jpg'}); await (b.body?Promise.resolve():b.finished);
  assert.equal(JSON.parse(a.body).u,JSON.parse(b.body).u); assert.equal(calls.length,0);
});
test('if signing fails, the path is blanked instead of leaking or crashing',async()=>{
  const old=global.fetch; global.fetch=async()=>({ok:false,status:500,json:async()=>({}),text:async()=>''});
  const res=fakeRes(); L.json(res,200,{u:'receipts/fail-1.jpg'}); await res.finished; global.fetch=old;
  assert.equal(JSON.parse(res.body).u,'');
});
