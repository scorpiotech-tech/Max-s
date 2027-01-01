const crypto=require('crypto');
const {storageUpload,json,fail,sb,auth,issue,checkCode,upgradeCode,codeStamp,stampOk,getState,saveMenu,saveSimple,hashCode,rateLimit,normOfferOpts,weakCode,packPayDetails}=require('./_lib');
module.exports=async function(req,res){
  try{
    if(req.method==='OPTIONS'){res.statusCode=204;return res.end()}
    const action=new URL(req.url,'http://local').searchParams.get('action');
    if(req.method==='GET'){
      const row=await sb('site_settings?select=config&id=eq.1&limit=1'); let cfg=(row&&row[0]&&row[0].config)||{};
      const qs=new URL(req.url,'http://local').searchParams; const IMG=require('./_img');
      const ip=qs.get('img'); if(ip){const d=IMG.pickByPath(cfg,ip);if(!d){res.statusCode=404;res.setHeader('Cache-Control','public, max-age=60');return res.end('not found')}return IMG.sendDataUrl(res,d)}
      if(qs.get('slim')==='1')return json(res,200,IMG.slimImages(cfg,'/api/site?img='),'public, s-maxage=30, stale-while-revalidate=300');
      const _e=cfg.background&&cfg.background.entry;   // the entry-screen picture is only needed by the menu: hand out a cacheable link instead of the inline data
      if(_e&&IMG.isData(_e.image))cfg=Object.assign({},cfg,{background:Object.assign({},cfg.background,{entry:Object.assign({},_e,{image:'/api/site?img=background.entry.image&v='+IMG.hashOf(_e.image)})})});
      return json(res,200,cfg,'public, s-maxage=15, stale-while-revalidate=120');
    }
    const body=req.body&&typeof req.body==='object'?req.body:await readBody(req);
    req.__body=body;
    if(action==='login'){
      if(!await rateLimit(req,res,'admin_login',10,10*60*1000))return;
      const phone=String(body.phone||'').replace(/\D/g,''), code=String(body.code||'');
      const {limitHit,limitPeek}=require('./_lib'); const pk='admin_phone:'+phone; if(phone.length>=8&&!await limitPeek(pk,5,15*60*1000))return fail(res,429,'محاولات كتير، جرب بعد 15 دقيقة');
      const rows=await sb(`admins?select=*&phone=eq.${encodeURIComponent(phone)}&active=eq.true&limit=1`);
      const a=rows[0]; if(!a||!checkCode(code,a.code_hash)){if(phone.length>=8)await limitHit(pk,5,15*60*1000);return fail(res,401,'رقم التليفون أو الكود غلط');}
      const ch=await upgradeCode('admins',a.id,code,a.code_hash); return json(res,200,{token:issue('admin',a.id,{cs:codeStamp(ch)})});
    }
    const adminTok=auth(req,'admin'); if(!adminTok)return fail(res,401,'انتهت الجلسة');
    // A removed/disabled admin must lose access at once, not when the 12h token expires.
    { const row=await sb(`admins?select=id,name,code_hash&id=eq.${encodeURIComponent(adminTok.id)}&active=eq.true&limit=1`); if(!row||!row.length||!stampOk(adminTok,row[0]))return fail(res,401,'الحساب غير متاح'); await require('./_audit').hook(req,res,'admin',{id:adminTok.id,name:row[0].name,branch_id:null},action); }
    if(action&&action.startsWith('backup_')){
      const BK=require('./_backup');
      try{
        if(action==='backup_status')return json(res,200,await BK.status());
        if(action==='backup_tick'){const t=await BK.tick();return json(res,200,Object.assign({ran:t.ran},await BK.status()))}
        if(action==='backup_set'){await BK.setConfig(body);return json(res,200,await BK.status())}
        if(action==='backup_run'){if(!await rateLimit(req,res,'backup_run',5,10*60*1000))return;await BK.run();return json(res,200,await BK.status())}
        if(action==='backup_download')return json(res,200,{url:await BK.signedUrl(String(body.name||''))});
      }catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='audit_list')return json(res,200,await require('./_audit').list(body,''));
    if(action==='admin_get')return json(res,200,await getState());
    if(action==='active_state'){   // light poll: only on/off flags, so the admin page can show stops made from the call center
      const pick=async t=>{try{return await sb(`${t}?select=id,active&limit=5000`)}catch(e){return []}};
      const [menu_categories,menu_items,delivery_areas,offers,branches]=await Promise.all(['menu_categories','menu_items','delivery_areas','offers','branches'].map(pick));
      const m=a=>{const o={};(a||[]).forEach(r=>{o[String(r.id)]=r.active!==false});return o};
      return json(res,200,{menu_categories:m(menu_categories),menu_items:m(menu_items),delivery_areas:m(delivery_areas),offers:m(offers),branches:m(branches)});
    }
    if(action==='menu_bulk_stop'){
      try{const out=await require('./_stops').bulkStop({scope:body.scope,category_id:body.category_id,item_ids:body.item_ids,what:body.what,active:body.active,branchId:body.branch_id||''});return json(res,200,{ok:true,...out})}
      catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='size_stop'){
      try{const out=await require('./_stops').setSizeStop({size_id:body.size_id,active:body.active,branchId:body.branch_id||''});return json(res,200,{ok:true,...out})}
      catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='flavor_stop'){
      try{const out=await require('./_stops').setFlavorStop({flavor_id:body.flavor_id,active:body.active,branchId:body.branch_id||''});return json(res,200,{ok:true,...out})}
      catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='offer_stop'){
      try{const ST=require('./_stops');const out=body.offer_flavor_id?await ST.setOfferFlavorStop({offer_id:body.offer_id,flavor_id:body.offer_flavor_id,active:body.active,branchId:body.branch_id||''}):await ST.setOfferStop({offer_id:body.offer_id,size_id:body.offer_size_id||'',active:body.active,branchId:body.branch_id||''});return json(res,200,{ok:true,...out})}
      catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='offers_spice_stop'){
      try{const out=await require('./_stops').bulkOfferSpice({what:body.what,offer_ids:body.offer_ids,active:body.active,branchId:body.branch_id||''});return json(res,200,{ok:true,...out})}
      catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='size_offer_stops_list')return json(res,200,{data:await require('./_stops').listSizeOfferStops()});
    if(action==='new_badge_get'){const r=await sb('menu_new_config?select=days&id=eq.1&limit=1').catch(()=>[]);return json(res,200,{days:(r&&r[0]&&Number.isFinite(Number(r[0].days)))?Number(r[0].days):14})}
    if(action==='new_badge_set'){
      try{return json(res,200,await require('./_stops').setNewBadge({item_id:body.item_id,mode:body.mode,days:body.days}))}
      catch(e){if(e.status&&e.status<500)return fail(res,e.status,e.message);throw e}
    }
    if(action==='shift_config_get'){const c=await require('./_shifts').getShiftConfig(true);return json(res,200,{maxHours:c.maxHours,graceMinutes:c.graceMinutes,enabled:c.enabled})}
    if(action==='shift_config_set'){
      const mh=Math.round(Number(body.maxHours)),gm=Math.round(Number(body.graceMinutes||0));
      if(!Number.isFinite(mh)||mh<0||mh>24)return fail(res,400,'عدد ساعات الشيفت لازم يكون من 0 لـ 24 (0 = من غير قفل تلقائي)');
      if(!Number.isFinite(gm)||gm<0||gm>240)return fail(res,400,'وقت السماح لازم يكون من 0 لـ 240 دقيقة');
      await sb('shift_config',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,max_hours:mh,grace_minutes:gm})});
      require('./_shifts').clearShiftCfgCache();
      await require('./_shifts').sweepShifts({force:true}).catch(()=>{});
      return json(res,200,{ok:true});
    }
    if(action==='spice_stops_list')return json(res,200,{data:await require('./_stops').listSpiceStops()});
    // Category discounts (same table/rules as the call center: api/callcenter.js). branch_id '*' = all branches.
    if(action==='cat_discounts_list'){
      let rows=[];try{rows=await sb('category_discounts?select=id,category_id,percent,start_date,end_date,branch_id,active,created_at&order=id.desc&limit=2000')}catch(e){return fail(res,500,'جدول الخصومات مش موجود — شغّل ملف supabase/2026-10-12_category_discounts_note_stops.sql على Supabase الأول')}
      return json(res,200,{data:rows.map(r=>({id:r.id,category_id:r.category_id,percent:Number(r.percent),start:r.start_date||'',end:r.end_date||'',branch_id:r.branch_id,active:r.active!==false}))});
    }
    if(action==='cat_discount_save'){
      const ymd=/^\d{4}-\d{2}-\d{2}$/,percent=Number(body.percent);
      if(!body.category_id)return fail(res,400,'اختار القسم');
      if(!(percent>0&&percent<=90))return fail(res,400,'النسبة لازم تكون من 1 لـ 90');
      const st=ymd.test(String(body.start||''))?String(body.start):null,en=ymd.test(String(body.end||''))?String(body.end):null;
      if(st&&en&&en<st)return fail(res,400,'تاريخ النهاية قبل البداية');
      const cat=await sb(`menu_categories?select=id&id=eq.${encodeURIComponent(body.category_id)}&limit=1`);if(!cat||!cat.length)return fail(res,400,'القسم غير موجود');
      let brId=String(body.branch_id||'*');if(!brId)brId='*';
      if(brId!=='*'){const br=await sb(`branches?select=id&id=eq.${encodeURIComponent(brId)}&limit=1`);if(!br||!br.length)return fail(res,400,'الفرع غير موجود')}
      const row={category_id:String(body.category_id),percent,start_date:st,end_date:en,branch_id:brId,active:body.active!==false};
      try{
        if(body.id)await sb(`category_discounts?id=eq.${encodeURIComponent(body.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});
        else await sb('category_discounts',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});
      }catch(e){return fail(res,500,'تعذر حفظ الخصم — اتأكد إنك شغّلت ملف SQL الجديد')}
      return json(res,200,{ok:true});
    }
    if(action==='cat_discount_delete'){
      if(!body.id)return fail(res,400,'الخصم غير موجود');
      try{await sb(`category_discounts?id=eq.${encodeURIComponent(body.id)}`,{method:'DELETE'})}catch(e){return fail(res,500,'تعذر حذف الخصم')}
      return json(res,200,{ok:true});
    }
    // Order-notes stops (same table/rules as the call center). branch_id '*' = all branches.
    if(action==='note_stops_list'){
      let rows=[];try{rows=await sb('order_note_stops?select=kind,target_id,branch_id&limit=5000')}catch(e){return fail(res,500,'جدول إيقاف الملاحظات مش موجود — شغّل ملف supabase/2026-10-12_category_discounts_note_stops.sql على Supabase الأول')}
      return json(res,200,{data:rows.map(r=>({kind:r.kind,target_id:r.target_id,branch_id:r.branch_id}))});
    }
    if(action==='note_stop_set'){
      const kind=String(body.kind||''),target=kind==='branch'?'':String(body.target_id||'');
      if(!['branch','category','item','offer'].includes(kind)||(kind!=='branch'&&!target))return fail(res,400,'بيانات الإيقاف غير صحيحة');
      let brId=String(body.branch_id||'*')||'*';
      if(brId!=='*'){const br=await sb(`branches?select=id&id=eq.${encodeURIComponent(brId)}&limit=1`);if(!br||!br.length)return fail(res,400,'الفرع غير موجود')}
      try{
        if(body.stopped!==false)await sb('order_note_stops?on_conflict=kind,target_id,branch_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({kind,target_id:target,branch_id:brId})});
        else await sb(`order_note_stops?kind=eq.${encodeURIComponent(kind)}&target_id=eq.${encodeURIComponent(target)}&branch_id=eq.${encodeURIComponent(brId)}`,{method:'DELETE'});
      }catch(e){return fail(res,500,'تعذر الحفظ — اتأكد إنك شغّلت ملف SQL الجديد')}
      return json(res,200,{ok:true});
    }
    if(action==='site_dash')return json(res,200,await require('./_sitestats').dashboard(body||{}));
    if(action==='site_report')return json(res,200,await require('./_sitestats').report(body||{}));
    if(action==='analytics_data')return json(res,200,await require('./_analytics').data(body||{}));   // لوحة التحليلات (جدول حقايق مختصر)
    if(action==='health')return json(res,200,await require('./_health').runHealth());
    if(action==='health_net')return json(res,200,await require('./_health').runHealthNet());
    if(action==='branch_save'){
      const b=body; const id=String(b.id||`branch-${Date.now()}`); await sb('branches',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id,name:String(b.name||''),map_url:String(b.url||b.map_url||''),active:b.active!==false,show_customer:b.show_customer!==false,show_staff:b.show_staff!==false,hours:Array.isArray(b.hours)?b.hours:[]})}); return json(res,200,await getState());
    }
    if(action==='staff_save'){
      // uuid primary key: never invent a fake id for a new row, let Postgres default (gen_random_uuid) fill it in.
      const b=body; if(b.code){const w=weakCode(b.code);if(w)return fail(res,400,w)} const code_hash=b.code?await hashCode(b.code):undefined; const allB=process.env.STAFF_SINGLE_BRANCH==='1'?(b.all_branches===true||b.branch_id==='*ALL*'):true; const row={name:String(b.name||''),phone:String(b.phone||''),branch_id:allB?null:(b.branch_id||null),role:String(b.role||'staff'),active:b.active!==false}; if(b.id)row.id=b.id; if(code_hash)row.code_hash=code_hash;
      // "يشتغل على كل الفروع" = staff.all_branches (supabase/2026-10-14_staff_all_branches.sql). If that SQL was not run yet: a normal save still works, but turning the flag ON says so clearly instead of silently saving a normal account.
      const put=r=>sb('staff',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(r)});
      try{await put({...row,all_branches:allB})}catch(e){if(!/all_branches/.test(String(e.message)+JSON.stringify(e.data||'')))throw e; if(allB)return fail(res,500,'لازم تشغّل ملف SQL الجديد (2026-10-14_staff_all_branches.sql) في Supabase الأول علشان خانة \"كل الفروع\" تشتغل'); await put(row)}
      return json(res,200,await getState());
    }
    if(action==='branch_staff_list'||action==='branch_staff_save'||action==='branch_staff_delete'){
      // موظفو الفروع (مرحلة 2): الأدمن بس بيضيف ويعدّل ويوقف ويحذف. الكود بيتشفّر ومابيرجعش للصفحة.
      const BS=require('./_branchstaff');
      if(action==='branch_staff_save'){const r=await BS.adminSave(body);if(r.err)return fail(res,r.err[0],r.err[1])}
      if(action==='branch_staff_delete'){const r=await BS.adminDelete(body&&body.id);if(r.err)return fail(res,r.err[0],r.err[1])}
      const L=await BS.adminList();
      return json(res,200,{branch_staff:L.rows,not_ready:!L.ready});
    }
    if(action==='admin_save'){
      const b=body; if(b.code){const w=weakCode(b.code);if(w)return fail(res,400,w)} const code_hash=b.code?await hashCode(b.code):undefined;
      const row={name:String(b.name||''),phone:String(b.phone||''),active:b.active!==false};
      if(!row.name||!row.phone)return fail(res,400,'الاسم ورقم التليفون مطلوبين');
      if(b.id&&!String(b.id).startsWith('local-'))row.id=b.id;
      if(code_hash)row.code_hash=code_hash;
      else if(!b.id)return fail(res,400,'كود الدخول مطلوب لحساب جديد');
      await sb('admins',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(row)});
      return json(res,200,await getState());
    }
    if(action==='admin_delete'){
      const b=body; if(!b.id)return fail(res,400,'الحساب مطلوب');
      const rows=await sb('admins?select=id&active=eq.true');
      if(rows.length<=1)return fail(res,400,'لازم يفضل حساب إدارة شغال واحد على الأقل');
      await sb(`admins?id=eq.${encodeURIComponent(b.id)}`,{method:'DELETE'});
      return json(res,200,await getState());
    }
    if(action==='callcenter_save'){
      const b=body; if(b.code){const w=weakCode(b.code);if(w)return fail(res,400,w)} const code_hash=b.code?await hashCode(b.code):undefined; const row={name:String(b.name||''),phone:String(b.phone||''),branch_id:b.branch_id||null,active:b.active!==false,permissions:b.permissions||{}}; if(b.id&&!String(b.id).startsWith('local-'))row.id=b.id; if(code_hash)row.code_hash=code_hash; await sb('callcenter_managers',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(row)}); return json(res,200,await getState());
    }
    if(action==='upload'){
      const du=String(body.dataUrl||''); const mt=du.match(/^data:((?:image\/(?:jpeg|png|webp))|(?:audio\/(?:webm|mpeg|mp4|ogg|wav)));base64,/);
      if(!mt)return fail(res,400,'الملف لازم يكون صورة (JPG/PNG/WEBP) أو تسجيل صوتي');
      const buf=Buffer.from(du.slice(mt[0].length),'base64');
      const isAudio=mt[1].startsWith('audio/');
      if(!buf.length||buf.length>(isAudio?8:4)*1024*1024)return fail(res,413,isAudio?'التسجيل الصوتي طويل أوي':'حجم الصورة غير مناسب');
      const folder=String(body.folder||'misc').replace(/[^a-z0-9_-]/gi,'').slice(0,20)||'misc';
      const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','audio/webm':'webm','audio/mpeg':'mp3','audio/mp4':'m4a','audio/ogg':'ogg','audio/wav':'wav'}[mt[1]];
      const name=`${folder}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      return json(res,200,{url:await storageUpload(name,buf,mt[1])});
    }
    if(action==='save'){
      const p=body;
      const row={id:1,config:p.config||{background:p.background||{},theme:p.theme||{},ui:p.ui||{},callcenter_ui:p.callcenter_ui||{},complaints_ui:p.complaints_ui||{},notfound:p.notfound||{}},landing:p.landing||{},staff_page:p.staff_page||{},texts:p.texts||{},logo:p.logo||'',internal:p.internal||{},loyalty:p.loyalty||{},google_review:p.google_review||{},updated_at:new Date().toISOString()};
      await guardActive(p);   // keep on/off set by the call center unless the admin really changed it here
      // ringtones are owned by the call-center manager (not by the admin form): always keep what is stored
      try{ const cur=await sb('site_settings?select=staff_page&id=eq.1&limit=1'); const keep=cur&&cur[0]&&cur[0].staff_page&&cur[0].staff_page.sounds; if(keep) row.staff_page=Object.assign({},row.staff_page,{sounds:keep}); }catch(e){}
      const bodyStr=JSON.stringify(row,scrub);
      try{
        await sb('site_settings',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:bodyStr});
      }catch(e){
        if(!(e.data&&e.data.code==='PGRST102'))throw e;
        // Fallback: save column by column so one bad field cannot block the rest, and log which one it is.
        const failed=[];
        for(const [k,v] of Object.entries(JSON.parse(bodyStr))){
          if(k==='id')continue;
          try{await sb('site_settings?id=eq.1',{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({[k]:v})})}catch(e2){failed.push(k)}
        }
        console.error('SAVE FALLBACK failed fields:',failed.join(',')||'none');
        if(failed.length)throw new Error('الحقول دي مش بتتحفظ: '+failed.join(', '));
      }
      if(p.menu!==undefined) await saveMenu(p.menu);
      if(Array.isArray(p.payment_methods)) await saveSimple('payment_methods',p.payment_methods,x=>({id:String(x.id),name:String(x.name||''),type:String(x.type||'online'),icon:String(x.icon||''),details:packPayDetails(x),active:x.active!==false,sort_order:Number(x.sort??x.sort_order??0)}));
      if(Array.isArray(p.delivery_areas)) await saveSimple('delivery_areas',p.delivery_areas,x=>({id:String(x.id),branch_id:x.branch_id||null,name:String(x.name||''),fee:Number(x.fee||0),minutes:Number(x.minutes||0),active:x.active!==false,sort_order:Number(x.sort??x.sort_order??0)}));
      if(Array.isArray(p.landing?.offers)){
        const offerRows=p.landing.offers.map((x,i)=>typeof x==='string'?{id:`offer-${i}-${Date.now()}`,url:x,active:true}:x);
        offerRows.forEach((x,i)=>{x.sort=i;});   // the order the admin sends is the order shown in the menu
        const base=x=>({id:String(x.id||`offer-${Date.now()}-${Math.random()}`),title:String(x.title||''),description:String(x.description||''),price:Number(x.price||0),badge:String(x.badge||''),image:String(x.image||x.url||''),active:x.active!==false,external_id:(x.external_id===undefined||x.external_id===null||String(x.external_id).trim()==='')?null:String(x.external_id).trim(),sort_order:Number(x.sort??x.sort_order??0)});
        const _oc1=c=>{if(!c||typeof c!=='object')return null;const label=String(c.label||'').trim().slice(0,40);const o=[...new Set((Array.isArray(c.options)?c.options:[]).map(z=>String(z||'').trim().slice(0,60)).filter(Boolean))].slice(0,20);return(!label||o.length<2)?null:{label,options:o}};
        const _offChoice=c=>{const m=_oc1(c);if(!m)return null;const more=(Array.isArray(c.more)?c.more:[]).map(_oc1).filter(Boolean).slice(0,2);if(more.length)m.more=more;return m};
        try{ await saveSimple('offers',offerRows,x=>({...base(x),sizes:normOfferOpts(x.sizes,'size'),flavors:normOfferOpts(x.flavors,'flavor'),required_choice:_offChoice(x.choice)})); }
        catch(e){
          // The sizes/flavors columns come from supabase/2026-10-06_offer_options.sql. If it was not run yet, still save the offers themselves and say what is missing.
          if(!/sizes|flavors/i.test(String(e&&e.message)+JSON.stringify((e&&e.data)||'')))throw e;
          await saveSimple('offers',offerRows,base);
          throw new Error('اتحفظت العروض، لكن الأحجام والنكهات لسه مش بتتحفظ: شغّل ملف supabase/2026-10-06_offer_options.sql على Supabase الأول');
        }
      }
      return json(res,200,await getState());
    }
    return fail(res,404,'Unknown action');
  }catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}
};

