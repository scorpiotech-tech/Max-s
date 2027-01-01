// Item 5: branch messages to the customer (free text from staff / call center, shown on the tracking page + push),
// and the deposit-rejection reason on the tracking page and in the device notification.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const lib=require('../api/_lib');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

let DB, WRITES;
function reset(over){
  WRITES=[];
  DB={
    orders:[{id:'o1',order_number:'Order 007',branch_id:'b1',customer_id:'c1',...(over||{})},{id:'o2',order_number:'Order 008',branch_id:'b1',customer_id:null}],
    branch_messages:[],
    __noTable:false,
  };
}
lib.sb=async(q,o)=>{
  q=String(q); const table=q.split('?')[0], params=new URLSearchParams(q.split('?')[1]||'');
  if(table==='branch_messages'&&DB.__noTable)throw Object.assign(new Error('relation "branch_messages" does not exist'),{status:404});
  if(!o||!o.method||o.method==='GET'){
    let rows=DB[table]||[];
    for(const [col,val] of params){
      if(['select','order','limit'].includes(col))continue;
      rows=rows.filter(r=>{ if(!(col in r))return true;
        if(val.startsWith('eq.'))return String(r[col])===decodeURIComponent(val.slice(3));
        if(val.startsWith('in.('))return val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col]));
        if(val==='is.null')return r[col]==null;
        return true; });
    }
    return JSON.parse(JSON.stringify(rows));
  }
  const body=o.body?JSON.parse(o.body):null;
  if(o.method==='POST'){ const row={id:DB[table].length+1,created_at:new Date().toISOString(),read_at:null,...body}; DB[table].push(row); WRITES.push({table,body}); return [row]; }
  if(o.method==='PATCH'){ WRITES.push({table,patch:body,q}); for(const r of DB[table]||[]){ if(String(r.order_id)===decodeURIComponent((q.match(/order_id=eq\.([^&]+)/)||[])[1]||'')&&r.read_at==null)Object.assign(r,body); } return null; }
  return null;
};
const BM=require('../api/_branchmsg');

