// Weekly (configurable) backup of all tables -> ONE gzip file in a PRIVATE Supabase Storage bucket.
// Controlled from the admin page (تبويب النسخ الاحتياطي). Config lives in the same bucket as _config.json.
const zlib=require('zlib');
const {sb}=require('./_lib');
const BUCKET='maxs-backups';
const base=()=>(process.env.SUPABASE_URL||'').replace(/\/$/,'')+'/storage/v1';
const hdr=(extra)=>Object.assign({apikey:process.env.SUPABASE_SERVICE_ROLE_KEY||'',Authorization:'Bearer '+(process.env.SUPABASE_SERVICE_ROLE_KEY||'')},extra||{});
const TABLES=['site_settings','admins','branches','menu_categories','menu_items','item_sizes','item_flavors','offers','payment_methods','delivery_areas','callcenter_managers','staff','branch_staff','customers','orders','order_items','complaints','shifts','google_reviews','points_ledger','push_subscriptions','item_ratings','branch_item_stops','branch_spice_stops','branch_size_stops','branch_flavor_stops','category_discounts','menu_new_config','menu_new_overrides','shift_config'];
const DEFAULTS={enabled:true,every_days:7,keep:8,last_at:null,last_ok:null,last_msg:'',last_name:'',last_size:0};
const fileOk=n=>/^backup_[0-9_-]+\.json\.gz$/.test(n);

async function ensureBucket(){
  const r=await fetch(base()+'/bucket',{method:'POST',headers:hdr({'Content-Type':'application/json'}),body:JSON.stringify({id:BUCKET,name:BUCKET,public:false})}).catch(()=>null);
  return r; // 200 = created, 400/409 = already exists; both fine
}
async function put(name,buf,type){
  const go=()=>fetch(`${base()}/object/${BUCKET}/${name}`,{method:'POST',headers:hdr({'Content-Type':type,'x-upsert':'true'}),body:buf});
  let r=await go();
  if(!r.ok){await ensureBucket();r=await go()}
  if(!r.ok){const t=await r.text().catch(()=>'');throw new Error('upload failed: '+t.slice(0,160))}
}
async function getConfig(){
  try{
    const r=await fetch(`${base()}/object/${BUCKET}/_config.json`,{headers:hdr()});
    if(!r.ok)return Object.assign({},DEFAULTS);
    return Object.assign({},DEFAULTS,await r.json());
  }catch(e){return Object.assign({},DEFAULTS)}
}
async function saveConfig(c){await put('_config.json',Buffer.from(JSON.stringify(c)),'application/json')}
async function list(){
  const r=await fetch(`${base()}/object/list/${BUCKET}`,{method:'POST',headers:hdr({'Content-Type':'application/json'}),body:JSON.stringify({prefix:'',limit:200,sortBy:{column:'name',order:'desc'}})});
  if(!r.ok)return [];
  const a=await r.json();
  return (Array.isArray(a)?a:[]).filter(f=>fileOk(f.name)).map(f=>({name:f.name,size:(f.metadata&&f.metadata.size)||0,at:f.created_at||f.updated_at||null}));
}
async function dumpTable(t){
  const rows=[];let from=0;const step=1000;
  for(;;){
    const r=await fetch(`${(process.env.SUPABASE_URL||'').replace(/\/$/,'')}/rest/v1/${t}?select=*`,{headers:hdr({Range:`${from}-${from+step-1}`,'Range-Unit':'items'})});
    if(!r.ok)throw new Error(r.status);
    const b=await r.json();rows.push(...b);if(b.length<step)break;from+=step;
  }
  return rows;
}
// Takes the backup now. Never throws: the result is recorded in the config so the admin page can show it.
async function run(){
  const cfg=await getConfig();
  const out={at:new Date().toISOString(),tables:{},missing:[]};
  try{
    const results=await Promise.all(TABLES.map(t=>dumpTable(t).then(rows=>[t,rows],()=>[t,null])));
    for(const [t,rows] of results){if(rows)out.tables[t]=rows;else out.missing.push(t)}
    const gz=zlib.gzipSync(Buffer.from(JSON.stringify(out)));
    const d=new Date(),p=n=>String(n).padStart(2,'0');
    const name=`backup_${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}.json.gz`;
    await put(name,gz,'application/gzip');
    // keep only the newest N files
    const files=await list();const keep=Math.max(2,Math.min(52,+cfg.keep||8));
    for(const f of files.slice(keep)){await fetch(`${base()}/object/${BUCKET}/${f.name}`,{method:'DELETE',headers:hdr()}).catch(()=>{})}
    Object.assign(cfg,{last_at:out.at,last_ok:true,last_name:name,last_size:gz.length,last_msg:out.missing.length?('تم (جداول مش موجودة اتخطت: '+out.missing.join('، ')+')'):'تم بنجاح'});
  }catch(e){
    Object.assign(cfg,{last_at:out.at,last_ok:false,last_msg:'فشل: '+String(e.message||e).slice(0,160)});
  }
  await saveConfig(cfg).catch(()=>{});
  return cfg;
}
// Runs only if enabled and the interval has passed. Safe to call often (admin page load, daily cron).
async function tick(){
  const cfg=await getConfig();
  if(!cfg.enabled)return {ran:false,cfg};
  const last=cfg.last_at?Date.parse(cfg.last_at):0;
  const every=Math.max(1,Math.min(90,+cfg.every_days||7))*86400000;
  if(last&&Date.now()-last<every-3600000)return {ran:false,cfg};
  return {ran:true,cfg:await run()};
}
async function setConfig(b){
  const cfg=await getConfig();
  if(b.enabled!==undefined)cfg.enabled=!!b.enabled;
  if(b.every_days!==undefined)cfg.every_days=Math.max(1,Math.min(90,parseInt(b.every_days,10)||7));
  if(b.keep!==undefined)cfg.keep=Math.max(2,Math.min(52,parseInt(b.keep,10)||8));
  await ensureBucket();await saveConfig(cfg);return cfg;
}
async function signedUrl(name){
  if(!fileOk(name))throw Object.assign(new Error('اسم ملف غلط'),{status:400});
  const r=await fetch(`${base()}/object/sign/${BUCKET}/${name}`,{method:'POST',headers:hdr({'Content-Type':'application/json'}),body:JSON.stringify({expiresIn:300})});
  if(!r.ok)throw Object.assign(new Error('الملف مش موجود'),{status:404});
  const j=await r.json();return base()+(j.signedURL||'').replace(/^\/storage\/v1/,'');
}
async function status(){return {cfg:await getConfig(),files:await list()}}
module.exports={run,tick,setConfig,signedUrl,status,TABLES};
