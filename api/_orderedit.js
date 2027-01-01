// Shared "edit a live order" logic, used by the call center (callcenter.js) and by branch staff (staff.js).
// Callers do their own permission / branch-scope / shift checks BEFORE calling applyOrderEdit.
//
// body = { address?, notes?, items? }
//   items: [{ line_id, qty }]                       change quantity of an existing line (qty 0 = remove the line)
//          [{ id, kind?, qty, size_id?, flavor_id? }] add a new line (priced from the database, never from the browser)
// Lines that are not mentioned stay exactly as they are.
// Existing lines keep the price the customer agreed to (price_snapshot). Only NEW lines are priced from the menu now.
// subtotal = sum of lines, total = subtotal + delivery_fee - discount (discount is kept, but never more than the subtotal).
//
// Returns { ok:true, subtotal, total } or { err:[status, message] }.
const {sb}=require('./_lib');
const {priceItems,PriceError}=require('./_pricing');

const LIVE=['new','preparing','out_for_delivery'];
const ONLINE_NO_REDUCE_MSG='الأوردر مدفوع أونلاين — تقدر تزوّد أصناف بس (مينفعش تقلّل أو تحذف صنف)، والفرق بيتدفع كاش عند الاستلام. لو محتاج تقلّل كلّم الكول سنتر';
const ONLINE_STAFF_MSG='الأوردر مدفوع أونلاين — تعديل الأصناف من الكول سنتر بس';
const CASH_DIFF_TAG='💵 الفرق كاش عند الاستلام';
const REFUND_TAG='لازم يتردّ للعميل';

// Paid online? Same rule the staff and call-center screens use: an online payment method, or a payment status that only online orders have.
async function isOnlineOrder(o){
  if(['pending_review','confirmed','rejected'].includes(String(o.payment_status||'')))return true;
  if(!o.payment_method_id)return false;
  const pm=(await sb(`payment_methods?select=type&id=eq.${encodeURIComponent(o.payment_method_id)}&limit=1`).catch(()=>[]))[0];
  return String(pm&&pm.type)==='online';
}

// An online order is already paid. Who may change its ITEMS (decided by the owner, enforced here on the server, never by the page):
//   customer     -> only ADD items or make a line bigger. Lowering / deleting is refused.
//   call center  -> anything (lower, delete, add).
//   branch staff -> same as the customer: only ADD items (no lowering / deleting); the call center does the rest.
// Cash orders are not touched by any of this. The extra amount of an online order is collected as cash on delivery.
function reducesOnlineOrder(items,byId){
  for(const it of items){
    if(!(it&&it.line_id))continue;
    const row=byId.get(String(it.line_id)); if(!row)continue;           // unknown line: the normal check below answers
    const qty=Number(it.qty);
    if(Number.isFinite(qty)&&qty<Number(row.qty))return true;
  }
  return false;
}

