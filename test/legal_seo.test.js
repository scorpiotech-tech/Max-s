// SEO basics: staff page not indexable, robots.txt / sitemap.xml, hidden h1 on the menu
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const landing=require('../api/landing');
const get=(url,host)=>new Promise(resolve=>{ const h={}; const res={statusCode:200,setHeader(k,v){h[k]=v},end(b){resolve({status:this.statusCode,headers:h,body:String(b||'')})}}; landing({method:'GET',url,headers:{host}},res); });
test('internal pages are not indexable: admin, call-center, internal and staff all carry noindex',()=>{
  for(const f of ['admin','call-center','internal','staff'])assert.match(read(`public/${f}/index.html`),/<meta name="robots" content="noindex,nofollow">/,f);
});
test('menu has a hidden h1 and the class that hides it',()=>{
  assert.match(read('public/menu/index.html'),/<h1 class="sr-only">/); assert.match(read('public/menu/menu.css'),/\.sr-only\{/);
});
test('robots.txt blocks the private areas and names the sitemap of the host used; sitemap lists only the public pages with that host',async()=>{
  let r=await get('/api/landing?seo=robots','shop.example.com'); assert.equal(r.status,200); assert.match(r.headers['Content-Type'],/text\/plain/);
  for(const p of ['/admin','/staff','/call-center','/internal','/track','/api/'])assert.ok(r.body.includes('Disallow: '+p),p);
  assert.ok(r.body.includes('Sitemap: https://shop.example.com/sitemap.xml'));
  r=await get('/api/landing?seo=sitemap','shop.example.com'); assert.match(r.headers['Content-Type'],/xml/);
  for(const p of ['/','/menu/','/complaints/'])assert.ok(r.body.includes('<loc>https://shop.example.com'+p+'</loc>'),p);
  for(const p of ['/admin','/staff','/track'])assert.ok(!r.body.includes('shop.example.com'+p),'private page not listed: '+p);
  r=await get('/api/landing?seo=sitemap','evil.com/<script>'); assert.ok(!r.body.includes('<script>'),'a strange host is never echoed back');
});
test('robots.txt and sitemap.xml are routed to the landing function (no extra serverless function)',()=>{
  const v=JSON.parse(read('vercel.json'));
  assert.ok(v.rewrites.some(r=>r.source==='/robots.txt'&&r.destination==='/api/landing?seo=robots'));
  assert.ok(v.rewrites.some(r=>r.source==='/sitemap.xml'&&r.destination==='/api/landing?seo=sitemap'));
});
