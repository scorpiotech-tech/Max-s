// موظفو الفروع - مرحلة 2: شاشة الإدارة (إضافة / تعديل / إيقاف / حذف) على السيرفر.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path'), {Readable}=require('stream');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const lib=require('../api/_lib');
let DB, ADMIN_TOKEN, seq=0;
const uuid=()=>'00000000-0000-4000-8000-'+String(++seq).padStart(12,'0');
const setup=async({ready=true}={})=>{
  seq=0; const ah=await lib.hashCode('Admin#2026');
  DB={branches:[{id:'b1',name:'دسوق',active:true},{id:'b2',name:'بلطيم',active:true}],admins:[{id:'a1',name:'مدير',phone:'1',code_hash:ah,active:true}],audit_log:[]};
  if(ready)DB.branch_staff=[];
  ADMIN_TOKEN=lib.issue('admin','a1',{cs:lib.codeStamp(ah)});
  lib.sb=async(q,opts={})=>{
    const [t,qs]=String(q).split('?'), pr=new URLSearchParams(qs||'');
    if(t==='branch_staff'&&!DB.branch_staff){const e=new Error('relation "branch_staff" does not exist');e.status=404;throw e}
    DB[t]=DB[t]||[]; const match=r=>[...pr].every(([k,v])=>{const m=/^eq\.(.*)$/.exec(v);return !m||String(r[k])===m[1]});
    const m=opts.method||'GET';
    if(m==='POST'){const row=JSON.parse(opts.body);const rows=Array.isArray(row)?row:[row];
      for(const r of rows){ if(t==='branch_staff'){ if(DB.branch_staff.some(x=>x.branch_id===r.branch_id&&x.name.toLowerCase()===r.name.toLowerCase())){const e=new Error('duplicate key value violates unique constraint "uq_branch_staff_name"');e.status=409;throw e} r.id=uuid(); r.created_at='2026-11-04T10:00:00Z'; } DB[t].push(r); } return null;}
    if(m==='PATCH'){DB[t].filter(match).forEach(r=>Object.assign(r,JSON.parse(opts.body)));return null;}
    if(m==='DELETE'){DB[t]=DB[t].filter(r=>!match(r));return null;}
    const sel=pr.get('select'), cols=sel&&sel!=='*'?sel.split(','):null;   // زي Supabase الحقيقي: بيرجّع الأعمدة المطلوبة بس
    return JSON.parse(JSON.stringify(DB[t].filter(match).slice(0,+pr.get('limit')||1e9).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r)));
  };
};
const call=(url,body,token)=>new Promise(resolve=>{
  const site=require('../api/site'); const req=Readable.from([Buffer.from(JSON.stringify(body||{}))]); req.url=url; req.method='POST'; req.headers={'x-forwarded-for':'3.3.3.'+Math.floor(Math.random()*250)}; if(token)req.headers.authorization='Bearer '+token;
  const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}};
  Promise.resolve(site(req,res)).catch(e=>resolve({status:500,json:{error:e.message}}));
});
const act=(a,b,t=ADMIN_TOKEN)=>call('/api/site?action='+a,b,t);

test('إضافة موظف فرع: بيتخزن بكود مشفر، والرد مفيهوش الكود',async()=>{
  await setup();
  const r=await act('branch_staff_save',{branch_id:'b1',name:'  أحمد   علي ',code:'Branch#2026',active:true});
  assert.equal(r.status,200); assert.equal(r.json.branch_staff.length,1);
  const u=r.json.branch_staff[0]; assert.equal(u.name,'أحمد علي'); assert.equal(u.branch_id,'b1'); assert.equal(u.active,true);
  assert.ok(!('code_hash' in u)&&!JSON.stringify(r.json).includes('scrypt'),'الكود مابيرجعش للصفحة');
  assert.match(DB.branch_staff[0].code_hash,/^scrypt:/);
  // والحساب ده يقدر يدخل فعلًا من صفحة الدخول
  const B=require('../api/_branchstaff'); const out=await new Promise(rs=>{const res={statusCode:200,setHeader(){},end(x){rs({status:this.statusCode,json:JSON.parse(x)})}};B.login({headers:{'x-forwarded-for':'9.9.9.9'}},res,{branch_id:'b1',name:'أحمد علي',code:'Branch#2026'})});
  assert.equal(out.status,200); assert.equal(out.json.user.branch_name,'دسوق');
});

