// شريط الأقسام وأسماء الأصناف +2px، والكروت المميزة زي ما هي.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const css=fs.readFileSync(path.join(__dirname,'..','public/menu/menu.css'),'utf8');
const i=css.indexOf('/* Bigger category tabs and card names'),e=css.indexOf('/* "الأكثر طلبًا": no fire glow',i),blk=css.slice(i,e>0?e:undefined);   // آخر القسم ده بس (في أقسام بعده لتعديلات تانية)
// حجم الخط اللي هيتطبق على موبايل عرضه w (بالبكسل) من قيمة clamp(min, calc(k vw + 2px), max)
const px=(rule,w)=>{const m=rule.match(/clamp\((\d+)px,calc\(([\d.]+)vw \+ 2px\),(\d+)px\)/);assert.ok(m,rule);return Math.min(+m[3],Math.max(+m[1],+m[2]*w/100+2))};
test('tabs: font ~16px on a normal phone (was ~14) and the pill grows with it',()=>{
  assert.ok(i>0);
  const r=blk.match(/\.tabs \.tab\{([^}]*)\}/)[1];
  assert.ok(Math.abs(px(r,393)-15.76)<0.1,'393px phone → ~16px');
  assert.ok(px(r,360)>=14&&px(r,430)===16,'stays between 14 and 16');
  assert.match(r,/padding:7px 13px/);                     // كان 5px 11px
});
test('card names: ~19px on a normal phone (was ~17), capped at 20',()=>{
  const r=blk.match(/\.card h3\{([^}]*)\}/)[1];
  assert.ok(Math.abs(px(r,393)-19.3)<0.2);assert.ok(px(r,360)>=17&&px(r,500)===20);
});
test('featured cards keep their own size: no rule in the new block touches .feat, and their rule still wins by specificity',()=>{
  assert.ok(!/feat/.test(blk.replace(/\/\*[\s\S]*?\*\//g,'')));
  assert.match(css,/\.card\.feat h3\{font-size:clamp\(16px,4\.8vw,20px\)\}/);
  // .card.feat h3 (0,2,1) is more specific than the new .card h3 (0,1,1)
});
test('descriptions, prices and the filter chips are not touched; scrolling to a section keeps clearance',()=>{
  assert.ok(!/\.card p|\.price|\.chip|\.fchip|\.filter/.test(blk.replace(/\/\*[\s\S]*?\*\//g,'')));
  assert.match(blk,/\[id\^="cat-"\]\{scroll-margin-top:70px\}/);
});
