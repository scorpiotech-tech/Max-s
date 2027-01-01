// Pictures were stored as base64 "data:image/..." text INSIDE the JSON the pages download, so every visit pulled
// megabytes with no caching. Here every data-URL is swapped for a small URL (/api/landing?img=...) that the browser
// and the CDN cache for a year (the ?v= hash changes when the picture changes).
const {sb}=require('./_lib');
const enc=encodeURIComponent;
const isData=v=>typeof v==='string'&&v.startsWith('data:image/');
function hashOf(s){let h=5381;for(let i=0;i<s.length;i+=Math.max(1,Math.floor(s.length/4000)))h=((h<<5)+h+s.charCodeAt(i))>>>0;return h.toString(36)+s.length.toString(36)}
const seg=(k,o)=>(o&&typeof o==='object'&&!Array.isArray(o)&&o.id!=null)?`[${enc(String(o.id))}]`:null;

// Walk any JSON value; returns the same shape with every data-URL replaced by an image URL.
function slimImages(root,base='/api/landing?img='){
  const walk=(v,path)=>{
    if(isData(v))return `${base}${enc(path)}&v=${hashOf(v)}`;
    if(Array.isArray(v))return v.map((x,i)=>walk(x,path+(x&&typeof x==='object'&&x.id!=null?`[${enc(String(x.id))}]`:`[${i}]`)));
    if(v&&typeof v==='object'){const o={};for(const k of Object.keys(v))o[k]=walk(v[k],path?path+'.'+k:k);return o}
    return v;
  };
  return walk(root,'');
}
// Follow a path made by slimImages() inside `root` and return the data-URL found there (or '').
function pickByPath(root,path){
  let cur=root;
  for(const part of path.split('.')){
    const m=part.match(/^([^[\]]*)((?:\[[^\]]*\])*)$/);if(!m)return '';
    if(m[1]){cur=cur&&cur[m[1]];}
    for(const b of (m[2].match(/\[([^\]]*)\]/g)||[])){
      const key=decodeURIComponent(b.slice(1,-1));
      if(!Array.isArray(cur))return '';
      const byId=cur.find(x=>x&&typeof x==='object'&&x.id!=null&&String(x.id)===key);
      cur=byId!==undefined?byId:cur[Number(key)];
    }
    if(cur==null)return '';
  }
  return isData(cur)?cur:'';
}
// Fast paths: one menu item / one offer straight from its table instead of rebuilding the whole payload.
async function fastPick(path){
  let m=path.match(/^menu\.items\[([^\]]+)\]\.image$/);
  if(m){const r=await sb(`menu_items?select=image&id=eq.${enc(decodeURIComponent(m[1]))}&limit=1`).catch(()=>[]);return r&&r[0]&&isData(r[0].image)?r[0].image:''}
  m=path.match(/^offers\[([^\]]+)\]\.(?:url|image)$/);
  if(m){const r=await sb(`offers?select=image&id=eq.${enc(decodeURIComponent(m[1]))}&limit=1`).catch(()=>[]);return r&&r[0]&&isData(r[0].image)?r[0].image:''}
  return '';
}
function sendDataUrl(res,dataUrl){
  const m=dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is);
  if(!m){res.statusCode=404;return res.end('not found')}
  const buf=Buffer.from(m[2],'base64');
  res.statusCode=200;res.setHeader('Content-Type',m[1]);res.setHeader('Content-Length',buf.length);
  res.setHeader('Cache-Control','public, max-age=31536000, s-maxage=31536000, immutable');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.end(buf);
}
module.exports={slimImages,pickByPath,fastPick,sendDataUrl,hashOf,isData};
