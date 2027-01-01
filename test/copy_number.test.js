// "الرقم اللي يتنسخ" لكل وسيلة دفع: التخزين (من غير SQL)، قراءة الرقم في المنيو، وحقل الأدمن.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'); const fs=require('fs'), path=require('path');
const {parsePayDetails,packPayDetails}=require('../api/_lib');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const entry=read('public/menu/js/05-entry.js');
const grab=(from,to)=>{const i=entry.indexOf(from); assert.ok(i>=0,from); const j=entry.indexOf(to,i); assert.ok(j>i,to); return entry.slice(i,j);};
const payCopyValue=new Function(grab('function payCopyValue','function copyPaymentDetails')+';return payCopyValue;')();

test('menu: the admin copy field wins over everything else',()=>{
  assert.equal(payCopyValue({copy_number:'01099998888',active_number:'01000000001'},'ادفع على 01000000001'),'01099998888');
  assert.equal(payCopyValue({copy_number:'  01099998888  '},'x'),'01099998888');
});
test('menu: empty copy field -> the number shown to the customer right now (active number)',()=>{
  assert.equal(payCopyValue({copy_number:'',active_number:'01000000002'},'حوّل خلال 10 دقايق\n01000000002'),'01000000002');
});
test('menu: no copy field and no numbers list -> first number found in the text',()=>{
  assert.equal(payCopyValue({},'فودافون كاش\n01012345678'),'01012345678');
  assert.equal(payCopyValue({copy_number:''},'الرقم: 0101 234 5678 باسم مكس'),'01012345678');
  assert.equal(payCopyValue({},'0101-234-5678'),'01012345678');
  assert.equal(payCopyValue({},'+20 101 234 5678'),'+201012345678');
});
test('menu: Arabic-Indic digits in the text are converted; text with no digits is copied as is',()=>{
  assert.equal(payCopyValue({},'حول على ٠١٠١٢٣٤٥٦٧٨'),'01012345678');
  assert.equal(payCopyValue({},'حول على ۰۱۰۱۲۳۴۵۶۷۸'),'01012345678');
  assert.equal(payCopyValue({},'انستا باي: maxs@instapay'),'انستا باي: maxs@instapay');
  assert.equal(payCopyValue({},''),'');
  assert.equal(payCopyValue(undefined,''),'');
});
test('menu: copyPaymentDetails uses the selected method',()=>{
  const b=grab('function copyPaymentDetails','function fallbackCopy');
  assert.match(b,/payCopyValue\(m,/);
  assert.match(b,/window\._paymentMethodId/);
});

test('server: copy number is stored inside details and read back (no new column)',()=>{
  const raw=packPayDetails({note:'فودافون كاش',numbers:['0101','0102'],active_number:'0102',copy_number:'0109'});
  const d=parsePayDetails(raw);
  assert.equal(d.copy_number,'0109'); assert.deepEqual(d.numbers,['0101','0102']); assert.equal(d.active_number,'0102');
  assert.equal(d.note,'فودافون كاش'); assert.equal(d.details,'فودافون كاش\n0102');
});
test('server: copy number alone (no numbers list) is kept and the shown text stays the note',()=>{
  const d=parsePayDetails(packPayDetails({note:'انستا باي',copy_number:'maxs@instapay'}));
  assert.equal(d.copy_number,'maxs@instapay'); assert.deepEqual(d.numbers,[]); assert.equal(d.details,'انستا باي');
});
test('server: empty copy field -> nothing extra stored (old behaviour kept)',()=>{
  assert.equal(packPayDetails({note:'كاش',copy_number:''}),'كاش');
  assert.equal(packPayDetails({details:'ملاحظة قديمة'}),'ملاحظة قديمة');
  const raw=packPayDetails({note:'n',numbers:['0101'],active_number:'0101'});
  assert.equal(raw,'n\n[[NUMS]]'+JSON.stringify({list:['0101'],active:'0101',copy:''}));
  assert.equal(parsePayDetails(raw).copy_number,'');
});
test('server: rows saved before this change still read fine',()=>{
  const old='ادفع هنا\n[[NUMS]]'+JSON.stringify({list:['0101','0102'],active:'0101'});
  const d=parsePayDetails(old);
  assert.equal(d.copy_number,''); assert.equal(d.active_number,'0101'); assert.equal(d.details,'ادفع هنا\n0101');
  assert.equal(parsePayDetails('نص عادي').details,'نص عادي'); assert.equal(parsePayDetails(null).details,'');
  assert.equal(parsePayDetails('x\n[[NUMS]]{bad json').note,'x');
});
test('server: copy field is trimmed and capped; getState and the admin save both use the helpers',()=>{
  const long='9'.repeat(500);
  assert.equal(parsePayDetails(packPayDetails({note:'n',copy_number:' '+long+' '})).copy_number.length,200);
  assert.match(read('api/site.js'),/details:packPayDetails\(x\)/);
  assert.match(read('api/_lib.js'),/copy_number:d\.copy_number/);
});
test('admin: every transfer method has the copy field, cash does not',()=>{
  const a=read('public/admin/js/06-menu.js');
  assert.match(a,/m\.type==='cash'\?null:input\('الرقم اللي يتنسخ \(اختياري\)',m\.copy_number\|\|''/);
});
test('the copy field reaches the customer menu (landing keeps whole payment objects)',()=>{
  assert.match(read('api/landing.js'),/payment_methods:s\.payment_methods\.filter\(x=>x\.active!==false\)/);
});
