-- شغّل ده في Supabase SQL Editor قبل رفع النسخة (آمن لو اتشغّل أكتر من مرة).
-- 1) إيقاف حجم صنف في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_size_stops (
  branch_id  text not null,                                    -- id الفرع أو '*' = كل الفروع
  size_id    text not null references item_sizes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (branch_id, size_id)
);
alter table branch_size_stops enable row level security;

-- 2) إيقاف عرض (size_id = '') أو حجم من عرض في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_offer_stops (
  branch_id  text not null,
  offer_id   text not null references offers(id) on delete cascade,
  size_id    text not null default '',                         -- '' = العرض كله ، غير كده = حجم معيّن من العرض
  created_at timestamptz not null default now(),
  primary key (branch_id, offer_id, size_id)
);
alter table branch_offer_stops enable row level security;
