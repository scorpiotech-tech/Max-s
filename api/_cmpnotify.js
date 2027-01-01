const L=require('./_lib');
// لما الموظف/الكول سنتر يرد على شكوى: push للعميل صاحبها (لو مشترك). مبيوقفش الرد أبداً.
async function notifyCustomerReply(complaintId,text,kind){
  try{
    const id=encodeURIComponent(String(complaintId||''));
    const c=(await L.sb('complaints?select=id,phone,status&id=eq.'+id+'&limit=1').catch(()=>[]))[0];
    if(!c||c.status==='closed')return;
    const phone=String(c.phone||'').replace(/\D/g,''); if(!phone)return;
    const cu=(await L.sb('customers?select=id&phone=eq.'+encodeURIComponent(phone)+'&limit=1').catch(()=>[]))[0];
    if(!cu)return;
    const body=kind==='image'?'صورة':kind==='audio'?'رسالة صوتية':String(text||'').slice(0,80);
    await L.sendPush([{kind:'customer',ids:[String(cu.id)],url:'/complaints/'}],{title:'MAXS — رد على شكواك',body:body,tag:'complaint-'+String(c.id)});
  }catch(e){console.error('complaint customer push',e.message)}
}
module.exports={notifyCustomerReply};
