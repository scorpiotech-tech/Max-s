const L=require('./_lib');
const MSG={cash:'الدفع المتاح لطلبك حالياً أونلاين فقط',online:'الدفع المتاح لطلبك حالياً كاش فقط',both:'مش هنقدر نستقبل طلبك دلوقتي — كلّم خدمة العملاء'};
async function kind(phones){
  const p=[...new Set(phones.map(x=>String(x||'').trim()).filter(x=>/^01[0125]\d{8}$/.test(x)))];
  if(!p.length)return null;
  const list=p.join(',');
  try{
    const r=await L.sb(`customers?select=cod_block_kind&cod_block_until=gt.${new Date().toISOString()}&or=(phone.in.(${list}),phone2.in.(${list}))&limit=1`);
    return (r&&r.length)?(['online','both'].includes(r[0].cod_block_kind)?r[0].cod_block_kind:'cash'):null;
  }catch(e){console.error('pay block check failed:',e.message);return null}
}
module.exports={kind,MSG,blocked:async p=>!!(await kind(p))};
