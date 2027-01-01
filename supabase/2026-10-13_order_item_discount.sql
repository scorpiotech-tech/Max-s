-- شغّل ده في Supabase SQL Editor قبل رفع النسخة (آمن لو اتشغّل أكتر من مرة).
-- بيحفظ السعر القديم ونسبة الخصم على كل صنف في الأوردر، عشان الموظف والكول سنتر يشوفوا الخصم.
-- لو ما اتشغّلش: كل حاجة شغالة عادي بس الخصم مبيظهرش على سطور الأوردر الجديدة.
alter table order_items add column if not exists old_price_snapshot numeric;
alter table order_items add column if not exists discount_pct numeric;
