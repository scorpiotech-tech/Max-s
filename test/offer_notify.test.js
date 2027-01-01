// زرار «ابعت إشعار بالعرض ده»: الرسالة بتتجهز من العرض، مفيش إرسال تلقائي أبدًا، والإرسال محتاج تأكيد وبيتسجّل بإسم العرض.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'..'),R=f=>fs.readFileSync(path.join(root,f),'utf8');

function load(manager){
  const calls=[],toasts=[],els={ntfOut:{innerHTML:''},ntfCnt:{textContent:''},ntfCalc:{disabled:false}};let painted='';
  const ctx={manager,ccBranch:'',has:p=>(manager.permissions||{})[p]===true,toast:m=>toasts.push(m),$:id=>els[id]||null,
    esc:s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),ccPaint:h=>{painted=h},
    ccLoadBranchList:async()=>[{id:'b1',name:'المعادي'}],
    api:async(a,o)=>{const b=JSON.parse(o.body);calls.push({a,b});return a==='notify_preview'?{customers:10,devices:12}:{reached:10,customers:10,sent:12,failed:0,gone:0,unsent:0}},
    showTab:n=>{ctx.shown=n;if(n==='notify')ctx.loading=ctx.loadNotify()}};
  vm.createContext(ctx);
  vm.runInContext(R('public/call-center/js/11-notify.js')+';this.loadNotify=loadNotify;this.offerNotify=offerNotify;this.offerNotifyMessage=offerNotifyMessage;this.offNotifyBtn=offNotifyBtn;this.ntfSend=ntfSend;this.setOffers=v=>{ccOffersCache=v};this.getNtf=()=>ntf',ctx);
  return {ctx,calls,toasts,els,painted:()=>painted};
}
const perms={customers:true,offers:true};

test('message is built from the offer name, description and price and respects the push limits',()=>{
  const {ctx}=load({permissions:perms});
  let m=ctx.offerNotifyMessage({title:'عرض العيلة',description:'٢ برجر + بطاطس + كولا',price:150});
  assert.equal(m.title,'🏷️ عرض العيلة');assert.equal(m.body,'٢ برجر + بطاطس + كولا — 150 جنيه');
  m=ctx.offerNotifyMessage({title:'وجبة التوفير',description:'',price:99});assert.equal(m.body,'وجبة التوفير بـ 99 جنيه');
  m=ctx.offerNotifyMessage({title:'',description:'',price:0});assert.equal(m.title,'🏷️ عرض جديد');assert.ok(m.body.length>0);
  m=ctx.offerNotifyMessage({title:'ع'.repeat(200),description:'و'.repeat(500),price:10});
  assert.ok(m.title.length<=60&&m.body.length<=180);
});
test('the button appears only for managers who may notify customers',()=>{
  assert.match(load({permissions:perms}).ctx.offNotifyBtn({id:'f1'}),/offerNotify\('f1'\)/);
  assert.equal(load({permissions:{offers:true}}).ctx.offNotifyBtn({id:'f1'}),'');
});
test('pressing the button opens the prepared message and only COUNTS recipients — it never sends by itself',async()=>{
  const t=load({permissions:perms});
  t.ctx.setOffers([{id:'f1',title:'عرض العيلة',description:'وجبة كبيرة',price:150,active:true}]);
  t.ctx.offerNotify('f1');await t.ctx.loading;await new Promise(r=>setTimeout(r,5));
  assert.equal(t.ctx.shown,'notify');
  assert.deepEqual(t.calls.map(c=>c.a),['notify_preview'],'only a preview request was made');
  assert.equal(t.calls[0].b.offer_id,'f1');assert.equal(t.calls[0].b.title,'🏷️ عرض العيلة');
  assert.match(t.els.ntfOut.innerHTML,/هتوصل لـ 10 عميل/);assert.match(t.els.ntfOut.innerHTML,/ntfSend\(\)/);
  // الإرسال بضغطة التأكيد بس، ومعاه offer_id و confirm
  await t.ctx.ntfSend();
  assert.deepEqual(t.calls.map(c=>c.a),['notify_preview','notify_send']);
  assert.equal(t.calls[1].b.confirm,true);assert.equal(t.calls[1].b.offer_id,'f1');
});
test('a paused offer cannot be announced, and a branch manager stays on his own branch',async()=>{
  const t=load({permissions:perms,branch_id:'b1',branch_name:'المعادي'});
  t.ctx.setOffers([{id:'f1',title:'ع',price:10,active:false},{id:'f2',title:'ب',price:20,active:true}]);
  t.ctx.offerNotify('f1');assert.equal(t.calls.length,0);assert.match(t.toasts[0],/موقوف/);assert.notEqual(t.ctx.shown,'notify');
  t.ctx.offerNotify('f2');await t.ctx.loading;await new Promise(r=>setTimeout(r,5));
  assert.equal(t.calls[0].b.audience,'b1');
});
test('nothing sends a customer notification automatically when an offer is saved, toggled or published',()=>{
  for(const f of ['api/site.js','api/orders.js','api/staff.js','api/cron.js'])assert.ok(!/_broadcast/.test(R(f)),f+' must not broadcast');
  const cc=R('api/callcenter.js'),offerPart=cc.slice(cc.indexOf("action==='offer_toggle'"),cc.indexOf("action==='staff_monitor'"));
  assert.ok(!/_broadcast|BC\.send/.test(offerPart.split("action==='notify_preview'")[0]),'offer_save / offer_toggle never broadcast');
  const users=['11-notify.js','06-offers-delivery.js','07-staff-more.js'].filter(f=>/notify_send/.test(R('public/call-center/js/'+f)));
  assert.deepEqual(users,['11-notify.js'],'only the confirm button calls notify_send');
  assert.match(R('public/call-center/js/06-offers-delivery.js'),/\$\{offNotifyBtn\(o\)\}/);
  assert.match(R('public/call-center/js/06-offers-delivery.js'),/ccOffersCache\s*=\s*rows/);
});
test('the operations log names the offer that was announced',async()=>{
  process.env.SUPABASE_URL='http://fake.supabase';process.env.SUPABASE_SERVICE_ROLE_KEY='x'.repeat(40);process.env.MAXS_TOKEN_SECRET='s'.repeat(32);
  const rows=[];const keep=global.fetch;
  global.fetch=async(url,opts={})=>{const u=new URL(url),p=u.pathname.replace('/rest/v1/','');const ok=d=>({ok:true,status:200,text:async()=>JSON.stringify(d)});
    if(p==='audit_log'){JSON.parse(opts.body).forEach(r=>rows.push(r));return ok(null)}
    if(p==='offers')return ok([{title:'عرض العيلة'}]);if(p==='branches')return ok([{name:'المعادي'}]);return ok([])};
  try{
    const AUD=require('../api/_audit');
    const req={method:'POST',url:'/x?action=notify_send',__body:{title:'🏷️ عرض العيلة',body:'b',audience:'all',offer_id:'f1',confirm:true}},res={statusCode:200,end(){}};
    await AUD.hook(req,res,'callcenter',{id:'m1',name:'منى',branch_id:null},'notify_send');
    await new Promise(r=>{const o=res.end;res.end=function(c){o.call(this,c);r()};res.end(JSON.stringify({ok:true,reached:7,customers:8,devices:9}))});await new Promise(r=>setTimeout(r,5));
    assert.equal(rows[0].op,'notification_send');assert.match(rows[0].summary,/بالعرض "عرض العيلة"/);assert.match(rows[0].summary,/7 عميل/);assert.equal(rows[0].details.offer_id,'f1');
  }finally{global.fetch=keep}
});
