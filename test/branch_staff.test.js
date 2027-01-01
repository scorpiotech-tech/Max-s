// موظفو الفرع - مرحلة 1: الدخول (الفرع + الاسم + الكود) والتوكن والعزل عن موظفي المقر والكول سنتر.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const lib=require('../api/_lib');

let DB;
const setup=async()=>{
  const h1=await lib.hashCode('Branch#2026'), h2=await lib.hashCode('Other#2026');
  DB={
    branches:[{id:'b1',name:'دسوق',active:true},{id:'b2',name:'بلطيم',active:true},{id:'b3',name:'الخليفة',active:false}],
    branch_staff:[
      {id:'u1',branch_id:'b1',name:'أحمد  علي',code_hash:h1,active:true},
      {id:'u2',branch_id:'b2',name:'سارة',code_hash:h2,active:true},
      {id:'u3',branch_id:'b1',name:'موقوف',code_hash:h1,active:false},
      {id:'u4',branch_id:'b3',name:'فرع مقفول',code_hash:h1,active:true}],
    staff:[]};
  lib.sb=async(q,opts={})=>{
    const [t,qs]=String(q).split('?'), pr=new URLSearchParams(qs||''); let rows=(DB[t]||[]).slice();
    for(const [k,v] of pr){ const m=/^eq\.(.*)$/.exec(v); if(m)rows=rows.filter(r=>String(r[k])===m[1]); }
    if(opts.method==='PATCH'){ rows.forEach(r=>Object.assign(r,JSON.parse(opts.body))); return null; }
    return JSON.parse(JSON.stringify(rows.slice(0,+pr.get('limit')||1e9)));
  };
};
const fresh=()=>{delete require.cache[require.resolve('../api/_branchstaff')];return require('../api/_branchstaff')};
const post=(handler,url,body,token)=>new Promise(resolve=>{
  const {Readable}=require('stream'); const req=Readable.from([Buffer.from(JSON.stringify(body||{}))]); req.url=url; req.method=body===undefined?'GET':'POST'; req.headers={'x-forwarded-for':'1.1.1.'+Math.floor(Math.random()*250)};
  if(token)req.headers.authorization='Bearer '+token;
  const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}};
  Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}}));
});
const login=(B,b)=>new Promise(resolve=>{const res={statusCode:200,setHeader(){},end(x){resolve({status:this.statusCode,json:x?JSON.parse(x):null})}};Promise.resolve(B.login({headers:{'x-forwarded-for':'2.2.2.'+Math.floor(Math.random()*250)}},res,b)).catch(e=>resolve({status:500,json:{error:e.message}}))});
const withTok=t=>({headers:{authorization:'Bearer '+t}});

test('الدخول بالفرع + الاسم + الكود بيرجّع توكن نوعه branch وبيانات الفرع من السيرفر',async()=>{
  await setup(); const B=fresh();
  const r=await login(B,{branch_id:'b1',name:'احمد علي'.replace('احمد','أحمد'),code:'Branch#2026'});
  assert.equal(r.status,200); assert.equal(r.json.user.branch_id,'b1'); assert.equal(r.json.user.branch_name,'دسوق');
  assert.equal(lib.auth(withTok(r.json.token),'branch').id,'u1'); assert.equal(lib.auth(withTok(r.json.token),'staff'),null);
  const me=await B.authBranch(withTok(r.json.token)); assert.equal(me.branch_id,'b1'); assert.equal(me.name,'أحمد  علي');
  assert.ok(DB.branch_staff[0].last_login_at,'آخر دخول اتسجّل');
});

test('الاسم بيتقارن من غير حساسية لحروف إنجليزي ولا مسافات زيادة',async()=>{
  await setup(); DB.branch_staff.push({id:'u9',branch_id:'b1',name:'Mohamed Ali',code_hash:await lib.hashCode('Branch#2026'),active:true}); const B=fresh();
  const r=await login(B,{branch_id:'b1',name:'  mohamed   ALI ',code:'Branch#2026'}); assert.equal(r.status,200); assert.equal(r.json.user.name,'Mohamed Ali');
});

test('كل حالات الرفض بترجع نفس الرسالة (محدش يعرف الاسم موجود ولا لأ)',async()=>{
  await setup(); const B=fresh(), msgs=new Set();
  for(const b of [
    {branch_id:'b1',name:'أحمد علي',code:'غلط#1234'},                    // كود غلط
    {branch_id:'b1',name:'مش موجود',code:'Branch#2026'},                 // اسم غلط
    {branch_id:'b2',name:'أحمد علي',code:'Branch#2026'},                 // اسم من فرع تاني
    {branch_id:'b1',name:'موقوف',code:'Branch#2026'},                     // حساب موقوف
    {branch_id:'b3',name:'فرع مقفول',code:'Branch#2026'},                 // الفرع نفسه مقفول
    {branch_id:'',name:'أحمد علي',code:'Branch#2026'},{branch_id:'b1',name:'',code:'x'},{branch_id:'b1',name:'أحمد علي',code:''}]){
    const r=await login(B,b); assert.equal(r.status,401,JSON.stringify(b)); msgs.add(r.json.error);
  }
  assert.deepEqual([...msgs],[B.BAD]);
});

