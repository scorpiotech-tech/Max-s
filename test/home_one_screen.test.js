const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const rd=f=>fs.readFileSync(path.join(__dirname,'..','public',f),'utf8');
const home=rd('index.html'), engine=rd('shared/site-engine.js'), adminPages=rd('admin/js/04-pages.js');

test('home: title + tagline are an admin switch, hidden by default',()=>{
  assert.match(home,/class="hero-copy" data-ui-show="tagline"/);
  assert.match(engine,/show: \{ tagline: false,/);
  assert.match(adminPages,/\['tagline',/);
});
test('home: installed app goes to the menu only while the menu session is open',()=>{
  const head=home.slice(0,home.indexOf('</head>'))+rd('shared/home-1.js');   // the early redirect script is an external file now (no inline scripts)
  assert.match(head,/display-mode: standalone/);
  assert.match(head,/sessionStorage\.getItem\('maxs_gate_ok'\)/);
  assert.match(head,/location\.replace\('\/menu\/'\)/);
  assert.match(head,/\(home\|preview\)=1/);                 // ?home=1 always opens the home page
  assert.ok(!/maxs_home_seen/.test(home),'old "first time only" flag must be gone');
  assert.match(rd('menu/js/05-entry.js'),/const GATE_TTL_MS = 3\*60\*60\*1000/);   // same 3h the redirect uses
});
test('home: links back to the home page carry ?home=1, installed app starts at /',()=>{
  assert.match(rd('menu/js/01-core.js'),/location\.href='\/\?home=1'/);
  assert.match(rd('404.html'),/href="\/\?home=1"/);
  assert.equal(JSON.parse(rd('manifest.json')).start_url,'/');
});
test('home: one screen, sliders never crop or stretch the pictures',()=>{
  const css=home.slice(home.indexOf('id="maxs-landing-v3"'));
  assert.match(css,/height:100vh;height:100dvh/);
  assert.match(css,/\.sl \.c-slide img\{[^}]*object-fit:contain/);
  assert.ok(!/\.sl \.c-slide img\{[^}]*object-fit:cover/.test(css));
  assert.ok(!/class="c-arrow/.test(home),'slider arrows were removed');
});
