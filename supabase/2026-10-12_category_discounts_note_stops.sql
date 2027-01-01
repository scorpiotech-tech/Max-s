-- شغّل ده في Supabase SQL Editor قبل رفع النسخة (آمن لو اتشغّل أكتر من مرة).

-- 1) خصم على قسم كامل: نسبة % + فترة (اختيارية) + فرع معيّن أو كل الفروع (branch_id = '*').
create table if not exists category_discounts (
  id          bigserial primary key,
  category_id text not null references menu_categories(id) on delete cascade,
  percent     numeric not null check (percent > 0 and percent <= 90),
  start_date  date,                                            -- null = من دلوقتي
  end_date    date,                                            -- null = من غير نهاية
  branch_id   text not null default '*',                       -- id الفرع أو '*' = كل الفروع
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists category_discounts_cat_idx on category_discounts (category_id);
alter table category_discounts enable row level security;

-- 2) إيقاف "ملاحظات الطلب" (الخانة في السلة).
--    kind: 'branch' (الفرع كله، target_id = '') | 'category' | 'item' | 'offer'
--    branch_id: id الفرع أو '*' = كل الفروع
create table if not exists order_note_stops (
  id         bigserial primary key,
  kind       text not null check (kind in ('branch','category','item','offer')),
  target_id  text not null default '',
  branch_id  text not null default '*',
  created_at timestamptz not null default now(),
  unique (kind, target_id, branch_id)
);
alter table order_note_stops enable row level security;
