// طلبات التزويد المنظمة من العميل (صنف / عرض / منطقة) — العميل بيختار، الموظف أو الكول سنتر يقبل، وساعتها بيتطبق على الأوردر فعلاً.
//  - kind 'text'  : طلب نصي عادي (زي زمان): القبول بيغيّر الحالة بس.
//  - kind 'items' : أصناف/عروض بتتزوّد. السعر بيتحسب من السيرفر (priceItems) وقت الطلب للعرض، وبيتحسب تاني وقت القبول. العميل بيزوّد بس.
//  - kind 'area'  : منطقة توصيل جديدة. رسوم التوصيل والإجمالي بيتحسبوا من جديد وقت القبول.
// القبول بيتم بـ "claim" (status new -> accepted بشرط إنه لسه new) فمفيش تطبيق مرتين لو اتنين داسوا مع بعض. لو التطبيق فشل الطلب بيرجع new.
// الأعمدة: supabase/2026-10-20_requests_and_business_day.sql — قبل ما يتشغل الطلبات النصية شغالة زي الأول.
const {sb}=require('./_lib');
const {priceItems,PriceError}=require('./_pricing');
const {applyOrderEdit,editMenu,isOnlineOrder}=require('./_orderedit');
const enc=encodeURIComponent;
const LIVE=['new','preparing','out_for_delivery'];
const EDITABLE_BY_CUSTOMER=['new','preparing'];
const r2=x=>Math.round(Number(x||0)*100)/100;

const BASE_COLS='id,order_id,branch_id,text,status,created_at,handled_at,handled_by';
const EXT_COLS=BASE_COLS+',kind,payload,preview';

// قائمة الطلبات: بتجرّب الأعمدة الجديدة وتنزل للقديمة لو الـ SQL لسه ما اتشغلش (عشان الشاشة متفضلش فاضية).
async function listRows(filter,limit){
  const tail=`orders(order_number,order_status,total),customers(name,phone)&${filter}&order=created_at.desc&limit=${limit}`;
  try{return await sb(`order_requests?select=${EXT_COLS},${tail}`)}
  catch(e){return await sb(`order_requests?select=${BASE_COLS},${tail}`).catch(()=>[])}
}
// "إنهاء اليوم": شاشة تزويدات العميل بتفضى بعد كل إنهاء يوم عمل — بنعرض بس الطلبات اللي اتبعتت بعد آخر مرة اليوم اتقفل فيها.
// لو جدول business_days لسه ما اتعملش: بنرجع لآخر 3 أيام زي الأول (مفيش حاجة بتتكسر).
async function sinceIso(){
  let since=Date.now()-3*864e5;
  try{
    const r=await sb('business_days?select=ended_at&status=eq.closed&ended_at=not.is.null&order=ended_at.desc&limit=1');
    const t=Array.isArray(r)&&r[0]&&r[0].ended_at?new Date(r[0].ended_at).getTime():0;
    if(t>since)since=t;
  }catch(e){}
  return new Date(since).toISOString();
}
async function loadRow(id){
  const q=v=>`order_requests?select=${v}&id=eq.${enc(id||'')}&limit=1`;
  try{return (await sb(q(EXT_COLS)))[0]||null}
  catch(e){return (await sb(q(BASE_COLS)).catch(()=>[]))[0]||null}
}

// منيو الاختيار عند العميل: الأصناف + العروض (نفس شكل منيو شاشة التعديل). id العرض 'offer:<id>' عشان ميتعارضش مع id صنف.
async function reqMenu(branchId){
  const m=await editMenu(branchId);
  let rows=[],stops=new Set();
  try{rows=await sb('offers?select=id,title,price,sizes,flavors,active,sort_order&active=eq.true&order=sort_order.asc,id.asc&limit=200')}catch(e){rows=[]}
  try{(await sb(`branch_offer_stops?select=offer_id,size_id&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})`)).forEach(x=>{if(!x.size_id)stops.add(String(x.offer_id))})}catch(e){}
  const arr=v=>Array.isArray(v)?v.filter(x=>x&&typeof x==='object'&&x.active!==false):[];
  const offers=(rows||[]).filter(o=>!stops.has(String(o.id))).map(o=>{
    const sizes=arr(o.sizes).map(z=>({id:z.id,name:z.name,price:Number(z.extraPrice||0)>0?Number(z.extraPrice):null}));
    const prices=sizes.map(z=>z.price).filter(Boolean);
    const price=Number(o.price||0)>0?Number(o.price):(prices.length?Math.min(...prices):0);
    if(!(price>0))return null;
    return {id:'offer:'+o.id,rid:o.id,kind:'offer',name:o.title,price,category:'العروض',sizes,flavors:arr(o.flavors).map(f=>({id:f.id,name:f.name,extra:Number(f.extraPrice||0)}))};
  }).filter(Boolean);
  return {items:offers.concat(m.items||[])};
}

