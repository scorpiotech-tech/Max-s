// External integration (read-only): the restaurant's system pulls delivered orders.
// Auth: header X-API-Key = INTEGRATION_API_KEY (from .env). Never writes order data except exported_at.
const crypto=require('crypto');
const {json,fail,sb,rateLimit}=require('./_lib');
const enc=encodeURIComponent;
function keyOk(req){
  const k=String(process.env.INTEGRATION_API_KEY||''); const got=String(req.headers['x-api-key']||'');
  if(k.length<32||!got) return false;
  const a=Buffer.from(k), b=Buffer.from(got); if(a.length!==b.length) return false;
  return crypto.timingSafeEqual(a,b);
}
async function readBody(req){ return new Promise(r=>{ let d=''; req.on('data',c=>{d+=c; if(d.length>1e6) req.destroy();}); req.on('end',()=>{ try{r(JSON.parse(d||'{}'))}catch(e){r({})} }); }); }
module.exports=async function(req,res){
  try{
    if(!await rateLimit(req,res,'integration',120,60*1000)) return;
    if(!keyOk(req)) return fail(res,401,'unauthorized');
    const u=new URL(req.url,'http://local'); const action=u.searchParams.get('action')||'';

    if(req.method==='GET'&&action==='orders'){
      const since=u.searchParams.get('since')||'';
      const limit=Math.min(200,Math.max(1,Number(u.searchParams.get('limit')||50)));
      let q=`orders?select=id,order_number,order_type,address,subtotal,delivery_fee,discount,total,payment_status,pay_kind,paid_amount,deposit_amount,notes,created_at,delivered_at,is_scheduled,scheduled_for,customers(name,phone,phone2),branches(id,name)&order_status=in.(delivered,done)&exported_at=is.null&order=delivered_at.asc&limit=${limit}`;
      if(since&&!isNaN(Date.parse(since))) q+=`&delivered_at=gte.${enc(new Date(since).toISOString())}`;
      const orders=await sb(q);
      if(!orders.length) return json(res,200,{orders:[]});
      const ids=orders.map(o=>enc(o.id)).join(',');
      const items=await sb(`order_items?select=order_id,item_id,name_snapshot,price_snapshot,size_snapshot,flavor_snapshot,qty,total&order_id=in.(${ids})&limit=5000`).catch(()=>[]);
      // external ids: one per menu item / offer (item_id in order_items is either)
      const itemIds=[...new Set(items.map(i=>i.item_id).filter(Boolean))].map(enc).join(',');
      const ext={};
      if(itemIds){
        try{ for(const r of await sb(`menu_items?select=id,external_id&id=in.(${itemIds})`)) ext[String(r.id)]=r.external_id||null; }catch(e){ console.error('integration: menu_items',e.message); }
        try{ for(const r of await sb(`offers?select=id,external_id&id=in.(${itemIds})`)) ext[String(r.id)]=r.external_id||null; }catch(e){ console.error('integration: offers',e.message); }
      }
      const by={}; for(const i of items){ (by[String(i.order_id)]=by[String(i.order_id)]||[]).push({
        item_id:i.item_id, external_id:ext[String(i.item_id)]||null, name:i.name_snapshot, qty:i.qty, price:i.price_snapshot, total:i.total,
        size:i.size_snapshot||null, flavor:i.flavor_snapshot||null }); }
      return json(res,200,{orders:orders.map(o=>({
        id:o.id, order_number:o.order_number, order_type:o.order_type, address:o.address||null,
        branch:o.branches?{id:o.branches.id,name:o.branches.name}:null,
        customer:o.customers?{name:o.customers.name,phone:o.customers.phone,phone2:o.customers.phone2||null}:null,
        subtotal:o.subtotal, delivery_fee:o.delivery_fee, discount:o.discount, total:o.total,
        payment_status:o.payment_status, pay_kind:o.pay_kind||null, paid_amount:o.paid_amount||0, deposit_amount:o.deposit_amount||0,
        notes:o.notes||'', created_at:o.created_at, delivered_at:o.delivered_at, scheduled_for:o.is_scheduled?o.scheduled_for:null,
        items:by[String(o.id)]||[] }))});
    }

    if(req.method==='POST'&&action==='ack'){
      const b=await readBody(req); const ids=(Array.isArray(b.ids)?b.ids:[]).slice(0,200).map(String).filter(x=>/^[0-9a-fA-F-]{1,64}$|^\d+$/.test(x));
      if(!ids.length) return fail(res,400,'ids required');
      await sb(`orders?id=in.(${ids.map(enc).join(',')})`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({exported_at:new Date().toISOString()})});
      return json(res,200,{ok:true,acked:ids.length});
    }

    if(req.method==='GET'&&action==='catalog'){
      const items=await sb('menu_items?select=id,name,price,active,external_id&limit=2000').catch(()=>[]);
      const offers=await sb('offers?select=id,title,price,active,external_id&limit=500').catch(()=>[]);
      return json(res,200,{items,offers});
    }
    return fail(res,404,'unknown action');
  }catch(e){ console.error('integration failed',e.message); return fail(res,500,'server error'); }
};
