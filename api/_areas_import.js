// Bulk import of delivery areas for ONE branch (from an Excel/CSV sheet parsed in the browser).
// plan() is pure: it validates the rows and decides new / update / unchanged against the branch's existing areas.
const MAX_ROWS=500;
const norm=t=>String(t==null?'':t).normalize('NFKC').replace(/[\u064B-\u0652\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/\s+/g,' ').trim().toLowerCase();
const num=v=>{
  if(typeof v==='number')return v;
  const s=String(v==null?'':v).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/٫/g,'.').replace(/[^\d.]/g,'');
  return s===''?NaN:Number(s);
};
// rows: [{name,fee,minutes,row?}]   existing: [{id,name,fee,minutes}]
function plan(rows,existing){
  rows=Array.isArray(rows)?rows:[];
  const out={new:[],update:[],unchanged:[],errors:[]};
  if(rows.length>MAX_ROWS){out.errors.push({row:0,reason:`الملف فيه أكتر من ${MAX_ROWS} صف`});return out;}
  const byName=new Map((existing||[]).map(a=>[norm(a.name),a]));
  const seen=new Map();
  rows.forEach((r,i)=>{
    const line=Number(r&&r.row)||i+1;
    const name=String(r&&r.name!=null?r.name:'').replace(/\s+/g,' ').trim().slice(0,80);
    if(!name){out.errors.push({row:line,reason:'اسم المنطقة فاضي'});return;}
    const fee=num(r.fee);
    if(!Number.isFinite(fee)||fee<0||fee>10000){out.errors.push({row:line,name,reason:'رسوم التوصيل غير صحيحة'});return;}
    const minutes=(r.minutes===''||r.minutes==null)?0:num(r.minutes);
    if(!Number.isFinite(minutes)||minutes<0||minutes>600){out.errors.push({row:line,name,reason:'الوقت الإضافي غير صحيح'});return;}
    const k=norm(name);
    if(seen.has(k)){out.errors.push({row:line,name,reason:`مكرر (نفس الاسم في الصف ${seen.get(k)})`});return;}
    seen.set(k,line);
    const item={name,fee,minutes:Math.round(minutes),row:line};
    const ex=byName.get(k);
    if(!ex){out.new.push(item);return;}
    if(Number(ex.fee||0)===item.fee&&Number(ex.minutes||0)===item.minutes){out.unchanged.push({...item,id:ex.id});return;}
    out.update.push({...item,id:ex.id,old_fee:Number(ex.fee||0),old_minutes:Number(ex.minutes||0)});
  });
  return out;
}
module.exports={plan,norm,num,MAX_ROWS};