test('التحقق: اسم/فرع/كود لازم، كود ضعيف مرفوض، فرع مش موجود مرفوض، اسم مكرر في نفس الفرع مرفوض بس مسموح في فرع تاني',async()=>{
  await setup();
  const bad=async(b,status,re)=>{const r=await act('branch_staff_save',b);assert.equal(r.status,status,JSON.stringify(b));assert.match(r.json.error,re);};
  await bad({branch_id:'b1',name:'',code:'Branch#2026'},400,/الاسم/);
  await bad({branch_id:'b1',name:'س'.repeat(61),code:'Branch#2026'},400,/الاسم/);
  await bad({branch_id:'',name:'سارة',code:'Branch#2026'},400,/الفرع/);
  await bad({branch_id:'nope',name:'سارة',code:'Branch#2026'},400,/الفرع/);
  await bad({branch_id:'b1',name:'سارة'},400,/كود/);
  await bad({branch_id:'b1',name:'سارة',code:'123456'},400,/سهل التخمين|ضعيف/);
  assert.equal(DB.branch_staff.length,0,'ولا حاجة اتحفظت من المرفوضين');
  assert.equal((await act('branch_staff_save',{branch_id:'b1',name:'سارة',code:'Branch#2026'})).status,200);
  await bad({branch_id:'b1',name:'  سارة ',code:'Branch#2026'},409,/موجود/);
  assert.equal((await act('branch_staff_save',{branch_id:'b2',name:'سارة',code:'Branch#2026'})).status,200,'نفس الاسم في فرع تاني مسموح');
});

test('التعديل: بدون كود جديد الكود القديم يفضل، بكود جديد بيتغيّر وتوكن الموظف القديم بيبطل، والإيقاف بيمنع الدخول',async()=>{
  await setup(); const B=require('../api/_branchstaff');
  await act('branch_staff_save',{branch_id:'b1',name:'سارة',code:'Branch#2026'}); const id=DB.branch_staff[0].id, oldHash=DB.branch_staff[0].code_hash;
  const login=(code)=>new Promise(rs=>{const res={statusCode:200,setHeader(){},end(x){rs({status:this.statusCode,json:JSON.parse(x)})}};B.login({headers:{'x-forwarded-for':'8.8.8.'+Math.floor(Math.random()*250)}},res,{branch_id:'b1',name:'سارة',code})});
  const tok=(await login('Branch#2026')).json.token;
  let r=await act('branch_staff_save',{id,branch_id:'b1',name:'سارة محمد',active:true}); assert.equal(r.status,200);
  assert.equal(DB.branch_staff[0].name,'سارة محمد'); assert.equal(DB.branch_staff[0].code_hash,oldHash,'الكود القديم فاضل');
  assert.ok(await B.authBranch({headers:{authorization:'Bearer '+tok}}),'التوكن لسه شغال');
  r=await act('branch_staff_save',{id,branch_id:'b1',name:'سارة محمد',code:'New#Code2026',active:true}); assert.notEqual(DB.branch_staff[0].code_hash,oldHash);
  assert.equal(await B.authBranch({headers:{authorization:'Bearer '+tok}}),null,'تغيير الكود بيبطل التوكن القديم');
  await act('branch_staff_save',{id,branch_id:'b1',name:'سارة محمد',active:false}); assert.equal(DB.branch_staff[0].active,false);
  const rej=await new Promise(rs=>{const res={statusCode:200,setHeader(){},end(x){rs(this.statusCode)}};B.login({headers:{'x-forwarded-for':'7.7.7.7'}},res,{branch_id:'b1',name:'سارة محمد',code:'New#Code2026'})}); assert.equal(rej,401,'الموقوف مايدخلش');
  r=await act('branch_staff_save',{id:'00000000-0000-4000-8000-999999999999',branch_id:'b1',name:'x',code:'Branch#2026'}); assert.equal(r.status,404);
  r=await act('branch_staff_save',{id:'غلط',branch_id:'b1',name:'x',code:'Branch#2026'}); assert.equal(r.status,400);
});

