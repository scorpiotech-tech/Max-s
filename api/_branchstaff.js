// موظفو الفرع: دخول (الفرع + الاسم + الكود) وتحقق من التوكن. مفصول تمامًا عن موظفي المقر (staff) والكول سنتر.
// التوكن نوعه 'branch' فمايتقبلش في أي API تاني (staff / callcenter / admin بيطلبوا نوعهم هم)، والعكس.
// السيرفر هو اللي بيحدد الفرع من الحساب نفسه (branch_id) — أي فرع يتبعت من الصفحة مايتصدّقش.
const {json,fail,sb,issue,auth,checkCode,hashCode,upgradeCode,codeStamp,stampOk,rateLimit,weakCode}=require('./_lib');
const enc=encodeURIComponent;
const BAD='الفرع أو الاسم أو الكود غلط';   // رسالة واحدة لكل الحالات عشان محدش يعرف الاسم موجود ولا لأ
const normName=s=>String(s||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();

// الفروع اللي تظهر في قايمة الدخول (id + الاسم بس)
async function branchesForLogin(){
  const rows=await sb('branches?select=id,name&active=eq.true&order=name.asc').catch(()=>[]);
  return (rows||[]).map(b=>({id:b.id,name:b.name}));
}

async function login(req,res,body){
  if(!await rateLimit(req,res,'branch_login',10,10*60*1000))return;
  const b=body||{}, branch=String(b.branch_id||''), name=normName(b.name), code=String(b.code||'');
  if(!branch||!name||!code)return fail(res,401,BAD);
  const rows=await sb(`branch_staff?select=*&branch_id=eq.${enc(branch)}&active=eq.true&limit=500`).catch(()=>[]);
  const row=(rows||[]).find(r=>normName(r.name)===name);
  const br=(await sb(`branches?select=id,name,active&id=eq.${enc(branch)}&limit=1`).catch(()=>[]))[0];
  if(!row||!br||br.active===false||!checkCode(code,row.code_hash))return fail(res,401,BAD);
  const ch=await upgradeCode('branch_staff',row.id,code,row.code_hash);
  sb(`branch_staff?id=eq.${enc(row.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({last_login_at:new Date().toISOString()})}).catch(()=>{});
  return json(res,200,{token:issue('branch',row.id,{cs:codeStamp(ch)}),user:{id:row.id,name:row.name,branch_id:row.branch_id,branch_name:br.name}});
}

// بيرجّع {id,name,branch_id,branch_name} لو التوكن سليم والحساب شغال والفرع شغال والكود ماتغيّرش، وإلا null.
async function authBranch(req){
  const tok=auth(req,'branch'); if(!tok)return null;
  const row=(await sb(`branch_staff?select=*&id=eq.${enc(tok.id)}&active=eq.true&limit=1`).catch(()=>[]))[0];
  if(!row||!stampOk(tok,row))return null;
  const br=(await sb(`branches?select=id,name,active&id=eq.${enc(row.branch_id)}&limit=1`).catch(()=>[]))[0];
  if(!br||br.active===false)return null;
  return {id:row.id,name:row.name,branch_id:row.branch_id,branch_name:br.name};
}

// ---- إدارة الحسابات (الأدمن بس: بتتنادي من site.js بعد فحص توكن الأدمن) ----
const NOT_READY='لازم تشغّل ملف SQL الجديد (2026-11-04_branch_staff.sql) في Supabase الأول';
const isUuid=s=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s||''));
// مفيش كود (code_hash) بيتبعت للصفحة أبدًا
async function adminList(){
  try{ return {rows:await sb('branch_staff?select=id,branch_id,name,active,created_at,last_login_at&order=name.asc&limit=2000'),ready:true}; }
  catch(e){ return {rows:[],ready:false}; }
}
// بيرجّع {err:[status,msg]} أو {ok:true}
async function adminSave(b){
  b=b||{};
  const name=String(b.name||'').replace(/\s+/g,' ').trim(), branch=String(b.branch_id||''), id=b.id?String(b.id):'';
  if(!name||name.length>60)return {err:[400,'الاسم مطلوب (لحد 60 حرف)']};
  if(!branch)return {err:[400,'اختار الفرع']};
  if(id&&!isUuid(id))return {err:[400,'حساب غير معروف']};
  const br=(await sb(`branches?select=id&id=eq.${enc(branch)}&limit=1`).catch(()=>[]))[0]; if(!br)return {err:[400,'الفرع ده مش موجود']};
  let code_hash;
  if(b.code){const w=weakCode(b.code); if(w)return {err:[400,w]}; code_hash=await hashCode(b.code);}
  else if(!id)return {err:[400,'كود الدخول مطلوب لحساب جديد']};
  let rows; try{ rows=await sb(`branch_staff?select=id,name&branch_id=eq.${enc(branch)}&limit=2000`); }catch(e){ return {err:[500,NOT_READY]}; }
  if((rows||[]).some(r=>String(r.id)!==id&&normName(r.name)===normName(name)))return {err:[409,'الاسم ده موجود قبل كده في نفس الفرع']};
  const row={branch_id:branch,name,active:b.active!==false}; if(code_hash)row.code_hash=code_hash;
  try{
    if(id){
      const cur=(await sb(`branch_staff?select=id&id=eq.${enc(id)}&limit=1`))[0]; if(!cur)return {err:[404,'الحساب مش موجود']};
      await sb(`branch_staff?id=eq.${enc(id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});
    }else await sb('branch_staff',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});
  }catch(e){ return {err:[/duplicate|unique|23505/i.test(String(e.message)+JSON.stringify(e.data||''))?409:500,/duplicate|unique|23505/i.test(String(e.message)+JSON.stringify(e.data||''))?'الاسم ده موجود قبل كده في نفس الفرع':NOT_READY]}; }
  return {ok:true};
}
async function adminDelete(id){
  if(!isUuid(id))return {err:[400,'حساب غير معروف']};
  try{ await sb(`branch_staff?id=eq.${enc(String(id))}`,{method:'DELETE',headers:{Prefer:'return=minimal'}}); }catch(e){ return {err:[500,NOT_READY]}; }
  return {ok:true};
}

module.exports={login,authBranch,branchesForLogin,normName,BAD,hashCode,adminList,adminSave,adminDelete};
