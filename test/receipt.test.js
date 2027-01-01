const test=require('node:test'),assert=require('node:assert');
globalThis.window=globalThis;
require('../public/shared/receipt.js');
const R=globalThis.MaxsReceipt;
const staffOrder={id:'a1',order_code:'41',created_at:'2026-09-25T15:50:14Z',order_type:'delivery',cashier_name:'ميرنا',
  customer:{name:'سما جلال',phone:'01080839946',phone2:''},area_name:'العزبة الجديدة',address:'بجوار ماركت الفاروق',
  subtotal:215,delivery_fee:30,discount:0,total:245,payment_method:'نقدي',
  items:[{name:'ميجا تيستي لارج',qty:1,price:125,total:125,size:'',flavor:'عادي'},{name:'تيستي راب',qty:1,price:90,total:90,size:'',flavor:'عادي'}]};
test('delivery receipt has all the sections from the paper receipt',()=>{
  const h=R.html(R.norm(staffOrder),'');
  for(const t of ['41','توصيل طلبات','25/09/2026','06:50:14 PM','ميرنا','01080839946','سما جلال','العزبة الجديدة','بجوار ماركت الفاروق','ميجا تيستي لارج','تيستي راب','حساب الأصناف','215','خدمة توصيل','30','الإجمالي','245','نقدي','Have a nice day'])
    assert.ok(h.includes(t),'missing '+t);
  assert.ok(!h.includes('الخصم'),'no discount row without discount');
});
test('pickup hides delivery rows; discount, notes and scheduled time show when present',()=>{
  const h=R.html(R.norm({...staffOrder,order_type:'pickup',discount:20,notes:'من غير بصل',is_scheduled:true,scheduled_for:'2026-09-26T17:00:00Z'}),'');
  assert.ok(h.includes('استلام من الفرع'));assert.ok(!h.includes('خدمة توصيل'));assert.ok(!h.includes('المنطقة'));
  assert.ok(h.includes('الخصم')&&h.includes('من غير بصل')&&h.includes('ميعاد التسليم'));
});
test('call center shape (customer_name, item_name/size/flavor) works and values are escaped',()=>{
  const h=R.html(R.norm({id:'b',order_number:'7',created_at:'2026-09-25T15:50:14Z',order_type:'delivery',customer_name:'<b>x</b>',customer_phone:'010',cashier_name:'',
    subtotal:100,delivery_fee:10,discount:0,total:110,payment_online:true,items:[{name:'برجر - كبير - حار',item_name:'برجر',size:'كبير',flavor:'حار',qty:2,price:50,total:100}]}),'');
  assert.ok(h.includes('برجر')&&h.includes('كبير - حار')&&h.includes('دفع أونلاين'));
  assert.ok(!h.includes('<b>x</b>')&&h.includes('&lt;b&gt;'));
  assert.ok(h.includes('—'),'empty cashier shows a dash');
});
test('api patches expose cashier, phone2 and payment method',()=>{
  const fs=require('fs');const st=fs.readFileSync('api/staff.js','utf8'),cc=fs.readFileSync('api/callcenter.js','utf8');
  assert.ok(/handled_by,customers\(name,phone,phone2\)/.test(st)&&st.includes('cashier_name:cashierN'));
  assert.equal((cc.match(/cashier_name:RX\.staff/g)||[]).length,2);assert.ok(cc.includes("item_name:i.name_snapshot"));
});
