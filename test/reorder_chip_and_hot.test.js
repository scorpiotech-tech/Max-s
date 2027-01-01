// «الأوردر السابق» بقى حبة صغيرة بعد «الكل»، وتوهج «الأكثر طلبًا» اتشال.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),vm=require('vm'),path=require('path');
const R=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const cart=R('public/menu/js/04-cart.js'),css=R('public/menu/menu.css');
function load(reorderData,items){
  const calls=[],row={html:'',outerHTML:'',querySelector:s=>/chip-reorder/.test(row.html)&&s==='.chip-reorder'?{}:null};
  const ctx={DB:{items:items||[{hot:true,isNew:true}]},menuFilter:'all',reorderData,isFav:()=>false,calls,loadReorder:()=>calls.push('load'),
    document:{getElementById:id=>id==='chipsRow'?row:null}};
  vm.createContext(ctx);
  const a=cart.indexOf('function paintReorder'),b=cart.indexOf('function reorderLast'),c=cart.indexOf('function filterChips'),d=cart.indexOf('function cartSubtotal');
  vm.runInContext(cart.slice(a,b)+cart.slice(c,d)+';this.filterChips=filterChips;this.paintReorder=paintReorder',ctx);
  Object.defineProperty(row,'outerHTML',{set(v){row.html=v;ctx.replaced=v},get(){return row.html}});
  return {ctx,row};
}
const labels=h=>[...h.matchAll(/<div class="tab chip-([a-z]+)[^"]*"[^>]*data-on-click="([^"]*)">([^<]*)<\/div>/g)].map(m=>({k:m[1],on:m[2],t:m[3]}));

test('the chip is right after «الكل», reads «الأوردر السابق», and runs the re-order',()=>{
  const {ctx}=load({items:[{}]});const l=labels(ctx.filterChips());
  assert.deepEqual(l.map(x=>x.t),['الكل','الأوردر السابق','🔥 الأكثر طلبًا','جديد','❤️ المفضلة']);
  assert.equal(l[1].on,'reorderLast()');assert.equal(l[0].on,"setMenuFilter('all')");
  assert.ok(!/chip-reorder active/.test(ctx.filterChips()),'it is an action, never the selected filter');
});
test('no previous order = no chip (and it asks for the data once)',()=>{
  const {ctx}=load(null);assert.ok(!/الأوردر السابق/.test(ctx.filterChips()));
  ctx.paintReorder();assert.deepEqual(ctx.calls,['load']);
});
test('when the last order arrives after the menu was drawn, the chip row is redrawn in place once',()=>{
  const {ctx,row}=load({items:[{}]});row.html='<div id="chipsRow"></div>';
  ctx.paintReorder();assert.match(ctx.replaced,/chip-reorder/);
  ctx.replaced=null;ctx.paintReorder();assert.equal(ctx.replaced,null,'no repeated redraw');
});
test('the big bar is gone from the page and the chip hides while the branch is closed',()=>{
  assert.ok(!/reorderBar/.test(R('public/menu/js/03-render.js')));
  assert.ok(!/اطلب تاني زي آخر مرة/.test(cart));
  assert.match(css,/body\.branch-closed \.chip-reorder\{display:none\}/);
});

test('best-seller cards and their tag: no glow (animation, flame strip, shadows), border back to normal',()=>{
  const i=css.indexOf('/* "الأكثر طلبًا": no fire glow'),blk=css.slice(i,css.indexOf('/* "الأوردر السابق" chip'));
  assert.ok(i>0);
  assert.match(blk,/\.card\.hot\{animation:none!important;border-color:var\(--c-card-border\)!important\}/);
  assert.match(blk,/\.card\.hot::after\{content:none!important;display:none!important;animation:none!important\}/);
  assert.match(blk,/\.card\.hot h3 \.tag-hot\{animation:none!important;text-shadow:none!important;box-shadow:none!important\}/);
  assert.ok(i>css.indexOf('.card.hot::after{content:'),'placed after the flame rules so it wins');
});
test('the tag itself and the filter chip are still there (only the glow went)',()=>{
  assert.match(R('public/menu/js/03-render.js'),/i\.hot\?'<span class="tag-hot">🔥 الأكثر طلبًا<\/span>'/);
  assert.match(cart,/c\.push\(\['hot','🔥 الأكثر طلبًا'\]\)/);
});
