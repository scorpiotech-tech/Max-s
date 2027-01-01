// سجل العمليات (audit log): مين عمل إيه ومتى — للعمليات المهمة بس.
// الفكرة: hook() بيتركّب مرة واحدة في كل API (الأدمن / الكول سنتر / الموظفين) بعد تسجيل الدخول. لو العملية المطلوبة
// ضمن القايمة وخلصت بنجاح (status < 400)، بيتكتب سطر في جدول audit_log قبل ما الرد يتبعت للمتصفح.
// التسجيل "best effort": أي غلط فيه (الجدول مش موجود، السوبابيز بطيء) بيتجاهل ومبيوقفش ولا بيغيّر أي عملية.
// مفيش أي كود دخول / باسورد / رقم تليفون بيتسجّل هنا — كل حقل بيتاخد بالاسم (whitelist).
const {sb}=require('./_lib');
const {orderNumberVariants,displayNumber}=require('./_ordernum');
const enc=encodeURIComponent;

const LABELS={
  cod_block:'إيقاف/فك طريقة دفع',
  order_status:'تغيير حالة أوردر', order_cancel:'إلغاء أوردر', order_edit:'تعديل أوردر', order_restore:'استرجاع أوردر',
  deposit_approve:'موافقة على عربون', deposit_reject:'رفض عربون', payment_approve:'قبول إيصال دفع', payment_reject:'رفض إيصال دفع',
  price_change:'تغيير سعر', item_add:'إضافة صنف', item_remove:'حذف صنف', item_edit:'تعديل صنف', category_change:'تغيير قسم',
  offer_change:'تغيير عرض', discount_save:'حفظ خصم قسم', discount_delete:'حذف خصم قسم', delivery_fee:'تغيير مناطق/رسوم توصيل',
  settings_save:'تغيير إعدادات', branch_save:'تغيير فرع', branch_delete:'حذف/إيقاف فرع',
  account_save:'حفظ حساب', account_delete:'حذف حساب', notification_send:'إرسال إشعار للعملاء',
  rating_edit:'تعديل تقييم أوردر', rating_hide:'إخفاء/إظهار تقييم أوردر', rating_delete:'حذف تقييم أوردر',
  item_rating_edit:'تعديل تقييم صنف', item_rating_hide:'إخفاء/إظهار تقييم صنف', item_rating_delete:'حذف تقييم صنف', ratings_switch:'مفتاح نظام التقييم'
};
const STATUS_AR={preparing:'قيد التحضير',out_for_delivery:'خرج للتوصيل',delivered:'تم التسليم',cancelled:'ملغي'};
const MAX_ROWS_PER_SAVE=60;

const str=(v,n=120)=>String(v==null?'':v).replace(/\s+/g,' ').trim().slice(0,n);
const num=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)?n:null};
const get=async p=>{try{return await sb(p)}catch(e){return null}};
const E=(op,o={})=>Object.assign({op},o);