// The admin page keeps a copy of the menu/offers/areas from when it was opened. If the call center stopped an item
// afterwards, saving the admin page would switch it back on. The admin now sends `active_changes` (only ids whose
// on/off it really changed); for every other existing row the value already stored in the database wins.
async function guardActive(p){
  const ch=p&&p.active_changes; if(!ch||typeof ch!=='object')return;
  const fix=async(table,rows,get)=>{
    if(!Array.isArray(rows)||!rows.length)return;
    let cur=[]; try{cur=await sb(`${table}?select=id,active&limit=5000`)}catch(e){return}
    const map=new Map(cur.map(r=>[String(r.id),r.active!==false]));
    const changed=new Set((Array.isArray(ch[table])?ch[table]:[]).map(String));
    rows.forEach(r=>{ if(!r||typeof r!=='object')return; const id=String(r.id); if(map.has(id)&&!changed.has(id))r.active=map.get(id); });
  };
  if(p.menu){ await fix('menu_categories',p.menu.categories); await fix('menu_items',p.menu.items); }
  await fix('delivery_areas',p.delivery_areas);
  if(p.landing&&Array.isArray(p.landing.offers))await fix('offers',p.landing.offers.filter(x=>x&&typeof x==='object'));
}
// Removes lone surrogates / NUL characters that some JSON parsers reject.
function scrub(k,v){return typeof v==='string'?v.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,'\ufffd').replace(/\u0000/g,''):v}
async function readBody(req){if(req.__body)return req.__body;const b=await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)});req.__body=b;return b}
