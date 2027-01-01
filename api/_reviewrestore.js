// بيرجّع خصم التقييم اللي أوردر مستني دفع كان حجزه (لما الأوردر يتلغي أو مهلة الدفع تخلص)
const {sb}=require('./_lib');
const enc=encodeURIComponent;
async function restoreReviewDiscount(orderId){
  try{
    const o=((await sb(`orders?select=review_id&id=eq.${enc(String(orderId))}&limit=1`))||[])[0];
    if(!o||!o.review_id)return false;
    const r=await sb(`google_reviews?id=eq.${enc(String(o.review_id))}&used=eq.true`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({used:false})});
    await sb(`orders?id=eq.${enc(String(orderId))}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({review_id:null})}).catch(()=>{});   // عشان ميرجعش مرتين
    return Array.isArray(r)&&r.length>0;
  }catch(e){console.error('review restore',e.message);return false}
}
module.exports={restoreReviewDiscount};
