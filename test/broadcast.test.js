// إشعارات جماعية للعملاء: الوصول، تقييد الفرع، الإرسال، تنضيف الاشتراكات الميتة، التسجيل في السجل، وتوصيل الشاشة.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path'),Module=require('module');
process.env.SUPABASE_URL='http://fake.supabase';process.env.SUPABASE_SERVICE_ROLE_KEY='x'.repeat(40);process.env.MAXS_TOKEN_SECRET='s'.repeat(32);
process.env.VAPID_PUBLIC_KEY='pub';process.env.VAPID_PRIVATE_KEY='priv';
const root=path.join(__dirname,'..'),R=f=>fs.readFileSync(path.join(root,f),'utf8');
const pushed=[];let dead=new Set(),broken=new Set();
const wpStub={setVapidDetails(){},async sendNotification(sub,payload){
  if(dead.has(sub.endpoint)){const e=new Error('gone');e.statusCode=410;throw e}
  if(broken.has(sub.endpoint)){const e=new Error('boom');e.statusCode=500;throw e}
  pushed.push({endpoint:sub.endpoint,payload:JSON.parse(payload)})}};
const origLoad=Module._load;Module._load=function(r,...a){return r==='web-push'?wpStub:origLoad.call(this,r,...a)};

const DB={orders:[],push_subscriptions:[],branches:[],audit_log:[]};let seq=0;
global.fetch=async(url,opts={})=>{
  const u=new URL(url),p=u.pathname.replace('/rest/v1/',''),q=u.searchParams,method=opts.method||'GET';
  const ok=d=>({ok:true,status:200,text:async()=>JSON.stringify(d)});
  if(p==='audit_log'&&method==='POST'){JSON.parse(opts.body).forEach(r=>DB.audit_log.push(Object.assign({id:++seq},r)));return ok(null)}
  const tbl=DB[p];if(!Array.isArray(tbl))return {ok:false,status:404,text:async()=>'{"message":"no table"}'};
  let rows=tbl.slice();
  for(const [k,v] of q.entries()){
    if(['select','order','limit','offset'].includes(k))continue;
    const [op,...rest]=v.split('.'),val=rest.join('.');
    if(op==='eq')rows=rows.filter(r=>String(r[k])===val);
    else if(op==='not'&&val==='is.null'||v==='not.is.null')rows=rows.filter(r=>r[k]!=null);
  }
  if(method==='DELETE'){const id=q.get('id').slice(3);const i=DB[p].findIndex(r=>String(r.id)===id);if(i>=0)DB[p].splice(i,1);return ok(null)}
  const off=Number(q.get('offset')||0),lim=Number(q.get('limit')||1e9);return ok(rows.slice(off,off+lim));
};
const BC=require('../api/_broadcast'),AUD=require('../api/_audit');
function seed(){
  for(const k of ['orders','push_subscriptions','branches','audit_log'])DB[k].length=0;pushed.length=0;dead=new Set();broken=new Set();
  DB.branches.push({id:'b1',name:'المعادي'},{id:'b2',name:'مدينة نصر'});
  // c1: طلب من b1 وجهازين | c2: طلب من b2 | c3: طلب من الفرعين | c4: ماطلبش حاجة | c5: طلب من b1 بس مش مشترك
  DB.orders.push({id:'1',customer_id:'c1',branch_id:'b1'},{id:'2',customer_id:'c2',branch_id:'b2'},{id:'3',customer_id:'c3',branch_id:'b1'},{id:'4',customer_id:'c3',branch_id:'b2'},{id:'5',customer_id:'c5',branch_id:'b1'},{id:'6',customer_id:null,branch_id:'b1'});
  const sub=(id,owner,kind='customer')=>DB.push_subscriptions.push({id,owner_id:owner,kind,sub:{endpoint:'https://e/'+id,keys:{p256dh:'a',auth:'b'}}});
  sub('s1','c1');sub('s2','c1');sub('s3','c2');sub('s4','c3');sub('s5','c4');sub('s6','staff1','staff');sub('s7','cc1','callcenter');
}

