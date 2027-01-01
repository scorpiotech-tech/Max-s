// زرار «إضافة» تحت كل صنف/عرض في المنيو: الكلمة، من غير ظل، ومن غير ما يلمس الزراير التانية.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const R=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const render=R('public/menu/js/03-render.js'),css=R('public/menu/menu.css');

test('both card buttons (item and offer) say «إضافة» and keep their click actions',()=>{
  const btns=[...render.matchAll(/<button class=\\?"order-now-btn\\?" data-on-click=\\?"([^>]*?)\\?">([^<]*)<\/button>/g)];
  assert.equal(btns.length,2,'one for items, one for offers');
  for(const b of btns)assert.equal(b[2],'إضافة');
  assert.ok(btns.some(b=>/addOfferToCart\(/.test(b[1])),'offer button still adds the offer');
  assert.ok(btns.some(b=>/\$\{orderAction\}/.test(b[1])),'item button still runs its order action');
  assert.ok(!/order-now-btn[^>]*>اطلب الآن</.test(render),'old wording is gone from the cards');
});
test('the cards button has no shadow, in dark and light themes, and only inside a .price-row',()=>{
  const i=css.indexOf('/* "إضافة" button under every item'),blk=css.slice(i);
  assert.ok(i>0);
  assert.match(blk,/\.price-row \.order-now-btn,html\[data-theme=light\] \.price-row \.order-now-btn\{box-shadow:none!important;text-shadow:none!important\}/);
  // it is placed after the rules that add the shadow, and those rules are still the ones with !important/specific selectors it must beat
  assert.ok(css.indexOf('box-shadow:0 4px 14px color-mix(in srgb,var(--u-order-bg')<i);
});
test('other buttons are untouched: the popup and the home button keep their wording and look',()=>{
  assert.match(R('public/menu/js/04-cart.js'),/الأوردر السابق/,'the old big bar became a small chip');
  assert.match(R('public/menu/js/07-init.js'),/اطلب الآن/);
  assert.match(R('public/shared/site-engine.js'),/orderBtn: '🍗 اطلب الآن'/);
  assert.ok(!/\.order-now-btn\{[^}]*box-shadow:none/.test(css.replace(/\.price-row \.order-now-btn[^}]*\}/g,'')),'no global shadow removal');
});
test('admin colour labels and the admin preview call the card button «إضافة»',()=>{
  const look=R('public/admin/js/03-look.js');
  assert.match(look,/\['order-bg', 'زرار "إضافة" تحت الأصناف والعروض \(خلفية\)'/);
  assert.match(look,/\['order-text', 'زرار "إضافة" \(كلام\)'/);
  assert.match(look,/'">إضافة<\/span><\/div><\/div>'/);
  assert.match(look,/\['promo-cta-bg', 'زرار "اطلب الآن" \(أول اللون\)'/,'the pop-up button keeps its own controls and name');
});
