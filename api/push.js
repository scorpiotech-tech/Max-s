const {json,fail,sb,auth,rateLimit,customerFromToken}=require('./_lib');
async function readBody(req){return await new Promise(r=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{r(JSON.parse(s||'{}'))}catch{r({})}})})}
module.exports=async function(req,res){
 try{
  const action=new URL(req.url,'http://local').searchParams.get('action')||'key';
  if(action==='key') return json(res,200,{key:process.env.VAPID_PUBLIC_KEY||''});
  if(action==='subscribe' && req.method==='POST'){
    if(!await rateLimit(req,res,'push_subscribe',20,10*60*1000))return;
    const st=auth(req,'staff'), cc=st?null:auth(req,'callcenter'); const who=st||cc; if(!who) return fail(res,401,'غير مسجل');
    const b=await readBody(req);
    const ep=String(b.endpoint||''), k=b.keys||{};
    if(!/^https:\/\//i.test(ep)||ep.length>1000||typeof k.p256dh!=='string'||typeof k.auth!=='string'||k.p256dh.length>200||k.auth.length>100) return fail(res,400,'اشتراك غير صالح');
    b.endpoint=ep; b.keys={p256dh:k.p256dh,auth:k.auth};
    await sb('push_subscriptions?on_conflict=endpoint',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({kind:st?'staff':'callcenter',owner_id:who.id,endpoint:b.endpoint,sub:{endpoint:b.endpoint,keys:b.keys}})});
    return json(res,200,{ok:true});
  }
  if(action==='subscribe_customer' && req.method==='POST'){
    if(!await rateLimit(req,res,'push_subscribe_cust',20,10*60*1000))return;
    const b=await readBody(req); const phone=String(b.phone||'').replace(/\D/g,'');
    const c=phone?await customerFromToken(req,phone):null; if(!c) return fail(res,401,'لازم تتحقق من رقمك الأول');
    const ep=String(b.endpoint||''), k=b.keys||{};
    if(!/^https:\/\//i.test(ep)||ep.length>1000||typeof k.p256dh!=='string'||typeof k.auth!=='string'||k.p256dh.length>200||k.auth.length>100) return fail(res,400,'بيانات الاشتراك غير صحيحة');
    await sb('push_subscriptions?on_conflict=endpoint',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({kind:'customer',owner_id:c.id,endpoint:ep,sub:{endpoint:ep,keys:{p256dh:k.p256dh,auth:k.auth}}})});
    return json(res,200,{ok:true});
  }
  return fail(res,404,'Unknown action');
 }catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}
};