// شاشة تعديل الأوردر (موظف + كول سنتر): المنيو كامل + العروض + مناطق فرع الأوردر
async function editData(branchId,withBranches){
  const m=await reqMenu(branchId);
  let areas=[];
  if(branchId){try{areas=(await sb(`delivery_areas?select=id,name,fee&active=eq.true&branch_id=eq.${enc(String(branchId))}&order=name.asc`)).map(a=>({id:a.id,name:a.name,fee:Number(a.fee||0)}))}catch(e){}}
  const out={items:m.items||[],areas};
  if(withBranches){
    try{
      const brs=(await sb('branches?select=id,name,active&order=name.asc&limit=100')).filter(x=>x.active!==false&&String(x.name||'').trim()!=='كل الفروع');
      out.branches=brs.map(x=>({id:String(x.id),name:x.name}));
      out.areasByBranch={};
      if(brs.length){
        const as=await sb(`delivery_areas?select=id,name,fee,branch_id&active=eq.true&branch_id=in.(${brs.map(x=>enc(String(x.id))).join(',')})&order=name.asc&limit=3000`);
        for(const a of as){const k=String(a.branch_id);(out.areasByBranch[k]=out.areasByBranch[k]||[]).push({id:a.id,name:a.name,fee:Number(a.fee||0)})}
      }
    }catch(e){}
  }
  return out;
}

function cleanItems(raw){
  const out=[];
  for(const it of (Array.isArray(raw)?raw:[]).slice(0,20)){
    if(!it||it.line_id)continue;                                  // العميل بيزوّد بس — مفيش تعديل كميات ولا حذف
    const qty=Number(it.qty);
    if(!it.id||!Number.isInteger(qty)||qty<1||qty>99)throw new PriceError(400,'كمية غير صحيحة');
    out.push({id:String(it.id).slice(0,80),kind:String(it.kind)==='offer'?'offer':'menu',qty,size_id:it.size_id?String(it.size_id).slice(0,80):undefined,flavor_id:it.flavor_id?String(it.flavor_id).slice(0,80):undefined});
  }
  if(!out.length)throw new PriceError(400,'اختار صنف واحد على الأقل');
  return out;
}
const lineText=l=>`${l.qty}× ${l.name}${l.size?' - '+l.size:''}${l.flavor?' - '+l.flavor:''}`;

