// Staff archive: search box next to the date filters (order number, customer name or phone) inside the loaded day/month.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const src=read('public/staff/js/05-reports.js');
const block=src.slice(src.indexOf('/* ARC-SEARCH-START'),src.indexOf('/* ARC-SEARCH-END */'));
const box={value:''}; const ctx={ $:id=>id==='arcQ'?box:null };
vm.createContext(ctx); vm.runInContext(block,ctx);
const q=v=>{box.value=v;return ctx.arcQuery()};
const O=[
  {order_code:'1042',customer:{name:'أحمد محمد',phone:'01012345678'}},
  {order_code:'1043',customer:{name:'احمد علي',phone:'01155550000'}},
  {order_code:'88',customer:{name:'منى',phone:'01255551111'}},
  {id:'7f3a-uuid-1234-abcd',customer:{name:'سارة',phone:'01512341234'}},
];
const find=s=>O.filter(o=>ctx.arcMatch(o,q(s)));

test('search box sits next to the day/month filters and re-filters while typing',()=>{
  const h=read('public/staff/index.html');
  assert.ok(/id="arcMonth"[\s\S]{0,200}id="arcQ"[^>]*data-on-input="renderArchive\(\)"/.test(h));
  assert.ok(/qv=arcQuery\(\),done=qv\?allDone\.filter\(o=>arcMatch\(o,qv\)\):allDone/.test(src));
});
test('by order number (with or without #, Arabic digits too)',()=>{
  assert.deepEqual(find('1042').map(o=>o.order_code),['1042']);
  assert.deepEqual(find('#1042').map(o=>o.order_code),['1042']);
  assert.deepEqual(find('١٠٤٢').map(o=>o.order_code),['1042']);
  assert.equal(find('104').length,2);   // 1042 and 1043
});
test('by name: أ/ا ى/ي ة/ه are treated the same, words in any order',()=>{
  assert.equal(find('احمد').length,2);
  assert.equal(find('أحمد محمد').length,1);
  assert.equal(find('محمد احمد').length,1);
  assert.equal(find('مني').length,1);   // منى
});
test('by phone, and an empty box shows everything; a long order id is never matched by digits',()=>{
  assert.equal(find('01155550000').length,1);
  assert.equal(find('5555').length,2);
  assert.equal(find('').length,O.length);
  assert.equal(find('41234').length,1);   // the phone 01512341234
  assert.equal(find('abcd').length,0);   // the long uuid-like id is not searched
  assert.equal(find('zzz').length,0);
});