test('send: saves the message on the order with branch + customer, sender kind and name',async()=>{
  reset();
  const r=await BM.send({orderId:'o1',text:'  الأوردر هيتأخر   شوية  ',kind:'staff',name:'أحمد'});
  assert.ok(r.row&&!r.err);
  const w=WRITES.find(x=>x.table==='branch_messages').body;
  assert.equal(w.order_id,'o1'); assert.equal(w.branch_id,'b1'); assert.equal(w.customer_id,'c1');
  assert.equal(w.sender_kind,'staff'); assert.equal(w.sender_name,'أحمد'); assert.equal(w.text,'الأوردر هيتأخر شوية');
});
test('send: call-center kind is kept, anything else is treated as staff',async()=>{
  reset();
  await BM.send({orderId:'o1',text:'رسالة من الكول',kind:'callcenter',name:'منى'});
  await BM.send({orderId:'o1',text:'رسالة تانية',kind:'hacker',name:'x'});
  assert.deepEqual(DB.branch_messages.map(m=>m.sender_kind),['callcenter','staff']);
});
test('send: too short text, unknown order and an order with no customer are refused with a clear message',async()=>{
  reset();
  assert.equal((await BM.send({orderId:'o1',text:' a '})).err[0],400);
  assert.equal((await BM.send({orderId:'nope',text:'مرحبا'})).err[0],404);
  assert.equal((await BM.send({orderId:'o2',text:'مرحبا'})).err[0],409);
  assert.equal(DB.branch_messages.length,0);
});
test('send: text is cut at 500 characters and extra blank lines are collapsed',async()=>{
  reset();
  await BM.send({orderId:'o1',text:'س'.repeat(900)});
  assert.equal(DB.branch_messages[0].text.length,500);
  assert.equal(BM.clean('أ\n\n\n\n\nب'),'أ\n\nب');
});
test('send: when the SQL was not run, the employee gets the "run the SQL file" message instead of a crash',async()=>{
  reset(); DB.__noTable=true;
  const r=await BM.send({orderId:'o1',text:'مرحبا بيك'});
  assert.equal(r.err[0],500); assert.equal(r.err[1],BM.NO_TABLE); assert.match(r.err[1],/2026-10-19_branch_messages/);
});
test('listFor (what the customer sees): grouped per order, oldest first, no staff name, unread flag',async()=>{
  reset();
  await BM.send({orderId:'o1',text:'رسالة أولى',kind:'staff',name:'سر-الموظف'});
  await BM.send({orderId:'o1',text:'رسالة تانية',kind:'callcenter',name:'سر-الكول'});
  DB.branch_messages[0].read_at='2026-01-01T00:00:00Z';
  const m=await BM.listFor(['o1','o2']);
  assert.deepEqual(Object.keys(m),['o1']);
  assert.deepEqual(m.o1.map(x=>[x.from,x.text,x.unread]),[['الفرع','رسالة أولى',false],['خدمة العملاء','رسالة تانية',true]]);
  assert.ok(!JSON.stringify(m).includes('سر-'),'staff names never reach the customer');
});
test('listFor: no table / no orders -> empty, tracking never breaks',async()=>{
  reset(); DB.__noTable=true;
  assert.deepEqual(await BM.listFor(['o1']),{});
  assert.deepEqual(await BM.listFor([]),{});
});
test('listOrder (staff view) keeps the sender name and the read time; markRead stamps only unread messages once',async()=>{
  reset();
  await BM.send({orderId:'o1',text:'مرحبا بيك',kind:'staff',name:'أحمد'});
  let l=await BM.listOrder('o1'); assert.equal(l[0].sender_name,'أحمد'); assert.equal(l[0].read_at,null);
  assert.equal(await BM.markRead('o1'),true);
  const t1=DB.branch_messages[0].read_at; assert.ok(t1);
  await BM.markRead('o1'); assert.equal(DB.branch_messages[0].read_at,t1,'second open does not move the time');
  assert.match(WRITES.filter(w=>w.patch)[0].q,/read_at=is\.null/);
});

