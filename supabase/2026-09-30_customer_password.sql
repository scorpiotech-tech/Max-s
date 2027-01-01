-- شغّل ده في Supabase SQL Editor قبل رفع النسخة الجديدة (من غيره تسجيل العملاء الجدد هيفشل).
alter table customers add column if not exists pass_hash text;
