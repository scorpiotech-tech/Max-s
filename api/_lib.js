const crypto = require('crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
// Token secret: must be set in production. No public default anymore.
const IS_PROD = !!(process.env.VERCEL || process.env.NODE_ENV === 'production');
let TOKEN_SECRET = process.env.MAXS_TOKEN_SECRET || '';
const SECRET_OK = TOKEN_SECRET.length >= 24 && !/CHANGE_ME/i.test(TOKEN_SECRET);
if (!SECRET_OK) {
  if (IS_PROD) {
    console.error('FATAL: MAXS_TOKEN_SECRET is missing/weak (need 24+ random chars). Login is disabled until it is set.');
  } else {
    // Local dev only: random secret per run (logins reset on restart), never a known constant.
    TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
    console.warn('WARN: MAXS_TOKEN_SECRET not set - using a random dev secret for this run.');
  }
}

function json(res, status, data, cache){
  res.statusCode=status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control',cache||'no-store');
  if(process.env.MAXS_CORS_ORIGIN) res.setHeader('Access-Control-Allow-Origin', process.env.MAXS_CORS_ORIGIN);
  // Private pictures (receipts / review screenshots / complaint media) are stored as bare paths. Before anything leaves the server
  // those paths are swapped for signed links that die after 24h. Responses with no such path stay fully synchronous.
  if(hasPrivateRef(data)){
    return signMedia(data).then(d=>{res.end(JSON.stringify(d))},e=>{console.error('media signing failed:',e&&e.message);res.end(JSON.stringify(stripPrivateRefs(data)))});
  }
  res.end(JSON.stringify(data));
}
function fail(res,status,msg){ return json(res,status,{error:msg}); }
function requireConfig(){ if(!SUPABASE_URL || !SERVICE_KEY) throw new Error('Supabase server environment variables are missing'); }
async function sbRaw(path, opts={}){
  requireConfig();
  const headers=Object.assign({apikey:SERVICE_KEY,Authorization:`Bearer ${SERVICE_KEY}`,Accept:'application/json','Content-Type':'application/json'},opts.headers||{});
  const r=await fetch((process.env.SUPABASE_INTERNAL_URL||SUPABASE_URL)+'/rest/v1/'+path,Object.assign({},opts,{headers}));
  const text=await r.text(); let data=null; try{data=text?JSON.parse(text):null}catch{data=text}
  if(!r.ok){
    const kb=opts.body?Math.max(1,Math.round(String(opts.body).length/1024)):0;
    const e=new Error(`[${opts.method||'GET'} ${String(path).split('?')[0]} ${kb}KB] `+(data?.message||data?.error||`Supabase ${r.status}`));
    e.status=r.status; e.data=data; throw e;
  }
  return data;
}
// ---- Supabase Storage ----------------------------------------------------------------------------------------------------
// PUBLIC bucket  maxs-media   : menu / offer / landing pictures (the customer site must load them without a login).
// PRIVATE bucket maxs-private : payment receipts, Google-review screenshots, complaint pictures/voice. Never public.
//   The database stores only the PATH (e.g. receipts/1700000000-ab12.jpg). Every API response that carries such a path is
//   rewritten by json() into a signed link valid for MEDIA_SIGN_SECONDS (24h by default) - see signMedia() below.
const MEDIA_BUCKET='maxs-media';
const PRIVATE_BUCKET='maxs-private';
const PRIVATE_FOLDERS=['receipts','reviews','complaints'];
const PRIVATE_PATH=/^(receipts|reviews|complaints)\/[A-Za-z0-9._-]+$/;
const MEDIA_SIGN_SECONDS=Math.max(60,Math.min(7*86400,Number(process.env.MAXS_MEDIA_SIGN_SECONDS)||86400));
async function bucketUpload(bucket, isPublic, name, buf, type){
  requireConfig();
  const base=SUPABASE_URL+'/storage/v1';
  const h={apikey:SERVICE_KEY,Authorization:`Bearer ${SERVICE_KEY}`};
  const put=()=>fetch(`${base}/object/${bucket}/${name}`,{method:'POST',headers:Object.assign({},h,{'Content-Type':type,'x-upsert':'true'}),body:buf});
  let r=await put();
  if(!r.ok){
    await fetch(`${base}/bucket`,{method:'POST',headers:Object.assign({},h,{'Content-Type':'application/json'}),body:JSON.stringify({id:bucket,name:bucket,public:isPublic})}).catch(()=>{});
    r=await put();
  }
  if(!r.ok){const t=await r.text().catch(()=>'');const e=new Error('رفع الصورة فشل: '+t.slice(0,200));e.status=502;throw e;}
}
// Public pictures (menu, offers, landing...). Returns the public URL.
async function storageUpload(name, buf, type){
  if(PRIVATE_PATH.test(name)) return privateUpload(name,buf,type);   // safety net: a private folder can never end up in the public bucket
  await bucketUpload(MEDIA_BUCKET,true,name,buf,type);
  return `${SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${name}`;
}
// Private pictures. Returns the PATH (not a link) - this is what goes into the database.
async function privateUpload(name, buf, type){
  if(!PRIVATE_PATH.test(name)){const e=new Error('invalid private path');e.status=400;throw e;}
  await bucketUpload(PRIVATE_BUCKET,false,name,buf,type);
  return name;
}
// Turns whatever was stored/sent (bare path, old public URL, or one of our signed links) into a clean private path, or null.
// `only` limits the allowed folders (customers may only reference complaints/..., never someone else's receipt).
function mediaRef(u, only){
  if(typeof u!=='string'||!u) return null;
  let p=null;
  if(PRIVATE_PATH.test(u)) p=u;
  else{
    const pubs=[SUPABASE_URL+'/storage/v1/object/public/'+MEDIA_BUCKET+'/', SUPABASE_URL+'/storage/v1/object/sign/'+PRIVATE_BUCKET+'/', SUPABASE_URL+'/storage/v1/object/public/'+PRIVATE_BUCKET+'/'];
    for(const pre of pubs){ if(SUPABASE_URL&&u.startsWith(pre)){ p=u.slice(pre.length).split('?')[0]; break; } }
  }
  if(!p||!PRIVATE_PATH.test(p)) return null;
  if(only&&!only.includes(p.split('/')[0])) return null;
  return p;
}
const _signCache=new Map();   // path -> {url, exp}  (reuse a link while it still has > 2h left so polling does not change every image URL)
async function signPaths(paths){
  const now=Date.now(), out={}, need=[];
  for(const p of paths){ const c=_signCache.get(p); if(c&&c.exp-now>2*3600*1000) out[p]=c.url; else need.push(p); }
  if(need.length){
    requireConfig();
    const r=await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${PRIVATE_BUCKET}`,{method:'POST',headers:{apikey:SERVICE_KEY,Authorization:`Bearer ${SERVICE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:MEDIA_SIGN_SECONDS,paths:need})});
    if(!r.ok) throw new Error('sign failed '+r.status);
    const rows=await r.json();
    for(const row of Array.isArray(rows)?rows:[]){
      if(row&&row.signedURL&&row.path){
        const sp=String(row.signedURL); const url=sp.startsWith('http')?sp:SUPABASE_URL+'/storage/v1'+(sp.startsWith('/')?sp:'/'+sp);
        out[row.path]=url; _signCache.set(row.path,{url,exp:now+MEDIA_SIGN_SECONDS*1000});
      }
    }
    if(_signCache.size>2000){ for(const [k,v] of _signCache) if(v.exp<now) _signCache.delete(k); }
  }
  return out;
}
function walkRefs(v,fn,depth=0){
  if(depth>8||v==null) return v;
  if(typeof v==='string') return fn(v);
  if(Array.isArray(v)){ for(let i=0;i<v.length;i++) v[i]=walkRefs(v[i],fn,depth+1); return v; }
  if(typeof v==='object'){ for(const k of Object.keys(v)) v[k]=walkRefs(v[k],fn,depth+1); return v; }
  return v;
}
function hasPrivateRef(data){
  let found=false;
  (function scan(v,d){ if(found||d>8||v==null) return; if(typeof v==='string'){ if(v.length<400&&mediaRef(v)) found=true; return; } if(Array.isArray(v)){ for(const x of v) scan(x,d+1); return; } if(typeof v==='object'){ for(const k in v) scan(v[k],d+1); } })(data,0);
  return found;
}
// Replaces every private path / legacy public receipt URL inside `data` with a fresh signed link (one batched call to Storage).
async function signMedia(data){
  const paths=new Set();
  const copy=JSON.parse(JSON.stringify(data));
  walkRefs(copy,s=>{ if(s.length<400){const p=mediaRef(s); if(p) paths.add(p);} return s; });
  if(!paths.size) return copy;
  const map=await signPaths([...paths]);
  return walkRefs(copy,s=>{ if(s.length>=400) return s; const p=mediaRef(s); return p?(map[p]||''):s; });
}
function stripPrivateRefs(data){ return walkRefs(JSON.parse(JSON.stringify(data)),s=>(s.length<400&&mediaRef(s))?'':s); }
function b64u(v){return Buffer.from(v).toString('base64url')}
function tokenSign(payload){if(!TOKEN_SECRET){const e=new Error('Server misconfigured: MAXS_TOKEN_SECRET is not set');e.status=500;throw e}const body=b64u(JSON.stringify(payload)); const sig=crypto.createHmac('sha256',TOKEN_SECRET).update(body).digest('base64url'); return body+'.'+sig}
function tokenRead(t){try{if(!TOKEN_SECRET)return null;const [body,sig]=String(t||'').split('.');if(!body||!sig)return null;const good=crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(crypto.createHmac('sha256',TOKEN_SECRET).update(body).digest('base64url')));if(!good)return null;const p=JSON.parse(Buffer.from(body,'base64url'));if(p.exp&&Date.now()>p.exp)return null;return p}catch{return null}}
function bearer(req){const h=req.headers?.authorization||'';return h.startsWith('Bearer ')?h.slice(7):''}
function auth(req, type){const p=tokenRead(bearer(req));return p&&p.type===type?p:null}
function issue(type,id,extra={}){return tokenSign({type,id,iat:Date.now(),exp:Date.now()+1000*60*60*12,...extra})}
async function first(path){const d=await sb(path+'&limit=1');return Array.isArray(d)?d[0]||null:null}
// Login codes for admin / call-center / staff accounts: at least 6 characters, not one repeated char, not an obvious run.
function weakCode(code){const c=String(code==null?'':code);if(c.length<6)return 'كود الدخول لازم يكون 6 أرقام/حروف على الأقل';if(/^(.)\1+$/.test(c))return 'كود الدخول ضعيف (حرف/رقم متكرر)';if(['123456','1234567','12345678','654321','111222','121212','000000','123123','112233','987654'].includes(c))return 'كود الدخول سهل التخمين، اختار كود تاني';return ''}
async function hashCode(code){const salt=crypto.randomBytes(16).toString('hex'); const hash=crypto.scryptSync(String(code),salt,64).toString('hex');return `scrypt:${salt}:${hash}`}
function checkCode(code,stored){
  if(!stored)return false;
  if(stored.startsWith('scrypt:')){const [,salt,hash]=stored.split(':');try{const actual=crypto.scryptSync(String(code),salt,64).toString('hex');return crypto.timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(hash,'hex'))}catch{return false}}
  // Legacy plain-text code (pre-hash accounts): equal-length check first, because timingSafeEqual throws on different lengths.
  const a=Buffer.from(String(code)),b=Buffer.from(String(stored));
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
// Legacy plain-text codes are re-hashed on the first successful login (no SQL needed). Returns the hash now stored.
function isLegacyCode(stored){return !!stored&&!String(stored).startsWith('scrypt:')}
async function upgradeCode(table,id,code,stored){
  if(!isLegacyCode(stored))return stored;
  try{const h=await hashCode(code);await sb(`${table}?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({code_hash:h})});return h}
  catch(e){return stored}
}
// A token carries a short fingerprint of the login code it was issued for, so changing the code kills older tokens at once.
// Tokens issued before this change have no fingerprint and stay valid until they expire (12h max).
function codeStamp(h){return crypto.createHash('sha256').update(String(h||'')).digest('hex').slice(0,12)}
function stampOk(tok,row){return !tok||!tok.cs||tok.cs===codeStamp(row&&row.code_hash)}
function pick(obj,...keys){for(const k of keys)if(obj&&obj[k]!==undefined&&obj[k]!==null)return obj[k];return undefined}

// --- Simple in-memory rate limiter ---------------------------------------
// Not distributed (each warm serverless instance keeps its own counters),
// but it stops a single client from hammering a public endpoint (order
// create, complaint create, login) between cold starts, which is the real
// risk for this traffic size. Keyed by client IP + a bucket name.
const _rl = new Map();
function clientIp(req){
  const cf = req.headers?.['cf-connecting-ip'];
  if (cf) return String(cf).trim();
  const xf = req.headers?.['x-forwarded-for'];
  if (xf) return String(xf).split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}
// Returns true if the request is allowed, false if it should be rejected.
function rateLimited(req, bucket, max, windowMs){
  const key = bucket + ':' + clientIp(req);
  const now = Date.now();
  let entry = _rl.get(key);
  if (!entry || now - entry.start > windowMs) { entry = { start: now, count: 0 }; _rl.set(key, entry); }
  entry.count++;
  // Opportunistic cleanup so the map doesn't grow forever.
  if (_rl.size > 5000) { for (const [k, v] of _rl) if (now - v.start > windowMs) _rl.delete(k); }
  return entry.count <= max;
}
// Shared limiter: counts live in Supabase (rate_limit_hit RPC), so ALL serverless
// instances see the same counter. If the RPC is not installed yet / Supabase is down,
// we fall back to the per-instance memory counter above (never blocks real users by mistake).
async function rateLimited2(req, bucket, max, windowMs){
  const key = bucket + ':' + clientIp(req);
  try{
    const ok = await sb('rpc/rate_limit_hit', {method:'POST', body: JSON.stringify({p_key:key, p_max:max, p_window_ms:windowMs})});
    if (typeof ok === 'boolean') return ok;
  }catch(e){ /* fall through to memory */ }
  return rateLimited(req, bucket, max, windowMs);
}
// Same shared limiter but keyed by anything (e.g. a phone number) instead of the client IP.
// limitHit  = count one event and tell if we are still under the max.
// limitPeek = only look (does not count): used to block guessing BEFORE doing the lookup.
function memHit(key, max, windowMs){
  const now = Date.now();
  let e = _rl.get(key);
  if (!e || now - e.start > windowMs) { e = { start: now, count: 0 }; _rl.set(key, e); }
  e.count++;
  return e.count <= max;
}
async function limitHit(key, max, windowMs){
  try{
    const ok = await sb('rpc/rate_limit_hit', {method:'POST', body: JSON.stringify({p_key:key, p_max:max, p_window_ms:windowMs})});
    if (typeof ok === 'boolean') return ok;
  }catch(e){ /* fall through to memory */ }
  return memHit(key, max, windowMs);
}
// Forget a counter (used by the call center "unlock" button).
async function limitClear(key){
  try{ _rl.delete(key); }catch(e){}
  try{ await sb('rate_limits?key=eq.'+encodeURIComponent(key),{method:'DELETE',headers:{Prefer:'return=minimal'}}); }catch(e){}
}
async function limitPeek(key, max, windowMs){
  try{
    const ok = await sb('rpc/rate_limit_peek', {method:'POST', body: JSON.stringify({p_key:key, p_max:max, p_window_ms:windowMs})});
    if (typeof ok === 'boolean') return ok;
  }catch(e){ /* fall through to memory */ }
  const e = _rl.get(key);
  return !e || Date.now() - e.start > windowMs || e.count < max;
}
async function rateLimit(req, res, bucket, max, windowMs){
  if (await rateLimited2(req, bucket, max, windowMs)) return true;
  fail(res, 429, 'طلبات كتير أوي في وقت قصير — استنى شوية وحاول تاني');
  return false;
}
// ---- Customer identity (no SMS/OTP yet) ---------------------------------
// A phone number alone is NOT proof of identity. The server hands a signed customer token to the
// device that created the customer record (first order) or that proved it knows a real order
// (phone + order number + total). NOTE: the gate is currently OFF (see customerFromToken below): a phone number alone identifies the account,
// so full addresses / second phone are never returned to a phone-only lookup (see maskAddress in orders.js).
const CUSTOMER_TOKEN_MS = 1000*60*60*24*90;
function issueCustomerToken(c){
  try{ return issue('customer', c.id, {phone:c.phone, exp:Date.now()+CUSTOMER_TOKEN_MS}); }
  catch(e){ return null; }   // MAXS_TOKEN_SECRET missing: never block ordering because of it
}
// Returns the customer row that owns the token in the request (and matches `phone` if given), else null.
// Customer lookup. Verification gate REMOVED (owner decision 2026-09-30): the phone number alone is enough
// to see points / orders / use discounts. A valid token still works if sent, but is no longer required.
async function customerFromToken(req, phone){
  const p = auth(req,'customer');
  if(p && p.id){
    const c = await first(`customers?select=*&id=eq.${encodeURIComponent(p.id)}`).catch(()=>null);
    if(c && (!phone || String(c.phone)===String(phone))) return c;
  }
  const ph = String(phone||'').replace(/\D/g,'');
  if(!/^01[0125]\d{8}$/.test(ph)) return null;
  return await first(`customers?select=*&phone=eq.${encodeURIComponent(ph)}`).catch(()=>null);
}
// Strict version: ONLY a valid customer token (obtained with the account password) counts. Used for points, discounts and saved data.
async function customerFromTokenStrict(req, phone){
  const p = auth(req,'customer');
  if(!p || !p.id) return null;
  const c = await first(`customers?select=*&id=eq.${encodeURIComponent(p.id)}`).catch(()=>null);
  if(c && (!phone || String(c.phone)===String(phone).replace(/\D/g,''))) return c;
  return null;
}
async function getMenu(){
  const [cats,items,sizes,flavors,stops,spStops,newOv,newCfg,szStops,flStops,catDisc,noteStops]=await Promise.all([
    sb('menu_categories?select=*&order=sort_order.asc,id.asc'),
    sb('menu_items?select=*&order=sort_order.asc,id.asc'),
    sb('item_sizes?select=*&active=eq.true&order=id.asc').catch(()=>[]),
    sb('item_flavors?select=*&active=eq.true&order=id.asc').catch(()=>[]),
    sb('branch_item_stops?select=branch_id,item_id&limit=20000').catch(()=>[]),   // table missing (SQL not run yet) => no per-branch stops
    sb('branch_spice_stops?select=branch_id,item_id,spice&limit=20000').catch(()=>[]),   // same for the عادي/حار stops
    sb('menu_new_overrides?select=item_id,mode&limit=20000').catch(()=>[]),   // "جديد" badge: per-item pin / hide
    sb('menu_new_config?select=days&id=eq.1&limit=1').catch(()=>[]),          // "جديد" badge: global days
    sb('branch_size_stops?select=branch_id,size_id&limit=20000').catch(()=>[]),   // per-branch size stops ('*' = all branches); table missing => none
    sb('branch_flavor_stops?select=branch_id,flavor_id&limit=20000').catch(()=>[]),   // per-branch item-flavour stops; table missing => none
    sb('category_discounts?select=id,category_id,percent,start_date,end_date,branch_id&active=eq.true&limit=5000').catch(()=>[]),   // category discounts; table missing => none
    sb('order_note_stops?select=kind,target_id,branch_id&limit=5000').catch(()=>[])   // order-notes stops; table missing => none
  ]);
  const cdMap={}; for(const d of (Array.isArray(catDisc)?catDisc:[])) (cdMap[String(d.category_id)]??=[]).push({id:d.id,percent:Number(d.percent||0),start:d.start_date||'',end:d.end_date||'',branch:String(d.branch_id||'*')});
  const flStopMap={}; for(const x of (Array.isArray(flStops)?flStops:[])) (flStopMap[x.flavor_id]??=[]).push(String(x.branch_id));
  const szStopMap={}; for(const x of (Array.isArray(szStops)?szStops:[])) (szStopMap[x.size_id]??=[]).push(String(x.branch_id));
  const newOvMap={}; for(const x of (Array.isArray(newOv)?newOv:[])) newOvMap[String(x.item_id)]=x.mode;
  const newDays=(Array.isArray(newCfg)&&newCfg[0]&&Number.isFinite(Number(newCfg[0].days)))?Number(newCfg[0].days):14;
  const isNewFn=i=>{const m=newOvMap[String(i.id)]; if(m==='hide')return false; if(m==='pin')return true; return newDays>0&&!!i.created_at&&(Date.now()-new Date(i.created_at).getTime())<newDays*864e5;};
  const stopMap={}; for(const x of (Array.isArray(stops)?stops:[])) (stopMap[x.item_id]??=[]).push(String(x.branch_id));
  const spStopMap={}; for(const x of (Array.isArray(spStops)?spStops:[])){ const o=(spStopMap[x.item_id]??={normal:[],hot:[]}); if(o[x.spice])o[x.spice].push(String(x.branch_id)); }
  const sizeMap={}, flavorMap={};
  for(const x of sizes) (sizeMap[x.item_id]??=[]).push({id:x.id,name:x.name,external_id:x.external_id||"",extraPrice:Number(x.extra_price||0),active:x.active!==false,stoppedIn:szStopMap[x.id]||[]});
  const spiceMap={}; for(const x of flavors){ if(String(x.id).startsWith('spice-')){ (spiceMap[x.item_id]??=[]).push(String(x.id).split('-')[1]); continue; } (flavorMap[x.item_id]??=[]).push({id:x.id,name:x.name,external_id:x.external_id||"",extraPrice:Number(x.extra_price||0),active:x.active!==false,stoppedIn:flStopMap[x.id]||[]}); }
  const spiceOf=id=>{const a=spiceMap[id]||[];return a.includes('normal')&&a.includes('hot')?'both':a.includes('hot')?'hot':a.includes('normal')?'normal':'none';};
  const hotSet=await topSellerIds(); const rtMap=await ratingStats();
  return {newDays,noteStops:(Array.isArray(noteStops)?noteStops:[]).map(x=>({kind:x.kind,target:String(x.target_id||''),branch:String(x.branch_id||'*')})),categories:cats.map(c=>({id:c.id,name:c.name,nameEn:c.name_en||'',icon:c.icon||'',sort:c.sort_order||0,active:c.active!==false})),items:items.map(i=>({id:i.id,category_id:i.category_id,name:i.name,nameEn:i.name_en||'',description:i.description||'',image:i.image||'',price:Number(i.price||0),external_id:i.external_id||"",prices:i.prices||{},offer:i.offer||{},choice:i.required_choice||null,sizes:sizeMap[i.id]||[],flavors:flavorMap[i.id]||[],spice:spiceOf(i.id),active:i.active!==false,catDiscounts:cdMap[String(i.category_id)]||[],stoppedIn:stopMap[i.id]||[],spiceStops:spStopMap[i.id]||{normal:[],hot:[]},sort:i.sort_order||0,createdAt:i.created_at||'',newMode:newOvMap[String(i.id)]||'auto',isNew:isNewFn(i),hot:hotSet.has(i.id),rating:rtMap[i.id]||null}))};
}
// ---- Safe saving: upsert first, then delete ONLY the rows that were removed ----------------
// The old code deleted whole tables and re-inserted them; one failure in between left the table empty.
// Offer sizes/flavors: same shape as menu items ({id,name,extraPrice,active}).
function normOfferOpts(list,kind){
  if(!Array.isArray(list))return [];
  const stamp=Date.now();
  return list.filter(x=>x&&typeof x==='object'&&String(x.name||'').trim()).map((x,k)=>({id:String(x.id||`${kind}-${stamp}-${k}`),name:String(x.name).trim(),extraPrice:Number(x.extraPrice??x.extra_price??0)||0,active:x.active!==false}));
}
const inList = ids => ids.map(x=>'"'+String(x).replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"').map(encodeURIComponent).join(',');
async function existingIds(table){
  const out=[]; const step=1000;
  for(let off=0; ; off+=step){
    const rows=await sb(`${table}?select=id&order=id.asc&limit=${step}&offset=${off}`);
    if(!Array.isArray(rows)) break;
    for(const r of rows) out.push(String(r.id));
    if(rows.length<step) break;
  }
  return out;
}
async function upsertRows(table, rows){
  for(let i=0;i<rows.length;i+=200){
    await sb(table,{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows.slice(i,i+200))});
  }
}
async function pruneMissing(table, keepIds){
  const keep=new Set(keepIds.map(String));
  const stale=(await existingIds(table)).filter(id=>!keep.has(id));
  for(let i=0;i<stale.length;i+=40) await sb(`${table}?id=in.(${inList(stale.slice(i,i+40))})`,{method:'DELETE'});
  return stale.length;
}
// Generic table save (payment methods, delivery areas, offers).
async function saveSimple(table, rows, map){
  const mapped=rows.map(map);
  const seen=new Set(); for(const r of mapped){ if(seen.has(r.id)) throw new Error('رقم مكرر في '+table+': '+r.id); seen.add(r.id); }
  if(mapped.length) await upsertRows(table, mapped);
  await pruneMissing(table, mapped.map(r=>r.id));
}
function cleanChoice(c){
  if(!c||typeof c!=='object')return null;
  const label=String(c.label||'').trim().slice(0,40);
  const opts=[...new Set((Array.isArray(c.options)?c.options:[]).map(x=>String(x||'').trim().slice(0,60)).filter(Boolean))].slice(0,20);
  if(!label||opts.length<2)return null;
  const more=(Array.isArray(c.more)?c.more:[]).map(x=>{if(!x||typeof x!=='object')return null;const l=String(x.label||'').trim().slice(0,40);const o=[...new Set((Array.isArray(x.options)?x.options:[]).map(z=>String(z||'').trim().slice(0,60)).filter(Boolean))].slice(0,20);return(!l||o.length<2)?null:{label:l,options:o}}).filter(Boolean).slice(0,2);return more.length?{label,options:opts,more}:{label,options:opts};
}
async function saveMenu(menu){
  if(!menu || !Array.isArray(menu.categories) || !Array.isArray(menu.items)) throw new Error('بيانات المنيو غير مكتملة — لم يتم الحفظ');
  const cats=menu.categories, items=menu.items;
  const stamp=Date.now();
  const catRows=cats.map((c,i)=>({id:String(c.id||`cat-${stamp}-${i}`),name:String(c.name||''),name_en:String(c.nameEn||c.name_en||''),icon:String(c.icon||''),sort_order:Number(c.sort??c.sort_order??i),active:c.active!==false}));
  const itemRows=items.map((it,i)=>({id:String(it.id||`item-${stamp}-${i}`),category_id:it.category_id||null,name:String(it.name||''),name_en:String(it.nameEn||it.name_en||''),description:String(it.description||''),image:String(it.image||''),price:Number(it.price||0),external_id:(it.external_id===undefined||it.external_id===null||String(it.external_id).trim()==='')?null:String(it.external_id).trim(),prices:it.prices||{},offer:it.offer||{},required_choice:cleanChoice(it.choice),active:it.active!==false,sort_order:Number(it.sort??it.sort_order??i)}));
  const sizes=[],flavors=[];
  items.forEach((it,idx)=>{
    const iid=itemRows[idx].id;
    (it.sizes||[]).forEach((s,k)=>sizes.push({id:String(s.id||`size-${stamp}-${idx}-${k}`),item_id:iid,name:String(s.name||''),extra_price:Number(s.extraPrice||s.extra_price||0),active:s.active!==false}));
    (it.flavors||[]).forEach((f,k)=>flavors.push({id:String(f.id||`flavor-${stamp}-${idx}-${k}`),item_id:iid,name:String(f.name||''),extra_price:Number(f.extraPrice||f.extra_price||0),active:f.active!==false}));
    const sp=it.spice||'none';
    if(sp==='normal'||sp==='both')flavors.push({id:'spice-normal-'+iid,item_id:iid,name:'عادي',extra_price:0,active:true});
    if(sp==='hot'||sp==='both')flavors.push({id:'spice-hot-'+iid,item_id:iid,name:'حار',extra_price:0,active:true});
  });
  // 1) write everything that should exist (parents first)...
  if(catRows.length) await upsertRows('menu_categories',catRows);
  if(itemRows.length) await upsertRows('menu_items',itemRows);
  if(sizes.length) await upsertRows('item_sizes',sizes);
  if(flavors.length) await upsertRows('item_flavors',flavors);
  // 2) ...then remove only what the admin actually removed (children first).
  await pruneMissing('item_sizes',sizes.map(r=>r.id));
  await pruneMissing('item_flavors',flavors.map(r=>r.id));
  await pruneMissing('menu_items',itemRows.map(r=>r.id));
  await pruneMissing('menu_categories',catRows.map(r=>r.id));
}
async function getState(opts){
  opts=opts||{}; const none=Promise.resolve([]);   // light: public pages/orders don't need staff/admin/call-center lists
  const [s,menu,branches,areas,payments,offers,cc,staff,adminUsers,offStops,offFlStops]=await Promise.all([
    first('site_settings?select=*&id=eq.1'),
    opts.noMenu?Promise.resolve({categories:[],items:[]}):getMenu(),
    sb('branches?select=*&order=name.asc').catch(()=>[]),
    sb('delivery_areas?select=*&order=sort_order.asc,name.asc').catch(()=>[]),
    sb('payment_methods?select=*&order=sort_order.asc').catch(()=>[]),
    sb('offers?select=*&order=sort_order.asc,id.asc').catch(()=>[]),
    opts.light?none:sb('callcenter_managers?select=id,name,phone,branch_id,active,permissions&order=name.asc').catch(()=>[]),
    opts.light?none:sb('staff?select=id,name,phone,branch_id,role,active,all_branches&order=name.asc').catch(()=>sb('staff?select=id,name,phone,branch_id,role,active&order=name.asc')).catch(()=>[]),
    opts.light?none:sb('admins?select=id,name,phone,active&order=name.asc').catch(()=>[]),
    sb('branch_offer_stops?select=branch_id,offer_id,size_id&limit=20000').catch(()=>[]),   // per-branch offer / offer-size stops; table missing => none
    sb('branch_offer_flavor_stops?select=branch_id,offer_id,flavor_id&limit=20000').catch(()=>[])   // per-branch offer flavour stops; table missing => none
  ]);
  const offFlav={}; for(const x of (Array.isArray(offFlStops)?offFlStops:[])) ((offFlav[x.offer_id]??={})[x.flavor_id]??=[]).push(String(x.branch_id));
  const offWhole={},offSize={}; for(const x of (Array.isArray(offStops)?offStops:[])){ if(x.size_id)((offSize[x.offer_id]??={})[x.size_id]??=[]).push(String(x.branch_id)); else (offWhole[x.offer_id]??=[]).push(String(x.branch_id)); }
  return {config:s?.config||{},landing:Object.assign({},s?.landing||{}, {menu}),staff_page:s?.staff_page||{},texts:s?.texts||{},logo:s?.logo||'',internal:s?.internal||{},branches,staff,callcenter:cc,adminUsers,menu,payment_methods:payments.map(x=>{const d=parsePayDetails(x.details);return {id:x.id,name:x.name,icon:x.icon,type:x.type,details:d.details,note:d.note,numbers:d.numbers,active_number:d.active_number,copy_number:d.copy_number,active:x.active,sort:x.sort_order,paused:(x.type==='online'&&!!s&&s.online_pay_enabled===false)}}),offers:offers.map(x=>({id:x.id,title:x.title,description:x.description,price:Number(x.price||0),badge:x.badge,external_id:x.external_id||"",image:x.image,active:x.active,sort:x.sort_order,url:x.image||'',stoppedIn:offWhole[x.id]||[],sizes:normOfferOpts(x.sizes,'size').map(z=>({...z,stoppedIn:(offSize[x.id]&&offSize[x.id][z.id])||[]})),flavors:normOfferOpts(x.flavors,'flavor').map(z=>({...z,stoppedIn:(offFlav[x.id]&&offFlav[x.id][z.id])||[]})),choice:x.required_choice||null})),loyalty:s?.loyalty||{},google_review:s?.google_review||{},delivery_areas:areas.map(x=>({id:x.id,branch_id:x.branch_id,name:x.name,fee:Number(x.fee||0),minutes:Number(x.minutes||0),active:x.active,sort:x.sort_order}))};
}

// ---- Cairo time + "business day" (used for daily order numbering and open/close) ----
// The server (Vercel) runs in UTC, so never use getHours()/setHours() for business logic.
const BIZ_TZ='Africa/Cairo';
function tzParts(d){
  const f=new Intl.DateTimeFormat('en-GB',{timeZone:BIZ_TZ,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',weekday:'short'});
  const o={}; for(const p of f.formatToParts(d)) o[p.type]=p.value;
  return {y:+o.year,m:+o.month,d:+o.day,h:+o.hour,mi:+o.minute,s:+o.second,wd:({Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6})[o.weekday]};
}
function tzOffsetMs(d){const p=tzParts(d);return Date.UTC(p.y,p.m-1,p.d,p.h,p.mi,p.s)-Math.floor(d.getTime()/1000)*1000;}
// The business day starts at `dayStartHour` (Cairo time, default 6 AM), NOT at midnight.
// So a shift that opens at 10 AM and runs past midnight stays one day with one numbering.
function businessDay(orderSettings, now){
  now=now||new Date();
  let hr=Number(orderSettings&&orderSettings.dayStartHour); if(!Number.isFinite(hr)||hr<0||hr>23) hr=6;
  const off=tzOffsetMs(now);
  const shifted=new Date(now.getTime()+off-hr*3600000);
  const date=shifted.toISOString().slice(0,10);
  const [Y,M,D]=date.split('-').map(Number);
  return {date,startISO:new Date(Date.UTC(Y,M-1,D,hr,0,0)-off).toISOString()};
}
// Per-branch hours (branches.hours jsonb: same weekly-schedule shape as order_settings.schedule).
// No schedule saved (empty array) => branch follows its own `active` flag only, always "open" hours-wise.
function branchOpen(branch){
  if(!branch)return false;
  if(branch.active===false)return false;
  const hours=Array.isArray(branch.hours)?branch.hours:[];
  if(!hours.length)return true;
  return isOpen({mode:'schedule',schedule:hours});
}
// Open/closed by Cairo time; a shift that runs past midnight counts on the next calendar day too.
function isOpen(setting){
  const o=setting||{};
  if(o.mode!=='schedule') return o.manualOpen!==false;
  const t=tzParts(new Date()); const rows=Array.isArray(o.schedule)?o.schedule:[];
  const mins=t.h*60+t.mi; const toMin=v=>{const [h,m]=String(v).split(':').map(Number);return h*60+m;};
  const r=rows.find(x=>Number(x.day)===t.wd);
  if(r&&r.enabled!==false){const a=toMin(r.open||'00:00'),b=toMin(r.close||'23:59'); if(a<=b?(mins>=a&&mins<=b):(mins>=a||mins<=b)) return true;}
  const py=rows.find(x=>Number(x.day)===(t.wd+6)%7);   // yesterday's shift that runs past midnight
  if(py&&py.enabled!==false){const a=toMin(py.open||'00:00'),b=toMin(py.close||'23:59'); if(a>b&&mins<=b) return true;}
  return false;
}
// Web push (optional): needs `web-push` + VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env vars. Never throws.
async function sendPush(targets,payload){
  try{
    if(!process.env.VAPID_PUBLIC_KEY||!process.env.VAPID_PRIVATE_KEY||!targets.length) return;
    const wp=require('web-push'); wp.setVapidDetails(process.env.VAPID_SUBJECT||'mailto:admin@example.com',process.env.VAPID_PUBLIC_KEY,process.env.VAPID_PRIVATE_KEY);
    for(const t of targets){
      let rows=await sb(`push_subscriptions?select=id,owner_id,sub&kind=eq.${t.kind}${t.ids?`&owner_id=in.(${t.ids.map(encodeURIComponent).join(',')})`:''}&order=id.desc`).catch(()=>[]);
      if(t.kind!=='customer'){ const seen=new Set(); rows=(rows||[]).filter(r=>{const k=String(r.owner_id); if(seen.has(k)) return false; seen.add(k); return true;}); }   // staff/callcenter: newest subscription per person only
      const pl=JSON.stringify(t.url?Object.assign({},payload,{url:t.url}):payload);
      await Promise.all(rows.map(r=>wp.sendNotification(r.sub,pl).catch(e=>{if(e.statusCode===404||e.statusCode===410)return sb(`push_subscriptions?id=eq.${r.id}`,{method:'DELETE'}).catch(()=>{}); console.error('push send failed',t.kind,e.statusCode||'',String(e.body||e.message||'').slice(0,120))})));
    }
  }catch(e){console.error('push failed',e.message)}
}

// ---- "most ordered" tag: top sellers of the last 30 days (cached 10 min; needs >=5 sold so tiny data never tags anything)

let _rt={t:0,m:{}};
// Master switch for the whole rating system (call center → تقييمات المنيو). Column site_settings.ratings_enabled; missing column = enabled.
let _re={t:0,v:true};
async function ratingsEnabled(){
  if(Date.now()-_re.t<30000) return _re.v;
  try{ const r=await sb('site_settings?select=ratings_enabled&id=eq.1&limit=1'); _re={t:Date.now(),v:!(r&&r[0]&&r[0].ratings_enabled===false)}; }
  catch(e){ _re={t:Date.now(),v:true}; }
  return _re.v;
}
function resetRatingsCache(){ _re={t:0,v:true}; _rt={t:0,m:{}}; }
async function ratingStats(){
  if(!await ratingsEnabled()) return {};
  if(Date.now()-_rt.t<300000) return _rt.m;
  try{ const VR=require('./_visible_ratings'); const L=await VR.loadWithHidden(h=>sb('item_ratings?select=item_id,stars'+(h?',hidden':'')+'&limit=20000')); const rows=VR.visibleRatings(L.rows); const a={};
    for(const r of rows||[]){ const x=(a[r.item_id]??={sum:0,count:0}); x.sum+=Number(r.stars||0); x.count++; }
    const m={}; for(const k in a) m[k]={avg:Math.round(a[k].sum/a[k].count*10)/10,count:a[k].count};
    _rt={t:Date.now(),m}; }catch(e){ _rt={t:Date.now()-240000,m:_rt.m}; }
  return _rt.m;
}
let _top={t:0,set:new Set()};
async function topSellerIds(){
  if(Date.now()-_top.t<600000) return _top.set;
  try{
    const since=new Date(Date.now()-30*864e5).toISOString();
    const rows=await sb(`order_items?select=item_id,qty,orders!inner(created_at,order_status)&orders.created_at=gte.${encodeURIComponent(since)}&limit=5000`);
    const sum={}; for(const r of rows||[]){ if(!r.item_id||(r.orders&&r.orders.order_status==='cancelled'))continue; sum[r.item_id]=(sum[r.item_id]||0)+Number(r.qty||1); }
    const top=Object.entries(sum).filter(e=>e[1]>=5).sort((a,b)=>b[1]-a[1]).slice(0,3).map(e=>e[0]);
    _top={t:Date.now(),set:new Set(top)};
  }catch(e){ _top={t:Date.now()-540000,set:_top.set}; }
  return _top.set;
}
// ---- push to the customer who placed the order when its status changes. Never throws.
const STATUS_MSG={deposit_approved:'الفرع وافق على طلبك وجاري استلامه',payment_confirmed:'تم تأكيد الدفع وطلبك اتبعت للفرع',preparing:'طلبك بيتحضر دلوقتي',out_for_delivery:'طلبك خرج للتوصيل',delivered:'طلبك وصل، بالهنا والشفا',done:'طلبك وصل، بالهنا والشفا',cancelled:'للأسف طلبك اتلغى. كلمنا لو محتاج مساعدة',rejected:'للأسف طلبك اتلغى. كلمنا لو محتاج مساعدة'};
// ---- push to the branch staff on shift (+ call-center) when a NEW order is placed. Never throws, never blocks the order for long.
async function notifyNewOrder(o){
  try{
    if(!process.env.VAPID_PUBLIC_KEY||!process.env.VAPID_PRIVATE_KEY) return;
    const open=await require('./_shifts').openShiftsFor(o.branchId);
    const ids=[...new Set((open||[]).map(x=>x.staff_id).filter(Boolean))];
    const targets=(ids.length?[{kind:'staff',ids,url:'/staff/'}]:[]).concat([{kind:'callcenter',url:'/call-center/'}]);
    const kindTxt=o.orderType==='pickup'?'استلام':'توصيل';
    const total=Math.round(Number(o.total||0));
    let title='MAXS — أوردر جديد', body=(o.orderNumber||'')+' • '+kindTxt+(total?' • '+total+' ج':'');
    if(o.titleOverride){ title=o.titleOverride; if(o.bodyExtra)body+=' • '+o.bodyExtra; }   // deposit review / branch approval alerts (api/_deposit.js)
    else if(o.awaitingPayment){ title='MAXS — أوردر مستني مراجعة الدفع'; }
    else if(o.scheduledFor){
      let when=''; try{ when=new Date(o.scheduledFor).toLocaleString('ar-EG',{timeZone:'Africa/Cairo',weekday:'long',hour:'numeric',minute:'2-digit'}); }catch(e){}
      title='MAXS — أوردر مجدول جديد'; body+=when?' • '+when:'';
    }
    await Promise.race([sendPush(targets,{title,body,tag:'order-new-'+(o.id||o.orderNumber),urgent:true,url:'/staff/'}),new Promise(r=>setTimeout(r,4000))]);
  }catch(e){console.error('notifyNewOrder',e.message)}
}
async function notifyOrderStatus(orderId,status){
  try{
    let msg=STATUS_MSG[status]; if(!msg) return;
    const o=(await sb(`orders?select=order_number,customer_id,order_type&id=eq.${encodeURIComponent(orderId)}&limit=1`))[0];
    if(!o||!o.customer_id) return;
    if(o.order_type==='pickup'&&(status==='delivered'||status==='done'||status==='out_for_delivery')) msg='طلبك جاهز للاستلام';
    // a rejected deposit transfer: the notification carries the reason the branch wrote (orders.deposit_reject_reason, supabase/2026-10-18_deposit.sql)
    if(status==='cancelled'||status==='rejected'){
      const dr=(await sb(`orders?select=deposit_reject_reason&id=eq.${encodeURIComponent(orderId)}&limit=1`).catch(()=>[]))[0];
      const why=String((dr&&dr.deposit_reject_reason)||'').replace(/\s+/g,' ').trim();
      if(why) msg='طلبك اتلغى — سبب رفض التحويل: '+(why.length>120?why.slice(0,117)+'...':why);
    }
    await sendPush([{kind:'customer',ids:[o.customer_id]}],{title:'MAXS — طلب '+require('./_ordernum').displayNumber(o.order_number),body:msg,tag:'order-'+orderId,url:'/track'});
  }catch(e){console.error('notifyOrderStatus',e.message)}
}
let _allB={t:0,id:null};
async function allBranchId(){if(Date.now()-_allB.t<30000)return _allB.id;try{const r=await sb('branches?select=id,name');const x=(r||[]).find(b=>String(b.name||'').replace(/\s+/g,' ').trim()==='كل الفروع');_allB={t:Date.now(),id:x?String(x.id):null}}catch(e){}return _allB.id}
// طرق الدفع: الملاحظة والأرقام والرقم اللي يتنسخ بيتخزنوا في عمود details (من غير أعمدة جديدة).
// الشكل: "<الملاحظة>\n[[NUMS]]{"list":[...],"active":"...","copy":"..."}"
function parsePayDetails(raw){
  raw=String(raw||'');
  const i=raw.indexOf('\n[[NUMS]]');
  let note=raw,numbers=[],act='',copy='';
  if(i>=0){
    note=raw.slice(0,i);
    try{const j=JSON.parse(raw.slice(i+9));numbers=Array.isArray(j.list)?j.list.map(String):[];act=String(j.active||'');copy=String(j.copy||'').trim()}catch(e){}
  }
  if(numbers.length&&!numbers.includes(act))act=numbers[0];
  const shown=numbers.length?[note.trim(),act].filter(Boolean).join('\n'):note;
  return {note,numbers,active_number:act,copy_number:copy,details:shown};
}
function packPayDetails(x){
  const numbers=Array.isArray(x.numbers)?x.numbers.map(String).filter(Boolean):[];
  const copy=String(x.copy_number||'').trim().slice(0,200);
  // مع قايمة أرقام: details بيتبني من الملاحظة بس (الرقم الظاهر بيتضاف وقت القراءة). من غير أرقام: الملاحظة أو details زي الأول.
  const note=numbers.length?String(x.note??''):String((x.note!==undefined?x.note:x.details)||'');
  if(!numbers.length&&!copy)return note;
  return note+'\n[[NUMS]]'+JSON.stringify({list:numbers,active:numbers.length?String(x.active_number||numbers[0]):'',copy});
}
async function cmpCounts(rows){const ph=[...new Set((rows||[]).map(x=>String(x.phone||'').replace(/\D/g,'')).filter(Boolean))];const o={};for(let i=0;i<ph.length;i+=100){const part=ph.slice(i,i+100);const r=await sb('complaints?select=phone&phone=in.('+part.map(encodeURIComponent).join(',')+')&limit=5000').catch(()=>[]);for(const x of (Array.isArray(r)?r:[])){const k=String(x.phone||'').replace(/\D/g,'');o[k]=(o[k]||0)+1;}}return o;}
module.exports={cmpCounts,isLegacyCode,upgradeCode,codeStamp,stampOk,parsePayDetails,packPayDetails,privateUpload,mediaRef,signMedia,signPaths,PRIVATE_BUCKET,PRIVATE_PATH,weakCode,normOfferOpts,notifyOrderStatus,notifyNewOrder,topSellerIds,saveSimple,limitHit,limitPeek,issueCustomerToken,limitClear,customerFromToken,customerFromTokenStrict,allBranchId,sendPush,tzParts,businessDay,isOpen,branchOpen,storageUpload,json,fail,sb,auth,issue,hashCode,checkCode,getMenu,saveMenu,getState,first,pick,rateLimit};

// Step timer for finding slow spots in production. mark('step') closes a step; finish(res) writes ONE log line and a Server-Timing header
// (visible in the browser: DevTools > Network > the request > Timing). Never throws and never changes the response body or status.
function stopwatch(label){
  const t0=Date.now(); let last=t0; const steps=[];
  return {
    mark(name){ try{ const n=Date.now(); steps.push([String(name).replace(/[^a-z0-9_]/gi,'_'),n-last]); last=n; }catch(e){} },
    finish(res){ try{
      const hdr=steps.map(x=>x[0]+';dur='+x[1]).concat(['total;dur='+(Date.now()-t0)]).join(', ');
      if(res&&!res.headersSent&&typeof res.setHeader==='function')res.setHeader('Server-Timing',hdr);
      console.log('timing',label,hdr.replace(/;dur=/g,'='));
    }catch(e){} }
  };
}
module.exports.stopwatch=stopwatch;
module.exports.ratingsEnabled=ratingsEnabled;
module.exports.resetRatingsCache=resetRatingsCache;
module.exports.ratingStats=ratingStats;

// ---- cache قصير (15 ثانية) لقراءة site_settings و branches ----
const _SBC=new Map();
async function sb(path,opts={}){
  const m=String(opts.method||'GET').toUpperCase();
  const p=String(path);
  if(m==='GET'&&!opts.headers&&/^(site_settings|branches)\?/.test(p)){
    const e=_SBC.get(p);
    if(e&&e.t>Date.now()) return JSON.parse(e.v);
    const d=await sbRaw(path,opts);
    _SBC.set(p,{t:Date.now()+15000,v:JSON.stringify(d)});
    return d;
  }
  if(m!=='GET'&&/^(site_settings|branches)/.test(p)) _SBC.clear();
  return sbRaw(path,opts);
}
