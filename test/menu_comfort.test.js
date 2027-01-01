// Customer comfort: bad network is explained, the menu shows a loading placeholder, the first-order password is one ordinary field.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('no connection: sending is refused at once with a clear message, nothing is sent',()=>{
  const j=read('public/menu/js/06-order.js');
  assert.ok(/navigator\.onLine===false\)\{ netFailShow\('offline'\); return; \}/.test(j));
  assert.ok(/function netFailShow\(mode\)/.test(j));
});

test('no answer from the server: 30s timeout, network errors show the "maybe it arrived" card instead of a raw browser error',()=>{
  const j=read('public/menu/js/06-order.js');
  assert.ok(/new AbortController\(\); setTimeout\(\(\)=>_ac\.abort\(\),30000\)/.test(j));
  assert.ok(/signal:_ac\.signal/.test(j));
  assert.ok(/e\.name==='AbortError'/.test(j) && /netFailShow\(navigator\.onLine===false\?'offline':'unsure'\)/.test(j));
  // the card offers retry + calling the branch; nothing is resent automatically
  assert.ok(/id="nfRetry"/.test(j) && /id="nfCall"/.test(j));
});

test('connection banner and loading placeholder',()=>{
  const core=read('public/menu/js/01-core.js'), html=read('public/menu/index.html'), css=read('public/menu/menu.css');
  assert.ok(/addEventListener\('offline',show\)/.test(core) && /addEventListener\('online'/.test(core));
  assert.ok(/<main id="menuSections"><div class="skel"/.test(html));
  assert.ok(/\.skel\{/.test(css) && /#netBanner/.test(css) && /prefers-reduced-motion/.test(css));
  assert.ok(/12000\)/.test(core) && /netRetry/.test(core));   // placeholder still there after 12s -> retry button
});

test('first-order password: one field with show/hide, no "type it again"',()=>{
  const j=read('public/menu/js/06-order.js');
  assert.ok(!/vNewPass2/.test(j));
  assert.ok(/function togglePass\(id,btn\)/.test(j) && /togglePass\(\\'vNewPass1\\',this\)/.test(j));
});