async function applyOrderEdit(orderId,b,opts){
  const who=(opts&&opts.who)||'customer';      // callers pass 'customer' | 'staff' | 'callcenter'; anything unknown gets the strictest add-only rule
  const enc=encodeURIComponent;
  if(!orderId)return {err:[400,'رقم الطلب ناقص']};
  const base='id,branch_id,order_status,order_type,area_id,subtotal,delivery_fee,discount,total,notes,payment_status,payment_method_id';
  // deposit_amount comes from supabase/2026-10-18_deposit.sql; before that SQL is run the edit still works for cash orders.
  let depositCol=true, o;
  try{ o=(await sb(`orders?select=${base},deposit_amount&id=eq.${enc(orderId)}&limit=1`))[0]; }
  catch(e){ depositCol=false; o=(await sb(`orders?select=${base}&id=eq.${enc(orderId)}&limit=1`))[0]; }
  if(!o)return {err:[404,'الأوردر غير موجود']};

  const patch={};

  // تغيير الفرع (موظف / كول سنتر): بيتفحص هنا ويتكتب مع باقي التعديل
  let toBranch=o.branch_id, branchMoved=false;
  if(b.branch_id&&String(b.branch_id)!==String(o.branch_id)){
    if(who!=='staff'&&who!=='callcenter')return {err:[403,'تغيير الفرع للموظف والكول سنتر بس']};
    if(!LIVE.includes(o.order_status))return {err:[400,'مينفعش تغيّر فرع أوردر اتسلّم أو اتلغى']};
    if(await isOnlineOrder(o))return {err:[409,'الأوردر مدفوع أونلاين — مينفعش تتغيّر الفرع من هنا']};
    const br=(await sb(`branches?select=id,name,active&id=eq.${enc(String(b.branch_id))}&limit=1`).catch(()=>[]))[0];
    if(!br)return {err:[400,'الفرع غير موجود']};
    if(br.active===false)return {err:[423,'فرع '+br.name+' متوقف حاليًا']};
    const open=await require('./_shifts').openShiftsFor(br.id).catch(()=>null);
    if(Array.isArray(open)&&!open.length)return {err:[423,'فرع '+br.name+' مقفول دلوقتي']};
    const bad=await require('./_orderrequest').priceMismatch(o,br.id);
    if(bad.length)return {err:[409,'مش متاح بنفس السعر في '+br.name+': '+bad.join('، ')]};
    if(o.order_type==='delivery'&&!(b.area_id&&String(b.area_id)!==String(o.area_id||'')))return {err:[400,'اختار منطقة توصيل تابعة لفرع '+br.name]};
    toBranch=br.id; branchMoved=true;
  }
  if(typeof b.address==='string')patch.address=b.address.trim().slice(0,300);
  if(typeof b.notes==='string')patch.notes=b.notes.trim().slice(0,500);

  const wantItems=Array.isArray(b.items)&&b.items.length>0;
  let result={ok:true,subtotal:Number(o.subtotal||0),total:Number(o.total||0)};

  // تغيير المنطقة (موظف / كول سنتر): رسوم التوصيل والإجمالي بيتحسبوا من السيرفر من المنطقة الجديدة. مش للأوردر الأونلاين.
  let areaFee=null;
  if(b.area_id&&String(b.area_id)!==String(o.area_id||'')){
    if(!LIVE.includes(o.order_status))return {err:[400,'مينفعش تغيّر منطقة أوردر اتسلّم أو اتلغى']};
    if(o.order_type!=='delivery')return {err:[400,'الطلب استلام من الفرع — مفيش منطقة توصيل']};
    if(await isOnlineOrder(o))return {err:[409,'الأوردر مدفوع أونلاين — مينفعش تتغيّر المنطقة من هنا']};
    const area=(await sb(`delivery_areas?select=id,name,fee,active,branch_id&id=eq.${enc(String(b.area_id))}&limit=1`).catch(()=>[]))[0];
    if(!area)return {err:[400,'منطقة التوصيل غير موجودة']};
    if(area.active===false)return {err:[423,'منطقة التوصيل متوقفة حاليًا']};
    if(String(area.branch_id)!==String(toBranch))return {err:[400,'منطقة التوصيل لا تتبع فرع الطلب']};
    areaFee=Number(area.fee||0);
    patch.area_id=area.id; patch.delivery_fee=areaFee;
  }
  const online=wantItems?await isOnlineOrder(o):false;
  if(online&&!depositCol)return {err:[500,'شغّل ملف SQL بتاع الإيداع في Supabase الأول (2026-10-18_deposit.sql)']};

  if(wantItems){
    if(!LIVE.includes(o.order_status))return {err:[400,'مينفعش تعدّل أصناف أوردر اتسلّم أو اتلغى — رجّعه للتوزيع الأول']};
    const cur=await sb(`order_items?select=id,item_id,name_snapshot,price_snapshot,qty,total&order_id=eq.${enc(o.id)}&order=id.asc&limit=500`);
    const byId=new Map(cur.map(r=>[String(r.id),r]));
    if(online&&who!=='callcenter'&&reducesOnlineOrder(b.items,byId))return {err:[409,ONLINE_NO_REDUCE_MSG]};

    const updates=[],removes=[],adds=[];
    for(const it of b.items){
      const qty=Number(it&&it.qty);
      if(it&&it.line_id){
        const row=byId.get(String(it.line_id));
        if(!row)return {err:[400,'صنف مش تابع للأوردر ده']};
        if(!Number.isInteger(qty)||qty<0||qty>99)return {err:[400,'كمية غير صحيحة']};
        if(qty===0)removes.push(row); else if(qty!==Number(row.qty))updates.push({row,qty});
      }else{
        if(!Number.isInteger(qty)||qty<1||qty>99)return {err:[400,'كمية غير صحيحة']};
        adds.push({id:it&&it.id,kind:it&&it.kind,qty,size_id:it&&it.size_id,flavor_id:it&&it.flavor_id});
      }
    }

    // Price the NEW lines first (this can fail, e.g. item stopped in this branch) so nothing is written if it does.
    let priced=null;
    if(adds.length){
      try{priced=await priceItems(adds,toBranch)}
      catch(e){if(e instanceof PriceError)return {err:[e.status,e.message]};throw e}
    }

    // Final state, to check there is still at least one line and to compute totals.
    const removedIds=new Set(removes.map(r=>String(r.id)));
    const newQty=new Map(updates.map(u=>[String(u.row.id),u.qty]));
    let subtotal=0,lineCount=0;
    for(const r of cur){
      if(removedIds.has(String(r.id)))continue;
      const q=newQty.has(String(r.id))?newQty.get(String(r.id)):Number(r.qty);
      subtotal+=Number(r.price_snapshot||0)*q; lineCount++;
    }
    if(priced)for(const l of priced.lines){subtotal+=Number(l.price||0)*Number(l.qty||1);lineCount++}
    if(lineCount<1)return {err:[400,'الأوردر لازم يفضل فيه صنف واحد على الأقل — لو عايز تلغيه استخدم زر الإلغاء']};

    const fee=areaFee!==null?areaFee:Number(o.delivery_fee||0),disc=Math.min(Number(o.discount||0),subtotal);
    const total=Math.max(0,subtotal+fee-disc);
    patch.subtotal=subtotal; patch.discount=disc; patch.total=total;
    result={ok:true,subtotal,total};
    if(online){
      // what the customer already paid online = the total before the first edit (remembered in deposit_amount, so later edits keep it)
      const paid=Number(o.deposit_amount||0)>0?Number(o.deposit_amount):Number(o.total||0);
      const due=Math.max(0,Math.round((total-paid)*100)/100), refund=Math.max(0,Math.round((paid-total)*100)/100);
      if(!(Number(o.deposit_amount||0)>0))patch.deposit_amount=paid;
      result.paid_online=paid; result.cash_due=due; result.refund_due=refund;
      // the staff screens show the order notes, so the cash difference is written there (one line, rewritten on every edit)
      const keep=String(typeof patch.notes==='string'?patch.notes:(o.notes||'')).split('\n').filter(l=>!l.startsWith(CASH_DIFF_TAG)&&!l.startsWith(REFUND_TAG));
      if(due>0)keep.push(CASH_DIFF_TAG+': '+due+' ج (مدفوع أونلاين '+paid+' ج)');
      if(refund>0)keep.push(REFUND_TAG+': '+refund+' ج (مدفوع أونلاين '+paid+' ج، الإجمالي بقى '+total+' ج)');
      patch.notes=keep.join('\n').trim().slice(-1500);
    }

    if(opts&&opts.dry)return Object.assign({},result,{dry:true});
    // Writes
    if(priced){
      const base=priced.lines.map(l=>({order_id:o.id,item_id:l.id||null,name_snapshot:l.name,price_snapshot:l.price,size_snapshot:l.size||null,flavor_snapshot:l.flavor||null,qty:l.qty,total:l.price*l.qty}));
      try{await sb('order_items',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(base.map((r,k)=>({...r,old_price_snapshot:priced.lines[k].old_price||null,discount_pct:Number(priced.lines[k].discount_pct||0)||null})))})}
      catch(e){await sb('order_items',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(base)})}
    }
    for(const u of updates){
      await sb(`order_items?id=eq.${enc(u.row.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({qty:u.qty,total:Number(u.row.price_snapshot||0)*u.qty})});
    }
    for(const r of removes){
      await sb(`order_items?id=eq.${enc(r.id)}`,{method:'DELETE',headers:{Prefer:'return=minimal'}});
    }
  }

  if(areaFee!==null&&!wantItems){      // منطقة بس من غير أصناف: الإجمالي من المجموع الحالي + التوصيل الجديد
    const sub0=Number(o.subtotal||0),disc0=Math.min(Number(o.discount||0),sub0);
    patch.total=Math.max(0,sub0+areaFee-disc0); result={ok:true,subtotal:sub0,total:patch.total};
  }
  if(branchMoved)patch.branch_id=String(toBranch);
  if(!Object.keys(patch).length)return {err:[400,'مفيش تعديل']};
  await sb(`orders?id=eq.${enc(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});
  if(branchMoved)await sb('order_transfers',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({order_id:String(o.id),from_branch_id:String(o.branch_id),to_branch_id:String(toBranch),by_name:who==='staff'?'موظف':'كول سنتر'})}).catch(()=>{});
  return result;
}


