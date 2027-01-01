const {json,fail,sb,first,getState,rateLimit,customerFromToken,privateUpload}=require('./_lib');
async function readBody(req){return await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)})}
const NEED_VERIFY_MSG='أكّد رقمك الأول من "حسابي" علشان تشوف طلبات التقييم';
// The customer only ever sees these fields of his own review requests (never the staff/screenshot data).
const PUBLIC_FIELDS='id,status,discount_type,discount_value,used,created_at';
module.exports=async function(req,res){try{
 const url=new URL(req.url,'http://local'), action=url.searchParams.get('action')||'create';
 if(action==='create'&&req.method==='POST'){
  if(!await rateLimit(req,res,'reviews_create',5,10*60*1000))return;
  const b=await readBody(req), phone=String(b.phone||'').replace(/\D/g,''), name=String(b.name||'').trim().slice(0,80);
  const shot=String(b.screenshot_url||'');
  if(!/^01[0125]\d{8}$/.test(phone)||!shot)return fail(res,400,'بيانات التقييم ناقصة');
  // Only a picture: a compressed image sent as data-URL (max ~3MB) or an https link. Nothing else gets stored.
  const okShot=(/^data:image\/(jpeg|png|webp);base64,/.test(shot)&&shot.length<=3*1024*1024)||(/^https:\/\/[^\s"'<>`\\]+$/i.test(shot)&&shot.length<=500);
  if(!okShot)return fail(res,400,'الصورة غير صالحة');
  // One pending request per phone: stops flooding the staff review queue.
  const pending=await first(`google_reviews?select=id&phone=eq.${encodeURIComponent(phone)}&status=eq.pending`);
  if(pending)return json(res,409,{error:'عندك طلب تقييم قيد المراجعة بالفعل',code:'already'});
  const customer=await first(`customers?select=id&phone=eq.${encodeURIComponent(phone)}`);
  const s=await getState({light:true,noMenu:true}), cfg=s.google_review||{};
  // العرض مرة واحدة لكل عميل: أي طلب سابق (اتقبل / اترفض / اتستخدم) يقفل العرض (الأدمن يقدر يقفل ده من "مرة واحدة لكل عميل").
  if(cfg.once!==false){const prior=await first(`google_reviews?select=id&phone=eq.${encodeURIComponent(phone)}`); if(prior)return json(res,409,{error:'العرض ده مخصص لتقييم واحد بس وانت قيّمت قبل كده',code:'already'});}
  // The review belongs to the branch the customer is ordering from (so only that branch's staff see/handle it).
  let branchId=null; const bid=String(b.branch_id||'');
  if(bid){const br=await first(`branches?select=id&id=eq.${encodeURIComponent(bid)}&active=eq.true`).catch(()=>null); if(br)branchId=br.id}
  if(!branchId)return fail(res,400,'اختار الفرع الأول وبعدين ابعت التقييم');   // every review belongs to ONE branch, only that branch's staff handle it
  // Keep the picture in Supabase Storage and store only its link (smaller DB, faster lists). If Storage is down, keep it inline so the customer is never blocked.
  let shotUrl=shot;
  const smt=shot.match(/^data:(image\/(?:jpeg|png|webp));base64,/);
  if(smt){ try{ const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[smt[1]]; shotUrl=await privateUpload(`reviews/${Date.now()}-${require('crypto').randomBytes(8).toString('hex')}.${ext}`,Buffer.from(shot.slice(smt[0].length),'base64'),smt[1]); }catch(e){ console.error('review screenshot upload failed, keeping inline image:',e.message); } }
  const base={customer_id:customer?.id||null,customer_name:name,phone,screenshot_url:shotUrl,status:'pending',discount_value:Number(cfg.discountValue||0),discount_type:cfg.discountType||'percent',used:false};
  const rows=await sb('google_reviews',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({...base,branch_id:branchId})});   // needs supabase/2026-10-08_review_branch.sql
  const r=rows[0]||{}; return json(res,200,{data:{id:r.id,status:r.status,discount_type:r.discount_type,discount_value:r.discount_value,used:r.used,created_at:r.created_at,phone}});
 }

 if(action==='use'&&req.method==='POST'){
  if(!await rateLimit(req,res,'reviews_use',10,60*1000))return;
  const b=await readBody(req), phone=String(b.phone||'').replace(/\D/g,''); if(!phone)return fail(res,400,'رقم العميل مطلوب');
  const c=await customerFromToken(req,phone); if(!c)return json(res,401,{error:NEED_VERIFY_MSG,need_verify:true});
  const rv=await first(`google_reviews?select=id&phone=eq.${encodeURIComponent(phone)}&status=eq.approved&used=eq.false&order=created_at.asc`); if(!rv)return fail(res,404,'لا يوجد خصم تقييم متاح');
  await sb(`google_reviews?id=eq.${encodeURIComponent(rv.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({used:true})}); return json(res,200,{data:{id:rv.id,used:true}});
 }
 if(action==='customer'&&req.method==='GET'){
  if(!await rateLimit(req,res,'reviews_customer',30,60*1000))return;
  const phone=String(url.searchParams.get('phone')||'').replace(/\D/g,''); if(!phone)return fail(res,400,'رقم العميل مطلوب');
  const c=await customerFromToken(req,phone); if(!c)return json(res,401,{error:NEED_VERIFY_MSG,need_verify:true});
  const rows=await sb(`google_reviews?select=${PUBLIC_FIELDS}&phone=eq.${encodeURIComponent(phone)}&order=created_at.desc&limit=30`);
  return json(res,200,{data:rows.map(r=>({...r,phone}))});
 }
 return fail(res,404,'Unknown action');
}catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}};
