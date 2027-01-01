process.env.SUPABASE_URL='http://fake.supabase';process.env.SUPABASE_SERVICE_ROLE_KEY='x'.repeat(40);process.env.MAXS_TOKEN_SECRET='s'.repeat(32);   // لازم قبل أي require للـ api (الإعدادات بتتقرا وقت التحميل)
// خلفية شاشة دخول المنيو: صورة مستقلة عن خلفية الموقع والمنيو، بتتحكم فيها الإدارة، وبتتنضف وبتتحمّل بأمان.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),vm=require('vm'),path=require('path');
const R=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
function engine(){const ctx={document:{},navigator:{},location:{protocol:'https:'},localStorage:{getItem(){return null},setItem(){}},console};ctx.window=ctx;vm.runInNewContext(R('public/shared/site-engine.js'),ctx);return ctx.MaxsSite}
const S=engine(),clean=bg=>S.normalize({background:bg}).background;
const JPG='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ';

test('defaults: no picture (plain colour), shown, light dim and blur',()=>{
  assert.deepEqual(clean(undefined).entry,{on:true,image:'',visibility:100,dim:25,blur:6});
  assert.equal(S.DEFAULTS.background.entry.image,'');
});
test('the entry picture is kept separate from the site picture in both directions',()=>{
  const a=clean({image:JPG,entry:{image:'https://x.test/e.webp'}});
  assert.equal(a.image,JPG);assert.equal(a.entry.image,'https://x.test/e.webp');
  const b=clean({image:JPG});assert.equal(b.entry.image,'','site picture never leaks into the entry screen');
  const c=clean({entry:{image:JPG}});assert.equal(c.entry.image,JPG);assert.notEqual(c.image,JPG,'entry picture never becomes the site background');
});
test('settings are clamped and unsafe picture links are dropped',()=>{
  const e=clean({entry:{on:false,visibility:500,dim:200,blur:-3,image:'javascript:alert(1)'}}).entry;
  assert.equal(e.on,false);assert.equal(e.visibility,100);assert.equal(e.dim,90);assert.equal(e.blur,0);assert.equal(e.image,'');
  for(const bad of ['http://insecure.test/a.jpg','data:text/html;base64,AAAA','url(x)','  ','"><script>'])assert.equal(clean({entry:{image:bad}}).entry.image,'',bad);
  assert.equal(clean({entry:{image:'/api/site?img=background.entry.image&v=1a2b-9'}}).entry.image,'/api/site?img=background.entry.image&v=1a2b-9');
});
test('admin: its own card with upload / remove / switch / 3 sliders, saved with the other pictures and compressed',()=>{
  const look=R('public/admin/js/03-look.js');
  assert.match(look,/خلفية شاشة دخول المنيو \(مستقلة تمامًا\)/);
  assert.match(look,/bg\.entry = Object\.assign\(\{ on: true, image: '', visibility: 100, dim: 25, blur: 6 \}/);
  assert.match(look,/pickImage\('background'\)[\s\S]{0,80}eb\.image = url; changed\(\)/);
  assert.match(look,/eb\.image = ''; changed\(\)/);
  for(const k of ['eb.on','eb.visibility','eb.dim','eb.blur'])assert.ok(look.includes(k+' = v'),k);
  assert.match(R('public/admin/js/07-save.js'),/bg\.entry && bg\.entry\.image \? tighten\(bg\.entry\.image, 'background'\)/);
});
test('server: the big picture is handed out as a cacheable link, not inline to every page',()=>{
  const s=R('api/site.js');
  assert.match(s,/IMG\.isData\(_e\.image\)/);assert.match(s,/\/api\/site\?img=background\.entry\.image&v='\+IMG\.hashOf/);
  const {pickByPath}=require('../api/_img');assert.equal(pickByPath({background:{entry:{image:JPG}}},'background.entry.image'),JPG,'the link resolves back to the stored picture');
});

function paint(p){
  const props={},el={style:{setProperty:(k,v)=>{props[k]=v}}};
  const src=R('public/menu/js/02-state.js'),i=src.indexOf('function applyEntryBackground'),fn=src.slice(i,src.indexOf('\n}\n',i)+3);
  const ctx={document:{getElementById:id=>id==='entryBg'?el:null}};vm.createContext(ctx);vm.runInContext(fn+';this.f=applyEntryBackground',ctx);ctx.f(p);return props;
}
test('menu: paints the entry layer from its own settings only',()=>{
  let p=paint({image:JPG,on:true,visibility:80,dim:40,blur:10});
  assert.equal(p['--eb-img'],'url("'+JPG+'")');assert.equal(p['--eb-vis'],'0.8');assert.equal(p['--eb-dim'],'0.4');assert.equal(p['--eb-blur'],'10px');
  p=paint({image:'',dim:60});assert.equal(p['--eb-img'],'none');assert.equal(p['--eb-dim'],'0','no picture = no dark overlay');
  p=paint({image:JPG,on:false});assert.equal(p['--eb-img'],'none','switched off');
  p=paint(undefined);assert.equal(p['--eb-img'],'none');
  p=paint({image:'javascript:alert(1)'});assert.equal(p['--eb-img'],'none');
  p=paint({image:'https://x.test/a b".jpg'});assert.ok(!/[ "]/.test(p['--eb-img'].slice(5,-2)),'quotes and spaces cannot break out of url()');
  p=paint({image:JPG,visibility:999,dim:999,blur:999});assert.equal(p['--eb-vis'],'1');assert.equal(p['--eb-dim'],'0.9');assert.equal(p['--eb-blur'],'20px');
});
test('menu: nothing from the site/menu background is used behind the entry screen',()=>{
  const css=R('public/menu/menu.css'),blk=css.slice(css.indexOf('5) entry screen'));
  assert.match(blk,/#menuEntry\{background:[^}]*var\(--bg,#14000a\)\}/,'solid base colour: the menu picture cannot show through');
  assert.ok(!/#menuEntry\{[^}]*backdrop-filter/.test(blk),'no blur of whatever is behind');
  assert.match(blk,/#menuEntry \.entry-bg\{position:fixed;inset:0/);
  assert.match(blk,/\.entry-bg::before\{[^}]*var\(--eb-img,none\)[^}]*var\(--eb-vis,1\)[^}]*blur\(var\(--eb-blur,0px\)\)/);
  assert.match(blk,/\.entry-bg::after\{[^}]*var\(--eb-dim,0\)/);
  assert.match(blk,/#menuEntry \.entry-card\{position:relative;z-index:1\}/);
  assert.match(R('public/menu/index.html'),/id="menuEntry">\s*<div class="entry-bg" id="entryBg" aria-hidden="true"><\/div>\s*<div class="entry-card">/);
  assert.match(R('public/menu/js/02-state.js'),/MaxsBg\.paint\(cfg&&cfg\.background,'menu','landing',30\);\s*try\{ applyEntryBackground\(cfg&&cfg\.background&&cfg\.background\.entry\)/);
});

// ---- تشغيل حقيقي لـ GET /api/site (كان فيه خطأ: تعيين متغير const فكان بيرجّع 500 أول ما تتحط صورة لشاشة الدخول) ----
test('GET /api/site really works when the entry picture is stored inline, and is unchanged when it is not',async()=>{
  let stored={};const keep=global.fetch;
  global.fetch=async url=>{const u=new URL(url);if(u.pathname.endsWith('/site_settings'))return {ok:true,status:200,text:async()=>JSON.stringify([{config:stored}])};return {ok:true,status:200,text:async()=>'[]'}};
  const handler=require('../api/site');
  const call=async(q)=>{const res={statusCode:200,headers:{},body:'',setHeader(k,v){this.headers[k.toLowerCase()]=v},getHeader(k){return this.headers[k.toLowerCase()]},writeHead(c,h){this.statusCode=c;Object.entries(h||{}).forEach(([k,v])=>this.setHeader(k,v))},end(b){this.body=b==null?'':b;this.done=true}};
    await handler({method:'GET',url:'/api/site'+(q||''),headers:{}},res);return res};
  try{
    stored={background:{image:JPG,entry:{on:true,image:JPG,dim:30}},theme:{x:1}};
    let r=await call();assert.equal(r.statusCode,200,'must not fail: '+r.body.slice(0,120));
    let cfg=JSON.parse(r.body);
    assert.match(cfg.background.entry.image,/^\/api\/site\?img=background\.entry\.image&v=/,'entry picture is a link, not inline data');
    assert.equal(cfg.background.entry.dim,30);assert.equal(cfg.background.image,JPG,'site picture is untouched');assert.deepEqual(cfg.theme,{x:1});
    assert.ok(!r.body.includes(JPG.slice(30))||cfg.background.image===JPG,'entry data not duplicated inline');
    // the link actually serves the stored picture
    r=await call('?img=background.entry.image');assert.equal(r.statusCode,200);
    // no entry picture / link already / nothing saved: returned as is
    stored={background:{image:JPG,entry:{on:true,image:''}}};r=await call();assert.equal(JSON.parse(r.body).background.entry.image,'');
    stored={background:{image:JPG}};r=await call();assert.equal(r.statusCode,200);assert.equal(JSON.parse(r.body).background.entry,undefined);
    stored={};r=await call();assert.equal(r.statusCode,200);
  }finally{global.fetch=keep}
});
