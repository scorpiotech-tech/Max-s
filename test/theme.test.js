// Day/night engine (public/shared/theme.js): modes, palette, toggle, cache. Runs the real file against a tiny fake browser.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const SRC=fs.readFileSync(path.join(__dirname,'../public/shared/theme.js'),'utf8');

function boot(pathname,{cache,saved,systemLight=false}={}){
  const store={}; if(cache)store.maxs_theme_cfg=JSON.stringify(cache); if(saved)store.maxs_theme=saved;
  const attrs={}, styles=[], listeners={}, events=[];
  const el=()=>({style:{},setAttribute(){},getAttribute(){return null},appendChild(){},addEventListener(){},click(){},remove(){}});
  const doc={
    documentElement:{setAttribute:(k,v)=>{attrs[k]=v},removeAttribute:k=>{delete attrs[k]},style:{}},
    head:{appendChild:n=>{styles.push(n)}}, body:null,
    createElement:()=>({style:{},setAttribute(){},appendChild(){},addEventListener(){},click(){}}),
    addEventListener:(t,f)=>{(listeners[t]=listeners[t]||[]).push(f)},
    dispatchEvent:e=>{events.push(e.type||e.detail);return true},
    querySelector:()=>null,getElementById:()=>null
  };
  const win={};
  const ctx={window:win,document:doc,location:{pathname},navigator:{},CustomEvent:function(t,o){this.type=t;this.detail=o&&o.detail},
    localStorage:{getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},
    matchMedia:()=>({matches:systemLight,addEventListener(){}}),
    fetch:()=>Promise.reject(new Error('offline')),setTimeout,console};
  win.window=win; Object.assign(win,ctx); ctx.window=win;
  vm.createContext(ctx); vm.runInContext(SRC,ctx);
  return {win:ctx.window.MaxsTheme||win.MaxsTheme,attrs,styles,store,events};
}

const PAGES=['/','/menu','/track','/complaints','/staff','/call-center','/admin','/internal'];
test('defaults: ONE site-wide mode = customer chooses; starts dark everywhere',()=>{
  for(const p of PAGES){const t=boot(p);assert.equal(t.win.mode(),'user',p);assert.equal(t.win.theme(),'dark',p);assert.equal(t.attrs['data-theme'],undefined,p);}
});
test('the customer\'s saved choice is shared by every page',()=>{
  for(const p of PAGES){const t=boot(p,{saved:'light'});assert.equal(t.win.theme(),'light',p);assert.equal(t.attrs['data-theme'],'light',p);}
});
test('fixed light / fixed dark come from the single admin setting and apply to all pages',()=>{
  for(const p of PAGES){
    assert.equal(boot(p,{cache:{modes:{menu:'light'}}}).win.theme(),'light','light '+p);
    assert.equal(boot(p,{cache:{modes:{menu:'dark'}},saved:'light'}).win.theme(),'dark','dark ignores the customer choice '+p);
  }
  assert.equal(boot('/staff',{cache:{modes:{menu:'light'}}}).attrs['data-theme'],'light');
});
test('old per-page values are ignored (only the site-wide value counts)',()=>{
  const cache={modes:{staff:'light',track:'light',menu:'dark'}};
  for(const p of PAGES) assert.equal(boot(p,{cache}).win.theme(),'dark',p);
  const noMaster={modes:{staff:'light',track:'dark'}};              // no site-wide value saved -> default 'user'
  assert.equal(boot('/staff',{cache:noMaster}).win.mode(),'user');
  assert.equal(boot('/staff',{cache:noMaster}).win.theme(),'dark');
});
test('follow the device (site-wide)',()=>{
  const cache={modes:{menu:'system'}};
  for(const p of ['/','/complaints','/staff']){
    assert.equal(boot(p,{cache,systemLight:true}).win.theme(),'light',p);
    assert.equal(boot(p,{cache,systemLight:false}).win.theme(),'dark',p);
  }
});
test('customer picks: remembered choice is used and toggle flips + persists + fires event',()=>{
  const cache={modes:{menu:'user'}};
  const t=boot('/menu',{cache,saved:'light'});assert.equal(t.win.theme(),'light');
  t.win.toggle();assert.equal(t.win.theme(),'dark');assert.equal(t.store.maxs_theme,'dark');assert.equal(t.attrs['data-theme'],undefined);
  t.win.toggle();assert.equal(t.win.theme(),'light');assert.equal(t.store.maxs_theme,'light');assert.equal(t.attrs['data-theme'],'light');
  assert.ok(t.events.includes('maxs-theme'));
});
test('bad values are ignored; palette is always the built-in defaults',()=>{
  const t=boot('/staff',{cache:{modes:{menu:'purple'},palette:{bg:'red',card:'#12',text:'nope',accent:'#abc'}}});
  assert.equal(t.win.mode(),'user','an invalid mode falls back to the default (customer chooses)');
  assert.equal(t.win.theme(),'dark');
  const css=t.styles.map(s=>s.textContent).join('');
  assert.match(css,/--lt-bg:#eef1f7/);assert.match(css,/--lt-card:#ffffff/);assert.match(css,/--lt-text:#161926/);assert.match(css,/--lt-accent:#c47f00/,'the palette is fixed now: stored values are ignored');
});
test('light palette is fixed to the built-in colours (the Admin palette card is gone; stored values are ignored)',()=>{
  const t=boot('/staff',{cache:{modes:{menu:'light'},palette:{bg:'#f0e6d2',card:'#fffaf0',text:'#2a2118',accent:'#a04000'}}});
  const css=t.styles.map(s=>s.textContent).join('');
  assert.match(css,/--bg:#eef1f7 !important/);assert.match(css,/--panel:#ffffff !important/);assert.match(css,/--text:#161926 !important/);assert.match(css,/--gold:#c47f00 !important/);
  assert.doesNotMatch(css,/#f0e6d2|#a04000/);
});
test('update() re-applies live and caches',()=>{
  const t=boot('/track',{cache:{modes:{menu:'dark'}}});assert.equal(t.win.theme(),'dark');
  t.win.update({modes:{menu:'light'}});assert.equal(t.win.theme(),'light');
  assert.equal(JSON.parse(t.store.maxs_theme_cfg).modes.menu,'light');
  t.win.update({modes:{menu:'dark'}});assert.equal(t.win.theme(),'dark');
});