test('clean: title and message are required, trimmed and capped',()=>{
  assert.ok(BC.clean({title:'',body:'x'}).err);assert.ok(BC.clean({title:'x',body:'  '}).err);
  const m=BC.clean({title:' عيد   أضحى  سعيد ',body:'ب'.repeat(500)});
  assert.equal(m.title,'عيد أضحى سعيد');assert.equal(m.body.length,BC.MAX_BODY);
});
test('preview: everyone = all customer subscriptions (staff/call-center devices never counted)',async()=>{
  seed();assert.deepEqual(await BC.preview(''),{customers:4,devices:5});
});
test('preview: a branch = customers who ordered from it before AND are subscribed',async()=>{
  seed();
  assert.deepEqual(await BC.preview('b1'),{customers:2,devices:3},'c1 (2 devices) + c3 (1 device); c5 ordered but is not subscribed');
  assert.deepEqual(await BC.preview('b2'),{customers:2,devices:2},'c2 + c3');
  assert.deepEqual(await BC.preview('nope'),{customers:0,devices:0});
});
test('send: delivers the exact title/message/link to the right devices only',async()=>{
  seed();
  const r=await BC.send({title:'عيد سعيد',body:'كل سنة وانتو طيبين',branchId:'b2'});
  assert.equal(r.devices,2);assert.equal(r.sent,2);assert.equal(r.reached,2);assert.equal(r.unsent,0);
  assert.deepEqual(pushed.map(p=>p.endpoint).sort(),['https://e/s3','https://e/s4']);
  assert.equal(pushed[0].payload.title,'عيد سعيد');assert.equal(pushed[0].payload.body,'كل سنة وانتو طيبين');assert.equal(pushed[0].payload.url,'/menu');
});
test('send: dead subscriptions are removed, real failures are counted, nothing throws',async()=>{
  seed();dead.add('https://e/s2');broken.add('https://e/s3');
  const r=await BC.send({title:'t',body:'b',branchId:''});
  assert.equal(r.sent,3);assert.equal(r.gone,1);assert.equal(r.failed,1);assert.equal(r.reached,3,'c1 still reached through s1');
  assert.ok(!DB.push_subscriptions.some(s=>s.id==='s2'),'410 subscription deleted');assert.ok(DB.push_subscriptions.some(s=>s.id==='s3'),'a temporary failure keeps the subscription');
});
test('send: refuses cleanly when VAPID keys are missing',async()=>{
  seed();const k=process.env.VAPID_PRIVATE_KEY;delete process.env.VAPID_PRIVATE_KEY;
  try{await assert.rejects(()=>BC.send({title:'t',body:'b',branchId:''}),e=>e.status===503&&/VAPID/.test(e.message))}finally{process.env.VAPID_PRIVATE_KEY=k}
});

test('every send is written to the operations log with who, audience and how many were reached',async()=>{
  seed();
  const req={method:'POST',url:'/api/callcenter?action=notify_send',__body:{title:'عيد سعيد',body:'كل سنة وانتو طيبين',audience:'b2',confirm:true}},res={statusCode:200,end(){}};
  await AUD.hook(req,res,'callcenter',{id:'m1',name:'منى',branch_id:null},'notify_send');
  await new Promise(r=>{const o=res.end;res.end=function(c){o.call(this,c);r()};res.end(JSON.stringify({ok:true,customers:2,devices:2,reached:2,failed:0,unsent:0}))});await new Promise(r=>setTimeout(r,5));
  const row=DB.audit_log[0];assert.equal(row.op,'notification_send');assert.equal(row.branch_id,'b2');assert.equal(row.actor_name,'منى');
  assert.match(row.summary,/عيد سعيد/);assert.match(row.summary,/2 عميل/);assert.match(row.summary,/مدينة نصر/);
  assert.equal(AUD.LABELS.notification_send,'إرسال إشعار للعملاء');
  // مدير مربوط بفرع: الفرع بيتاخد من حسابه حتى لو الـ body قال حاجة تانية
  DB.audit_log.length=0;const r2={method:'POST',url:'/x?action=notify_send',__body:{title:'t',body:'b',audience:'all'}},s2={statusCode:200,end(){}};
  await AUD.hook(r2,s2,'callcenter',{id:'m2',name:'علي',branch_id:'b1'},'notify_send');
  await new Promise(r=>{const o=s2.end;s2.end=function(c){o.call(this,c);r()};s2.end(JSON.stringify({ok:true,reached:1}))});await new Promise(r=>setTimeout(r,5));
  assert.equal(DB.audit_log[0].branch_id,'b1');assert.match(DB.audit_log[0].summary,/المعادي/);
});

test('wiring: server enforces permission, branch lock, explicit confirm and rate limit; screen and tab exist',()=>{
  const cc=R('api/callcenter.js'),i=cc.indexOf("action==='notify_preview'"),seg=cc.slice(i,i+1800);
  assert.ok(i>0);
  assert.match(seg,/has\('customers'\)/);
  assert.match(seg,/manager\.branch_id\?String\(manager\.branch_id\):/,'a branch manager is locked to his own branch on the server');
  assert.match(seg,/b\.confirm!==true/);assert.match(seg,/rateLimit\(req,res,'cc_notify:'/);
  assert.ok(seg.indexOf("notify_preview'")<seg.indexOf('b.confirm!==true'),'preview is allowed without confirm, send is not');
  assert.match(R('public/call-center/js/02-nav-orders.js'),/\['notify','📣','إشعارات للعملاء','customers'\]/);
  assert.match(R('public/call-center/js/02-nav-orders.js'),/notify:loadNotify/);
  assert.match(R('public/call-center/index.html'),/11-notify\.js/);
  const ui=R('public/call-center/js/11-notify.js');
  assert.match(ui,/هتوصل لـ/);assert.match(ui,/confirm:true/);assert.match(ui,/ntf\.preview=null;\s*ntf\.result=null/,'editing the text cancels the previous count');
  assert.match(R('vercel.json'),/"api\/callcenter\.js"[\s\S]{0,40}maxDuration/);
});