test('الحساب مربوط بفرعه: مفيش دخول على فرع تاني حتى بنفس الكود',async()=>{
  await setup(); const B=fresh();
  const ok=await login(B,{branch_id:'b2',name:'سارة',code:'Other#2026'}); assert.equal(ok.json.user.branch_id,'b2');
  const no=await login(B,{branch_id:'b1',name:'سارة',code:'Other#2026'}); assert.equal(no.status,401);
});

test('التوكن بيبطل لما: الحساب يتوقف / الكود يتغيّر / الفرع يتقفل',async()=>{
  await setup(); const B=fresh(); const t=(await login(B,{branch_id:'b1',name:'أحمد علي',code:'Branch#2026'})).json.token;
  assert.ok(await B.authBranch(withTok(t)));
  DB.branch_staff[0].code_hash=await lib.hashCode('New#Code2026'); assert.equal(await B.authBranch(withTok(t)),null,'تغيير الكود');
  const t2=(await login(B,{branch_id:'b1',name:'أحمد علي',code:'New#Code2026'})).json.token; assert.ok(await B.authBranch(withTok(t2)));
  DB.branches[0].active=false; assert.equal(await B.authBranch(withTok(t2)),null,'الفرع اتقفل'); DB.branches[0].active=true;
  DB.branch_staff[0].active=false; assert.equal(await B.authBranch(withTok(t2)),null,'الحساب اتوقف');
  assert.equal(await B.authBranch({headers:{}}),null,'من غير توكن'); assert.equal(await B.authBranch(withTok('x.y')),null,'توكن مضروب');
});

test('عزل الأنواع: توكن الفرع مايفتحش staff / call-center / admin، وتوكن الموظف مايفتحش الفرع',async()=>{
  await setup(); const B=fresh(); const t=(await login(B,{branch_id:'b1',name:'أحمد علي',code:'Branch#2026'})).json.token;
  const staff=require('../api/staff'), cc=require('../api/callcenter');
  // توكن الفرع على API الموظفين: قايمة صغيرة بس مسموحة (orders / order_ready). أي إجراء تاني = 403 حتى لو الأكشن موجود عند الموظفين.
  for(const act of ['archive','order_status','order_confirm','order_restore','order_edit','stops_set','start_shift','complaints','me','reports','payment_review','deposit_decide']){ const r=await post(staff,'/api/staff?action='+act,{},t); assert.equal(r.status,403,'staff '+act); }
  const bad=await post(staff,'/api/staff?action=orders',{},'x.y.z'); assert.equal(bad.status,401,'توكن مضروب');
  const c=await post(cc,'/api/callcenter?action=orders',undefined,t); assert.equal(c.status,401,'callcenter');
  const staffTok=lib.issue('staff','s1'); assert.equal(await B.authBranch(withTok(staffTok)),null);
  const adminTok=lib.issue('admin','a1'); assert.equal(await B.authBranch(withTok(adminTok)),null);
});

test('actions على staff API: قايمة الفروع للدخول، الدخول، وbranch_me',async()=>{
  await setup(); const staff=require('../api/staff');
  const l=await post(staff,'/api/staff?action=branch_branches'); assert.equal(l.status,200); assert.deepEqual(l.json.data.map(x=>x.id).sort(),['b1','b2']); assert.deepEqual(Object.keys(l.json.data[0]).sort(),['id','name']);
  const bad=await post(staff,'/api/staff?action=branch_login',{branch_id:'b1',name:'أحمد علي',code:'غلط'}); assert.equal(bad.status,401);
  const ok=await post(staff,'/api/staff?action=branch_login',{branch_id:'b1',name:'أحمد علي',code:'Branch#2026'}); assert.equal(ok.status,200); assert.ok(ok.json.token);
  const me=await post(staff,'/api/staff?action=branch_me',undefined,ok.json.token); assert.equal(me.status,200); assert.equal(me.json.data.branch_id,'b1');
  assert.equal((await post(staff,'/api/staff?action=branch_me')).status,401);
});

test('SQL + النسخ الاحتياطي',()=>{
  const q=R('supabase/2026-11-04_branch_staff.sql');
  assert.match(q,/create table if not exists branch_staff/); assert.match(q,/branch_id\s+text not null references branches\(id\)/);
  assert.match(q,/create unique index if not exists uq_branch_staff_name on branch_staff \(branch_id, lower\(name\)\)/); assert.match(q,/enable row level security/);
  assert.doesNotMatch(q,/drop |delete from|truncate/i,'الملف آمن: مبيمسحش حاجة');
  assert.match(R('api/_backup.js'),/'branch_staff'/); assert.match(R('scripts/backup.js'),/'branch_staff'/);
});
