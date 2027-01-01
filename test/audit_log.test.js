// سجل العمليات: التسجيل (hook) والقراءة (list) والتقييد بالفرع — على داتابيز وهمية في الذاكرة.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
process.env.SUPABASE_URL='http://fake.supabase';process.env.SUPABASE_SERVICE_ROLE_KEY='x'.repeat(40);process.env.MAXS_TOKEN_SECRET='s'.repeat(32);
const root=path.join(__dirname,'..'),R=f=>fs.readFileSync(path.join(root,f),'utf8');

// ---- mini PostgREST ----
const DB={audit_log:[],orders:[],menu_items:[],menu_categories:[],offers:[],delivery_areas:[],branches:[],hash:'h1',failInsert:false};
let seq=0;
global.fetch=async(url,opts={})=>{
  const u=new URL(url),p=u.pathname.replace('/rest/v1/',''),q=u.searchParams,method=opts.method||'GET';
  const ok=d=>({ok:true,status:200,text:async()=>JSON.stringify(d)}),bad=(s,m)=>({ok:false,status:s,text:async()=>JSON.stringify({message:m})});
  if(p==='rpc/audit_settings_hash')return ok(DB.hash);
  if(p==='audit_log'&&method==='POST'){if(DB.failInsert)return bad(500,'boom');JSON.parse(opts.body).forEach(r=>DB.audit_log.push(Object.assign({id:++seq,created_at:new Date(1e12+seq*1000).toISOString()},r)));return ok(null)}
  const tbl=DB[p];if(!Array.isArray(tbl))return bad(404,'no table '+p);
  let rows=tbl.slice();
  for(const [k,v] of q.entries()){
    if(['select','order','limit','offset'].includes(k))continue;
    const [op,...rest]=v.split('.'),val=rest.join('.');
    if(op==='eq')rows=rows.filter(r=>String(r[k])===val);
    else if(op==='in')rows=rows.filter(r=>val.replace(/^\(|\)$/g,'').split(',').map(decodeURIComponent).includes(String(r[k])));
    else if(op==='gte')rows=rows.filter(r=>r[k]>=val);
    else if(op==='lt')rows=rows.filter(r=>r[k]<val);
  }
  if(q.get('order')&&q.get('order').startsWith('created_at.desc'))rows.sort((a,b)=>b.id-a.id);
  const off=Number(q.get('offset')||0),lim=Number(q.get('limit')||1e9);
  return ok(rows.slice(off,off+lim));
};
const AUD=require('../api/_audit');

function mk(method,url,body){const req={method,url,headers:{}};if(body)req.__body=body;const res={statusCode:200,ended:null,end(c){this.ended=c===undefined?'':c;return this}};return {req,res}}
async function run(surface,actor,action,body,{status=200,reply={ok:true},method='POST'}={}){
  const {req,res}=mk(method,'/api/x?action='+action,body);
  await AUD.hook(req,res,surface,actor,action);
  res.statusCode=status;
  const p=new Promise(r=>{const o=res.end;res.end=function(c){const x=o.call(this,c);r();return x}});
  res.end(JSON.stringify(reply));
  await p;await new Promise(r=>setTimeout(r,5));return res;
}
const reset=()=>{DB.audit_log.length=0;DB.orders.length=0;DB.failInsert=false;DB.hash='h1';
  DB.orders.push({id:'o1',order_number:'Order 05',branch_id:'b1'},{id:'o2',order_number:'Order 07',branch_id:'b2'});};

