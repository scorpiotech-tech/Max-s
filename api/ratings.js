const {json,fail,sb,first,rateLimit,customerFromToken,ratingsEnabled}=require('./_lib');
const {orderNumberFilter}=require('./_ordernum');
// Public summary of customers' experience ratings (one per delivered order). Cached a minute; shown on the menu header.
let _sum={t:0,d:null};
const MIN_TO_SHOW=5;
async function summary(){
  if(_sum.d&&Date.now()-_sum.t<60000)return _sum.d;
  if(!await ratingsEnabled()){ const off={count:0,avg:0,show:false,enabled:false}; _sum={t:Date.now(),d:off}; return off; }
  // hidden ratings (rating_hidden) are left out through the one shared filter (_visible_ratings); if that column is not there yet, all ratings count
  const VR=require('./_visible_ratings');
  let rows=await VR.loadWithHidden(h=>sb('orders?select=rating'+(h?',rating_hidden':'')+'&rating=not.is.null&limit=50000')).then(x=>VR.visibleRatings(x.rows)).catch(()=>null);
  let d={count:0,avg:0,show:false,enabled:true};
  if(Array.isArray(rows)&&rows.length){ const n=rows.length, sum=rows.reduce((a,r)=>a+Number(r.rating||0),0); d={count:n,avg:Math.round(sum/n*10)/10,show:n>=MIN_TO_SHOW,enabled:true}; }
  _sum={t:Date.now(),d}; return d;
}
async function readBody(req){return await new Promise(r=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{r(JSON.parse(s||'{}'))}catch{r({})}})})}
module.exports=async function(req,res){
 try{
  const q=new URL(req.url,'http://local').searchParams, action=q.get('action');
  if(action==='rate'&&req.method==='POST'){
    if(!await rateLimit(req,res,'item_rate',30,10*60*1000))return;
    if(!await ratingsEnabled())return fail(res,403,'التقييم متوقف حاليًا');
    const b=await readBody(req), phone=String(b.phone||'').replace(/\D/g,'');
    const c=phone?await customerFromToken(req,phone):null; if(!c)return fail(res,401,'لازم تتحقق من رقمك الأول');
    const stars=Math.round(Number(b.stars)), item=String(b.item_id||'');
    if(!item||!(stars>=1&&stars<=5))return fail(res,400,'بيانات غير صحيحة');
    const bought=await sb(`order_items?select=id,orders!inner(customer_id,order_status)&item_id=eq.${encodeURIComponent(item)}&orders.customer_id=eq.${encodeURIComponent(c.id)}&orders.order_status=in.(delivered,done)&limit=1`);
    if(!bought.length)return fail(res,403,'تقدر تقيّم صنف طلبته واتسلّم بس');
    await sb('item_ratings',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({item_id:item,customer_id:c.id,stars})});
    return json(res,200,{ok:true});
  }
  if(action==='summary'&&req.method==='GET'){
    if(!await rateLimit(req,res,'rating_summary',60,60*1000))return;
    return json(res,200,{data:await summary()});
  }
  // Rate the whole experience of one delivered order (once). Comment is optional.
  if(action==='rate_order'&&req.method==='POST'){
    if(!await rateLimit(req,res,'order_rate',20,10*60*1000))return;
    if(!await ratingsEnabled())return fail(res,403,'التقييم متوقف حاليًا');
    const b=await readBody(req), phone=String(b.phone||'').replace(/\D/g,'');
    const c=phone?await customerFromToken(req,phone):null; if(!c)return fail(res,401,'رقم الموبايل غير صحيح');
    const stars=Math.round(Number(b.stars)); const nd=(String(b.order_number||'').match(/\d+/)||[''])[0];
    if(!nd||!(stars>=1&&stars<=5))return fail(res,400,'بيانات غير صحيحة');
    const comment=String(b.comment||'').trim().slice(0,500);
    const o=await first(`orders?select=id,order_status,rating&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc`);
    if(!o)return fail(res,404,'مفيش طلب بالبيانات دي');
    if(!['delivered','done'].includes(String(o.order_status)))return fail(res,403,'تقدر تقيّم الطلب بعد ما يتسلّم');
    if(o.rating!=null)return fail(res,409,'الطلب ده اتقيّم قبل كده');
    await sb(`orders?id=eq.${encodeURIComponent(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({rating:stars,rating_comment:comment||null,rated_at:new Date().toISOString()})});
    _sum={t:0,d:null};
    return json(res,200,{ok:true});
  }
  if(action==='mine'&&req.method==='GET'){
    const phone=String(q.get('phone')||'').replace(/\D/g,'');
    const c=phone?await customerFromToken(req,phone):null; if(!c)return json(res,200,{data:{}});
    const rows=await sb(`item_ratings?select=item_id,stars&customer_id=eq.${encodeURIComponent(c.id)}&limit=500`).catch(()=>[]);
    const m={}; for(const r of rows)m[r.item_id]=r.stars; return json(res,200,{data:m});
  }
  return fail(res,404,'Unknown action');
 }catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}
};