// ---- wiring (the server re-checks everything; these make sure nobody removes the checks)
test('staff.js: send is gated by an open shift, checked against the employee branch, rate-limited; history is branch-scoped too',()=>{
  const s=read('api/staff.js');
  assert.match(s,/GATED_SHIFT=new Set\(\[[^\]]*'branch_message_send'/);
  const i=s.indexOf("action==='branch_message_send'"); assert.ok(i>0);
  const blk=s.slice(i,i+700);
  assert.match(blk,/rateLimit\(/); assert.match(blk,/orderInScope\(b\.order_id\)/); assert.match(blk,/kind:'staff'/);
  assert.match(s.slice(s.indexOf("action==='branch_messages'"),s.indexOf("action==='branch_messages'")+300),/orderInScope\(/);
});
test('callcenter.js: send + history need the "orders" permission and the selected branch scope',()=>{
  const s=read('api/callcenter.js');
  for(const a of ["action==='branch_messages'","action==='branch_message_send'"]){
    const i=s.indexOf(a); assert.ok(i>0,a); const blk=s.slice(i,i+520);
    assert.match(blk,/has\('orders'\)/); assert.match(blk,/orderInScopeCC\(/);
  }
  assert.match(s,/kind:'callcenter'/);
});
test('orders.js: tracking returns messages + deposit_reject_reason (cancelled only); messages_read is rate-limited and limited to the customer own order',()=>{
  const s=read('api/orders.js');
  assert.match(s,/o\.messages=msgs\[String\(o\.id\)\]\|\|\[\]/);
  assert.match(s,/o\.deposit_reject_reason=o\.order_status==='cancelled'/);
  const i=s.indexOf("action==='messages_read'"); assert.ok(i>0);
  const blk=s.slice(i,i+900);
  assert.match(blk,/rateLimit\(/); assert.match(blk,/customer_id=eq\./); assert.match(blk,/markRead/);
});
test('_lib.js: the cancel notification carries the deposit rejection reason when there is one',()=>{
  const s=read('api/_lib.js');
  const i=s.indexOf('async function notifyOrderStatus'); const blk=s.slice(i,i+1600);
  assert.match(blk,/deposit_reject_reason/); assert.match(blk,/سبب رفض التحويل/);
});

// ---- screens
test('staff + call-center screens: the 💬 button is on the order cards and the shared dialog script is loaded before them',()=>{
  const st=read('public/staff/js/04-orders.js');
  assert.equal((st.match(/msgOrder\('\$\{o\.id\}'\)/g)||[]).length,2,'active orders + scheduled (the status page has its own «رسالة العميل» button, see below)');
  assert.match(st,/data-on-click="stMsg\('\$\{o\.id\}'\)">رسالة العميل</,'status page: the button sends the status sentence');
  assert.match(st,/api\('branch_messages'/); assert.match(st,/api\('branch_message_send'/);
  const cc=read('public/call-center/js/02-nav-orders.js');
  assert.equal((cc.match(/msgOrder\('/g)||[]).length,2,'orders list + dispatch row');
  assert.match(cc,/has\('orders'\) \? `<button class="btn ghost" data-on-click="msgOrder/);
  for(const f of ['public/staff/index.html','public/call-center/index.html']){
    const h=read(f); const a=h.indexOf('/shared/branch-msg.js'), b=h.search(/\/(staff|call-center)\/js\/01-/); assert.ok(a>0&&b>a,f);
  }
});
test('shared dialog: escapes the history, 500-char box, no inline handlers (strict CSP)',()=>{
  const j=read('public/shared/branch-msg.js');
  assert.match(j,/maxlength="'\+MAX\+'"/); assert.match(j,/var MAX=500/); assert.ok(!/onclick=/.test(j));
  assert.match(j,/esc\(m\.text\)/);
});
const html=require('./_pages').page('public/track/index.html');
const grab=(from,to)=>{const i=html.indexOf(from); assert.ok(i>=0,from); const j=html.indexOf(to,i); assert.ok(j>i,to); return html.slice(i,j);};
const T=new Function(grab('function esc(s)','function qs(')+grab('function orderNum(o)','function orderRateHtml')+grab('function msgTime','const _msgReadSent')+';return {branchMsgsHtml};')();
test('track page: no messages -> nothing; messages are escaped, show who sent them and mark unread ones',()=>{
  assert.equal(T.branchMsgsHtml({order_number:'Order 007'}),'');
  assert.equal(T.branchMsgsHtml({order_number:'Order 007',messages:[]}),'');
  const h=T.branchMsgsHtml({order_number:'Order 007',messages:[{from:'الفرع',text:'<img src=x onerror=1>',created_at:'2026-10-10T10:00:00Z',unread:true},{from:'خدمة العملاء',text:'تمام',created_at:'2026-10-10T10:05:00Z',unread:false}]});
  assert.ok(h.includes('id="bm-007"')); assert.ok(h.includes('data-unread="1"')); assert.ok(h.includes('🔴 جديدة'));
  assert.ok(!h.includes('<img src=x'),'html is escaped'); assert.ok(h.includes('&lt;img')); assert.ok(h.includes('خدمة العملاء'));
  assert.ok(T.branchMsgsHtml({order_number:'Order 007',messages:[{from:'الفرع',text:'x',unread:false}]}).includes('data-unread="0"'));
});
test('track page: the cancel box shows the deposit rejection reason, and the box is drawn under the status',()=>{
  assert.match(html,/o\.deposit_reject_reason\?`<div[^>]*><b>سبب الرفض:<\/b> \$\{esc\(o\.deposit_reject_reason\)\}/);
  assert.match(html,/\$\{trackHtml\}\$\{cancelHtml\}\$\{branchMsgsHtml\(o\)\}/);
  assert.match(html,/action=messages_read/);
});