async function itemName(id){if(!id)return '';const r=await get(`menu_items?select=name&id=eq.${enc(String(id))}&limit=1`);return str(r&&r[0]&&r[0].name)}
async function offerName(id){if(!id)return '';const r=await get(`offers?select=title&id=eq.${enc(String(id))}&limit=1`);return str(r&&r[0]&&r[0].title)}
async function catName(id){if(!id)return '';const r=await get(`menu_categories?select=name&id=eq.${enc(String(id))}&limit=1`);return str(r&&r[0]&&r[0].name)}
async function areaInfo(id){if(!id)return null;const r=await get(`delivery_areas?select=name,branch_id&id=eq.${enc(String(id))}&limit=1`);return (r&&r[0])||null}
const orderStatusEntry=c=>{
  const st=str((c.b.status||(c.action==='order_confirm'?'preparing':'')),30);
  return st==='cancelled'?E('order_cancel',{order:c.b.id,details:{reason:str(c.b.reason||c.b.cancel_reason)}}):E('order_status',{order:c.b.id,details:{status:st}});
};
const orderRules={
  order_status:async c=>orderStatusEntry(c),
  order_confirm:async c=>orderStatusEntry(c),
  order_cancel:async c=>E('order_cancel',{order:c.b.id,details:{reason:str(c.b.reason||c.b.cancel_reason)}}),
  order_edit:async c=>E('order_edit',{order:c.b.id,details:{total:num(c.r&&c.r.total)}}),
  order_restore:async c=>E('order_restore',{order:c.b.id}),
  deposit_decide:async c=>E(c.b.approved?'deposit_approve':'deposit_reject',{order:c.b.id,details:{reason:str(c.b.reason)}})
};
const discountSave=async c=>{
  const name=await catName(c.b.category_id), pct=num(c.b.percent), br=c.b.branch_id&&c.b.branch_id!=='*'?String(c.b.branch_id):null;
  return E('discount_save',{target:name,branch:br,details:{percent:pct,start:str(c.b.start,10),end:str(c.b.end,10),active:c.b.active!==false},
    summary:`${c.b.id?'عدّل':'أضاف'} خصم ${pct==null?'':pct+'%'} على قسم ${name||'—'}`});
};
const discountDelete=async c=>E('discount_delete',{summary:'حذف خصم على قسم'});
const accountRule=kind=>async c=>{
  const b=c.b, ar={staff:'موظف',admin:'إدارة',callcenter:'مدير كول سنتر',branch_staff:'موظف فرع'}[kind];
  const isNew=!b.id||String(b.id).startsWith('local-');
  return E('account_save',{target:str(b.name),branch:kind==='staff'||kind==='callcenter'||kind==='branch_staff'?(b.branch_id&&b.branch_id!=='*ALL*'?String(b.branch_id):null):null,
    details:{kind,isNew,active:b.active!==false,codeChanged:!!b.code},
    summary:`${isNew?'أضاف':'عدّل'} حساب ${ar} ${str(b.name)}${b.code?' (غيّر كود الدخول)':''}${b.active===false?' (موقوف)':''}`});
};

