// موظفو الفروع - مرحلة 3: الدخول من الدخول الداخلي + صفحة الفرع + زرار «جاهز» / «خرج للتوصيل».
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path'), {Readable}=require('stream');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const lib=require('../api/_lib');
let DB, PUSH;
const mk=(id,branch,type,status,extra)=>({id,order_number:'Order '+id.slice(1),branch_id:branch,order_type:type,order_status:status,payment_status:'cash',total:100,subtotal:90,delivery_fee:10,discount:0,created_at:'2026-11-04T10:00:00Z',business_date:'2026-11-04',customer_id:'c1',address:'شارع 1',...extra});
const setup=async()=>{
  const bh=await lib.hashCode('Branch#2026'), sh=await lib.hashCode('Staff#2026');
  PUSH=[];
  DB={branches:[{id:'b1',name:'دسوق',active:true},{id:'b2',name:'بلطيم',active:true}],
    branch_staff:[{id:'u1',branch_id:'b1',name:'أحمد',code_hash:bh,active:true}],
    staff:[{id:'s1',name:'موظف',phone:'01012345678',branch_id:'b1',role:'staff',active:true,code_hash:sh,all_branches:true}],
    customers:[{id:'c1',name:'علي',phone:'01099999999'}], audit_log:[],
    orders:[mk('o1','b1','pickup','preparing'),mk('o2','b1','delivery','preparing'),mk('o3','b2','pickup','preparing'),
      mk('o4','b1','delivery','new'),mk('o5','b1','pickup','out_for_delivery'),mk('o6','b1','delivery','delivered'),mk('o7','b1','pickup','cancelled')]};
  const run=async(q,opts={})=>{
    const [t,qs]=String(q).split('?'), pr=new URLSearchParams(qs||'');
    DB[t]=DB[t]||[]; const match=r=>[...pr].every(([k,v])=>{const m=/^eq\.(.*)$/.exec(v);return !m||['select','order','limit','on_conflict'].includes(k)||String(r[k])===m[1]});
    const m=opts.method||'GET';
    if(m==='POST'){const b=JSON.parse(opts.body);(Array.isArray(b)?b:[b]).forEach(r=>{if(t==='branch_staff'&&!r.id)r.id='00000000-0000-4000-8000-'+String(DB[t].length+1).padStart(12,'0');DB[t].push(r)});return null}
    if(m==='PATCH'){const hit=DB[t].filter(match);hit.forEach(r=>Object.assign(r,JSON.parse(opts.body)));return /representation/.test((opts.headers||{}).Prefer||'')?JSON.parse(JSON.stringify(hit)):null}
    if(m==='DELETE'){DB[t]=DB[t].filter(r=>!match(r));return null}
    const sel=pr.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
    return JSON.parse(JSON.stringify(DB[t].filter(match).slice(0,+pr.get('limit')||1e9))).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
  };
  lib.sb=run; lib.notifyOrderStatus=async(id,status)=>{PUSH.push({id,status})};
  global.fetch=async url=>({ok:true,status:200,text:async()=>JSON.stringify(await run(String(url).split('/rest/v1/')[1]))});
};
const call=(handler,url,body,token,method)=>new Promise(resolve=>{
  const req=Readable.from([Buffer.from(JSON.stringify(body||{}))]); req.url=url; req.method=method||(body===undefined?'GET':'POST'); req.headers={'x-forwarded-for':'4.4.4.'+Math.floor(Math.random()*250)}; if(token)req.headers.authorization='Bearer '+token;
  const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}};
  Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}}));
});
let staff; const getStaff=()=>staff||(staff=require('../api/staff'));
const loginBranch=async()=>{const r=await call(getStaff(),'/api/staff?action=branch_login',{branch_id:'b1',name:'أحمد',code:'Branch#2026'}); assert.equal(r.status,200); return r.json.token};
const ord=id=>DB.orders.find(o=>o.id===id);

