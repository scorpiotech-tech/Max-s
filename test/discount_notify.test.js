process.env.SUPABASE_URL='http://fake.supabase';process.env.SUPABASE_SERVICE_ROLE_KEY='x'.repeat(40);process.env.MAXS_TOKEN_SECRET='s'.repeat(32);
// إشعار خصم القسم من صفحة «خصومات الأقسام»: رسالة بعد الحفظ + زرار جنب الخصم، والإرسال بتأكيد بس ومبيتسجّل باسم الخصم.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),vm=require('vm'),path=require('path');
const R=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
function load(manager,today='2026-11-02'){
  const calls=[],toasts=[],els={ntfOut:{innerHTML:''},ntfCnt:{textContent:''},ntfCalc:{disabled:false},dsPrompt:{removed:false,remove(){this.removed=true}}};
  const ctx={manager,ccBranch:'',ccToday:()=>today,has:p=>(manager.permissions||{})[p]===true,toast:m=>toasts.push(m),$:id=>els[id]||null,
    esc:s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),ccPaint(){},
    ccLoadBranchList:async()=>[{id:'b1',name:'المعادي'}],
    api:async(a,o)=>{const b=JSON.parse(o.body);calls.push({a,b});return a==='notify_preview'?{customers:12,devices:14}:{reached:12,customers:12,sent:14,failed:0,gone:0,unsent:0}},
    showTab:n=>{ctx.shown=n;if(n==='notify')ctx.loading=ctx.loadNotify()},window:{}};
  ctx.window=ctx;vm.createContext(ctx);
  vm.runInContext(R('public/call-center/js/11-notify.js')+';this.api2={discountNotifyMessage,discountNotify,dsNotifyBtn,dsPromptHtml,dsPromptNotify,dsPromptClose,openDiscountNotify,ntfSend,loadNotify,getNtf:()=>ntf,setPrompt:v=>{dsPrompt=v},getPrompt:()=>dsPrompt}',ctx);
  return {ctx,calls,toasts,els,api:ctx.api2};
}
const perm={permissions:{customers:true,menu_toggle:true}};