// ---- الأدمن: حفظ الموقع كله. بنقارن لقطة قبل/بعد من الداتابيز علشان نطلّع التغييرات الحقيقية بس ----
async function snap(){
  const [items,cats,offers,areas,hash]=await Promise.all([
    get('menu_items?select=id,name,price,prices&limit=5000'),get('menu_categories?select=id,name&limit=1000'),
    get('offers?select=id,title,price&limit=2000'),get('delivery_areas?select=id,name,fee,branch_id&limit=5000'),
    sb('rpc/audit_settings_hash',{method:'POST',body:'{}'}).catch(()=>null)
  ]);
  return {items,cats,offers,areas,hash:typeof hash==='string'?hash:null};
}
const byId=a=>{const m=new Map();(a||[]).forEach(x=>m.set(String(x.id),x));return m};
function diffSnap(a,b){
  const out=[];
  if(a.items&&b.items){
    const A=byId(a.items),B=byId(b.items);
    B.forEach((n,id)=>{const o=A.get(id);
      if(!o)out.push(E('item_add',{target:str(n.name),summary:`أضاف صنف ${str(n.name)}`,details:{price:num(n.price)}}));
      else if(num(o.price)!==num(n.price)||JSON.stringify(o.prices||null)!==JSON.stringify(n.prices||null))out.push(E('price_change',{target:str(n.name),summary:`غيّر سعر ${str(n.name)}${num(o.price)!==num(n.price)?` من ${num(o.price)} إلى ${num(n.price)}`:' (أسعار الأحجام)'}`,details:{from:num(o.price),to:num(n.price),prices:n.prices||null}}));
      else if(str(o.name)!==str(n.name))out.push(E('item_edit',{target:str(n.name),summary:`غيّر اسم الصنف ${str(o.name)} إلى ${str(n.name)}`}));
    });
    A.forEach((o,id)=>{if(!B.has(id))out.push(E('item_remove',{target:str(o.name),summary:`حذف صنف ${str(o.name)}`}))});
  }
  if(a.cats&&b.cats){
    const A=byId(a.cats),B=byId(b.cats);
    B.forEach((n,id)=>{const o=A.get(id);if(!o)out.push(E('category_change',{target:str(n.name),summary:`أضاف قسم ${str(n.name)}`}));else if(str(o.name)!==str(n.name))out.push(E('category_change',{target:str(n.name),summary:`غيّر اسم القسم ${str(o.name)} إلى ${str(n.name)}`}))});
    A.forEach((o,id)=>{if(!B.has(id))out.push(E('category_change',{target:str(o.name),summary:`حذف قسم ${str(o.name)}`}))});
  }
  if(a.offers&&b.offers){
    const A=byId(a.offers),B=byId(b.offers);
    B.forEach((n,id)=>{const o=A.get(id);
      if(!o)out.push(E('offer_change',{target:str(n.title),summary:`أضاف عرض ${str(n.title)}`,details:{price:num(n.price)}}));
      else if(num(o.price)!==num(n.price))out.push(E('offer_change',{target:str(n.title),summary:`غيّر سعر العرض ${str(n.title)} من ${num(o.price)} إلى ${num(n.price)}`,details:{from:num(o.price),to:num(n.price)}}));
      else if(str(o.title)!==str(n.title))out.push(E('offer_change',{target:str(n.title),summary:`غيّر اسم العرض ${str(o.title)} إلى ${str(n.title)}`}));
    });
    A.forEach((o,id)=>{if(!B.has(id))out.push(E('offer_change',{target:str(o.title),summary:`حذف عرض ${str(o.title)}`}))});
  }
  if(a.areas&&b.areas){
    const A=byId(a.areas),B=byId(b.areas);
    B.forEach((n,id)=>{const o=A.get(id);
      if(!o)out.push(E('delivery_fee',{target:str(n.name),branch:n.branch_id||null,summary:`أضاف منطقة توصيل ${str(n.name)} (رسوم ${num(n.fee)})`}));
      else if(num(o.fee)!==num(n.fee))out.push(E('delivery_fee',{target:str(n.name),branch:n.branch_id||null,summary:`غيّر رسوم التوصيل لـ ${str(n.name)} من ${num(o.fee)} إلى ${num(n.fee)}`,details:{from:num(o.fee),to:num(n.fee)}}));
    });
    A.forEach((o,id)=>{if(!B.has(id))out.push(E('delivery_fee',{target:str(o.name),branch:o.branch_id||null,summary:`حذف منطقة توصيل ${str(o.name)}`}))});
  }
  if(a.hash&&b.hash&&a.hash!==b.hash)out.push(E('settings_save',{summary:'عدّل إعدادات/صفحات الموقع (مظهر، رئيسية، دفع، ...)'}));
  if(out.length>MAX_ROWS_PER_SAVE){const n=out.length-MAX_ROWS_PER_SAVE+1;out.length=MAX_ROWS_PER_SAVE-1;out.push(E('settings_save',{summary:`... و${n} تغيير تاني في نفس الحفظ`}))}
  return out;
}