// بيحسب الطلب (من غير ما يكتب أي حاجة): بيرجّع {payload,preview,text} للتخزين أو {err}
async function buildItemsRequest(o,rawItems){
  let items;
  try{items=cleanItems(rawItems);const priced=await priceItems(items,o.branch_id);
    const add=r2(priced.lines.reduce((s,l)=>s+Number(l.price||0)*Number(l.qty||1),0));
    const sub=Number(o.subtotal||0)+add, disc=Math.min(Number(o.discount||0),sub), total=r2(Math.max(0,sub+Number(o.delivery_fee||0)-disc));
    const lines=priced.lines.map(l=>({name:l.name,qty:l.qty,price:r2(l.price),size:l.size||null,flavor:l.flavor||null,kind:l.kind}));
    return {payload:{items},preview:{lines,add_total:add,old_total:r2(o.total),new_total:total},text:'زوّد: '+lines.map(lineText).join('، ')+' (+'+add+' ج)'};
  }catch(e){if(e instanceof PriceError)return {err:[e.status,e.message]};throw e}
}
async function buildAreaRequest(o,areaId,address){
  if(o.order_type!=='delivery')return {err:[400,'الطلب استلام من الفرع — مفيش منطقة توصيل']};
  if(await isOnlineOrder(o))return {err:[409,'الدفع أونلاين — كلّم الكول سنتر لتغيير المنطقة']};
  const area=(await sb(`delivery_areas?select=id,name,fee,active,branch_id&id=eq.${enc(String(areaId||''))}&limit=1`).catch(()=>[]))[0];
  if(!area)return {err:[400,'منطقة التوصيل غير موجودة']};
  if(area.active===false)return {err:[423,'منطقة التوصيل متوقفة حاليًا']};
  if(String(area.branch_id)!==String(o.branch_id))return {err:[400,'منطقة التوصيل لا تتبع فرع الطلب']};
  if(String(area.id)===String(o.area_id))return {err:[400,'دي نفس المنطقة الحالية']};
  const fee=Number(area.fee||0), sub=Number(o.subtotal||0), disc=Math.min(Number(o.discount||0),sub), total=r2(Math.max(0,sub+fee-disc));
  const addr=typeof address==='string'?address.trim().slice(0,300):'';
  return {payload:{area_id:area.id,address:addr||undefined},preview:{area_name:area.name,old_fee:r2(o.delivery_fee),new_fee:r2(fee),old_total:r2(o.total),new_total:total,address:addr||null},
    text:'غيّر المنطقة إلى '+area.name+' — التوصيل '+fee+' ج والإجمالي '+total+' ج'};
}

// ---- تغيير الفرع (حجز بس): العميل بيختار، والموظف بيقبل فيتحوّل فعلًا ----
async function priceMismatch(o,toBranchId){
  const rows=await sb(`order_items?select=item_id,name_snapshot,price_snapshot,size_snapshot,flavor_snapshot,qty&order_id=eq.${enc(String(o.id))}&order=id.asc&limit=500`).catch(()=>null);
  if(!Array.isArray(rows)||!rows.length)return ['تعذّر قراءة أصناف الأوردر'];
  const menuIds=[...new Set(rows.map(r=>String(r.item_id||'')).filter(x=>x&&!x.startsWith('offer:')))];
  const offerIds=[...new Set(rows.map(r=>String(r.item_id||'')).filter(x=>x.startsWith('offer:')).map(x=>x.slice(6)))];
  const sizes=menuIds.length?await sb(`item_sizes?select=id,item_id,name&item_id=in.(${menuIds.map(enc).join(',')})`).catch(()=>[]):[];
  const flavs=menuIds.length?await sb(`item_flavors?select=id,item_id,name&item_id=in.(${menuIds.map(enc).join(',')})`).catch(()=>[]):[];
  const offs=offerIds.length?await sb(`offers?select=id,sizes,flavors&id=in.(${offerIds.map(enc).join(',')})`).catch(()=>[]):[];
  const bad=[];
  for(const r of rows){
    const nm=r.name_snapshot||'صنف';
    const iid=String(r.item_id||'');
    if(!iid){bad.push(nm);continue}
    const isOffer=iid.startsWith('offer:');
    const it={id:iid,kind:isOffer?'offer':'menu',qty:Math.max(1,Number(r.qty)||1)};
    if(r.size_snapshot){
      let s=null;
      if(isOffer){const of=(offs||[]).find(x=>String(x.id)===iid.slice(6)); s=((of&&Array.isArray(of.sizes))?of.sizes:[]).find(z=>z&&String(z.name)===String(r.size_snapshot));}
      else s=(sizes||[]).find(z=>String(z.item_id)===iid&&String(z.name)===String(r.size_snapshot));
      if(!s){bad.push(nm+' (الحجم)');continue}
      it.size_id=String(s.id);
    }
    if(r.flavor_snapshot){
      let f=null;
      if(isOffer){const of=(offs||[]).find(x=>String(x.id)===iid.slice(6)); f=((of&&Array.isArray(of.flavors))?of.flavors:[]).find(z=>z&&String(z.name)===String(r.flavor_snapshot));}
      else f=(flavs||[]).find(z=>String(z.item_id)===iid&&String(z.name)===String(r.flavor_snapshot));
      if(f)it.flavor_id=String(f.id);
    }
    try{
      const priced=await priceItems([it],toBranchId);
      const l=priced.lines[0];
      if(!l||Math.abs(Number(l.price)-Number(r.price_snapshot))>0.01)bad.push(nm+' (السعر اختلف)');
    }catch(e){bad.push(e instanceof PriceError?e.message:nm)}
  }
  return bad;
}
async function buildBranchRequest(o,branchId){
  if(o.order_type==='delivery')return {err:[400,'تغيير الفرع للحجز بس']};
  if(!EDITABLE_BY_CUSTOMER.includes(o.order_status))return {err:[409,'الطلب جاهز أو خرج — كلّم الكول سنتر لو محتاج تغيّر']};
  const br=(await sb(`branches?select=id,name,active&id=eq.${enc(String(branchId||''))}&limit=1`).catch(()=>[]))[0];
  if(!br)return {err:[400,'الفرع غير موجود']};
  if(br.active===false)return {err:[423,'الفرع متوقف حاليًا']};
  if(String(br.id)===String(o.branch_id))return {err:[400,'دي نفس الفرع الحالي']};
  const open=await require('./_shifts').openShiftsFor(br.id).catch(()=>null);
  if(Array.isArray(open)&&!open.length)return {err:[423,'فرع '+br.name+' مقفول دلوقتي']};
  const bad=await priceMismatch(o,br.id);
  if(bad.length)return {err:[409,'مش متاح بنفس السعر في '+br.name+': '+bad.join('، ')]};
  return {payload:{branch_id:br.id},preview:{branch_name:br.name,old_total:r2(o.total),new_total:r2(o.total)},text:'غيّر الفرع إلى '+br.name};
}

