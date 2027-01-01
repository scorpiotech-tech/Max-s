-- شغّل ده في Supabase SQL Editor قبل رفع النسخة الجديدة (آمن لو اتشغّل أكتر من مرة).

-- 1) كلمة سر حساب العميل + بيانات شاشة "العملاء" في الكول سنتر
alter table customers add column if not exists pass_hash text;
alter table customers add column if not exists pass_set_at timestamptz;
alter table customers add column if not exists pass_fail_count integer not null default 0;
alter table customers add column if not exists pass_last_fail_at timestamptz;
alter table customers add column if not exists last_login_at timestamptz;

-- 2) تقييم العميل لتجربة الأوردر (بعد التسليم)
alter table orders add column if not exists rating smallint check (rating between 1 and 5);
alter table orders add column if not exists rating_comment text;
alter table orders add column if not exists rated_at timestamptz;
