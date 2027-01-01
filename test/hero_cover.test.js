// صورة غلاف المنيو: ارتفاعها 200px (كانت 150px) والباقي مربوط بيها ومتحركش.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const css=fs.readFileSync(path.join(__dirname,'..','public/menu/menu.css'),'utf8');
test('cover is 200px tall, still full-width with the rounded bottom edge',()=>{
  const m=css.match(/\.hero-cover\{([^}]*)\}/);assert.ok(m);
  assert.match(m[1],/position:relative;height:200px;/);
  assert.match(m[1],/border-radius:0 0 22px 22px/);assert.match(m[1],/background-size:cover/);
  assert.ok(!/\.hero-cover\{[^}]*height:150px/.test(css),'old height is gone');
});
test('the logo and the discount strip stay attached to the cover bottom (they move with it)',()=>{
  assert.match(css,/\.hero-logo\{position:absolute;left:16px;bottom:-44px;/);
  assert.match(css,/\.hero-cover \.disc-banner\.disc-on-cover\{position:absolute;z-index:2;bottom:10px;/);
});