async function notifyCustomer(orderId,text,actor){
  try{await require('./_branchmsg').send({orderId,text,kind:actor.kind,name:actor.name})}catch(e){console.error('request msg',e.message)}
}
async function revert(id){
  await sb(`order_requests?id=eq.${enc(id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'new',handled_at:null,handled_by:null})}).catch(()=>{});
}

// actor = {kind:'staff'|'callcenter', name}. Returns {ok:true,...} or {err:[status,msg]}. Branch scope + permission are checked by the caller.
async function updateRequest(r,status,actor){
  const stamp={status,handled_at:new Date().toISOString(),handled_by:String(actor.name||actor.kind||'').slice(0,80)};
  const structured=r.kind==='items'||r.kind==='area'||r.kind==='branch';
  if(!structured||status==='done'){                                // طلب نصي، أو "تم التنفيذ": زي زمان
    await sb(`order_requests?id=eq.${enc(r.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(stamp)});
    return {ok:true};
  }
  if(r.status!=='new')return {err:[409,'الطلب ده اتعالج قبل كده']};
  // claim: بينجح مرة واحدة بس حتى لو اتنين داسوا في نفس اللحظة
  const claimed=await sb(`order_requests?id=eq.${enc(r.id)}&status=eq.new`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(stamp)});
  if(!Array.isArray(claimed)||!claimed.length)return {err:[409,'الطلب ده اتعالج قبل كده']};
  if(status==='declined'){
    const _pd=Number(r.preview&&r.preview.paid_online||0);
    if(_pd>0){await require('./_addonpay').refundAlert(r.order_id,_pd,'الفرع رفض طلب الزيادة').catch(()=>{});await notifyCustomer(r.order_id,'مبلغ الزيادة ('+_pd+' ج) هيتردّ ليك — كلّم الفرع لو محتاج.',actor)}
    await notifyCustomer(r.order_id,'للأسف مقدرناش ننفّذ طلب '+(r.kind==='items'?'الزيادة':r.kind==='branch'?'تغيير الفرع':'تغيير المنطقة')+' ده. لو محتاج حاجة كلّم الفرع.',actor);
    return {ok:true};
  }
  // accepted -> يتطبق على الأوردر
  try{
    if(r.kind==='items'){
      const x=await applyOrderEdit(r.order_id,{items:(r.payload&&r.payload.items)||[]},{who:'customer'});
      if(x.err){await revert(r.id);return {err:x.err}}
      const _po=Number(r.preview&&r.preview.paid_online||0);
      if(_po>0){await require('./_addonpay').markPaid(r.order_id,x,_po);if(x.cash_due!==undefined)x.cash_due=Math.max(0,Math.round((Number(x.cash_due||0)-_po)*100)/100)}
      await notifyCustomer(r.order_id,'اتقبل طلبك واتزوّد على الأوردر — الإجمالي الجديد '+x.total+' ج'+(_po>0?' (الفرق '+_po+' ج اتدفع أونلاين)':'')+(x.cash_due>0?' (الفرق '+x.cash_due+' ج كاش عند الاستلام)':''),actor);
      return {ok:true,subtotal:x.subtotal,total:x.total,cash_due:x.cash_due};
    }
    if(r.kind==='branch'){
      const ob=(await sb(`orders?select=id,order_number,branch_id,order_type,order_status,total&id=eq.${enc(r.order_id)}&limit=1`))[0];
      if(!ob||!EDITABLE_BY_CUSTOMER.includes(ob.order_status)){await revert(r.id);return {err:[409,'حالة الأوردر اتغيرت — مينفعش يتحوّل']}}
      const bb=await buildBranchRequest(ob,r.payload&&r.payload.branch_id);   // نفس الفحوصات تتعمل تاني وقت القبول
      if(bb.err){await revert(r.id);return {err:bb.err}}
      const dn=await sb(`orders?id=eq.${enc(ob.id)}&branch_id=eq.${enc(String(ob.branch_id))}&order_status=in.(${EDITABLE_BY_CUSTOMER.join(',')})`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({branch_id:String(bb.payload.branch_id)})});
      if(!Array.isArray(dn)||!dn.length){await revert(r.id);return {err:[409,'حالة الأوردر اتغيرت — جرّب تاني']}}
      await sb('order_transfers',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({order_id:String(ob.id),from_branch_id:String(ob.branch_id),to_branch_id:String(bb.payload.branch_id),by_name:String(actor.name||actor.kind||'').slice(0,80)})}).catch(e=>console.error('order_transfers',e.message));
      await notifyCustomer(ob.id,'اتقبل طلبك — الأوردر اتحوّل لفرع '+bb.preview.branch_name,actor);
      return {ok:true,branch_name:bb.preview.branch_name};
    }
    const o=(await sb(`orders?select=id,branch_id,order_type,order_status,subtotal,discount,total,payment_status,payment_method_id&id=eq.${enc(r.order_id)}&limit=1`))[0];
    if(!o||!LIVE.includes(o.order_status)){await revert(r.id);return {err:[400,'الأوردر اتسلّم أو اتلغى — مينفعش تتغيّر المنطقة']}}
    const b=await buildAreaRequest(o,r.payload&&r.payload.area_id,r.payload&&r.payload.address);   // بيتحسب تاني من الأسعار الحالية
    if(b.err){await revert(r.id);return {err:b.err}}
    const patch={area_id:b.payload.area_id,delivery_fee:b.preview.new_fee,total:b.preview.new_total};
    if(b.payload.address)patch.address=b.payload.address;
    const done=await sb(`orders?id=eq.${enc(o.id)}&order_status=in.(${LIVE.join(',')})`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
    if(!Array.isArray(done)||!done.length){await revert(r.id);return {err:[409,'حالة الأوردر اتغيرت — جرّب تاني']}}
    await notifyCustomer(o.id,'اتقبل طلبك اتغيرت المنطقة إلى '+b.preview.area_name+' — التوصيل '+b.preview.new_fee+' ج والإجمالي '+b.preview.new_total+' ج',actor);
    return {ok:true,total:b.preview.new_total};
  }catch(e){await revert(r.id);throw e}
}

module.exports={listRows,loadRow,sinceIso,reqMenu,editData,priceMismatch,buildItemsRequest,buildAreaRequest,buildBranchRequest,updateRequest,EDITABLE_BY_CUSTOMER,LIVE};
