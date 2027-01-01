// Floating summary panel on the staff page: counting rules + wiring (no inline JS, no eval).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const S=require('../public/staff/js/10-summary.js');
const pub=p=>fs.readFileSync(path.join(__dirname,'..','public',p),'utf8');

test('sumLive: open orders = new/preparing/out_for_delivery, scheduled-not-started excluded; new complaints = status new',()=>{
  const l=S.sumLive([
    {status:'new'},{status:'preparing'},{status:'out_for_delivery'},{status:'out_for_delivery'},
    {status:'new',is_scheduled:true},{status:'delivered'},{status:'cancelled'},{status:'awaiting_deposit'},
  ],[{status:'new'},{status:'new'},{status:'in_progress'},{status:'closed'}]);
  assert.deepEqual(l,{open:4,dist:2,newComplaints:2});
  /* distribution = same list as the dispatch page: new/preparing, not waiting for a payment review / rejected */
  assert.equal(S.sumLive([{status:'new'},{status:'preparing',payment_status:'pending_review'},{status:'new',payment_status:'rejected'},{status:'out_for_delivery'}],[]).dist,1);
  assert.deepEqual(S.sumLive(null,undefined),{open:0,dist:0,newComplaints:0});
});
test('mergeStops: menu + offers are the same in every branch -> counted once (stopped in any branch); areas are added up; null when nothing loaded',()=>{
  assert.equal(S.mergeStops([null,null]),null);
  const b1={items:[{id:'a',off:true},{id:'b',off:false},{id:'c',off:false}],offers:[{id:'o1',off:false}],areas:[{active:false},{active:true}]};
  const b2={items:[{id:'a',off:false},{id:'b',off:true},{id:'c',off:false}],offers:[{id:'o1',off:true}],areas:[{active:true}]};
  const b3={items:[{id:'a',off:false},{id:'b',off:false},{id:'c',off:false}],offers:[{id:'o1',off:false}],areas:[]};
  const m=S.mergeStops([b1,null,b2,b3]);
  assert.deepEqual(m.items,{total:3,off:2,on:1}); assert.deepEqual(m.offers,{total:1,off:1,on:0}); assert.deepEqual(m.areas,{total:3,off:1,on:2});
});
test('sumByBranch + branch chips: all-branches view lists the branches that have work (biggest first); scheduled / finished / unknown branches are skipped',()=>{
  const o=[{status:'new',branch_id:'b1'},{status:'preparing',branch_id:'b1'},{status:'preparing',branch_id:'b2',payment_status:'pending_review'},{status:'out_for_delivery',branch_id:'b2'},
    {status:'new',is_scheduled:true,branch_id:'b2'},{status:'delivered',branch_id:'b1'},{status:'new',branch_id:'zz'}];
  const m=S.sumByBranch(o,[{status:'new',branch_id:'b2'},{status:'new',branch_id:'b2'},{status:'in_progress',branch_id:'b1'}]);
  assert.deepEqual(m.dist,{b1:2,zz:1}); assert.deepEqual(m.open,{b1:2,b2:2,zz:1}); assert.deepEqual(m.fresh,{b2:2});
  const names={b1:'مدينة نصر',b2:'المعادي'};
  assert.deepEqual(S.brChips(m.open,names),[{t:'مدينة نصر 2',cls:'',br:'b1'},{t:'المعادي 2',cls:'',br:'b2'}].sort((a,b)=>m.open[b.br]-m.open[a.br]));
  assert.deepEqual(S.brChips(null,names),[]); assert.deepEqual(S.brChips(m.open,null),[]);
  const b=S.sumBlocks({live:{open:5,dist:3,newComplaints:2},stops:null,day:{ready:true,open:true,orders_today:9,complaints_today:2},needBranch:false,byBranch:m,names});
  const ch=k=>b.find(x=>x.key===k).chips.filter(c=>c.br).map(c=>c.br);
  assert.deepEqual(ch('dist'),['b1']); assert.deepEqual(ch('complaints'),['b2']); assert.deepEqual(ch('orders').sort(),['b1','b2']);
  assert.equal(b.find(x=>x.key==='items').chips.filter(c=>c.br).length,0);
  const one=S.sumBlocks({live:{open:5,dist:3,newComplaints:2},stops:null,day:null,needBranch:false});   // one branch / branch picked: no chips
  assert.equal(one.reduce((n,x)=>n+x.chips.filter(c=>c.br).length,0),0);
});
test('stopCounts: items/offers by .off, areas by active===false; null while the stops are not loaded',()=>{
  assert.equal(S.stopCounts(null),null);
  const c=S.stopCounts({items:[{off:true},{off:false},{off:false}],offers:[{off:true}],areas:[{active:true},{active:false}]});
  assert.deepEqual(c.items,{total:3,off:1,on:2}); assert.deepEqual(c.offers,{total:1,off:1,on:0}); assert.deepEqual(c.areas,{total:2,off:1,on:1});
});
test('sumBlocks: six blocks in the agreed order, each opens the right screen',()=>{
  const b=S.sumBlocks({live:{open:9,dist:5,newComplaints:3},stops:S.stopCounts({items:[{off:true},{off:false}],offers:[],areas:[{active:true}]}),day:{ready:true,open:true,orders_today:64,complaints_today:7},needBranch:false});
  assert.deepEqual(b.map(x=>x.key),['items','offers','areas','dist','complaints','orders']);
  assert.deepEqual(b.map(x=>x.tab),['stoppedPage','stoppedPage','stoppedAreasPage','dispatchPage','complaints','orders']);
  const by=k=>b.find(x=>x.key===k);
  assert.equal(by('items').num,'2'); assert.equal(by('items').chips[1].t,'متوقف 1'); assert.equal(by('items').chips[1].cls,'w');
  assert.equal(by('dist').num,'5');
  assert.equal(by('complaints').num,'7'); assert.equal(by('complaints').chips[0].t,'لسه ما اتفتحتش 3'); assert.equal(by('complaints').chips[0].cls,'d'); assert.equal(by('complaints').dot,3);
  assert.equal(by('orders').num,'64'); assert.equal(by('orders').chips[0].t,'لسه ما اتسلّمتش 9'); assert.equal(by('orders').dot,9);
  assert.equal(by('items').dot+by('offers').dot+by('areas').dot+by('dist').dot,0,'only problems and orders carry a red dot');
});
test('sumBlocks: nothing open -> calm chips and no dots; no branch picked -> asks for one; day not open -> dashes',()=>{
  const calm=S.sumBlocks({live:{open:0,dist:0,newComplaints:0},stops:null,day:{ready:true,open:true,orders_today:0,complaints_today:0},needBranch:true});
  assert.equal(calm.find(x=>x.key==='orders').chips[0].t,'كله اتسلّم'); assert.equal(calm.find(x=>x.key==='complaints').chips[0].t,'مفيش مستني');
  assert.equal(calm.filter(x=>x.dot).length,0);
  assert.equal(calm.find(x=>x.key==='items').num,'—'); assert.equal(calm.find(x=>x.key==='items').chips[0].t,'اختار فرع من فوق');
  const noDay=S.sumBlocks({live:{open:2,dist:0,newComplaints:0},stops:null,day:{ready:true,open:false},needBranch:false});
  assert.equal(noDay.find(x=>x.key==='orders').num,'—'); assert.equal(noDay.find(x=>x.key==='orders').dot,2,'live waiting orders still show');
  assert.equal(noDay.find(x=>x.key==='items').chips[0].t,'بيحمّل…');
});
test('dayText',()=>{
  assert.equal(S.dayText(null),'بيحمّل…'); assert.equal(S.dayText({ready:false}),'يوم العمل غير مفعّل');
  assert.equal(S.dayText({ready:true,open:true}),'من بداية يوم العمل'); assert.equal(S.dayText({ready:true,open:false}),'يوم العمل مش مفتوح');
});
test('wiring: staff page loads the css + script, and the script uses no eval / inline handlers / innerHTML',()=>{
  const html=pub('staff/index.html'),js=pub('staff/js/10-summary.js');
  assert.ok(html.includes('<link rel="stylesheet" href="/staff/summary.css">')&&html.includes('<script src="/staff/js/10-summary.js"></script>'));
  assert.ok(html.indexOf('/staff/js/10-summary.js')>html.indexOf('/staff/js/02-core.js'),'must load after the core script');
  assert.ok(!/\beval\s*\(|new Function|innerHTML|document\.write|setTimeout\(['"`]/.test(js));
  assert.ok(fs.existsSync(path.join(__dirname,'..','public','staff','summary.css')));
});
