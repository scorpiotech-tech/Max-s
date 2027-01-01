const test=require('node:test'), assert=require('node:assert/strict');
const {plan}=require('../api/_areas_import');
const ex=[{id:'a1',name:'حي الزهور',fee:25,minutes:5},{id:'a2',name:'المنطقه الصناعيه',fee:30,minutes:0}];

test('new / update / unchanged are separated, matching ignores spaces, hamza and ة/ه',()=>{
  const p=plan([
    {row:2,name:'حي  الزهور',fee:'25',minutes:'5'},          // same -> unchanged
    {row:3,name:'المنطقة الصناعية',fee:'٣٥',minutes:''},      // arabic digits, matches a2 -> update
    {row:4,name:'شارع النصر',fee:30,minutes:10}               // new
  ],ex);
  assert.equal(p.errors.length,0);
  assert.deepEqual(p.unchanged.map(x=>x.id),['a1']);
  assert.deepEqual(p.update.map(x=>[x.id,x.fee,x.old_fee]),[['a2',35,30]]);
  assert.deepEqual(p.new.map(x=>x.name),['شارع النصر']);
});
test('bad rows are reported, never silently dropped',()=>{
  const p=plan([
    {row:2,name:'',fee:10},
    {row:3,name:'بدون سعر',fee:''},
    {row:4,name:'سعر كبير',fee:99999},
    {row:5,name:'وقت غلط',fee:10,minutes:1000},
    {row:6,name:'مكررة',fee:10},
    {row:7,name:'مكررة',fee:12}
  ],[]);
  assert.equal(p.new.length,1);                        // only the first 'مكررة' is kept; the second one is an error
  assert.deepEqual(p.errors.map(e=>e.row),[2,3,4,5,7]);
});
test('too many rows is rejected as a whole',()=>{
  const rows=Array.from({length:501},(_, i)=>({name:'م'+i,fee:1}));
  const p=plan(rows,[]);
  assert.equal(p.new.length,0); assert.equal(p.errors.length,1);
});