const RULES={
  admin:{
    save:{before:snap,run:async(c)=>diffSnap(c.before||{},await snap())},
    cat_discount_save:{run:async c=>[await discountSave(c)]},
    cat_discount_delete:{run:async c=>[await discountDelete(c)]},
    branch_save:{run:async c=>[E('branch_save',{target:str(c.b.name||c.b.id),branch:c.b.id?String(c.b.id):null,summary:`حفظ بيانات فرع ${str(c.b.name||c.b.id)}`})]},
    staff_save:{run:async c=>[await accountRule('staff')(c)]},
    admin_save:{run:async c=>[await accountRule('admin')(c)]},
    branch_staff_save:{run:async c=>[await accountRule('branch_staff')(c)]},
    branch_staff_delete:{run:async c=>[E('account_delete',{target:str(c.b.name),branch:null,details:{kind:'branch_staff'},summary:`حذف حساب موظف فرع ${str(c.b.name)}`})]},
    callcenter_save:{run:async c=>[await accountRule('callcenter')(c)]},
    admin_delete:{run:async c=>[E('account_delete',{details:{kind:'admin'},summary:'حذف حساب إدارة'})]},
    shift_config_set:{run:async c=>[E('settings_save',{summary:`عدّل إعدادات الشيفتات (أقصى ${num(c.b.maxHours)} ساعة، سماح ${num(c.b.graceMinutes)} دقيقة)`})]},
    backup_set:{run:async c=>[E('settings_save',{summary:'عدّل إعدادات النسخ الاحتياطي'})]}
  },
  callcenter:{
    customer_codblock:{run:async c=>{const r=c.r||{},who=str(r.name)+' '+str(r.phone);return [E('cod_block',{target:who,summary:r.days<0?`فك إيقاف الكاش عن ${who}`:`${r.kind==='both'?'أوقف الكاش والأونلاين':'أوقف '+(r.kind==='online'?'الدفع الأونلاين':'الكاش')} عن ${who} (${r.days?r.days+' يوم':'دائم'}) — ${str(r.reason)}`})]}},
    order_status:{run:async c=>[await orderRules.order_status(c)]},
    rating_update:{run:async c=>{const r=c.r||{};return [E('rating_edit',{order:c.b.id,details:{from:r.from,to:r.to}})]}},
    rating_hide:{run:async c=>{const r=c.r||{};return [E('rating_hide',{order:c.b.id,details:{hidden:r.hidden,stars:r.stars}})]}},
    rating_delete:{run:async c=>{const r=c.r||{};return [E('rating_delete',{order:c.b.id,details:{from:r.from}})]}},
    item_rating_update:{run:async c=>{const r=c.r||{};return [E('item_rating_edit',{target:str(r.item_name),details:{from:r.from,to:r.to},summary:`عدّل تقييم الصنف ${str(r.item_name)} من ${str(r.customer_name)} (من ${r.from}★ إلى ${r.to}★)`})]}},
    item_rating_hide:{run:async c=>{const r=c.r||{};return [E('item_rating_hide',{target:str(r.item_name),details:{hidden:r.hidden,stars:r.stars},summary:`${r.hidden===false?'أظهر':'أخفى'} تقييم الصنف ${str(r.item_name)} من ${str(r.customer_name)} (${r.stars}★)`})]}},
    item_rating_delete:{run:async c=>{const r=c.r||{};return [E('item_rating_delete',{target:str(r.item_name),details:{from:r.from},summary:`حذف تقييم الصنف ${str(r.item_name)} من ${str(r.customer_name)} (${r.from}★)`})]}},
    ratings_switch:{run:async c=>[E('ratings_switch',{details:{enabled:(c.r||{}).enabled},summary:(c.r||{}).enabled===false?'أخفى نظام التقييم كله من عند العملاء':'أظهر نظام التقييم عند العملاء'})]},
    order_cancel:{run:async c=>[await orderRules.order_cancel(c)]},
    order_edit:{run:async c=>[await orderRules.order_edit(c)]},
    order_restore:{run:async c=>[await orderRules.order_restore(c)]},
    deposit_decide:{run:async c=>[await orderRules.deposit_decide(c)]},
    menu_save:{run:async c=>{
      const it=c.b.item||c.b, name=str(it.name)||await itemName(it.id), priceTouched=it.price!==undefined||it.prices!==undefined;
      return [E(priceTouched?'price_change':'item_edit',{target:name,details:{price:num(it.price),prices:it.prices&&typeof it.prices==='object'?it.prices:undefined},
        summary:priceTouched?`غيّر سعر ${name}${num(it.price)!=null?` إلى ${num(it.price)}`:' (أسعار الأحجام)'}`:`عدّل الصنف ${name}`})];
    }},
    item_options_save:{run:async c=>{const name=await itemName(c.b.item_id);return [E('price_change',{target:name,summary:`غيّر أسعار أحجام/نكهات الصنف ${name}`})]}},
    offer_save:{run:async c=>{
      const o=c.b.offer||c.b, name=str(o.title)||await offerName(o.id);
      return [E('offer_change',{target:name,details:{price:num(o.price)},summary:`عدّل العرض ${name}${num(o.price)!=null?` (السعر ${num(o.price)})`:''}`})];
    }},
    offer_toggle:{run:async c=>{const name=await offerName(c.b.id);return [E('offer_change',{target:name,details:{active:c.b.active!==false},summary:`${c.b.active===false?'أوقف':'شغّل'} العرض ${name}`})]}},
    branch_toggle:{run:async c=>[E('branch_save',{branch:c.b.id?String(c.b.id):null,summary:`${c.b.active===false?'أوقف':'شغّل'} فرع`})]},
    branch_save:{run:async c=>[E('branch_save',{target:str(c.b.name),branch:c.b.id?String(c.b.id):null,summary:`حفظ بيانات فرع ${str(c.b.name)}`})]},
    branch_delete:{run:async c=>[E('branch_delete',{branch:c.b.id?String(c.b.id):null,summary:'حذف/إيقاف فرع'})]},
    delivery_save:{run:async c=>{const a=await areaInfo(c.b.id), n=str(a&&a.name);return [E('delivery_fee',{target:n,branch:a&&a.branch_id||null,details:{fee:num(c.b.fee),minutes:num(c.b.minutes)},summary:`غيّر رسوم التوصيل لـ ${n} إلى ${num(c.b.fee)}`})]}},
    delivery_add:{run:async c=>[E('delivery_fee',{target:str(c.b.name),branch:c.b.branch_id&&c.b.branch_id!=='*'?String(c.b.branch_id):null,details:{fee:num(c.b.fee)},summary:`أضاف منطقة توصيل ${str(c.b.name)} (رسوم ${num(c.b.fee)})`})]},
    delivery_import:{run:async c=>[E('delivery_fee',{summary:'استورد مناطق توصيل من ملف'})]},
    cat_discount_save:{run:async c=>[await discountSave(c)]},
    cat_discount_delete:{run:async c=>[await discountDelete(c)]},
    order_timing_save:{run:async c=>[E('settings_save',{summary:'عدّل إعدادات توقيت الأوردرات'})]},
    notify_send:{run:async c=>{
      const bid=c.actor.branch_id||((c.b.audience&&c.b.audience!=='all')?String(c.b.audience):null);
      const br=bid?(await get(`branches?select=name&id=eq.${enc(bid)}&limit=1`)||[])[0]:null, r=c.r||{};
      const on=c.b.offer_id?await offerName(c.b.offer_id):'', dn=!on?str(c.b.discount_name,80):'';
      return [E('notification_send',{target:str(on||dn||c.b.title,60),branch:bid,details:{title:str(c.b.title,60),body:str(c.b.body,180),offer_id:c.b.offer_id?str(c.b.offer_id,60):undefined,discount:dn||undefined,audience:bid?'branch':'all',customers:num(r.customers),reached:num(r.reached),devices:num(r.devices),failed:num(r.failed),unsent:num(r.unsent)},
        summary:`بعت إشعار ${on?'بالعرض':dn?'بالخصم':''} "${str(on||dn||c.b.title,60)}" لـ ${num(r.reached)==null?'—':num(r.reached)} عميل (${br?'عملاء فرع '+str(br.name):'كل العملاء'})${num(r.unsent)?` — ${num(r.unsent)} جهاز لسه ماتبعتلوش`:''}`})];
    }}
  },
  branch:{
    order_ready:{run:async c=>[E('order_status',{order:c.b.id,details:{status:'out_for_delivery'}})]}
  },
  staff:{
    order_status:{run:async c=>[await orderRules.order_status(c)]},
    order_confirm:{run:async c=>[await orderRules.order_confirm(c)]},
    order_edit:{run:async c=>[await orderRules.order_edit(c)]},
    order_restore:{run:async c=>[await orderRules.order_restore(c)]},
    deposit_decide:{run:async c=>[await orderRules.deposit_decide(c)]},
    payment_review:{run:async c=>[E(c.b.approved?'payment_approve':'payment_reject',{order:c.b.id})]}
  }
};

