// "المفتش": scans the whole site and lists what is missing / not connected / stuck.
// Read-only. Returns [{level:'error'|'warn'|'info', area, title, detail, fix}] plus counts.
const {sb}=require('./_lib');

const safe=async(q)=>{try{return await sb(q)}catch(e){return null}};
const has=v=>v!==undefined&&v!==null&&String(v).trim()!=='';
const ago=iso=>(Date.now()-new Date(iso).getTime())/60000;

async function runHealth(){
  const out=[];
  const add=(level,area,title,detail,fix)=>out.push({level,area,title,detail:detail||'',fix:fix||''});

  // ---------- 1) Server settings (Vercel environment variables) ----------
  const env=process.env;
  if(!has(env.MAXS_TOKEN_SECRET)) add('error','إعدادات السيرفر','MAXS_TOKEN_SECRET مش متسجل','من غيره تسجيل الدخول مبيشتغلش.','Vercel > Settings > Environment Variables');
  if(!has(env.VAPID_PUBLIC_KEY)||!has(env.VAPID_PRIVATE_KEY)) add('warn','إعدادات السيرفر','مفاتيح الإشعارات (VAPID) ناقصة','إشعارات الموبايل للموظفين والعملاء مش هتوصل.','Vercel > Environment Variables: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT');
  if(!has(env.SENTRY_DSN)) add('info','إعدادات السيرفر','مراقبة الأخطاء (Sentry) مش متفعلة','اختياري: بتبعتلك أي خطأ في السيرفر.','ضيف SENTRY_DSN في Vercel');

  // ---------- 2) Database is up to date ----------
  const sched=await safe('orders?select=is_scheduled,scheduled_for&limit=1');
  if(sched===null) add('error','قاعدة البيانات','أعمدة الأوردر المجدول مش موجودة','الأوردرات المجدولة هتفشل.','شغّل آخر بلوك في supabase/schema.sql (Scheduled orders) على Supabase');

  const SQLF='شغّل ملف supabase/2026-10-01_accounts_ratings.sql على Supabase';
  const pw=await safe('customers?select=pass_hash&limit=1');
  if(pw===null) add('error','قاعدة البيانات','عمود كلمة سر العميل مش موجود','تسجيل أي عميل جديد بكلمة سر هيفشل، ودخول العملاء بكلمة السر مش هيشتغل.',SQLF);
  const pwx=await safe('customers?select=pass_fail_count,last_login_at&limit=1');
  if(pw!==null&&pwx===null) add('warn','قاعدة البيانات','أعمدة متابعة الحسابات ناقصة','شاشة "العملاء" في الكول سنتر مش هتعرض كلمات السر والمحاولات الغلط.',SQLF);
  const rt=await safe('orders?select=rating,rating_comment,rated_at&limit=1');
  if(rt===null) add('warn','قاعدة البيانات','أعمدة تقييم الأوردر مش موجودة','تقييم التجربة بعد التسليم مش هيتسجل، وتقييم المنيو مش هيظهر.',SQLF);
  // Old accounts whose login code is still stored as plain text (they never logged in since hashing was added)
  {
    let plain=0;
    for(const [t,c] of [['admins','code_hash'],['staff','code_hash'],['callcenter_managers','code_hash'],['customers','pass_hash']]){
      const rows=await safe(`${t}?select=${c}&${c}=not.is.null&limit=5000`);
      if(Array.isArray(rows))plain+=rows.filter(r=>r&&r[c]&&!String(r[c]).startsWith('scrypt:')).length;
    }
    if(plain>0) add('warn','الأمان',`فيه ${plain} حساب كود الدخول بتاعه لسه متخزّن كنص عادي`,'أي حد يقرا قاعدة البيانات يشوف الكود. بيتشفّر لوحده أول ما صاحب الحساب يسجّل دخول.','شغّل: node scripts/hash_legacy_codes.js --apply');
  }
  const rl=await safe('rate_limits?select=key&limit=1');
  if(rl===null) add('error','قاعدة البيانات','جدول الـ rate limiter مش موجود','حماية المحاولات الغلط (الدخول/التتبع) بتشتغل في الذاكرة بس ومش مضمونة.','شغّل بلوك rate limiter في supabase/schema.sql');

  // ---------- 3) Load everything once ----------
  const [settings,branches,cats,items,sizes,flavors,areas,pays,staff,managers,admins,offers,push]=await Promise.all([
    safe('site_settings?select=*&id=eq.1&limit=1'),
    safe('branches?select=*'),
    safe('menu_categories?select=*'),
    safe('menu_items?select=*&limit=3000'),
    safe('item_sizes?select=item_id,extra_price,active&limit=5000'),
    safe('item_flavors?select=item_id,active&limit=5000'),
    safe('delivery_areas?select=*'),
    safe('payment_methods?select=*'),
    safe('staff?select=id,name,phone,branch_id,active,code_hash'),
    safe('callcenter_managers?select=id,name,branch_id,active,code_hash'),
    safe('admins?select=id,name,active,code_hash'),
    safe('offers?select=*'),
    safe('push_subscriptions?select=id&limit=1')
  ]);
  if(!settings||!settings[0]) add('error','الإعدادات','مفيش صف إعدادات للموقع','الموقع هيطلع فاضي.','افتح الإدارة واحفظ أي تعديل مرة');

  const S=(settings&&settings[0])||{}, L=S.landing||{}, C=S.config||{};
  const BR=(branches||[]).filter(b=>b.active!==false);
  const brName=id=>{const b=(branches||[]).find(x=>String(x.id)===String(id));return b?b.name:'—'};

  // ---------- 4) Branches ----------
  if(branches&&!BR.length) add('error','الفروع','مفيش أي فرع شغال','العميل مش هيعرف يطلب.','الإدارة > الفروع');
  for(const b of BR){
    const n=b.name;
    if(String(n).trim()==='كل الفروع')continue;
    if(!Array.isArray(b.hours)||!b.hours.length) add('warn','الفروع',`فرع "${n}" من غير مواعيد شغل`,'هيتحسب من 10 الصبح لـ 4 الفجر تلقائي، والجدولة مبنية عليها.','الإدارة > الفروع > مواعيد الفرع');
    if(!has(b.address)) add('info','الفروع',`فرع "${n}" من غير عنوان`,'','الإدارة > الفروع');
    if(!has(b.map_url)) add('info','الفروع',`فرع "${n}" من غير لينك خريطة`,'','الإدارة > الفروع');
    if(areas&&!areas.some(a=>String(a.branch_id)===String(b.id)&&a.active!==false)) add('warn','التوصيل',`فرع "${n}" من غير مناطق توصيل`,'العميل مش هيقدر يطلب توصيل من الفرع ده.','الإدارة > المناطق والدفع');
    if(staff&&!staff.some(s=>String(s.branch_id)===String(b.id)&&s.active!==false)) add('warn','الموظفين',`فرع "${n}" من غير موظفين`,'محدش هيستقبل الأوردرات هناك.','الإدارة > حسابات الموظفين');
  }

  // ---------- 5) Menu ----------
  if(cats&&items){
    const activeCats=cats.filter(c=>c.active!==false);
    if(!activeCats.length) add('error','المنيو','مفيش أقسام شغالة في المنيو','','الإدارة > المنيو');
    for(const c of activeCats){
      if(!items.some(i=>i.category_id===c.id&&i.active!==false)) add('warn','المنيو',`قسم "${c.name}" فاضي`,'ظاهر للعميل من غير أصناف.','الإدارة > المنيو');
    }
    const sizeBy={}; for(const s of sizes||[]){ if(s.active!==false)(sizeBy[s.item_id]=sizeBy[s.item_id]||[]).push(s); }
    const catActive=Object.fromEntries(cats.map(c=>[c.id,c.active!==false]));
    const seen={};
    for(const i of items.filter(x=>x.active!==false)){
      const sz=sizeBy[i.id]||[];
      const pricedBySize=sz.some(s=>Number(s.extra_price)>0);
      const p=Number(i.price||0);
      let anyPrice=p>0||pricedBySize;
      if(i.prices&&typeof i.prices==='object'&&Object.values(i.prices).some(v=>Number(v)>0))anyPrice=true;
      if(!anyPrice) add('error','المنيو',`صنف "${i.name}" سعره صفر`,'بيظهر للعميل "من 0 ج.م".','الإدارة > المنيو > الصنف > السعر');
      if(!has(i.image)) add('warn','المنيو',`صنف "${i.name}" من غير صورة`,'','الإدارة > المنيو');
      if(!i.category_id) add('error','المنيو',`صنف "${i.name}" مش في أي قسم`,'مش هيظهر للعميل.','الإدارة > المنيو');
      else if(catActive[i.category_id]===false) add('warn','المنيو',`صنف "${i.name}" شغال بس قسمه مقفول`,'مش هيظهر للعميل.','الإدارة > المنيو');
      if(!has(i.description)) add('info','المنيو',`صنف "${i.name}" من غير وصف`,'','');
      const k=String(i.name).trim();
      if(seen[k]) add('warn','المنيو',`اسم صنف مكرر: "${k}"`,'','الإدارة > المنيو'); seen[k]=1;
    }
  }

  // ---------- 6) Payment & delivery ----------
  if(pays){
    const ap=pays.filter(p=>p.active!==false);
    if(!ap.length) add('error','الدفع','مفيش أي طريقة دفع شغالة','','الإدارة > المناطق والدفع');
    for(const p of ap){ if(p.type!=='cash'&&!has(String(p.details||'').split('\n[[NUMS]]')[0])&&!/\[\[NUMS\]\]/.test(String(p.details||''))) add('warn','الدفع',`طريقة الدفع "${p.name}" من غير رقم أو تفاصيل`,'العميل مش هيعرف يحوّل لمين.','الإدارة > المناطق والدفع'); }
  }
  if(areas){
    if(!areas.filter(a=>a.active!==false).length) add('error','التوصيل','مفيش مناطق توصيل شغالة','','الإدارة > المناطق والدفع');
    for(const a of areas.filter(x=>x.active!==false)){ if(!Number(a.fee)) add('info','التوصيل',`منطقة "${a.name}" رسوم التوصيل صفر`,`(فرع ${brName(a.branch_id)}) لو ده مقصود تجاهله.`,'الإدارة > المناطق والدفع'); }
  }

  // ---------- 7) Accounts ----------
  if(admins&&!admins.filter(a=>a.active!==false).length) add('error','الحسابات','مفيش حساب إدارة شغال','','Supabase > جدول admins');
  if(admins&&admins.filter(a=>a.active!==false).length===1) add('info','الحسابات','في حساب إدارة واحد بس','لو اتنسى الكود مفيش بديل.','الإدارة > حسابات الإدارة');
  for(const a of admins||[]) if(a.active!==false&&!has(a.code_hash)) add('error','الحسابات',`إدارة "${a.name}" من غير كود دخول`,'','الإدارة > حسابات الإدارة');
  for(const s of staff||[]){
    if(s.active===false)continue;
    if(!has(s.code_hash)) add('error','الحسابات',`موظف "${s.name}" من غير كود دخول`,'مش هيعرف يدخل.','الإدارة > حسابات الموظفين');
    if(!s.branch_id) add('warn','الحسابات',`موظف "${s.name}" مش مربوط بفرع`,'','الإدارة > حسابات الموظفين');
  }
  for(const m of managers||[]) if(m.active!==false&&!has(m.code_hash)) add('error','الحسابات',`كول سنتر "${m.name}" من غير كود دخول`,'','الإدارة > مديرو الكول سنتر');
  if(managers&&!managers.filter(m=>m.active!==false).length) add('warn','الحسابات','مفيش مدير كول سنتر شغال','','الإدارة > مديرو الكول سنتر');

  // ---------- 8) Site content ----------
  if(!has(S.logo)) add('warn','المحتوى','مفيش لوجو','','الإدارة > المظهر');
  const social=Array.isArray(L.social)?L.social:[];
  if(!social.some(x=>x&&has(x.value))) add('info','المحتوى','مفيش لينكات سوشيال ميديا','','الإدارة > السوشيال');
  social.forEach(x=>{ if(x&&!has(x.value)) add('info','المحتوى',`صف سوشيال (${x.type||'؟'}) فاضي`,'','الإدارة > السوشيال'); });
  if(offers&&!offers.filter(o=>o.active!==false).length) add('info','المحتوى','مفيش عروض شغالة','','الإدارة > العروض');
  const gr=S.google_review||{};
  if(gr.enabled!==false&&!has(gr.url)) add('info','المحتوى','لينك تقييم جوجل مش متسجل','خصم تقييم جوجل مش هيشتغل.','الإدارة > تقييم جوجل');
  if(push&&!push.length) add('info','الإشعارات','مفيش أي جهاز مشترك في الإشعارات','لسه محدش فعّلها، أو مفاتيح VAPID ناقصة.','');
  const os=L.order_settings||{};
  if(os.scheduling&&os.scheduling.enabled===false) add('info','الجدولة','الأوردرات المجدولة متوقفة','','الإدارة > الرئيسية > الأوردرات المجدولة');

  // ---------- 9) Live orders (stuck / waiting) ----------
  const live=await safe(`orders?select=id,order_number,order_status,payment_status,is_scheduled,scheduled_for,created_at,branch_id&order_status=in.(new,preparing,out_for_delivery)&created_at=gte.${encodeURIComponent(new Date(Date.now()-3*864e5).toISOString())}&limit=1000`);
  for(const o of live||[]){
    const label=`${o.order_number} (${brName(o.branch_id)})`;
    if(o.payment_status==='pending_review'&&ago(o.created_at)>30) add('warn','الأوردرات',`أوردر ${label} دفعه مستني مراجعة من ${Math.round(ago(o.created_at))} دقيقة`,'','الموظفين > صفحة الدفع');
    else if(o.order_status==='new'&&!o.is_scheduled&&ago(o.created_at)>30) add('warn','الأوردرات',`أوردر ${label} جديد من ${Math.round(ago(o.created_at))} دقيقة ومحدش استلمه`,'','');
    else if(o.order_status==='preparing'&&ago(o.created_at)>180) add('warn','الأوردرات',`أوردر ${label} في التحضير من أكتر من 3 ساعات`,'','');
  }


  // ---------- 10) Price outliers inside a category (no price history is kept, so we compare with the category's median) ----------
  if(cats&&items){
    for(const c of cats.filter(x=>x.active!==false)){
      const its=items.filter(i=>i.category_id===c.id&&i.active!==false&&Number(i.price)>0);
      if(its.length<4)continue;
      const ps=its.map(i=>Number(i.price)).sort((a,b)=>a-b), med=ps[Math.floor(ps.length/2)];
      for(const i of its){ const p=Number(i.price);
        if(p<med*0.3) add('warn','الأسعار',`"${i.name}" سعره ${p} وده أقل بكتير من المعتاد في قسم "${c.name}" (حوالي ${med})`,'ممكن يكون غلط في الكتابة.','الإدارة > المنيو');
        else if(p>med*3) add('warn','الأسعار',`"${i.name}" سعره ${p} وده أعلى بكتير من المعتاد في قسم "${c.name}" (حوالي ${med})`,'ممكن يكون غلط في الكتابة.','الإدارة > المنيو');
      }
    }
  }
  // ---------- 11) Items on offer but switched off ----------
  for(const i of items||[]){ const o=i.offer||{}; if(i.active===false&&(o.enabled||o.active||o.on)) add('warn','العروض',`صنف "${i.name}" عليه عرض شغال بس الصنف نفسه مقفول`,'العرض مش هيظهر.','الإدارة > عروض المنيو'); }
  for(const o of offers||[]){ if(o.active!==false&&!has(o.image)) add('info','العروض',`عرض "${o.title||o.id}" من غير صورة`,'','الإدارة > العروض'); if(o.active!==false&&!(Number(o.price)>0)&&!has(o.description)) add('warn','العروض',`عرض "${o.title||o.id}" من غير سعر ولا وصف`,'','الإدارة > العروض'); }

  // ---------- 12) Complaints nobody handled ----------
  const comps=await safe(`complaints?select=id,customer_name,branch_id,status,created_at&closed_at=is.null&created_at=lt.${encodeURIComponent(new Date(Date.now()-24*3600e3).toISOString())}&limit=200`);
  for(const c of (comps||[]).filter(c=>!['closed','resolved','done'].includes(String(c.status)))){
    const hrs=Math.round(ago(c.created_at)/60);
    add(hrs>72?'error':'warn','الشكاوى',`شكوى من "${c.customer_name||'عميل'}" (${brName(c.branch_id)}) مفتوحة من ${hrs>=48?Math.round(hrs/24)+' يوم':hrs+' ساعة'}`,`الحالة: ${c.status}`,'الكول سنتر > الشكاوى');
  }

  // ---------- 13) Branches with no orders in the last 24 hours ----------
  const recent=await safe(`orders?select=branch_id&created_at=gte.${encodeURIComponent(new Date(Date.now()-24*3600e3).toISOString())}&limit=5000`);
  if(recent){ const cnt={}; recent.forEach(o=>cnt[o.branch_id]=(cnt[o.branch_id]||0)+1);
    for(const b of BR){ if(String(b.name).trim()==='كل الفروع')continue; if(!cnt[b.id]) add('warn','الأوردرات',`فرع "${b.name}" مفيهوش أي أوردر في آخر 24 ساعة`,'ممكن يكون مقفول، أو الموقع مش واصل للموظفين هناك.','تأكد إن الفرع فاتح وموظفينه دخلوا'); } }

  // ---------- 14) Staff / call-center without a push device ----------
  const subs=await safe('push_subscriptions?select=kind,owner_id&limit=5000');
  if(subs&&has(env.VAPID_PUBLIC_KEY)){
    const sk=new Set(subs.map(x=>x.kind+':'+x.owner_id));
    for(const st of staff||[]) if(st.active!==false&&!sk.has('staff:'+st.id)) add('info','الإشعارات',`موظف "${st.name}" (${brName(st.branch_id)}) مش مشترك في الإشعارات`,'مش هيجيله تنبيه بالأوردر الجديد.','يفتح صفحة الموظفين ويوافق على الإشعارات');
    for(const m of managers||[]) if(m.active!==false&&!sk.has('callcenter:'+m.id)) add('info','الإشعارات',`كول سنتر "${m.name}" مش مشترك في الإشعارات`,'','يفتح صفحة الكول سنتر ويوافق على الإشعارات');
  }

  // ---------- 15) Customer accounts (password) ----------
  const cs=await safe('customers?select=pass_hash,pass_fail_count,order_count&limit=5000');
  if(cs&&cs.length&&cs[0]&&'pass_hash' in cs[0]){
    const nopass=cs.filter(c=>!c.pass_hash&&Number(c.order_count||0)>0).length;
    if(nopass) add('info','حسابات العملاء',`${nopass} عميل من غير كلمة سر`,'مش هيقدروا يشوفوا نقطهم لحد ما يعملوا كلمة سر من "حسابي".','الكول سنتر > العملاء > من غير كلمة سر');
    const bad=cs.filter(c=>Number(c.pass_fail_count||0)>=5).length;
    if(bad) add('warn','حسابات العملاء',`${bad} حساب عليه محاولات دخول غلط كتير`,'ممكن عميل نسي كلمة السر، أو حد بيجرّب.','الكول سنتر > العملاء > ✖ غلطوا كتير');
  }

  // ---------- 16) Customer ratings ----------
  if(rt){
    const VR=require('./_visible_ratings');
    const rAll=await VR.loadWithHidden(h=>sb('orders?select=rating'+(h?',rating_hidden':'')+'&rating=not.is.null&limit=50000')).then(x=>x.rows).catch(()=>null);
    const rated=rAll?VR.visibleRatings(rAll):null, hidN=rAll?VR.hiddenCount(rAll):0;
    const n=rated?rated.length:0;
    if(n<5) add('info','التقييمات',`تقييمات العملاء ${n} من 5`,'شريط التقييم في المنيو مخفي لحد ما يوصل 5 تقييمات.','');
    const lowC=rated?rated.filter(r=>r.rating<=2).length:0;
    if(lowC) add('warn','التقييمات',`${lowC} تقييم نجمتين أو أقل`,'اقرأ التعليقات وكلّم العميل.','الكول سنتر > التقارير > تقييمات العملاء');
    if(hidN) add('info','التقييمات',`${hidN} تقييم مخفي`,'التقييمات دي مستبعدة من المتوسط ومن الأرقام دي، وفاضلة ظاهرة في تاب التقييمات بعلامة مخفي.','الكول سنتر > التقييمات');
  }

  // ---------- 17) Combos / offers that would confuse a customer ----------
  for(const o of offers||[]){
    if(o.active===false) continue;
    const t=o.title||o.id;
    if(!has(o.title)) add('warn','العروض','عرض من غير اسم','','الإدارة > العروض');
    if(Number(o.price)>0 && Number(o.price)<5) add('warn','العروض',`عرض "${t}" سعره ${o.price} ج (غريب)`,'اتأكد إن السعر مش ناقص صفر.','الإدارة > العروض');
    const dup=(offers||[]).filter(x=>x.active!==false&&String(x.title||'').trim()===String(o.title||'').trim()).length;
    if(dup>1 && (offers||[]).find(x=>x.active!==false&&String(x.title||'').trim()===String(o.title||'').trim())===o) add('info','العروض',`اسم العرض "${t}" متكرر ${dup} مرات`,'العميل هيتلخبط.','الإدارة > العروض');
  }

  // ---------- NEWDB) Newer features: every migration checked + data sanity ----------
  {
    const M=(file)=>'شغّل ملف supabase/'+file+' على Supabase (آمن لو اتشغّل قبل كده)';
    const probes=[
      ['order_items?select=old_price_snapshot,discount_pct&limit=1','أعمدة الخصم على سطور الأوردر مش موجودة','الموظف والكول سنتر مش هيشوفوا السعر القديم ونسبة الخصم على الأوردرات الجديدة.','2026-10-13_order_item_discount.sql','warn'],
      ['category_discounts?select=id&limit=1','جدول خصم الأقسام مش موجود','خصم القسم (من الإدارة أو الكول سنتر) مش هيشتغل.','2026-10-12_category_discounts_note_stops.sql','error'],
      ['order_note_stops?select=id&limit=1','جدول إيقاف الملاحظات مش موجود','إيقاف خانة الملاحظات (إدارة/موظف/كول سنتر) مش هيشتغل.','2026-10-12_category_discounts_note_stops.sql','error'],
      ['branch_flavor_stops?select=flavor_id&limit=1','جدول إيقاف نكهات المنيو مش موجود','إيقاف نكهة صنف في فرع مش هيشتغل.','2026-10-11_item_flavor_stops.sql','warn'],
      ['branch_offer_flavor_stops?select=offer_id&limit=1','جدول إيقاف نكهات العروض مش موجود','إيقاف نكهة عرض في فرع مش هيشتغل.','2026-10-10_offer_flavor_stops.sql','warn'],
      ['branch_size_stops?select=size_id&limit=1','جدول إيقاف الأحجام مش موجود','إيقاف حجم صنف في فرع مش هيشتغل.','2026-10-09_size_offer_stops.sql','warn'],
      ['branch_offer_stops?select=offer_id&limit=1','جدول إيقاف العروض/أحجامها مش موجود','إيقاف عرض أو حجم عرض في فرع مش هيشتغل.','2026-10-09_size_offer_stops.sql','warn'],
      ['google_reviews?select=branch_id&limit=1','عمود فرع تقييم جوجل مش موجود','موظف كل فرع مش هيشوف تقييمات فرعه بس.','2026-10-08_review_branch.sql','warn'],
      ['offers?select=sizes,flavors&limit=1','أعمدة أحجام ونكهات العروض مش موجودة','حفظ العروض بأحجام أو نكهات هيفشل.','2026-10-06_offer_options.sql','error'],
      ['shift_config?select=max_hours&limit=1','جدول حد الشيفت مش موجود','القفل التلقائي للشيفت مش هيشتغل.','2026-10-05_shift_limits.sql','warn'],
      ['shifts?select=auto_closed&limit=1','عمود القفل التلقائي للشيفت مش موجود','الشيفتات المقفولة تلقائي مش هتتعلّم.','2026-10-05_shift_limits.sql','warn'],
      ['menu_new_config?select=days&limit=1','جدول علامة "جديد" مش موجود','علامة "جديد" على الأصناف مش هتشتغل.','2026-10-04_new_badge.sql','warn'],
      ['branch_spice_stops?select=item_id&limit=1','جدول إيقاف عادي/حار مش موجود','إيقاف النكهة العادي أو الحار مش هيشتغل.','2026-10-03_spice_stops.sql','warn'],
      ['branch_item_stops?select=item_id&limit=1','جدول إيقاف الصنف لفرع واحد مش موجود','الموظف مش هيعرف يوقف صنف في فرعه بس.','2026-10-02_branch_item_stops.sql','error']
    ];
    const res=await Promise.all(probes.map(p=>safe(p[0])));
    probes.forEach((p,i)=>{ if(res[i]===null) add(p[4],'قاعدة البيانات',p[1],p[2],M(p[3])); });
    try{ await sb('rpc/append_complaint_chat',{method:'POST',body:JSON.stringify({p_id:'00000000-0000-0000-0000-000000000000',p_msg:{}})}); }
    catch(e){ if(e&&e.status===404) add('warn','قاعدة البيانات','دالة شات الشكاوى مش موجودة','رسايل شات الشكوى ممكن تضيع لو وصلت في نفس اللحظة.',M('2026-10-07_complaint_chat.sql')); }

    const todayC=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
    const catName=id=>{const c=(cats||[]).find(x=>String(x.id)===String(id));return c?c.name:String(id)};
    const cd2=await safe('category_discounts?select=*&limit=2000');
    const live2=(cd2||[]).filter(d=>d.active!==false);
    for(const d of live2){
      const nm=catName(d.category_id), where=d.branch_id==='*'?'كل الفروع':brName(d.branch_id);
      if(d.end_date&&d.end_date<todayC) add('info','الخصومات',`خصم قسم "${nm}" (${d.percent}%) انتهى ولسه متسجل شغّال`,'مش بيتطبق، بس اقفله أو امسحه علشان القايمة تبقى نضيفة.','الإدارة > عروض المنيو');
      else if(d.start_date&&d.end_date&&d.start_date>d.end_date) add('error','الخصومات',`خصم قسم "${nm}": تاريخ البداية بعد النهاية`,'الخصم ده عمره ما هيشتغل.','الإدارة > عروض المنيو');
      else {
        const c=(cats||[]).find(x=>String(x.id)===String(d.category_id));
        if(!c) add('warn','الخصومات',`خصم على قسم اتمسح (${d.percent}%)`,'','الإدارة > عروض المنيو');
        else if(c.active===false) add('warn','الخصومات',`خصم ${d.percent}% على قسم "${nm}" وهو مقفول`,'الخصم مش هيظهر للعميل.','الإدارة > المنيو');
        else if(d.branch_id!=='*'&&!(branches||[]).some(b=>String(b.id)===String(d.branch_id))) add('warn','الخصومات',`خصم قسم "${nm}" على فرع اتمسح`,'','الإدارة > عروض المنيو');
        else if(!(items||[]).some(i=>String(i.category_id)===String(d.category_id)&&i.active!==false)) add('info','الخصومات',`خصم ${d.percent}% على قسم "${nm}" وهو فاضي`,'','الإدارة > المنيو');
      }
    }
    // two live discounts on the same category + overlapping branch/dates -> the customer gets the lower price, not both
    for(let i=0;i<live2.length;i++)for(let j=i+1;j<live2.length;j++){
      const a=live2[i],b=live2[j];
      if(String(a.category_id)!==String(b.category_id))continue;
      if(a.branch_id!==b.branch_id&&a.branch_id!=='*'&&b.branch_id!=='*')continue;
      if((a.end_date&&b.start_date&&a.end_date<b.start_date)||(b.end_date&&a.start_date&&b.end_date<a.start_date))continue;
      add('info','الخصومات',`خصمين متداخلين على قسم "${catName(a.category_id)}" (${a.percent}% و ${b.percent}%)`,'العميل بياخد الأقل مش الاتنين مع بعض.','الإدارة > عروض المنيو');
    }
    // item % offers whose end date passed
    for(const i of items||[]){ const o=i.offer||{}; if(o.active&&Number(o.percent)>0&&o.end&&String(o.end)<todayC) add('info','العروض',`عرض ${o.percent}% على "${i.name}" انتهى ولسه شغّال في الإعدادات`,'مش بيتطبق، بس نضّفه.','الإدارة > عروض المنيو'); }
    // note stops that point to something deleted
    const ns=await safe('order_note_stops?select=kind,target_id,branch_id&limit=2000');
    for(const n of ns||[]){
      if(n.kind==='branch'||!n.target_id)continue;
      const pool=n.kind==='category'?cats:n.kind==='item'?items:offers;
      if(pool&&!pool.some(x=>String(x.id)===String(n.target_id))) add('info','الملاحظات',`إيقاف ملاحظات على ${n.kind==='category'?'قسم':n.kind==='item'?'صنف':'عرض'} اتمسح`,'سطر قديم ملوش لازمة.','الإدارة > عروض المنيو');
    }
    const cfg=await safe('shift_config?select=max_hours&id=eq.1&limit=1');
    if(cfg&&cfg[0]&&Number(cfg[0].max_hours)===0) add('info','الموظفين','القفل التلقائي للشيفت متقفل (0 ساعة)','الشيفت اللي حد ينساه مفتوح هيفضل مفتوح.','الكول سنتر > إعدادات الشيفت');
  }

  // ---------- 18) Ready for the domain ----------
  // (the code has no hard-coded host; the only setting tied to the domain is the push "subject")
  if(has(env.VAPID_PUBLIC_KEY)&&!has(env.VAPID_SUBJECT)) add('info','الدومين','VAPID_SUBJECT مش متسجل','اختياري: mailto:إيميلك عشان الإشعارات تكون مضمونة مع الدومين الجديد.','Vercel > Environment Variables');

  const rank={error:0,warn:1,info:2};
  out.sort((a,b)=>rank[a.level]-rank[b.level]);
  return {generated_at:new Date().toISOString(),counts:{error:out.filter(x=>x.level==='error').length,warn:out.filter(x=>x.level==='warn').length,info:out.filter(x=>x.level==='info').length},data:out};
}