test('الفرع بيشوف أوردرات فرعه بس، وماينفعش يختار فرع تاني من الرابط',async()=>{
  await setup(); const t=await loginBranch();
  let r=await call(getStaff(),'/api/staff?action=orders',undefined,t); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.deepEqual(r.json.data.map(o=>o.id).sort(),['o1','o2','o4','o5','o6','o7']); assert.ok(!r.json.data.some(o=>o.branch_id==='b2'));
  r=await call(getStaff(),'/api/staff?action=orders&branch=b2',undefined,t); assert.ok(!r.json.data.some(o=>o.branch_id==='b2'),'?branch=b2 مابيفتحش فرع تاني');
  r=await call(getStaff(),'/api/staff?action=orders&branch=all',undefined,t); assert.ok(!r.json.data.some(o=>o.branch_id==='b2'),'ولا "كل الفروع"');
  assert.equal(r.json.data.find(o=>o.id==='o1').status,'preparing');
});

test('«جاهز» لأوردر استلام من الفرع و«خرج للتوصيل» لأوردر توصيل: نفس الحالة، إشعار للعميل، واتسجّل باسم الموظف',async()=>{
  await setup(); const t=await loginBranch();
  for(const id of ['o1','o2']){
    const r=await call(getStaff(),'/api/staff?action=order_ready',{id},t); assert.equal(r.status,200,id+JSON.stringify(r.json));
    assert.equal(ord(id).order_status,'out_for_delivery'); assert.ok(ord(id).out_for_delivery_at,'وقت الخروج اتسجّل');
  }
  assert.deepEqual(PUSH,[{id:'o1',status:'out_for_delivery'},{id:'o2',status:'out_for_delivery'}],'إشعار لكل أوردر (للاستلام: «جاهز للاستلام» من نفس الدالة)');
  assert.equal(DB.audit_log.length,2); assert.equal(DB.audit_log[0].actor_type,'branch'); assert.equal(DB.audit_log[0].actor_name,'أحمد'); assert.equal(DB.audit_log[0].branch_id,'b1'); assert.equal(DB.audit_log[0].order_id,'o1');
  // الأوردرات خرجت من التوزيع (مابقتش جاري التحضير) فبتروح للأرشيف
  const r=await call(getStaff(),'/api/staff?action=orders',undefined,t); assert.ok(!r.json.data.some(o=>o.status==='preparing'));
});

test('أوردر فرع تاني: مرفوض (403) ومفيش تغيير ولا إشعار',async()=>{
  await setup(); const t=await loginBranch();
  const r=await call(getStaff(),'/api/staff?action=order_ready',{id:'o3'},t); assert.equal(r.status,403); assert.equal(ord('o3').order_status,'preparing'); assert.equal(PUSH.length,0);
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'nope'},t)).status,404);
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{},t)).status,400);
});

test('لو الأوردر مش «جاري التحضير» (جديد / خرج / اتسلّم / اتلغى) بيترفض 409 ومايتغيّرش، والضغطة التانية على نفس الأوردر مابتبعتش إشعار تاني',async()=>{
  await setup(); const t=await loginBranch();
  for(const [id,st] of [['o4','new'],['o5','out_for_delivery'],['o6','delivered'],['o7','cancelled']]){
    const r=await call(getStaff(),'/api/staff?action=order_ready',{id},t); assert.equal(r.status,409,id); assert.match(r.json.error,/اتغيّرت/); assert.equal(ord(id).order_status,st);
  }
  assert.equal(PUSH.length,0);
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t)).status,200);
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t)).status,409,'ضغطة تانية');
  assert.equal(PUSH.length,1);
});

