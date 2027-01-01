process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {slimImages,pickByPath,sendDataUrl,hashOf}=require('../api/_img');
const PNG='data:image/png;base64,iVBORw0KGgo=';
const JPG='data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const payload=()=>({logo:PNG,menu:{items:[{id:'a b',name:'x',image:JPG},{id:'c',image:'https://cdn/x.jpg'}],categories:[]},offers:[{id:7,url:PNG}],ui:{hero:{img:JPG}}});

test('slimImages replaces only data-URLs, keeps normal URLs and everything else',()=>{
  const out=slimImages(payload());
  assert.match(out.logo,/^\/api\/landing\?img=logo&v=/);
  assert.match(out.menu.items[0].image,/^\/api\/landing\?img=menu\.items%5Ba%2520b%5D\.image&v=/);
  assert.equal(out.menu.items[1].image,'https://cdn/x.jpg');
  assert.equal(out.menu.items[0].name,'x');
  const big=payload(); big.menu.items[0].image='data:image/jpeg;base64,'+'A'.repeat(200000); assert.ok(JSON.stringify(slimImages(big)).length<2000);
  assert.equal(out.ui.hero.img.startsWith('/api/landing?img=ui.hero.img'),true);
});
test('pickByPath finds the exact picture again (by id, not by position) even if the order changes',()=>{
  const out=slimImages(payload());
  const q=u=>decodeURIComponent(new URL(u,'http://l').searchParams.get('img'));
  const p=payload(); p.menu.items.reverse();                 // order changed after the URL was cached
  assert.equal(pickByPath(p,q(out.menu.items[0].image)),JPG);
  assert.equal(pickByPath(p,q(out.logo)),PNG);
  assert.equal(pickByPath(p,q(out.offers[0].url)),PNG);
  assert.equal(pickByPath(p,q(out.ui.hero.img)),JPG);
  assert.equal(pickByPath(p,'menu.items[nope].image'),'');
});
test('hash changes when the picture changes',()=>{ assert.notEqual(hashOf(PNG),hashOf(JPG)); assert.equal(hashOf(PNG),hashOf(PNG)); });
test('sendDataUrl returns binary with long-cache headers',()=>{
  const h={};const res={setHeader:(k,v)=>h[k]=v,end:b=>{res.body=b}};
  sendDataUrl(res,PNG);
  assert.equal(res.statusCode,200); assert.equal(h['Content-Type'],'image/png'); assert.match(h['Cache-Control'],/immutable/); assert.ok(Buffer.isBuffer(res.body)&&res.body.length>0);
  const r2={setHeader(){},end(){}}; sendDataUrl(r2,'nonsense'); assert.equal(r2.statusCode,404);
});
