-- شغّله في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- ربط تقييمات جوجل بالفرع، علشان موظف كل فرع يشوف ويراجع تقييمات فرعه بس.
alter table google_reviews add column if not exists branch_id text references branches(id) on delete set null;
create index if not exists google_reviews_branch_status_idx on google_reviews (branch_id, status);
