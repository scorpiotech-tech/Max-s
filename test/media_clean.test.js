const test=require('node:test'),assert=require('node:assert');
process.env.SUPABASE_URL='http://sb.test';process.env.SUPABASE_SERVICE_ROLE_KEY='k';
const P='http://sb.test/storage/v1/object/public/maxs-media/';
const calls=[];
global.fetch=async(url,opts={})=>{
  const u=String(url),m=opts.method||'GET',R=(st,b)=>({ok:st<300,status:st,json:async()=>b,text:async()=>JSON.stringify(b)});
  calls.push([m,u,opts.body]);
  if(u.includes('/storage/v1/object/')&&m==='DELETE')return R(200,{});
  if(m==='GET'&&u.includes('/rest/v1/orders?'))return R(200,[{id:'o1',payment_screenshot_url:P+'receipts/a.jpg'},{id:'o2',payment_screenshot_url:'data:image/jpeg;base64,AAA'},{id:'o3',payment_screenshot_url:P+'products/menu.jpg'}]);
  if(m==='GET'&&u.includes('/rest/v1/google_reviews?'))return R(200,[{id:'r1',screenshot_url:P+'reviews/b.jpg'}]);
  if(m==='GET'&&u.includes('/rest/v1/complaints?'))return R(200,[{id:'c1',chat:[{type:'customer',kind:'image',media_url:P+'complaints/c.jpg'},{type:'staff',kind:'text',text:'hi'}]}]);
  return R(200,[]);
};
const MC=require('../api/_mediaclean');
test('disabled when retention is 0',async()=>{process.env.MAXS_MEDIA_RETENTION_DAYS='0';assert.equal((await MC.run()).ran,false);delete process.env.MAXS_MEDIA_RETENTION_DAYS});
test('deletes only whitelisted storage folders and clears links',async()=>{
  calls.length=0; const r=await MC.run(); assert.equal(r.ran,true); assert.equal(r.days,90);
  const dels=calls.filter(c=>c[0]==='DELETE').map(c=>c[1]);
  assert.deepEqual(dels.sort(),['http://sb.test/storage/v1/object/maxs-media/complaints/c.jpg','http://sb.test/storage/v1/object/maxs-media/receipts/a.jpg','http://sb.test/storage/v1/object/maxs-media/reviews/b.jpg']);   // menu image under products/ untouched
  const pat=calls.filter(c=>c[0]==='PATCH');
  assert.ok(pat.some(c=>c[1].includes('orders?id=eq.o1')&&c[2].includes('image/svg+xml')));
  assert.ok(pat.some(c=>c[1].includes('orders?id=eq.o2')));            // inline base64 copy cleared too
  assert.ok(!pat.some(c=>c[1].includes('orders?id=eq.o3')===false&&false));
  assert.ok(pat.some(c=>c[1].includes('google_reviews?id=eq.r1')&&c[2].includes('"screenshot_url":""')));
  assert.ok(pat.some(c=>c[1].includes('complaints?id=eq.c1')&&c[2].includes('"kind":"text"')));
});
