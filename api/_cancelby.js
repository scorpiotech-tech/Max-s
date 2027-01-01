// Who cancelled an order. One place so every cancel path records it the same way.
// Values: 'customer' | 'staff' | 'callcenter' | 'receipt_rejected' | 'deposit_rejected' | 'payment_expired'  (columns: supabase/2026-10-17_customer_cancel.sql)
// If that SQL has not been run yet the cancel still goes through (without the stamp) - a cancel must never fail because of a missing column.
const {sb}=require('./_lib');
const WHO=['customer','staff','callcenter','receipt_rejected','deposit_rejected','payment_expired'];
function stamp(by){return {cancelled_by:WHO.includes(by)?by:'staff',cancelled_at:new Date().toISOString()}}
function missingCol(e){return !!e&&/cancelled_by|cancelled_at|42703|PGRST204/.test(String(e.message||'')+JSON.stringify(e.data||''))}
// PATCH an order to cancelled together with the stamp. path = `orders?id=eq.<id>` (optionally with extra filters).
async function patchCancelled(path,patch,by,prefer){
  const headers={Prefer:prefer||'return=minimal'};
  try{return await sb(path,{method:'PATCH',headers,body:JSON.stringify(Object.assign({},patch,stamp(by)))})}
  catch(e){if(!missingCol(e))throw e; return await sb(path,{method:'PATCH',headers,body:JSON.stringify(patch)})}
}
module.exports={WHO,stamp,missingCol,patchCancelled};
