// Helpers for the order receipt ("عرض الرسيد"): cashier name = the staff member who pressed "تم الاستلام" (orders.handled_by), payment method names.
async function staffNames(sb, rows){
  const out={};
  try{
    const ids=[...new Set((rows||[]).map(o=>o&&o.handled_by).filter(Boolean).map(String))];
    if(!ids.length)return out;
    const r=await sb(`staff?select=id,name&id=in.(${ids.map(encodeURIComponent).join(',')})&limit=500`);
    (r||[]).forEach(s=>{out[String(s.id)]=s.name||''});
  }catch(e){}
  return out;
}
async function pmNames(sb){
  const out={};
  try{(await sb('payment_methods?select=id,name')).forEach(p=>{out[String(p.id)]=p.name||''})}catch(e){}
  return out;
}
async function extras(sb, rows){
  const [staff,pm]=await Promise.all([staffNames(sb,rows),pmNames(sb)]);
  return {staff,pm};
}
module.exports={staffNames,pmNames,extras};
