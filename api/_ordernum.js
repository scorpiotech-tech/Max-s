// Order numbers: TWO series per branch per business day. The leading zeros are a CODE for the kind of order:
//   normal orders    -> '0'  + n :  #01, #02 ... #099, #0100   (stored 'Order 01', 'Order 0100')
//   scheduled orders -> '00' + n :  #001, #002 ... #00100      (stored 'Order 001', 'Order 00100')
// n is the plain counter (1, 2, 3 ...), so the two series can never produce the same text, even past 100.
// Every branch counts from 1 by itself each business day. Old orders ('Order 5') keep their text and keep counting.
const digitsOf=num=>String((String(num==null?'':num).match(/(\d+)$/)||[])[1]||'');
const prefixOf=scheduled=>scheduled?'00':'0';
// the counter value n of an existing row inside its own series
function seqOf(row,scheduled){
  const d=digitsOf(row&&row.order_number), p=prefixOf(scheduled);
  if(d.length>p.length&&d.startsWith(p)&&d[p.length]!=='0') return parseInt(d.slice(p.length),10)||0;
  return parseInt(d,10)||0; // old format without the code
}
// rows = today's orders of THIS branch (needs order_number and is_scheduled)
function nextOrderNumber(rows,scheduled){
  // ONE shared counter for all branches and all kinds of orders (normal, scheduled, booking, delivery)
  let m=0;
  for(const r of rows||[]){const v=Math.max(seqOf(r,false),seqOf(r,true)); if(v>m)m=v;}
  return 'Order '+(m+1);
}
// What the customer typed -> the stored spellings to look for.
//   '#001' -> scheduled 1 only, '#01' -> normal 1 only, '5' (no zero) -> old 'Order 5' or normal 5 or scheduled 5
function orderNumberVariants(raw){
  const d=(String(raw==null?'':raw).match(/\d+/)||[''])[0];
  if(!d)return [];
  if(d.startsWith('00')){const n=Number(d.slice(2));return n>0?['Order 00'+n]:[];}
  if(d.startsWith('0')){const n=Number(d.slice(1));return n>0?['Order 0'+n]:[];}
  const n=Number(d); return n>0?['Order '+n,'Order 0'+n,'Order 00'+n]:[];
}
function orderNumberFilter(raw){
  const v=orderNumberVariants(raw);
  return v.length?`order_number=in.(${v.map(encodeURIComponent).join(',')})`:`order_number=eq.${encodeURIComponent(String(raw==null?'':raw))}`;
}
// What the customer sees: digits only with a # in front ('Order 03' -> '#03', 'Order 0100' -> '#0100')
const isTempNumber=num=>/^Order WAIT-/.test(String(num==null?'':num));
const displayNumber=num=>{if(isTempNumber(num))return 'في انتظار الدفع';const d=digitsOf(num);return d?'#'+d:String(num==null?'':num);};
module.exports={nextOrderNumber,orderNumberVariants,orderNumberFilter,digitsOf,displayNumber};