const ORDER_SUMMARY={
  order_status:(n,d)=>`غيّر حالة الأوردر ${n} إلى ${STATUS_AR[d.status]||d.status||'—'}`,
  order_cancel:(n,d)=>`ألغى الأوردر ${n}${d.reason?` — السبب: ${d.reason}`:''}`,
  order_edit:(n,d)=>`عدّل الأوردر ${n}${d.total!=null?` (الإجمالي بعد التعديل ${d.total})`:''}`,
  order_restore:n=>`استرجع الأوردر ${n}`,
  deposit_approve:n=>`وافق على عربون الأوردر ${n}`,
  deposit_reject:(n,d)=>`رفض عربون الأوردر ${n}${d.reason?` — السبب: ${d.reason}`:''}`,
  payment_approve:n=>`قبل إيصال دفع الأوردر ${n}`,
  payment_reject:n=>`رفض إيصال دفع الأوردر ${n} (الأوردر اتلغى)`,
  rating_edit:(n,d)=>`عدّل تقييم الأوردر ${n}${d.from!=null&&d.to!=null?` (من ${d.from}★ إلى ${d.to}★)`:''}`,
  rating_hide:(n,d)=>`${d.hidden===false?'أظهر':'أخفى'} تقييم الأوردر ${n}${d.stars!=null?` (${d.stars}★)`:''}`,
  rating_delete:(n,d)=>`حذف تقييم الأوردر ${n}${d.from!=null?` (${d.from}★)`:''}`
};