test('الحماية: اليوم مقفول / الأوردر مقفول / عربون منتظر = مرفوض ومفيش تغيير',async()=>{
  await setup(); const t=await loginBranch(); const DC=require('../api/_dayclose'), DP=require('../api/_deposit'), keep={d:DC.dayErr,l:DC.lockErr,w:DP.waitErr};
  try{
    DC.dayErr=async()=>[423,'اليوم مقفول']; let r=await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t); assert.equal(r.status,423); DC.dayErr=keep.d;
    DC.lockErr=async()=>[423,'الأوردر مقفول']; r=await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t); assert.equal(r.status,423); DC.lockErr=keep.l;
    DP.waitErr=async()=>[409,'مستني عربون']; r=await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t); assert.equal(r.status,409); DP.waitErr=keep.w;
  }finally{DC.dayErr=keep.d;DC.lockErr=keep.l;DP.waitErr=keep.w}
  assert.equal(ord('o1').order_status,'preparing'); assert.equal(PUSH.length,0);
});

test('الفرع مايقدرش يعمل أي حاجة تانية: يرجّع للتوزيع / يلغي / يعدّل / تسليم / شيفتات / شكاوى (403)، ولازم POST',async()=>{
  await setup(); const t=await loginBranch();
  for(const a of ['order_restore','order_status','order_confirm','order_edit','order_cancel','start_shift','end_shift','complaints','stops_set','day_end','payment_review','deposit_decide','reports','archive','me','login'])
    assert.notEqual((await call(getStaff(),'/api/staff?action='+a,{id:'o1',status:'delivered'},t)).status,200,a);
  assert.equal((await call(getStaff(),'/api/staff?action=order_restore',{id:'o5'},t)).status,403);
  assert.equal((await call(getStaff(),'/api/staff?action=order_status',{id:'o1',status:'delivered'},t)).status,403);
  assert.equal(ord('o5').order_status,'out_for_delivery'); assert.equal(ord('o1').order_status,'preparing');
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',undefined,t,'GET')).status,405);
});

test('زرار «جاهز» مش متاح لموظف المقر ولا من غير توكن ولا بتوكن حساب موقوف',async()=>{
  await setup(); const staffTok=lib.issue('staff','s1',{cs:lib.codeStamp(DB.staff[0].code_hash)});
  assert.notEqual((await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},staffTok)).status,200); assert.equal(ord('o1').order_status,'preparing');
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'})).status,401);
  const t=await loginBranch(); DB.branch_staff[0].active=false;
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t)).status,401); assert.equal((await call(getStaff(),'/api/staff?action=orders',undefined,t)).status,401);
  assert.equal(ord('o1').order_status,'preparing');
});

test('موظف المقر لسه شغال زي ما هو (orders بتاعته لسه بتشوف كل الفروع)',async()=>{
  await setup(); const staffTok=lib.issue('staff','s1',{cs:lib.codeStamp(DB.staff[0].code_hash)});
  const r=await call(getStaff(),'/api/staff?action=orders',undefined,staffTok); assert.equal(r.status,200); assert.ok(r.json.data.some(o=>o.branch_id==='b2'));
});

