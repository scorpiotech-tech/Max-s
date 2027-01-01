// Points when an order is cancelled (owner rules):
//  - points the customer EARNED on that order (earn_spend / earn_bonus) are taken back;
//  - points he USED on that order (redeem) are NOT given back, unless the call center chose "refund points" for this cancel.
// Every move is written to points_ledger (reason 'cancel_revoke' / 'cancel_refund'), and the function is safe to call twice
// (it looks at the ledger first), so a double tap or a retry never takes points twice.
const {sb}=require('./_lib');
const enc=encodeURIComponent;
async function bump(cid,delta,floorAtZero){
  for(let i=0;i<5;i++){
    const c=(await sb(`customers?select=points&id=eq.${enc(cid)}&limit=1`).catch(()=>[]))[0]; if(!c)return null;
    const cur=Number(c.points||0); let d=delta; if(floorAtZero&&cur+d<0)d=-cur;   // he already spent them: take only what is left
    const next=cur+d;
    const rows=await sb(`customers?id=eq.${enc(cid)}&points=eq.${cur}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({points:next})}).catch(()=>null);
    if(Array.isArray(rows)&&rows.length)return {applied:d,balance:next};
  }
  return null;
}
async function reverseOrderPoints(orderId,opts){
  opts=opts||{}; const out={revoked:0,refunded:0};
  if(!orderId)return out;
  const rows=await sb(`points_ledger?select=customer_id,branch_id,delta,reason&order_id=eq.${enc(orderId)}&limit=50`).catch(()=>[]);
  if(!Array.isArray(rows)||!rows.length)return out;
  const cid=rows[0].customer_id, branch=rows[0].branch_id||null; if(!cid)return out;
  const has=r=>rows.some(x=>x.reason===r);
  const ledger=[];
  const earned=rows.filter(x=>x.reason==='earn_spend'||x.reason==='earn_bonus').reduce((s,x)=>s+Number(x.delta||0),0);
  if(earned>0&&!has('cancel_revoke')){
    const r=await bump(cid,-earned,true);
    if(r){ out.revoked=-r.applied; ledger.push({customer_id:cid,order_id:orderId,branch_id:branch,delta:r.applied,reason:'cancel_revoke',balance_after:r.balance}); }
  }
  const used=-rows.filter(x=>x.reason==='redeem').reduce((s,x)=>s+Number(x.delta||0),0);
  if(opts.refundUsed&&used>0&&!has('cancel_refund')){
    const r=await bump(cid,used,false);
    if(r){ out.refunded=r.applied; ledger.push({customer_id:cid,order_id:orderId,branch_id:branch,delta:r.applied,reason:'cancel_refund',balance_after:r.balance}); }
  }
  if(ledger.length)await sb('points_ledger',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(ledger)}).catch(e=>console.error('cancel ledger',e.message));
  return out;
}
module.exports={reverseOrderPoints};