async function build(surface,action,req,actor,before,r){
  const rule=RULES[surface]&&RULES[surface][action]; if(!rule)return [];
  const c={b:req.__body||{},q:new URL(req.url,'http://local').searchParams,r,action,actor,before,surface};
  const entries=(await rule.run(c))||[];
  const rows=[];
  for(const e of entries){
    if(!e)continue;
    let order=null;
    if(e.order){const o=await get(`orders?select=id,order_number,branch_id&id=eq.${enc(String(e.order))}&limit=1`);order=o&&o[0]||null}
    const details=Object.assign({},e.details||{});
    Object.keys(details).forEach(k=>{if(details[k]===undefined)delete details[k]});
    const summary=e.summary||(ORDER_SUMMARY[e.op]?ORDER_SUMMARY[e.op](order?displayNumber(order.order_number):'—',details):LABELS[e.op]||e.op);
    rows.push({
      actor_type:actor.type,actor_id:String(actor.id||''),actor_name:str(actor.name,80),
      branch_id:(e.branch!==undefined&&e.branch!==null?String(e.branch):null)||(order&&order.branch_id)||actor.branch_id||null,
      op:e.op,order_id:order?String(order.id):(e.order?String(e.order):null),order_number:order?String(order.order_number||''):null,
      target:e.target?str(e.target):null,summary:str(summary,300),details
    });
  }
  return rows;
}

