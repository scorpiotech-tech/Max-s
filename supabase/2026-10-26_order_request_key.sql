-- منع تكرار نفس الأوردر (ضغطتين سريعتين / إعادة إرسال بعد نت ضعيف) حتى لو الطلبين وقعوا على سيرفرين مختلفين.
-- المنيو بيبعت مفتاح واحد لكل محاولة طلب، والقيد الفريد هنا بيخلّي قاعدة البيانات نفسها ترفض النسخة التانية.
-- آمن لو اتشغل أكتر من مرة، ومبيغيّرش أي أوردر موجود (المفتاح فاضي للقديم). لو الملف ده لسه ما اتشغلش الموقع بيشتغل زي الأول.
alter table orders add column if not exists request_key text;
create unique index if not exists uq_orders_request_key on orders (request_key) where request_key is not null;