test('staff cancel is logged with order number, branch and who did it',async()=>{
  reset();
  const res=await run('staff',{id:'s1',name:'أحمد',branch_id:'b1'},'order_status',{id:'o1',status:'cancelled',reason:'العميل غيّر رأيه'});
  assert.ok(res.ended!==null,'response must still be sent');
  assert.equal(DB.audit_log.length,1);
  const r=DB.audit_log[0];
  assert.equal(r.op,'order_cancel');assert.equal(r.actor_type,'staff');assert.equal(r.actor_name,'أحمد');
  assert.equal(r.order_number,'Order 05');assert.equal(r.branch_id,'b1');
  assert.match(r.summary,/#05/);assert.match(r.summary,/العميل غيّر رأيه/);
});
test('status change, deposit approve/reject and payment review each get their own op',async()=>{
  reset();const A={id:'c1',name:'منى',branch_id:null};
  await run('callcenter',A,'order_status',{id:'o2',status:'delivered'});
  await run('callcenter',A,'deposit_decide',{id:'o2',approved:true});
  await run('callcenter',A,'deposit_decide',{id:'o2',approved:false,reason:'مفيش تحويل'});
  await run('staff',{id:'s1',name:'أحمد',branch_id:'b1'},'payment_review',{id:'o1',approved:false});
  assert.deepEqual(DB.audit_log.map(r=>r.op),['order_status','deposit_approve','deposit_reject','payment_reject']);
  assert.equal(DB.audit_log[0].branch_id,'b2');                       // الفرع من الأوردر مش من المدير
  assert.match(DB.audit_log[0].summary,/تم التسليم/);
  assert.match(DB.audit_log[2].summary,/مفيش تحويل/);
});
test('nothing is logged for failed, read-only or unlisted actions',async()=>{
  reset();
  await run('staff',{id:'s1',name:'أ'},'order_status',{id:'o1',status:'delivered'},{status:403,reply:{error:'x'}});
  await run('staff',{id:'s1',name:'أ'},'order_status',{id:'o1',status:'delivered'},{reply:{error:'x'}});
  await run('staff',{id:'s1',name:'أ'},'payment_review',{},{method:'GET'});
  await run('staff',{id:'s1',name:'أ'},'orders',{});
  await run('callcenter',{id:'c1',name:'م'},'complaint_reply',{id:'z'});
  assert.equal(DB.audit_log.length,0);
});
test('a logging failure never blocks or changes the real response',async()=>{
  reset();DB.failInsert=true;
  const res=await run('staff',{id:'s1',name:'أ',branch_id:'b1'},'order_status',{id:'o1',status:'delivered'},{reply:{ok:true,keep:'me'}});
  assert.equal(JSON.parse(res.ended).keep,'me');
});
test('account saves never store the login code or phone',async()=>{
  reset();
  await run('admin',{id:'a1',name:'المدير'},'staff_save',{name:'سارة',phone:'01012345678',code:'998877',branch_id:'b1'});
  const r=DB.audit_log[0];assert.equal(r.op,'account_save');
  const dump=JSON.stringify(r);assert.ok(!/998877|01012345678/.test(dump),'secret leaked into the log: '+dump);
  assert.match(r.summary,/سارة/);assert.equal(r.branch_id,'b1');
});
test('admin save logs only real changes (price before/after) and settings change by hash',async()=>{
  reset();DB.menu_items.push({id:'i1',name:'برجر',price:100,prices:null},{id:'i2',name:'بطاطس',price:30,prices:null});
  DB.offers.push({id:'f1',title:'عرض العيلة',price:200});DB.hash='h1';
  const {req,res}=mk('POST','/api/site?action=save',{});
  await AUD.hook(req,res,'admin',{id:'a1',name:'المدير'},'save');
  // الحفظ بيغيّر سعر البرجر ويضيف صنف ويغيّر الإعدادات
  DB.menu_items[0].price=120;DB.menu_items.push({id:'i3',name:'ناجتس',price:60,prices:null});DB.hash='h2';
  await new Promise(r=>{const o=res.end;res.end=function(c){o.call(this,c);r()};res.end('{"ok":true}')});await new Promise(r=>setTimeout(r,5));
  const ops=DB.audit_log.map(r=>r.op).sort();
  assert.deepEqual(ops,['item_add','price_change','settings_save']);
  assert.match(DB.audit_log.find(r=>r.op==='price_change').summary,/من 100 إلى 120/);
  // حفظ تاني من غير تغيير = مفيش سطور
  const n=DB.audit_log.length;const b=mk('POST','/api/site?action=save',{});
  await AUD.hook(b.req,b.res,'admin',{id:'a1',name:'المدير'},'save');
  await new Promise(r=>{const o=b.res.end;b.res.end=function(c){o.call(this,c);r()};b.res.end('{"ok":true}')});await new Promise(r=>setTimeout(r,5));
  assert.equal(DB.audit_log.length,n);
});
test('call-center price edit is logged as a price change',async()=>{
  reset();DB.menu_items.length=0;DB.menu_items.push({id:'i1',name:'برجر',price:100});
  await run('callcenter',{id:'c1',name:'منى',branch_id:null},'menu_save',{item:{id:'i1',price:130}});
  const r=DB.audit_log[0];assert.equal(r.op,'price_change');assert.equal(r.target,'برجر');assert.match(r.summary,/130/);
});

test('list: branch-locked manager sees only his branch; admin sees all and can filter',async()=>{
  reset();
  const A={id:'s1',name:'أحمد'};
  await run('staff',{...A,branch_id:'b1'},'order_status',{id:'o1',status:'delivered'});
  await run('staff',{...A,branch_id:'b2'},'order_status',{id:'o2',status:'delivered'});
  await run('admin',{id:'a1',name:'المدير'},'shift_config_set',{maxHours:12,graceMinutes:10});   // عملية عامة (من غير فرع)
  const all=await AUD.list({},'');assert.equal(all.data.length,3);
  const b1=await AUD.list({},'b1');assert.equal(b1.data.length,1);assert.equal(b1.data[0].order_number,'#05');
  assert.equal((await AUD.list({branch_id:'b2'},'')).data.length,1);
  assert.equal((await AUD.list({branch_id:'b2'},'b1')).data.length,1,'a locked manager cannot widen to another branch');
  assert.equal((await AUD.list({branch_id:'b2'},'b1')).data[0].order_number,'#05');
});
test('list: filters by employee, operation, order number (any spelling) and date; pages by 100',async()=>{
  reset();
  await run('staff',{id:'s1',name:'أحمد',branch_id:'b1'},'order_status',{id:'o1',status:'delivered'});
  await run('staff',{id:'s2',name:'علي',branch_id:'b1'},'order_status',{id:'o1',status:'cancelled'});
  assert.equal((await AUD.list({actor:'s2'},'')).data.length,1);
  assert.equal((await AUD.list({op:'order_cancel'},'')).data.length,1);
  assert.equal((await AUD.list({op:'not_a_real_op'},'')).data.length,2,'unknown op is ignored, not injected');
  for(const v of ['5','05','#05','Order 05'])assert.equal((await AUD.list({order:v},'')).data.length,2,v);
  assert.equal((await AUD.list({order:'7'},'')).data.length,0);
  assert.equal((await AUD.list({from:'2001-01-01',to:'2001-01-02'},'')).data.length,0);
  const m=await AUD.list({meta:1},'');assert.deepEqual(m.actors.map(a=>a.id).sort(),['s1','s2']);
  for(let i=0;i<110;i++)DB.audit_log.push({id:1000+i,created_at:new Date().toISOString(),actor_type:'staff',actor_id:'s9',actor_name:'x',op:'order_status',summary:'s'});
  const p1=await AUD.list({},'');assert.equal(p1.data.length,100);assert.equal(p1.has_more,true);
  assert.equal((await AUD.list({offset:100},'')).data.length,12);
});
test('list: tells the UI when the table has not been created yet',async()=>{
  const keep=DB.audit_log;delete DB.audit_log;
  try{const r=await AUD.list({},'');assert.equal(r.setup_needed,true);assert.deepEqual(r.data,[])}finally{DB.audit_log=keep}
});

test('wiring: all three APIs install the hook, the readers exist, and the UI has the tab',()=>{
  for(const f of ['api/site.js','api/callcenter.js','api/staff.js'])assert.match(R(f),/require\('\.\/_audit'\)\.hook\(req,res,(BU\?'branch':)?'(admin|callcenter|staff)'/,f);   // staff.js: حساب الفرع بيتسجّل باسم surface 'branch'
  assert.match(R('api/site.js'),/action==='audit_list'\)return json\(res,200,await require\('\.\/_audit'\)\.list\(body,''\)\)/);
  assert.match(R('api/callcenter.js'),/audit_list[\s\S]{0,300}list\(await readBody\(req\),scopeB\|\|''\)/,'call-center list must be locked to scopeB');
  for(const f of ['api/site.js','api/callcenter.js','api/staff.js'])assert.match(R(f),/req\.__body/,f+' must cache the body so the hook can read it');
  assert.match(R('public/admin/index.html'),/data-tab="audit"[\s\S]*id="panel-audit"[\s\S]*08c-audit\.js/);
  assert.match(R('public/admin/js/09-boot.js'),/'audit'[\s\S]{0,80}forEach/);assert.match(R('public/admin/js/09-boot.js'),/runAudit\(false\)/);
  assert.match(R('public/call-center/js/02-nav-orders.js'),/\['audit','📜','سجل العمليات','orders','reports'\]/);
  assert.match(R('public/call-center/js/02-nav-orders.js'),/audit:loadAudit/);
  assert.match(R('public/call-center/index.html'),/10-audit\.js/);
  const sql=R('supabase/schema.sql');assert.match(sql,/create table if not exists audit_log/);assert.match(sql,/audit_log enable row level security/);assert.match(sql,/audit_settings_hash/);
});