// بيتركّب بعد تسجيل الدخول. await عليه لأن بعض العمليات (حفظ الأدمن) بتاخد "لقطة قبل" لازم تخلص قبل ما العملية نفسها تبدأ.
async function hook(req,res,surface,actor,action){
  try{
    if(req.method!=='POST')return;
    const rule=RULES[surface]&&RULES[surface][action]; if(!rule)return;
    actor=Object.assign({type:surface},actor||{});
    let before=null; if(rule.before){before=await rule.before().catch(()=>null)}
    const orig=res.end; let done=false;
    res.end=function(...args){
      if(done)return orig.apply(this,args);
      done=true;
      const self=this, chunk=args[0];
      if((self.statusCode||200)>=400)return orig.apply(self,args);
      let r=null; try{r=typeof chunk==='string'?JSON.parse(chunk):null}catch(e){}
      if(r&&r.error)return orig.apply(self,args);
      const work=build(surface,action,req,actor,before,r).then(rows=>rows.length?sb('audit_log',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(rows)}):null);
      Promise.race([work,new Promise(ok=>setTimeout(ok,3000))]).catch(e=>console.error('audit log skipped:',e&&e.message)).then(()=>orig.apply(self,args));
      return self;
    };
  }catch(e){console.error('audit hook skipped:',e&&e.message)}
}

// ---- القراءة ----
const cairoMidnight=d=>{const g=new Date(d+'T00:00:00Z');const h=Number(g.toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24;return new Date(g.getTime()-h*3600e3)};
const ymd=/^\d{4}-\d{2}-\d{2}$/;
const PAGE=100;
// scopeBranch: الفرع اللي المستخدم مقيّد بيه ('' = كل الفروع). الأدمن بيقدر يختار فرع بـ body.branch_id.
async function list(body,scopeBranch){
  const b=body||{}; let q='audit_log?select=*&order=created_at.desc,id.desc';
  const branch=scopeBranch||(b.branch_id&&b.branch_id!=='*'?String(b.branch_id):'');
  if(branch)q+=`&branch_id=eq.${enc(branch)}`;
  if(ymd.test(String(b.from||''))){let to=ymd.test(String(b.to||''))&&b.to>=b.from?String(b.to):String(b.from);
    q+=`&created_at=gte.${enc(cairoMidnight(b.from).toISOString())}&created_at=lt.${enc(new Date(cairoMidnight(to).getTime()+864e5).toISOString())}`}
  if(b.actor)q+=`&actor_id=eq.${enc(String(b.actor))}`;
  if(b.op&&LABELS[b.op])q+=`&op=eq.${enc(b.op)}`;
  if(b.order){const v=orderNumberVariants(b.order);if(v.length)q+=`&order_number=in.(${v.map(enc).join(',')})`}
  const off=Math.max(0,Math.min(100000,Math.floor(Number(b.offset)||0)));
  let rows;
  try{rows=await sb(`${q}&limit=${PAGE+1}&offset=${off}`)}
  catch(e){if(e.status===404||/audit_log|PGRST205|42P01/.test(String(e.message)+JSON.stringify(e.data||'')))return {data:[],has_more:false,setup_needed:true,ops:LABELS};throw e}
  const more=rows.length>PAGE; rows=rows.slice(0,PAGE).map(r=>({id:r.id,at:r.created_at,actor_type:r.actor_type,actor_id:r.actor_id,actor_name:r.actor_name,branch_id:r.branch_id,op:r.op,
    order_number:r.order_number?displayNumber(r.order_number):'',target:r.target||'',summary:r.summary||''}));
  const out={data:rows,has_more:more,ops:LABELS};
  if(b.meta){
    let aq='audit_log?select=actor_id,actor_name,actor_type&order=created_at.desc&limit=3000'; if(branch)aq+=`&branch_id=eq.${enc(branch)}`;
    const seen=new Map(); ((await get(aq))||[]).forEach(a=>{if(a.actor_id&&!seen.has(a.actor_id))seen.set(a.actor_id,{id:a.actor_id,name:a.actor_name,type:a.actor_type})});
    out.actors=[...seen.values()];
    const bs=await get('branches?select=id,name&order=name.asc'); out.branches=bs||[];
  }
  return out;
}
module.exports={hook,list,LABELS,PAGE};
