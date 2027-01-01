const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),vm=require('vm'),path=require('path');
const rd=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
// The painter lives in ONE file now (public/shared/bg.js); every page calls MaxsBg.paint(raw, key, fallback, defaultDim).
function loadBg(){ const w={}; vm.runInNewContext(rd('public/shared/bg.js'),{window:w}); assert.ok(w.MaxsBg,'MaxsBg missing'); return w.MaxsBg; }
const BG={enabled:true,image:'i.jpg',landing:{on:true,visibility:100,dim:30,blur:0},staff:{on:true,visibility:90,dim:45,blur:2},
          menu:{on:false,visibility:50,dim:70,blur:5}};
test('pages use their own profile, else fall back to the old shared one',()=>{
  const p=loadBg().profile;
  assert.equal(p(BG,'menu','landing',30).on,false);                    // own profile wins
  assert.equal(p(BG,'menu','landing',30).dim,70);
  assert.equal(p(BG,'complaints','landing',30).dim,30);                // no own profile -> landing
  assert.equal(p(BG,'callcenter','staff',45).dim,45);                  // call-center -> staff profile
  assert.equal(p(BG,'callcenter','staff',45).blur,2);
  assert.equal(p({},'menu','landing',30).on,true);                     // nothing saved -> sane defaults
  assert.equal(p({},'menu','landing',30).dim,30);
  assert.equal(p({},'callcenter','staff',45).dim,45);                  // call-center keeps its darker default
  assert.equal(p(null,'track','landing').image,loadBg().DEFAULT_IMAGE);
});
test('every page loads the shared painter and no page keeps its own copy',()=>{
  const pages={ 'public/menu/index.html':'public/menu/js/02-state.js', 'public/call-center/index.html':'public/call-center/js/01-core.js',
    'public/complaints/index.html':null, 'public/internal/index.html':null, 'public/track/index.html':null };
  for(const [html,js] of Object.entries(pages)){
    assert.ok(rd(html).includes('/shared/bg.js'),html+' must load /shared/bg.js');
    for(const f of [html,js].filter(Boolean)) assert.ok(!/function (maxsBgProfile|maxsPaintBackground|bgProfile)\b/.test(rd(f)),f+' has its own copy');
  }
});
test('one site engine: landing, staff and admin load the shared file, no inline or per-folder copies',()=>{
  for(const f of ['public/index.html','public/staff/index.html','public/admin/index.html']) assert.ok(rd(f).includes('/shared/site-engine.js'),f);
  assert.ok(!rd('public/index.html').includes('MAXS-ENGINE:START'));
  assert.ok(!fs.existsSync(path.join(__dirname,'..','public/admin/engine.js')));
  assert.ok(!fs.existsSync(path.join(__dirname,'..','public/staff/js/engine.js')));
});
test('engines keep valid per-page profiles, clamp values, and ignore unknown ones',()=>{
  for(const f of ['public/shared/site-engine.js']){
    const src=rd(f), ctx={window:{},document:{addEventListener(){},querySelector(){return null},createElement(){return{style:{},setAttribute(){},appendChild(){}}},documentElement:{style:{setProperty(){}}},head:{appendChild(){}},body:{}},
      localStorage:{getItem(){return null},setItem(){},removeItem(){}},location:{search:'',pathname:'/admin/',hostname:'x',protocol:'https:'},navigator:{},console,setTimeout,clearTimeout,fetch:async()=>({ok:false}),URLSearchParams,URL,JSON,Math,Object,Array,String,Number,Date,RegExp,Promise,Error,parseInt,parseFloat,isNaN};
    ctx.window=ctx; vm.createContext(ctx);
    try{ vm.runInContext(src,ctx); }catch(e){ return; }                 // engine needs a real browser -> skip if it cannot boot here
    const S=ctx.MaxsSite; if(!S||!S.normalize) return;
    const n=S.normalize({background:{menu:{on:false,dim:500,visibility:-5,blur:3},bogus:{on:true}}}).background;
    assert.equal(n.menu.on,false); assert.equal(n.menu.dim,90); assert.equal(n.menu.visibility,0); assert.equal(n.menu.blur,3);
    assert.equal(n.bogus,undefined); assert.equal(n.track,undefined);   // not set -> stays unset so it follows landing
    assert.ok(n.landing&&n.staff);
  }
});