test('الصفحات: زرار «الفرع» في الدخول الداخلي، رابط /branch، وصفحة الفرع (جاهز / خرج للتوصيل، تأكيد، جاري التحضير بس)',()=>{
  const hub=R('public/internal/js/inline-1.js'); assert.match(hub,/label:'الفرع'.*\.\.\/branch\/index\.html/); assert.match(hub,/\[0,1,2,3\]\.map/);
  assert.match(R('vercel.json'),/"source": "\/branch"[\s\S]{0,60}"destination": "\/branch\/index\.html"/); assert.match(R('server.js'),/'\/branch':'\/branch\/index\.html'/);
  const h=R('public/branch/index.html'); for(const s of ['id="loginBranch"','id="loginName"','id="code"','data-on-click="login()"','/branch/branch.js'])assert.ok(h.includes(s),s);
  const j=R('public/branch/branch.js'); for(const s of ["pick?'جاهز':'خرج للتوصيل'","o.status==='preparing'",'confirm(',"api('order_ready'",'branch_login','branch_branches','sessionStorage'])assert.ok(j.includes(s),s);
  assert.doesNotMatch(j,/api\('order_(restore|status|cancel|confirm|edit)'|sdpRestore|sdpNotReceived|رجّع للتوزيع|عدم الاستلام/,'صفحة الفرع مفيهاش رجّع للتوزيع ولا إلغاء ولا عدم استلام');
});

// ---------------- المرحلة 4: الأرشيف والموقوف حاليًا ----------------
test('الأرشيف: أوردرات فرعه بس (حتى لو الفترة مفتوحة)، والفلتر بالتاريخ بيتبعت للسيرفر، ومفيش رجّع للتوزيع',async()=>{
  await setup(); const t=await loginBranch();
  const r=await call(getStaff(),'/api/staff?action=orders&from=2026-11-04&to=2026-11-04',undefined,t); assert.equal(r.status,200);
  assert.ok(r.json.data.length>0&&r.json.data.every(o=>o.branch_id==='b1'),'أوردرات فرعه بس');
  assert.ok(['delivered','cancelled','out_for_delivery'].every(s=>r.json.data.some(o=>o.status===s)),'بيرجّع المنتهي والخارج');
  assert.equal((await call(getStaff(),'/api/staff?action=order_restore',{id:'o5'},t)).status,403);
  assert.equal(ord('o5').order_status,'out_for_delivery','الأوردر الخارج مابيرجعش للتوزيع');
});

test('الموقوف حاليًا: فرعه بس (مناطق وأصناف وملاحظات)، وقراءة بس',async()=>{
  await setup();
  DB.branches.forEach(b=>b.show_staff=true);
  DB.delivery_areas=[{id:'a1',name:'منطقة دسوق المقفولة',active:false,branch_id:'b1'},{id:'a2',name:'منطقة دسوق الشغالة',active:true,branch_id:'b1'},{id:'a3',name:'منطقة بلطيم المقفولة',active:false,branch_id:'b2'}];
  DB.order_note_stops=[{kind:'branch',target_id:'',branch_id:'b1'},{kind:'branch',target_id:'',branch_id:'*'},{kind:'branch',target_id:'',branch_id:'b2'}];
  const t=await loginBranch();
  const op=await call(getStaff(),'/api/staff?action=operational',undefined,t); assert.equal(op.status,200,JSON.stringify(op.json));
  const areas=op.json.cms.delivery_areas.map(a=>a.name); assert.deepEqual(areas.sort(),['منطقة دسوق الشغالة','منطقة دسوق المقفولة'].sort(),'مناطق فرعه بس');
  assert.deepEqual(op.json.cms.branches.map(b=>b.id),['b1'],'فرعه بس');
  const ns=await call(getStaff(),'/api/staff?action=note_stops_list',undefined,t); assert.equal(ns.status,200,JSON.stringify(ns.json));
  assert.deepEqual(ns.json.data.stops.map(s=>s.all).sort(),[false,true],'ملاحظات فرعه + اللي لكل الفروع بس (مش فرع تاني)');
  for(const a of ['stops_set','area_set','note_stop_set','stops_list','areas_list','stop_toggle'])assert.equal((await call(getStaff(),'/api/staff?action='+a,{},t)).status,403,a);
});

test('صفحة الفرع: تابات (التوزيع / الأرشيف / الموقوف حاليًا) والرسيد، من غير أي زرار تعديل',()=>{
  const h=R('public/branch/index.html'); for(const s of ["bTab('dispatch')","bTab('archive')","bTab('stopped')",'id="arcDay"','id="arcMonth"','id="arcQ"','id="archiveList"','id="stoppedList"','/shared/receipt.js'])assert.ok(h.includes(s),s);
  const j=R('public/branch/branch.js'); for(const s of ["api('operational')","api('note_stops_list')","api('orders',{},'from='","openReceipt","MaxsReceipt.remember",'الموقوف'])assert.ok(j.includes(s),s);
  assert.doesNotMatch(j,/stops_set|area_set|note_stop_set|stop_toggle/,'قراءة بس');
});

test('سجل العمليات: ضغطة الفرع بتظهر «موظف فرع» وموظف المقر بيفضل «موظف»',()=>{
  assert.match(R('public/admin/js/08c-audit.js'),/staff: 'موظف', branch: 'موظف فرع'/); assert.match(R('public/call-center/js/10-audit.js'),/staff:'موظف',branch:'موظف فرع'/);
});

test('تجربة كاملة: الإدارة تضيف موظف فرع ← يدخل من صفحة الفرع ← يدوس «جاهز» ← موظف المقر والكول سنتر يشوفوا التغيير ← السجل ← الإدارة توقفه فيتفصل',async()=>{
  await setup(); DB.branch_staff=[]; DB.admins=[{id:'a1',name:'مدير',phone:'1',code_hash:await lib.hashCode('Admin#2026'),active:true}];
  const adminTok=lib.issue('admin','a1',{cs:lib.codeStamp(DB.admins[0].code_hash)}); const site=require('../api/site');
  // 1) الإدارة تضيف الموظف
  let r=await call(site,'/api/site?action=branch_staff_save',{branch_id:'b1',name:'محمود',code:'Dessouk#2026',active:true},adminTok); assert.equal(r.status,200,JSON.stringify(r.json));
  const uid=r.json.branch_staff[0].id;
  // 2) الموظف يدخل من صفحة الفرع (قايمة الفروع ← دخول)
  r=await call(getStaff(),'/api/staff?action=branch_branches'); assert.ok(r.json.data.some(b=>b.id==='b1'));
  r=await call(getStaff(),'/api/staff?action=branch_login',{branch_id:'b1',name:'محمود',code:'Dessouk#2026'}); assert.equal(r.status,200); const t=r.json.token; assert.equal(r.json.user.branch_name,'دسوق');
  // 3) يشوف أوردرات فرعه ويدوس «جاهز» على الاستلام و«خرج للتوصيل» على التوصيل
  r=await call(getStaff(),'/api/staff?action=orders',undefined,t); const prep=r.json.data.filter(o=>o.status==='preparing'); assert.deepEqual(prep.map(o=>[o.id,o.order_type]).sort(),[['o1','pickup'],['o2','delivery']]);
  assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'o1'},t)).status,200); assert.equal((await call(getStaff(),'/api/staff?action=order_ready',{id:'o2'},t)).status,200);
  // 4) موظف المقر شايف نفس الأوردرين خرجوا، والعميل اتبعتله إشعار، والفرع التاني ماتأثرش
  const staffTok=lib.issue('staff','s1',{cs:lib.codeStamp(DB.staff[0].code_hash)}); r=await call(getStaff(),'/api/staff?action=orders',undefined,staffTok);
  assert.deepEqual(['o1','o2'].map(id=>r.json.data.find(o=>o.id===id).status),['out_for_delivery','out_for_delivery']); assert.equal(r.json.data.find(o=>o.id==='o3').status,'preparing');
  assert.deepEqual(PUSH.map(p=>p.id),['o1','o2']);
  // 5) سجل العمليات: باسمه ونوع «branch»
  assert.deepEqual(DB.audit_log.filter(a=>a.actor_type==='branch').map(a=>[a.actor_name,a.order_id,a.branch_id]),[['محمود','o1','b1'],['محمود','o2','b1']]);
  // 6) الإدارة توقفه: التوكن بيبطل فورًا
  assert.equal((await call(site,'/api/site?action=branch_staff_save',{id:uid,branch_id:'b1',name:'محمود',active:false},adminTok)).status,200);
  assert.equal((await call(getStaff(),'/api/staff?action=orders',undefined,t)).status,401);
});
