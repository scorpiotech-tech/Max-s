// Order confirmation speed: the customer must see progress at once, a double tap must not send twice, and the server must not make him wait for the staff push.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('menu: sending screen shows at once and a second tap while sending does nothing',()=>{
  const j=read('public/menu/js/06-order.js');
  assert.ok(/async function placeOrder\(\)\{\s*if\(window\._placing\) return;/.test(j));
  assert.ok(/window\._placing=true; sendingShow\(\);/.test(j));
  assert.ok(/finally\{ window\._placing=false; sendingHide\(\); \}/.test(j));
  assert.ok(/#orderSending/.test(read('public/menu/menu.css')));
});

test('menu: refresh before sending is rare (60s) and capped at 0.8s',()=>{
  const j=read('public/menu/js/06-order.js');
  assert.ok(/_liveLast\|\|0\)>60000\) await Promise\.race\(\[pollMenuLive\(true\),new Promise\(r=>setTimeout\(r,800\)\)\]\)/.test(j));
});

test('server: staff push does not delay the answer (waitUntil), still awaited where waitUntil does not exist',()=>{
  const j=read('api/orders.js');
  assert.ok(/if\(!_afterResponse\(_notifyP\)\) await _notifyP;/.test(j));
  assert.ok(!/\n  await _notifyP;\n/.test(j));
  assert.ok(/Symbol\.for\('@vercel\/request-context'\)/.test(j));
});

test('server: independent lookups start together and the in-flight lock is always released',()=>{
  const j=read('api/orders.js');
  for(const k of ['cust:','branch:','busy:','area:','pay:','owner:']) assert.ok(j.includes('    '+k),k);
  assert.ok(/const _priceP=_safe\(priceItems\(items,branchId(,\{requireChoice:true\})?\)\)/.test(j));
  assert.ok(/finally\{ if\(_inflightKey\) _INFLIGHT\.delete\(_inflightKey\); \}/.test(j));
  const create=j.slice(j.indexOf("action!=='create'"));
  assert.equal((create.match(/customers\?select=[^`]*&phone=eq\./g)||[]).length,1);   // the customer is fetched once in create, not 4 times
});