// Slow checks that call other servers (images, links). Kept separate so the main scan stays fast.
async function ping(url,ms){
  const ctl=new AbortController(); const t=setTimeout(()=>ctl.abort(),ms||3500);
  try{
    let r=await fetch(url,{method:'HEAD',redirect:'follow',signal:ctl.signal,headers:{'User-Agent':'MaxsInspector/1.0'}});
    if(r.status===405||r.status===403||r.status===501){ r=await fetch(url,{method:'GET',redirect:'follow',signal:ctl.signal,headers:{'User-Agent':'MaxsInspector/1.0',Range:'bytes=0-0'}}); }
    return {status:r.status,size:Number(r.headers.get('content-length')||0)};
  }catch(e){ return {status:0,size:0}; }
  finally{ clearTimeout(t); }
}
async function pool(list,n,fn){ const res=[]; let i=0; await Promise.all(Array.from({length:n},async()=>{ while(i<list.length){ const k=i++; res[k]=await fn(list[k]); } })); return res; }

async function runHealthNet(){
  const out=[]; const add=(level,area,title,detail,fix)=>out.push({level,area,title,detail:detail||'',fix:fix||''});
  const [settings,branches,items,offers]=await Promise.all([safe('site_settings?select=*&id=eq.1&limit=1'),safe('branches?select=name,map_url,active'),safe('menu_items?select=name,image,active&limit=3000'),safe('offers?select=title,id,image,active')]);
  const S=(settings&&settings[0])||{}, L=S.landing||{};
  const MAX=800*1024;
  // images
  const imgs=[];
  for(const i of items||[]) if(i.active!==false&&has(i.image)) imgs.push({label:`صنف "${i.name}"`,url:i.image,fix:'الإدارة > المنيو'});
  for(const o of offers||[]) if(o.active!==false&&has(o.image)) imgs.push({label:`عرض "${o.title||o.id}"`,url:o.image,fix:'الإدارة > العروض'});
  for(const m of Array.isArray(L.menuImages)?L.menuImages:[]){ const u=typeof m==='string'?m:(m&&m.url); if(has(u)) imgs.push({label:'صورة منيو الصفحة الرئيسية',url:u,fix:'الإدارة > الرئيسية'}); }
  if(has(S.logo)) imgs.push({label:'اللوجو',url:S.logo,fix:'الإدارة > المظهر'});
  const seen=new Set(), todo=[];
  for(const x of imgs){ if(seen.has(x.url))continue; seen.add(x.url);
    if(x.url.startsWith('data:')){ if(x.url.length*0.75>MAX) add('warn','الصور',`${x.label}: الصورة كبيرة (${Math.round(x.url.length*0.75/1024)} كيلوبايت)`,'بتبطّأ تحميل الصفحة.',x.fix); }
    else if(/^https?:\/\//i.test(x.url)) todo.push(x); }
  const rs=await pool(todo.slice(0,50),8,x=>ping(x.url));
  rs.forEach((r,k)=>{ const x=todo[k];
    if(r.status===0||r.status>=400) add('error','الصور',`${x.label}: الصورة مش بتفتح`,`(${r.status||'مفيش رد'}) ${x.url.slice(0,80)}`,x.fix);
    else if(r.size>MAX) add('warn','الصور',`${x.label}: الصورة كبيرة (${Math.round(r.size/1024)} كيلوبايت)`,'صغّرها لأقل من 500 كيلوبايت.',x.fix); });
  if(todo.length>50) add('info','الصور',`اتفحص أول 50 صورة بس من ${todo.length}`,'','');
  // links
  const links=[];
  for(const b of branches||[]) if(b.active!==false&&/^https?:\/\//i.test(String(b.map_url||''))) links.push({label:`لينك خريطة فرع "${b.name}"`,url:b.map_url,fix:'الإدارة > الفروع'});
  for(const x of Array.isArray(L.social)?L.social:[]) if(x&&/^https?:\/\//i.test(String(x.value||''))) links.push({label:`لينك سوشيال (${x.type})`,url:x.value,fix:'الإدارة > السوشيال'});
  const gr=S.google_review||{}; if(/^https?:\/\//i.test(String(gr.url||''))) links.push({label:'لينك تقييم جوجل',url:gr.url,fix:'الإدارة > تقييم جوجل'});
  const lr=await pool(links.slice(0,25),6,x=>ping(x.url,4000));
  lr.forEach((r,k)=>{ const x=links[k];
    // Facebook / Instagram often block bots (403/429/999): only flag real "gone" or "unreachable"
    if(r.status===0||r.status===404||r.status===410) add('warn','اللينكات',`${x.label} مش بيفتح`,`(${r.status||'مفيش رد'}) ${x.url.slice(0,80)}`,x.fix); });
  const rank={error:0,warn:1,info:2}; out.sort((a,b)=>rank[a.level]-rank[b.level]);
  return {counts:{error:out.filter(x=>x.level==='error').length,warn:out.filter(x=>x.level==='warn').length,info:out.filter(x=>x.level==='info').length},data:out,checked:{images:Math.min(todo.length,50),links:Math.min(links.length,25)}};
}
module.exports={runHealth,runHealthNet};
