-- ترقيم الطلبات لكل فرع لوحده: نفس الرقم (#01) ممكن يتكرر في فرعين مختلفين في نفس اليوم.
-- شغّل الملف ده في Supabase قبل ما ترفع الكود الجديد على Vercel.
-- آمن لو اتشغل أكتر من مرة، وآمن مع الكود القديم (القيد الجديد أضعف من القديم).
drop index if exists uq_orders_business_date_number;
create unique index if not exists uq_orders_business_date_branch_number on orders(business_date, branch_id, order_number);
