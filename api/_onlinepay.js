const L=require('./_lib');
// مفتاح إيقاف الدفع الأونلاين (site_settings.online_pay_enabled). العمود ناقص أو خطأ = شغّال.
let _c={t:0,v:true};
async function enabled(){
  if(Date.now()-_c.t<15000)return _c.v;
  try{const r=await L.sb('site_settings?select=online_pay_enabled&id=eq.1&limit=1');_c={t:Date.now(),v:!(r&&r[0]&&r[0].online_pay_enabled===false)}}
  catch(e){_c={t:Date.now(),v:true}}
  return _c.v;
}
function reset(){_c={t:0,v:true}}
module.exports={enabled,reset};
