const {json,fail,sb,first,rateLimit,sendPush,customerFromToken,customerFromTokenStrict,privateUpload,mediaRef}=require('./_lib');
const {markSeen}=require('./_seen');
const appendChat=async(rawId,msg)=>{
  // Atomic append in Postgres (supabase/2026-10-07_complaint_chat.sql); falls back to the old read-then-write if that SQL was not run yet.
  try{const r=await sb('rpc/append_complaint_chat',{method:'POST',body:JSON.stringify({p_id:rawId,p_msg:[msg]})}); if(Array.isArray(r))return r[0]||null}
  catch(e){if(!(e.status===404||/append_complaint_chat|PGRST202/.test(String(e.message)+JSON.stringify(e.data||''))))throw e}
  const id=encodeURIComponent(rawId); const d=(await sb(`complaints?select=chat&id=eq.${id}&limit=1`))[0]; if(!d)return null;
  const chat=Array.isArray(d.chat)?d.chat:[]; chat.push(msg);
  const out=await sb(`complaints?id=eq.${id}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({chat,status:'in_progress'})}); return out[0]||null;
};
// ---- the customer finds HIS chat by phone (token-checked), not by this browser's storage ----
const WEEK=7*24*3600*1000;
const tms=v=>{const t=new Date(v).getTime();return Number.isFinite(t)?t:0};
const lastAt=c=>{const ch=Array.isArray(c.chat)?c.chat:[];return ch.length?tms(ch[ch.length-1].at||c.created_at):tms(c.created_at)};
// start of the current chat day = the most recent 5:00 AM Cairo time (the customer sees his chat from then until the next 5 AM)
const dayStart=()=>{const p={};new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date()).forEach(x=>{p[x.type]=x.value});const off=Math.round((Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-Date.now())/60000)*60000;let s=Date.UTC(+p.year,+p.month-1,+p.day,5,0,0)-off;if(+p.hour<5)s-=864e5;return s};
// his latest chat of the current chat day, open OR closed, so it stays visible until 5 AM
const todayFor=async phone=>{const rows=await sb('complaints?select=*&phone=eq.'+encodeURIComponent(phone)+'&order=created_at.desc&limit=3').catch(()=>[]);const s=dayStart();for(const c of (rows||[])){if(lastAt(c)>=s)return c}return null};
// the customer's chat that is still open AND had a message in the last 7 days (older / closed = he starts a new complaint)
const openFor=async phone=>{const rows=await sb(`complaints?select=*&phone=eq.${encodeURIComponent(phone)}&order=created_at.desc&limit=3`).catch(()=>[]);for(const c of (rows||[])){if(c.status==='closed')continue;if(lastAt(c)>=dayStart())return c}return null};
async function readBody(req){return await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)})}
module.exports=async function(req,res){
 try{
  const url=new URL(req.url,'http://local'); const action=url.searchParams.get('action')||'branches';
  if(action==='branches' && req.method==='GET') return json(res,200,{data:((await sb('branches?select=id,name,active&active=eq.true&order=name.asc'))||[]).filter(b=>String(b.name||'').replace(/\s+/g,' ').trim()!=='كل الفروع')});
  if(action==='customer_lookup' && req.method==='GET'){
    if(!await rateLimit(req,res,'complaints_lookup',30,60*1000))return;
    const phone=String(url.searchParams.get('phone')||'').replace(/\D/g,'');
    if(!phone)return fail(res,400,'رقم العميل مطلوب');
    // Autofill only for the device that owns the customer token; everyone else gets the same answer as "not found".
    const c=await customerFromToken(req,phone);
    if(!c)return json(res,200,{found:false,data:null});
    const last=(await sb(`orders?select=branch_id&customer_id=eq.${encodeURIComponent(c.id)}&order=created_at.desc&limit=1`))[0]||null;
    return json(res,200,{found:true,data:{name:c.name,branch_id:last?.branch_id||null}});
  }
  if(action==='upload' && req.method==='POST'){
    if(!await rateLimit(req,res,'complaints_upload',10,60*1000))return;
    const b=await readBody(req); const du=String(b.dataUrl||'');
    const mt=du.match(/^data:((?:image\/(?:jpeg|png|webp))|(?:audio\/(?:webm|mpeg|mp4|ogg|wav)));base64,/);
    if(!mt)return fail(res,400,'الملف لازم يكون صورة (JPG/PNG/WEBP) أو تسجيل صوتي');
    const buf=Buffer.from(du.slice(mt[0].length),'base64'); const isAudio=mt[1].startsWith('audio/');
    if(!buf.length||buf.length>(isAudio?8:4)*1024*1024)return fail(res,413,isAudio?'التسجيل الصوتي طويل أوي':'حجم الصورة غير مناسب');
    const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','audio/webm':'webm','audio/mpeg':'mp3','audio/mp4':'m4a','audio/ogg':'ogg','audio/wav':'wav'}[mt[1]];
    const name=`complaints/${Date.now()}-${require('crypto').randomBytes(4).toString('hex')}.${ext}`;
    return json(res,200,{url:await privateUpload(name,buf,mt[1])});   // json() turns the stored path into a 24h signed preview link; the browser sends it back and we keep only the path
  }
  if(action==='create' && req.method==='POST'){
    if(!await rateLimit(req,res,'complaints_create',5,60*1000))return;
    const b=await readBody(req); const name=String(b.name||'').trim(), phone=String(b.phone||'').replace(/\D/g,''), branch_id=b.branch_id||null;
    const kind=['image','audio'].includes(b.kind)?b.kind:'text'; const mediaUrl=kind!=='text'?(mediaRef(String(b.media_url||''),['complaints'])||''):'';
    if(!name || !/^01[0125]\d{8}$/.test(phone) || !branch_id) return fail(res,400,'الاسم ورقم الهاتف والفرع مطلوبين');
    if(kind==='text' && !String(b.message||'').trim()) return fail(res,400,'اكتب رسالتك أو ابعت صورة/تسجيل صوتي');
    if(kind!=='text' && !mediaUrl) return fail(res,400,'الملف لم يترفع بشكل صحيح');
    const branch=await first(`branches?select=id,active&id=eq.${encodeURIComponent(branch_id)}`);
    if(!branch) return fail(res,400,'الفرع غير موجود');
    if(branch.active===false) return fail(res,423,'الفرع متوقف حاليًا ولا يستقبل شكاوى');
    const chat=[{type:'customer',kind,text:String(b.message||''),media_url:mediaUrl,at:new Date().toISOString()}];
    // Follow-up: he already has a chat that is open and active in the last 7 days -> this message goes INTO it (no second complaint).
    const prev=await (async()=>{const p=await openFor(phone);if(!p)return null;const ok=await customerFromTokenStrict(req,phone).catch(()=>null);return ok?p:null})();
    if(prev){
      const out=await appendChat(String(prev.id),chat[0]);
      if(out){
        const assigned=prev.assigned_to||prev.assigned_staff_id, sIds=assigned?[assigned]:(Array.isArray(prev.routed_staff)?prev.routed_staff:[]);
        const tg=sIds.length?[{kind:'staff',ids:sIds,url:'/staff/'}]:[]; if(!sIds.length||prev.routed_callcenter)tg.push({kind:'callcenter',url:'/call-center/'});
        await sendPush(tg,{title:'MAXS — رد جديد من '+name,body:kind==='image'?'صورة':kind==='audio'?'رسالة صوتية':String(b.message||'').slice(0,80),tag:'complaint-reply-'+String(prev.id),url:sIds.length?'/staff/':'/call-center/',urgent:true}).catch(()=>{});
        return json(res,200,{data:out});
      }
    }
    // Route: staff with an OPEN shift at this branch; if nobody is on shift -> call-center manager.
    await require('./_shifts').sweepShifts().catch(()=>{});
    const open=await require('./_shifts').openShiftsFor(branch_id);
    const routed_staff=[...new Set(open.map(x=>x.staff_id))];
    const row={customer_name:name,phone,branch_id,message:String(b.message||''),status:'new',chat};
    let d;
    try{ d=await sb('complaints',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({...row,routed_staff,routed_callcenter:routed_staff.length===0})}); }
    catch(e){ if(!/routed_/.test(String(e.message)+JSON.stringify(e.data||''))) throw e; d=await sb('complaints',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)}); }
    await sendPush((routed_staff.length?[{kind:'staff',ids:routed_staff,url:'/staff/'}]:[]).concat([{kind:'callcenter',url:'/call-center/'}]),{title:'MAXS — شكوى جديدة',body:name+(row.message?': '+row.message.slice(0,80):''),tag:'complaint',urgent:true,url:routed_staff.length?'/staff/':'/call-center/'});
    return json(res,200,{data:d[0]});
  }
  if((action==='my_chat'||action==='unread') && req.method==='GET'){
    if(!await rateLimit(req,res,'complaints_mine',60,60*1000))return;
    const phone=String(url.searchParams.get('phone')||'').replace(/\D/g,'');
    const phoneOk=/^01[0125]\d{8}$/.test(phone);
    // The unread COUNT is only a number, so it works for anyone who passed the entry gate (no login token needed).
    // The chat CONTENT (my_chat) still needs his token: otherwise anyone who knows a phone number could read the chat.
    const cust=(action==='my_chat'&&phoneOk)?await customerFromTokenStrict(req,phone).catch(()=>null):null;
    if(!phoneOk||(action==='my_chat'&&!cust))return json(res,200,action==='unread'?{count:0}:{data:null});
    const c=action==='my_chat'?await todayFor(phone):await openFor(phone);
    if(action==='my_chat')return json(res,200,{data:c?{id:c.id,status:c.status,customer_name:c.customer_name,phone:c.phone,branch_id:c.branch_id,chat:markSeen(c).chat,created_at:c.created_at}:null});
    if(!c)return json(res,200,{count:0});
    const ch=Array.isArray(c.chat)?c.chat:[]; let seen=tms(c.customer_seen_at);
    if(!seen){for(const m of ch){if(m&&m.type==='customer')seen=Math.max(seen,tms(m.at))}}   // no read marker yet: replies after his last message are the new ones
    return json(res,200,{count:Math.min(ch.filter(m=>m&&m.type==='staff'&&tms(m.at)>seen).length,99)});
  }
  if(action==='messages' && req.method==='GET'){
    if(!await rateLimit(req,res,'complaints_messages',60,60*1000))return;
    const id=encodeURIComponent(url.searchParams.get('id')||''); if(!id)return fail(res,400,'رقم الشكوى مطلوب');
    const d=(await sb(`complaints?select=id,customer_name,phone,branch_id,status,chat,created_at,assigned_to,staff_seen_at&id=eq.${id}&limit=1`))[0];
    if(!d)return fail(res,404,'الشكوى غير موجودة');
    if(url.searchParams.get('seen')==='1'){   // the customer's page is open on this chat: mark staff replies as read (best effort; skipped until 2026-11-19_complaint_seen.sql is run)
      try{
        const ls=(Array.isArray(d.chat)?d.chat:[]).filter(m=>m&&m.type==='staff').reduce((a,m)=>Math.max(a,tms(m.at)),0);
        if(ls){const cs=await first(`complaints?select=customer_seen_at&id=eq.${id}`).catch(()=>null);
          if(cs&&tms(cs.customer_seen_at)<ls)await sb(`complaints?id=eq.${id}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({customer_seen_at:new Date().toISOString()})}).catch(()=>{});}
      }catch(e){}
    }
    return json(res,200,{data:markSeen(d)});
  }
  if(action==='message' && req.method==='POST'){
    if(!await rateLimit(req,res,'complaints_message',20,60*1000))return;
    const b=await readBody(req), id=encodeURIComponent(b.id||''), text=String(b.text||'').trim();
    const kind=['image','audio'].includes(b.kind)?b.kind:'text'; const mediaUrl=kind!=='text'?(mediaRef(String(b.media_url||''),['complaints'])||''):'';
    if(!id)return fail(res,400,'الشكوى غير معروفة');
    if(kind==='text' && !text)return fail(res,400,'الرسالة مطلوبة');
    if(kind!=='text' && !mediaUrl)return fail(res,400,'الملف لم يترفع بشكل صحيح');
    const out=await appendChat(String(b.id||''),{type:'customer',kind,text,media_url:mediaUrl,at:new Date().toISOString()}); if(!out)return fail(res,404,'الشكوى غير موجودة');
    // Customer replied: push the staff member handling it (or whoever it was routed to) so they hear it even if the page is closed. Never blocks the reply.
    try{
      const c=(await sb(`complaints?select=*&id=${id}&limit=1`).catch(()=>[]))[0]||out;
      if(c.status!=='closed'){
        const assigned=c.assigned_to||c.assigned_staff_id;
        const staffIds=assigned?[assigned]:(Array.isArray(c.routed_staff)?c.routed_staff:[]);
        const targets=staffIds.length?[{kind:'staff',ids:staffIds,url:'/staff/'}]:[];
        if(!staffIds.length||c.routed_callcenter)targets.push({kind:'callcenter',url:'/call-center/'});
        const nm=c.customer_name||'عميل';
        await sendPush(targets,{title:'MAXS — رد جديد من '+nm,body:kind==='image'?'صورة':kind==='audio'?'رسالة صوتية':text.slice(0,80),tag:'complaint-reply-'+String(c.id||b.id),url:staffIds.length?'/staff/':'/call-center/',urgent:true});
      }
    }catch(e){console.error('complaint reply push',e.message)}
    return json(res,200,{data:out});
  }
  return fail(res,404,'Unknown action');
 }catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}
};