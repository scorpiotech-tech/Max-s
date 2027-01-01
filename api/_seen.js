const {sb}=require('./_lib');
const tms=v=>new Date(v||0).getTime()||0;
module.exports=async(id,at)=>{const t=Math.min(tms(at),Date.now());if(!t)return;const iso=new Date(t).toISOString(),v=encodeURIComponent(iso);
 await sb(`complaints?id=eq.${encodeURIComponent(id)}&or=(staff_seen_at.is.null,staff_seen_at.lt.${v})`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({staff_seen_at:iso})})};
module.exports.markSeen=d=>{if(!d||!Array.isArray(d.chat))return d;
 const last=d.chat.reduce((a,m)=>m&&m.type==='staff'?Math.max(a,tms(m.at)):a,tms(d.staff_seen_at));
 return{...d,chat:d.chat.map(m=>m&&m.type==='customer'&&tms(m.at)<=last?{...m,seen:true}:m)}};