// Menu for the "add item" picker inside the edit dialog (full menu; offers + areas are added by _orderrequest.editData).
async function editMenu(branchId){
  const enc=encodeURIComponent;
  const [cats,its,szs,fls]=await Promise.all([
    sb('menu_categories?select=id,name,active,sort_order&active=eq.true&order=sort_order.asc').catch(()=>[]),
    sb('menu_items?select=id,name,price,offer,active,category_id,sort_order&active=eq.true&order=sort_order.asc&limit=1000').catch(()=>[]),
    sb('item_sizes?select=id,item_id,name,extra_price&active=eq.true&limit=3000').catch(()=>[]),
    sb('item_flavors?select=id,item_id,name,extra_price&active=eq.true&limit=3000').catch(()=>[])]);
  let stop=new Set();
  if(branchId){try{stop=new Set((await sb(`branch_item_stops?select=item_id&branch_id=eq.${enc(branchId)}`)).map(x=>String(x.item_id)))}catch(e){}}
  const okCat=new Set(cats.map(c=>String(c.id)));
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
  const live=o=>o&&o.active&&Number(o.newPrice)>0&&!(o.start&&today<String(o.start))&&!(o.end&&today>String(o.end))?Number(o.newPrice):null;
  return {items:its.filter(i=>!stop.has(String(i.id))).filter(i=>!i.category_id||okCat.has(String(i.category_id))).map(i=>({id:i.id,name:i.name,price:live(i.offer)??Number(i.price||0),category_id:i.category_id,category:(cats.find(c=>String(c.id)===String(i.category_id))||{}).name||'',
    sizes:szs.filter(x=>String(x.item_id)===String(i.id)).map(x=>({id:x.id,name:x.name,price:Number(x.extra_price||0)>0?Number(x.extra_price):null})),
    flavors:fls.filter(x=>String(x.item_id)===String(i.id)).map(x=>({id:x.id,name:x.name,extra:Number(x.extra_price||0)}))}))};
}

module.exports={applyOrderEdit,editMenu,LIVE,isOnlineOrder,ONLINE_NO_REDUCE_MSG,ONLINE_STAFF_MSG};