test('الحذف: بيمسح الحساب بس، ومعرّف غلط مرفوض',async()=>{
  await setup();
  await act('branch_staff_save',{branch_id:'b1',name:'أ',code:'Branch#2026'}); await act('branch_staff_save',{branch_id:'b1',name:'ب',code:'Branch#2026'});
  const id=DB.branch_staff[0].id; const r=await act('branch_staff_delete',{id,name:'أ'});
  assert.equal(r.status,200); assert.deepEqual(r.json.branch_staff.map(x=>x.name),['ب']);
  assert.equal((await act('branch_staff_delete',{id:'x'})).status,400);
});

test('الصلاحية: الأدمن بس. من غير توكن أو بتوكن فرع/موظف/كول سنتر = 401، ومفيش حاجة بتتغيّر',async()=>{
  await setup(); const B=require('../api/_branchstaff');
  await act('branch_staff_save',{branch_id:'b1',name:'سارة',code:'Branch#2026'}); const id=DB.branch_staff[0].id;
  const branchTok=lib.issue('branch',id), staffTok=lib.issue('staff','s1'), ccTok=lib.issue('callcenter','c1');
  for(const t of [null,branchTok,staffTok,ccTok]) for(const [a,b] of [['branch_staff_list',{}],['branch_staff_save',{branch_id:'b1',name:'هاكر',code:'Branch#2026'}],['branch_staff_delete',{id}]]){
    const r=await act(a,b,t); assert.equal(r.status,401,a+' '+(t||'').slice(0,10));
  }
  assert.equal(DB.branch_staff.length,1); assert.equal(DB.branch_staff[0].name,'سارة');
});

test('لو ملف SQL ماتشغّلش: القايمة بترجع not_ready (مش خطأ) والحفظ بيقول شغّل الملف',async()=>{
  await setup({ready:false});
  const l=await act('branch_staff_list',{}); assert.equal(l.status,200); assert.equal(l.json.not_ready,true); assert.deepEqual(l.json.branch_staff,[]);
  const s=await act('branch_staff_save',{branch_id:'b1',name:'سارة',code:'Branch#2026'}); assert.equal(s.status,500); assert.match(s.json.error,/2026-11-04_branch_staff\.sql/);
});

test('سجل العمليات: الإضافة والتعديل والحذف بتتسجل باسم موظف فرع ومن غير الكود',async()=>{
  await setup();
  await act('branch_staff_save',{branch_id:'b1',name:'سارة',code:'Branch#2026'});
  await act('branch_staff_save',{id:DB.branch_staff[0].id,branch_id:'b1',name:'سارة',code:'New#Code2026',active:false});
  await act('branch_staff_delete',{id:DB.branch_staff[0].id,name:'سارة'});
  const rows=DB.audit_log; assert.equal(rows.length,3,JSON.stringify(rows.map(r=>r.summary)));
  assert.match(rows[0].summary,/أضاف حساب موظف فرع سارة/); assert.match(rows[1].summary,/عدّل حساب موظف فرع سارة.*غيّر كود الدخول.*موقوف/); assert.match(rows[2].summary,/حذف حساب موظف فرع سارة/);
  assert.ok(!JSON.stringify(rows).match(/Branch#2026|New#Code2026|scrypt/),'الكود مش في السجل');
});

test('الشاشة: كارت «موظفو الفروع» في صفحة حسابات الإدارة (مع تأكيد قبل الحذف)',()=>{
  const u=R('public/admin/js/05-accounts.js');
  for(const s of ['branch_staff_list','branch_staff_save','branch_staff_delete','موظف فرع جديد','موظفو الفروع','confirm(','2026-11-04_branch_staff.sql'])assert.ok(u.includes(s),s);
});
