-- التحكم في التقييمات من الكول سنتر (إخفاء / حذف / تعديل / إيقاف نظام التقييم)
-- آمن لو اتشغّل أكتر من مرة. شغّله مرة واحدة في Supabase SQL Editor قبل رفع النسخة.
alter table orders add column if not exists rating_hidden boolean not null default false;
alter table item_ratings add column if not exists hidden boolean not null default false;
alter table site_settings add column if not exists ratings_enabled boolean not null default true;
create index if not exists idx_orders_rating on orders (branch_id, rated_at desc) where rating is not null;
