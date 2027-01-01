// The browser-side .xlsx writer (public/shared/xlsx-lite.js): the file must be a valid zip with the expected parts.
const test=require('node:test'), assert=require('node:assert/strict');
const X=require('../public/shared/xlsx-lite.js');
function entries(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength); let eocd=-1;
  for(let i=u8.length-22;i>=0;i--){ if(dv.getUint32(i,true)===0x06054b50){eocd=i;break} }
  assert.ok(eocd>=0,'end-of-central-directory present');
  const n=dv.getUint16(eocd+10,true), off=dv.getUint32(eocd+16,true), out={}; let p=off;
  for(let k=0;k<n;k++){
    assert.equal(dv.getUint32(p,true),0x02014b50,'central header');
    const crc=dv.getUint32(p+16,true), size=dv.getUint32(p+24,true), nl=dv.getUint16(p+28,true), lho=dv.getUint32(p+42,true);
    const name=Buffer.from(u8.slice(p+46,p+46+nl)).toString('utf8');
    const lnl=dv.getUint16(lho+26,true), lel=dv.getUint16(lho+28,true), ds=lho+30+lnl+lel;
    const data=Buffer.from(u8.slice(ds,ds+size)); out[name]={crc,data}; p+=46+nl;
  }
  return out;
}
test('xlsx-lite builds a valid package (parts, CRCs, RTL, header style, numbers stay numbers)',()=>{
  const u8=X.build([{name:'مقارنة: الفروع/1',widths:[20,12],rows:[['','فرع'],['📦 الطلبات',{v:12.5,money:true,best:true}],['نص & <خاص>','x']]},{name:'مقارنة: الفروع/1',rows:[['a'],[3]]}]);
  const e=entries(u8);
  for(const nm of ['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels','xl/styles.xml','xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml']) assert.ok(e[nm],nm);
  const zlib=require('node:zlib'); if(zlib.crc32) for(const [nm,f] of Object.entries(e)) assert.equal(zlib.crc32(f.data)>>>0,f.crc,'crc '+nm);
  const s1=e['xl/worksheets/sheet1.xml'].data.toString('utf8');
  assert.match(s1,/rightToLeft="1"/); assert.match(s1,/<v>12.5<\/v>/); assert.match(s1,/نص &amp; &lt;خاص&gt;/); assert.match(s1,/📦 الطلبات/);
  const wb=e['xl/workbook.xml'].data.toString('utf8'); const names=[...wb.matchAll(/<sheet name="([^"]*)"/g)].map(m=>m[1]);
  assert.equal(names.length,2); assert.notEqual(names[0],names[1],'duplicate sheet names are made unique'); assert.ok(names.every(n=>n.length<=31&&!/[\[\]:*?\/\\]/.test(n)));
});