test('the message is built from the category, percent and dates, within the push limits',()=>{
  const {api}=load(perm);
  let m=api.discountNotifyMessage({cat:'راب',percent:20,start:'',end:''});
  assert.equal(m.title,'💸 خصم 20% على راب');assert.equal(m.body,'خصم 20% على كل أصناف راب. اطلب دلوقتي من المنيو');assert.equal(m.name,'راب — خصم 20%');
  m=api.discountNotifyMessage({cat:'راب',percent:12.5,start:'2026-10-01',end:'2026-11-15'});assert.match(m.body,/12\.5%/);assert.match(m.body,/لحد 15\/11/);assert.ok(!/من 01\/10/.test(m.body),'already started: no "from" date');
  m=api.discountNotifyMessage({cat:'راب',percent:30,start:'2026-11-10',end:'2026-11-15'});assert.match(m.body,/من 10\/11 لحد 15\/11/);
  m=api.discountNotifyMessage({cat:'ق'.repeat(200),percent:10});assert.ok(m.title.length<=60&&m.body.length<=180&&m.name.length<=80);
});
test('the button shows only for running or upcoming discounts and only for managers who may notify customers',()=>{
  const t=load(perm);
  t.ctx.window._dsRows={1:{cat:'راب',percent:20,live:'🟢 شغال دلوقتي'},2:{cat:'راب',percent:20,live:'⏳ لسه ما بدأش'},3:{live:'⏸ موقوف'},4:{live:'⌛ انتهى'}};
  assert.match(t.api.dsNotifyBtn(1),/discountNotify\('1'\)/);assert.match(t.api.dsNotifyBtn(2),/discountNotify\('2'\)/);
  assert.equal(t.api.dsNotifyBtn(3),'');assert.equal(t.api.dsNotifyBtn(4),'');assert.equal(t.api.dsNotifyBtn(99),'');
  const n=load({permissions:{menu_toggle:true}});n.ctx.window._dsRows={1:{live:'🟢 شغال دلوقتي'}};assert.equal(n.api.dsNotifyBtn(1),'','no customers permission = no button');
});
test('pressing the button only COUNTS recipients; sending needs the confirm press and carries the discount name',async()=>{
  const t=load(perm);t.ctx.window._dsRows={7:{cat:'راب',percent:20,start:'',end:'',branch_id:'*',live:'🟢 شغال دلوقتي'}};
  t.api.discountNotify('7');await t.ctx.loading;await new Promise(r=>setTimeout(r,5));
  assert.equal(t.ctx.shown,'notify');assert.deepEqual(t.calls.map(c=>c.a),['notify_preview']);
  assert.equal(t.calls[0].b.title,'💸 خصم 20% على راب');assert.equal(t.calls[0].b.audience,'all');assert.equal(t.calls[0].b.discount_name,'راب — خصم 20%');
  assert.match(t.els.ntfOut.innerHTML,/هتوصل لـ 12 عميل/);
  await t.api.ntfSend();assert.deepEqual(t.calls.map(c=>c.a),['notify_preview','notify_send']);
  assert.equal(t.calls[1].b.confirm,true);assert.equal(t.calls[1].b.discount_name,'راب — خصم 20%');
});
test('a branch discount goes to that branch’s customers',async()=>{
  const t=load(perm);t.ctx.window._dsRows={8:{cat:'برجر',percent:15,branch_id:'b1',live:'🟢 شغال دلوقتي'}};
  t.api.discountNotify('8');await t.ctx.loading;await new Promise(r=>setTimeout(r,5));assert.equal(t.calls[0].b.audience,'b1');
});
test('after saving a discount a prompt appears; «لاحقًا» removes it; «جهّز الإشعار» opens the prepared message',async()=>{
  const t=load(perm);assert.equal(t.api.dsPromptHtml(),'');
  t.api.setPrompt({cat:'راب',percent:20,start:'',end:'',branch_id:'*'});
  const h=t.api.dsPromptHtml();assert.match(h,/الخصم اتحفظ/);assert.match(h,/dsPromptNotify\(\)/);assert.match(h,/dsPromptClose\(\)/);assert.match(h,/خصم 20% على راب/);
  t.api.dsPromptClose();assert.equal(t.api.getPrompt(),null);assert.equal(t.els.dsPrompt.removed,true);assert.equal(t.api.dsPromptHtml(),'');
  t.api.setPrompt({cat:'راب',percent:20,start:'',end:'',branch_id:'*'});t.api.dsPromptNotify();await t.ctx.loading;await new Promise(r=>setTimeout(r,5));
  assert.equal(t.ctx.shown,'notify');assert.deepEqual(t.calls.map(c=>c.a),['notify_preview']);assert.equal(t.api.getPrompt(),null);
  const n=load({permissions:{menu_toggle:true}});n.api.setPrompt({cat:'راب',percent:20});assert.equal(n.api.dsPromptHtml(),'','no permission = no prompt');
});
test('wiring: the prompt is set only after a successful save; toggle/delete/server never broadcast',()=>{
  const s=R('public/call-center/js/07-staff-more.js');
  assert.match(s,/window\._dsRows = \{\};/);assert.match(s,/\$\{dsNotifyBtn\(d\.id\)\}/);assert.match(s,/bar \+ dsPromptHtml\(\) \+/);
  const add=s.slice(s.indexOf('async function addCatDiscount'),s.indexOf('async function toggleCatDiscount'));
  assert.ok(add.indexOf("await api('cat_discount_save'")<add.indexOf('dsPrompt={cat:catText'),'prompt only after the save succeeded');
  const rest=s.slice(s.indexOf('async function toggleCatDiscount'),s.indexOf('async function addNoteStop'));
  assert.ok(!/notify|dsPrompt/.test(rest),'toggle and delete never notify');
  const cc=R('api/callcenter.js'),part=cc.slice(cc.indexOf("action==='cat_discount_save'"),cc.indexOf("action==='cat_discount_save'")+900);
  assert.ok(!/_broadcast|BC\.send/.test(part),'saving a discount never broadcasts');
  const users=fs.readdirSync(path.join(__dirname,'..','public/call-center/js')).filter(f=>/notify_send/.test(R('public/call-center/js/'+f)));assert.deepEqual(users,['11-notify.js']);
});
test('the operations log names the discount that was announced',async()=>{
  const rows=[];const keep=global.fetch;
  global.fetch=async(url,opts={})=>{const u=new URL(url),p=u.pathname.replace('/rest/v1/','');const ok=d=>({ok:true,status:200,text:async()=>JSON.stringify(d)});if(p==='audit_log'){JSON.parse(opts.body).forEach(r=>rows.push(r));return ok(null)}return ok([])};
  try{
    const AUD=require('../api/_audit');
    const req={method:'POST',url:'/x?action=notify_send',__body:{title:'💸 خصم 20% على راب',body:'b',audience:'all',discount_name:'راب — خصم 20%',confirm:true}},res={statusCode:200,end(){}};
    await AUD.hook(req,res,'callcenter',{id:'m1',name:'منى',branch_id:null},'notify_send');
    await new Promise(r=>{const o=res.end;res.end=function(c){o.call(this,c);r()};res.end(JSON.stringify({ok:true,reached:9,customers:10,devices:11}))});await new Promise(r=>setTimeout(r,5));
    assert.match(rows[0].summary,/بالخصم "راب — خصم 20%"/);assert.match(rows[0].summary,/9 عميل/);assert.equal(rows[0].details.discount,'راب — خصم 20%');
  }finally{global.fetch=keep}
});
