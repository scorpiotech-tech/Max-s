-- MAXS shared backend schema.
-- Run this once in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists site_settings (
  id integer primary key default 1,
  config jsonb not null default '{}'::jsonb,
  landing jsonb not null default '{}'::jsonb,
  staff_page jsonb not null default '{}'::jsonb,
  texts jsonb not null default '{}'::jsonb,
  logo text not null default '',
  internal jsonb not null default '{}'::jsonb,
  loyalty jsonb not null default '{}'::jsonb,
  google_review jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text unique not null,
  code_hash text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists branches (
  id text primary key,
  name text not null,
  address text,
  map_url text,
  active boolean not null default true,
  show_customer boolean not null default true,
  show_staff boolean not null default true,
  hours jsonb not null default '[]'::jsonb
);

create table if not exists menu_categories (
  id text primary key,
  name text not null,
  name_en text not null default '',
  icon text not null default '',
  sort_order integer not null default 0,
  active boolean not null default true
);

create table if not exists menu_items (
  id text primary key,
  category_id text references menu_categories(id) on delete cascade,
  name text not null,
  name_en text not null default '',
  description text not null default '',
  image text not null default '',
  price numeric not null default 0,
  prices jsonb not null default '{}'::jsonb,
  offer jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  sort_order integer not null default 0
);

create table if not exists item_sizes (
  id text primary key,
  item_id text references menu_items(id) on delete cascade,
  name text not null,
  extra_price numeric not null default 0,
  active boolean not null default true
);

create table if not exists item_flavors (
  id text primary key,
  item_id text references menu_items(id) on delete cascade,
  name text not null,
  extra_price numeric not null default 0,
  active boolean not null default true
);

create table if not exists offers (
  id text primary key,
  title text not null default '',
  description text not null default '',
  price numeric not null default 0,
  badge text not null default '',
  image text not null default '',
  active boolean not null default true,
  sort_order integer not null default 0
);

create table if not exists payment_methods (
  id text primary key,
  name text not null,
  type text not null default 'online',
  icon text not null default '',
  details text not null default '',
  active boolean not null default true,
  sort_order integer not null default 0
);

create table if not exists delivery_areas (
  id text primary key,
  branch_id text references branches(id) on delete cascade,
  name text not null,
  fee numeric not null default 0,
  minutes integer not null default 0,
  active boolean not null default true,
  sort_order integer not null default 0
);

create table if not exists callcenter_managers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text unique not null,
  code_hash text,
  branch_id text references branches(id) on delete set null,
  active boolean not null default true,
  permissions jsonb not null default '{"orders":true,"complaints":true,"reports":true,"menu":true,"menu_toggle":true,"offers":true,"delivery":true,"branches":true,"staff":true,"customers":true,"reviews":true,"orders_cancel":true}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text unique not null,
  code_hash text,
  branch_id text references branches(id) on delete set null,
  role text not null default 'staff',
  active boolean not null default true
);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  phone text unique not null,
  phone2 text,
  saved_address text,
  pass_hash text,
  created_at timestamptz not null default now()
);
alter table customers add column if not exists pass_hash text;
alter table customers add column if not exists pass_set_at timestamptz;
alter table customers add column if not exists pass_fail_count integer not null default 0;
alter table customers add column if not exists pass_last_fail_at timestamptz;
alter table customers add column if not exists last_login_at timestamptz;
alter table orders add column if not exists rating smallint check (rating between 1 and 5);
alter table orders add column if not exists rating_comment text;
alter table orders add column if not exists rated_at timestamptz;

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null,
  customer_id uuid references customers(id) on delete set null,
  branch_id text references branches(id) on delete set null,
  handled_by uuid references staff(id) on delete set null,
  order_type text not null default 'delivery',
  area_id text references delivery_areas(id) on delete set null,
  address text,
  subtotal numeric not null default 0,
  delivery_fee numeric not null default 0,
  discount numeric not null default 0,
  total numeric not null default 0,
  payment_method_id text,
  payment_status text not null default 'pending',
  order_status text not null default 'new',
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  item_id text,
  name_snapshot text not null default '',
  price_snapshot numeric not null default 0,
  size_snapshot text,
  flavor_snapshot text,
  qty integer not null default 1,
  total numeric not null default 0
);

create table if not exists complaints (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null default '',
  phone text,
  branch_id text references branches(id) on delete set null,
  message text not null default '',
  status text not null default 'new',
  assigned_to uuid,
  chat jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists idx_menu_items_category on menu_items(category_id);
create index if not exists idx_delivery_branch on delivery_areas(branch_id);
create index if not exists idx_orders_branch_created on orders(branch_id, created_at desc);
create index if not exists idx_complaints_branch_created on complaints(branch_id, created_at desc);

insert into site_settings(id) values (1) on conflict (id) do nothing;

create table if not exists shifts (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references staff(id) on delete cascade,
  branch_id text references branches(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  break_seconds integer not null default 0,
  break_started_at timestamptz,
  breaks jsonb not null default '[]'::jsonb,
  status text not null default 'open'
);
create index if not exists idx_shifts_staff_open on shifts(staff_id,status);

alter table orders add column if not exists payment_screenshot_url text;

create table if not exists google_reviews (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete set null,
  customer_name text not null default '',
  phone text not null default '',
  screenshot_url text not null default '',
  status text not null default 'pending',
  discount_value numeric not null default 0,
  discount_type text not null default 'percent',
  used boolean not null default false,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_google_reviews_phone on google_reviews(phone,created_at desc);

alter table orders add column if not exists preparing_started_at timestamptz;
alter table orders add column if not exists out_for_delivery_at timestamptz;
alter table orders add column if not exists delivered_at timestamptz;


alter table branches add column if not exists show_customer boolean not null default true;
alter table branches add column if not exists show_staff boolean not null default true;

alter table menu_items add column if not exists offer jsonb not null default '{}'::jsonb;

alter table orders add column if not exists handled_by uuid references staff(id) on delete set null;

-- Real points system (replaces the old client-only/localStorage points, which the
-- server never verified). points/order_count now live on the customer row itself,
-- and every earn/redeem is logged so it can be reported on and audited.
alter table customers add column if not exists points integer not null default 0;
alter table customers add column if not exists order_count integer not null default 0;

create table if not exists points_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete cascade,
  order_id uuid references orders(id) on delete set null,
  branch_id text references branches(id) on delete set null,
  delta integer not null,           -- positive = earned, negative = redeemed
  reason text not null,             -- 'earn_spend' | 'earn_bonus' | 'redeem'
  balance_after integer not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_points_ledger_customer on points_ledger(customer_id, created_at desc);
create index if not exists idx_points_ledger_branch_created on points_ledger(branch_id, created_at desc);

-- Daily order numbering (run once; safe to re-run).
-- Each business day (starts at order_settings.dayStartHour, Cairo time, default 6 AM) restarts at "Order 1".
-- The unique index makes duplicate numbers impossible even if two customers order at the same instant.
-- Old rows keep business_date = null and are ignored by the index, so this cannot fail on existing data.
alter table orders add column if not exists business_date date;
create unique index if not exists uq_orders_business_date_branch_number on orders(business_date, branch_id, order_number);

-- Complaint routing + push notifications (run once; safe to re-run).
alter table complaints add column if not exists routed_staff jsonb not null default '[]'::jsonb;
alter table complaints add column if not exists routed_callcenter boolean not null default false;
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  kind text not null,               -- 'staff' | 'callcenter'
  owner_id uuid not null,
  endpoint text unique not null,
  sub jsonb not null,
  created_at timestamptz not null default now()
);

-- Shared rate limiter (run once; safe to re-run).
-- One counter per (bucket + client IP), shared by ALL serverless instances.
create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0
);
create or replace function rate_limit_hit(p_key text, p_max integer, p_window_ms integer)
returns boolean language plpgsql as $$
declare c integer;
begin
  insert into rate_limits(key, window_start, count) values (p_key, now(), 1)
  on conflict (key) do update set
    window_start = case when rate_limits.window_start < now() - (p_window_ms || ' milliseconds')::interval then now() else rate_limits.window_start end,
    count        = case when rate_limits.window_start < now() - (p_window_ms || ' milliseconds')::interval then 1 else rate_limits.count + 1 end
  returning count into c;
  if random() < 0.01 then delete from rate_limits where window_start < now() - interval '1 day'; end if;
  return c <= p_max;
end $$;


-- ============================================================================
-- SECURITY: Row Level Security (run once; safe to re-run).
-- The website talks to Supabase ONLY from the server with the service_role key, which bypasses RLS.
-- With RLS on and NO policies, the public "anon" key can read/write nothing - exactly what we want.
-- IMPORTANT: SUPABASE_SERVICE_ROLE_KEY on Vercel must be the service_role key (not the anon key),
-- otherwise the site stops working after this block.
-- ============================================================================
alter table site_settings       enable row level security;
alter table admins              enable row level security;
alter table callcenter_managers enable row level security;
alter table staff               enable row level security;
alter table customers           enable row level security;
alter table orders              enable row level security;
alter table order_items         enable row level security;
alter table points_ledger       enable row level security;
alter table complaints          enable row level security;
alter table google_reviews      enable row level security;
alter table shifts              enable row level security;
alter table push_subscriptions  enable row level security;
alter table rate_limits         enable row level security;
alter table branches            enable row level security;
alter table menu_categories     enable row level security;
alter table menu_items          enable row level security;
alter table item_sizes          enable row level security;
alter table item_flavors        enable row level security;
alter table offers              enable row level security;
alter table payment_methods     enable row level security;
alter table delivery_areas      enable row level security;

-- Rate-limit "peek" (checks the counter WITHOUT counting) - used to block phone-number guessing.
create or replace function rate_limit_peek(p_key text, p_max integer, p_window_ms integer)
returns boolean language plpgsql as $$
declare c integer; w timestamptz;
begin
  select count, window_start into c, w from rate_limits where key = p_key;
  if not found then return true; end if;
  if w < now() - (p_window_ms || ' milliseconds')::interval then return true; end if;
  return c < p_max;
end $$;

-- Only the server (service_role) may call the limiter functions through the API.
revoke all on function rate_limit_hit(text, integer, integer)  from public, anon, authenticated;
revoke all on function rate_limit_peek(text, integer, integer) from public, anon, authenticated;
grant execute on function rate_limit_hit(text, integer, integer)  to service_role;
grant execute on function rate_limit_peek(text, integer, integer) to service_role;

-- "New" tag + customer push (run once; safe to re-run).
-- Existing items keep created_at empty (never tagged); items added from now on get the date automatically.
alter table menu_items add column if not exists created_at timestamptz;
alter table menu_items alter column created_at set default now();

-- Item ratings (run once; safe to re-run). One rating per customer per item.
create table if not exists item_ratings (
  item_id text not null,
  customer_id uuid not null,
  stars integer not null check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (item_id, customer_id)
);
alter table item_ratings enable row level security;

-- ===== Scheduled orders (الطلب المجدول) =====
alter table orders add column if not exists is_scheduled boolean not null default false;
alter table orders add column if not exists scheduled_for timestamptz;
alter table orders add column if not exists created_via text;
create index if not exists idx_orders_scheduled on orders(branch_id, scheduled_for) where is_scheduled;

-- 2026-10-13: menu discount shown on order lines
alter table order_items add column if not exists old_price_snapshot numeric;
alter table order_items add column if not exists discount_pct numeric;

-- ============================================================================
-- ALL MIGRATIONS MERGED (2026-10-02 .. 2026-10-14). Everything below is safe to re-run.
-- A NEW Supabase project only needs THIS file (schema.sql). The dated files in this folder are kept only as history
-- for projects that already ran them; do not run them again on a project that already has this schema.
-- Already contained above (so not repeated): 2026-09-30_customer_password, 2026-10-01_accounts_ratings, 2026-10-13_order_item_discount.
-- ============================================================================

-- ---- from 2026-10-02_branch_item_stops.sql ----
-- شغّل ده في Supabase SQL Editor قبل رفع النسخة الجديدة (آمن لو اتشغّل أكتر من مرة).
-- إيقاف صنف في فرع معيّن فقط (باقي الفروع شغالة عادي).
create table if not exists branch_item_stops (
  branch_id  text not null references branches(id)   on delete cascade,
  item_id    text not null references menu_items(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (branch_id, item_id)
);
alter table branch_item_stops enable row level security;

-- ---- from 2026-10-03_spice_stops.sql ----
-- شغّل ده في Supabase SQL Editor قبل رفع النسخة (آمن لو اتشغّل أكتر من مرة).
-- إيقاف نكهة "عادي" أو "حار" لصنف في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_spice_stops (
  branch_id  text not null,                                   -- id الفرع أو '*' = كل الفروع
  item_id    text not null references menu_items(id) on delete cascade,
  spice      text not null check (spice in ('normal','hot')), -- normal = عادي ، hot = حار
  created_at timestamptz not null default now(),
  primary key (branch_id, item_id, spice)
);
alter table branch_spice_stops enable row level security;

-- ---- from 2026-10-04_new_badge.sql ----
-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- علامة "جديد": المدة العامة بالأيام + تحكم لكل صنف (pin = ثبّتها، hide = أخفيها).
create table if not exists menu_new_config (
  id   int primary key default 1 check (id = 1),
  days int not null default 14 check (days between 0 and 365)
);
insert into menu_new_config (id, days) values (1, 14) on conflict (id) do nothing;
alter table menu_new_config enable row level security;

create table if not exists menu_new_overrides (
  item_id    text primary key references menu_items(id) on delete cascade,
  mode       text not null check (mode in ('pin','hide')),
  updated_at timestamptz not null default now()
);
alter table menu_new_overrides enable row level security;

-- ---- from 2026-10-05_shift_limits.sql ----
-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- حد أقصى لمدة الشيفت + وقت سماح، وبعده الشيفت بيتقفل تلقائي.
create table if not exists shift_config (
  id            int primary key default 1 check (id = 1),
  max_hours     int not null default 9  check (max_hours between 0 and 24),   -- 0 = من غير قفل تلقائي
  grace_minutes int not null default 30 check (grace_minutes between 0 and 240)
);
insert into shift_config (id, max_hours, grace_minutes) values (1, 9, 30) on conflict (id) do nothing;
alter table shift_config enable row level security;
alter table shifts add column if not exists auto_closed boolean not null default false;

-- ---- from 2026-10-06_offer_options.sql ----
-- Offers get sizes + flavors, same shape as menu items: [{id,name,extraPrice,active}]
-- Run once in the Supabase SQL editor BEFORE deploying this version.
alter table offers add column if not exists sizes   jsonb not null default '[]'::jsonb;
alter table offers add column if not exists flavors jsonb not null default '[]'::jsonb;

-- ---- from 2026-10-07_complaint_chat.sql ----
-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- إضافة رسالة في شات الشكوى بخطوة واحدة داخل Postgres، علشان رسالتين في نفس اللحظة ما يضيعوش.
create or replace function append_complaint_chat(p_id uuid, p_msg jsonb)
returns setof complaints
language sql
as $$
  update complaints
     set chat   = coalesce(chat, '[]'::jsonb) || p_msg,
         status = 'in_progress'
   where id = p_id
  returning *;
$$;

-- ---- from 2026-10-08_review_branch.sql ----
-- شغّله في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- ربط تقييمات جوجل بالفرع، علشان موظف كل فرع يشوف ويراجع تقييمات فرعه بس.
alter table google_reviews add column if not exists branch_id text references branches(id) on delete set null;
create index if not exists google_reviews_branch_status_idx on google_reviews (branch_id, status);

-- ---- from 2026-10-09_size_offer_stops.sql ----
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

-- ---- from 2026-10-10_offer_flavor_stops.sql ----
-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- إيقاف نكهة من عرض (عادي / حار / أي نكهة) في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_offer_flavor_stops (
  branch_id  text not null,                                    -- id الفرع أو '*' = كل الفروع
  offer_id   text not null references offers(id) on delete cascade,
  flavor_id  text not null,                                    -- id النكهة جوه offers.flavors
  created_at timestamptz not null default now(),
  primary key (branch_id, offer_id, flavor_id)
);
alter table branch_offer_flavor_stops enable row level security;

-- ---- from 2026-10-11_item_flavor_stops.sql ----
-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- إيقاف نكهة صنف من المنيو (أي نكهة غير عادي/حار) في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_flavor_stops (
  branch_id  text not null,                                    -- id الفرع أو '*' = كل الفروع
  flavor_id  text not null references item_flavors(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (branch_id, flavor_id)
);
alter table branch_flavor_stops enable row level security;

-- ---- from 2026-10-12_category_discounts_note_stops.sql ----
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

-- ---- from 2026-10-14_staff_all_branches.sql ----
-- موظف "على كل الفروع" — شغّل الملف ده مرة واحدة في Supabase > SQL Editor.
-- آمن لو اتشغّل أكتر من مرة، ومبيمسحش ولا يغيّر أي داتا موجودة.

-- 1) الخانة اللي بتخلي الموظف يشوف ويشتغل على كل الفروع من نفس الشاشة.
alter table staff add column if not exists all_branches boolean not null default false;

-- 2) لو كنت قبل كده عامل فرع اسمه "كل الفروع" وربطت بيه موظفين:
--    الأمر ده بيحوّلهم تلقائياً للنظام الجديد (الفرع الوهمي نفسه مبيتمسحش).
update staff
   set all_branches = true,
       branch_id    = null
 where all_branches = false
   and branch_id in (
     select id from branches
      where regexp_replace(trim(name), '\s+', ' ', 'g') = 'كل الفروع'
   );

-- 3) فهارس بتخلّي الفلترة بالفرع + التاريخ سريعة (الأوردرات والشكاوى والشفتات).
create index if not exists idx_orders_branch_created     on orders (branch_id, created_at desc);
create index if not exists idx_complaints_branch_created on complaints (branch_id, created_at desc);
create index if not exists idx_shifts_branch_started     on shifts (branch_id, started_at desc);

-- ---- from 2026-10-16_order_requests.sql ----
-- طلبات تعديل/زيادة العميل على أوردره (شاشة الإشعارات عند الموظف والكول سنتر بتقراها).
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد.
create table if not exists order_requests (
  id          bigserial primary key,
  order_id    uuid not null references orders(id) on delete cascade,
  branch_id   text references branches(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  text        text not null,
  status      text not null default 'new',   -- new | accepted | declined | done
  created_at  timestamptz not null default now(),
  handled_at  timestamptz,
  handled_by  text
);
create index if not exists idx_order_requests_status on order_requests(status, created_at desc);
create index if not exists idx_order_requests_order  on order_requests(order_id);
alter table order_requests enable row level security;

-- ---- from 2026-10-17_customer_cancel.sql ----
-- إلغاء العميل لطلبه (زرار التتبع) + حد الإلغاء اليومي.
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد.
alter table orders add column if not exists cancelled_by text;          -- 'customer' لو العميل لغى بنفسه
alter table orders add column if not exists cancelled_at timestamptz;
create index if not exists idx_orders_customer_cancel on orders(customer_id, cancelled_at) where cancelled_by = 'customer';

-- ---- from 2026-10-18_deposit.sql ----
-- الإيداع (العربون) على أوردرات الكاش: المبلغ، سبب التنبيه، حالة الموافقة، سبب الرفض.
-- آمن لو اتشغل أكتر من مرة، ومبيغيّرش أي أوردر موجود (كلهم بياخدوا deposit_status = 'none').
-- شغّله في Supabase قبل ما ترفع الكود الجديد.
alter table orders add column if not exists deposit_amount numeric not null default 0;              -- الجزء اللي العميل حوّله (الباقي كاش عند الاستلام)
alter table orders add column if not exists deposit_reason text;                                    -- سبب التنبيه: over_limit | night | after_cancel | vip_waiver
alter table orders add column if not exists deposit_status text not null default 'none'
  check (deposit_status in ('none','pending','approved','rejected'));                               -- none = مفيش إيداع | pending = مستني مراجعة | approved | rejected
alter table orders add column if not exists deposit_reject_reason text;                             -- سبب رفض الإيداع (بيظهر للعميل)
alter table orders add column if not exists deposit_decided_at timestamptz;
alter table orders add column if not exists deposit_decided_by text;
-- طابور المراجعة عند الموظف بيدوّر على المستني بس.
create index if not exists idx_orders_deposit_pending on orders (branch_id, created_at desc) where deposit_status = 'pending';

-- ---- from 2026-10-19_branch_messages.sql ----
-- رسائل الفرع للعميل: الموظف/الكول سنتر يبعت رسالة حرة على الأوردر، والعميل يشوفها في صفحة التتبع.
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد.
create table if not exists branch_messages (
  id          bigserial primary key,
  order_id    uuid not null references orders(id) on delete cascade,
  branch_id   text references branches(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  sender_kind text not null default 'staff' check (sender_kind in ('staff','callcenter')),
  sender_name text,
  text        text not null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz                                   -- أول مرة العميل فتح الرسالة
);
create index if not exists idx_branch_messages_order on branch_messages(order_id, created_at);
alter table branch_messages enable row level security;

-- ---- from 2026-10-20_requests_and_business_day.sql ----
-- (1) طلبات التزويد المنظمة: العميل يختار صنف/عرض أو منطقة جديدة، والموظف يقبل فيتطبق على الأوردر فعلاً.
-- (2) يوم العمل: إنهاء اليوم / بداية يوم عمل (منفصل عن إنهاء الشيفت). بعد إنهاء اليوم الأوردرات المقفولة مينفعش تتعدل ولا تترجع للتوزيع.
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد (الكود القديم بيفضل شغال لو لسه متشغلش).

alter table order_requests add column if not exists kind    text not null default 'text';   -- text | items | area
alter table order_requests add column if not exists payload jsonb;                          -- اللي العميل اختاره (أصناف / منطقة)
alter table order_requests add column if not exists preview jsonb;                          -- السعر والإجمالي المحسوبين من السيرفر وقت الطلب

create table if not exists business_days (
  id         uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  started_by text,
  ended_at   timestamptz,
  ended_by   text,
  status     text not null default 'open' check (status in ('open','closed')),
  summary    jsonb
);
create index if not exists idx_business_days_started on business_days(started_at desc);
alter table business_days enable row level security;

alter table orders add column if not exists locked_at       timestamptz;   -- الأوردر اتقفل بإنهاء اليوم
alter table orders add column if not exists business_day_id uuid references business_days(id) on delete set null;
create index if not exists idx_orders_business_day on orders(business_day_id);

-- ---- from 2026-10-21_order_restore_quiet.sql ----
-- الأوردر اللي بيترجّع من الأرشيف للتوزيع: علامة تمنع التحويل التلقائي وإشعار العميل
alter table orders add column if not exists restored_at timestamptz;

-- ---- from 2026-10-22_status_message.sql ----
-- حالة الطلبات: علامة إن رسالة الحالة اتبعتت للعميل (يدوي أو تلقائي بعد ساعة ونص) فالأوردر يختفي من حالة الطلبات
alter table orders add column if not exists status_msg_at timestamptz;

-- ---- from 2026-10-23_branch_busy.sql ----
-- مشغول الآن / متاح الآن: حالة لكل فرع يقفلها الموظف يدويًا (منفصلة عن إغلاق الفرع من الأدمن)
alter table branches add column if not exists busy boolean not null default false;
alter table branches add column if not exists busy_at timestamptz;

-- ---- from 2026-10-24_unified_staff_login.sql ----
-- دخول الموظفين الموحّد: كل الموظفين على كل الفروع (بفلتر الفرع جوه الصفحة).
-- شغّل الملف ده مرة واحدة في Supabase > SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- مبيمسحش حاجة: بيحوّل حسابات الموظفين الحالية بس (الأدمن مش بيتلمس).

alter table staff add column if not exists all_branches boolean not null default false;

update staff
   set all_branches = true,
       branch_id    = null
 where coalesce(role, 'staff') not in ('admin', 'owner')
   and (all_branches = false or branch_id is not null);

-- (اختياري) أعمدة اتضافت في تحديثات 10-21 و10-22 و10-23 — موجودة كمان في schema.sql
alter table orders   add column if not exists restored_at   timestamptz;
alter table orders   add column if not exists status_msg_at timestamptz;
alter table branches add column if not exists busy    boolean not null default false;
alter table branches add column if not exists busy_at timestamptz;

-- ---- from 2026-10-25_complaint_no.sql ----
-- رقم الشكوى: رقم قصير متسلسل لكل فرع (1، 2، 3 ...) من الأصغر للأكبر. العميل مبيشوفوش، الموظف والكول سنتر بس.
-- آمن لو اتشغل أكتر من مرة. الكود شغال حتى قبل ما تشغّله (بيعرض آخر 6 حروف من المعرّف لحد ما تشغّله).
alter table complaints add column if not exists complaint_no integer;

-- الشكاوى القديمة: ترقيم لكل فرع حسب وقت الإنشاء
with n as (
  select id, row_number() over (partition by branch_id order by created_at, id) rn
  from complaints where complaint_no is null
)
update complaints c set complaint_no = n.rn from n where c.id = n.id;

-- الجديدة: الرقم بيتحط تلقائيًا عند الإنشاء (قفل لكل فرع عشان مفيش رقمين متكررين)
create or replace function set_complaint_no() returns trigger language plpgsql as $$
begin
  if new.complaint_no is null then
    perform pg_advisory_xact_lock(hashtext('complaint_no:' || coalesce(new.branch_id, '')));
    select coalesce(max(complaint_no), 0) + 1 into new.complaint_no
      from complaints where branch_id is not distinct from new.branch_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_complaint_no on complaints;
create trigger trg_complaint_no before insert on complaints for each row execute function set_complaint_no();

create index if not exists idx_complaints_branch_no on complaints (branch_id, complaint_no);

-- ---- from 2026-10-26_order_request_key.sql ----
-- منع تكرار نفس الأوردر (ضغطتين سريعتين / إعادة إرسال بعد نت ضعيف) حتى لو الطلبين وقعوا على سيرفرين مختلفين.
-- المنيو بيبعت مفتاح واحد لكل محاولة طلب، والقيد الفريد هنا بيخلّي قاعدة البيانات نفسها ترفض النسخة التانية.
-- آمن لو اتشغل أكتر من مرة، ومبيغيّرش أي أوردر موجود (المفتاح فاضي للقديم). لو الملف ده لسه ما اتشغلش الموقع بيشتغل زي الأول.
alter table orders add column if not exists request_key text;
create unique index if not exists uq_orders_request_key on orders (request_key) where request_key is not null;

-- ---- from 2026-10-30_audit_log.sql ----
-- سجل العمليات: مين عمل إيه ومتى (إلغاء أوردر، تغيير حالة، عربون، أسعار/أصناف/عروض، إعدادات، حسابات).
-- آمن لو اتشغل أكتر من مرة. الموقع بيشتغل عادي لو الملف ده لسه ما اتشغلش (التسجيل بيتجاهل الغلط ومبيوقفش أي عملية).
create table if not exists audit_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor_type text not null,            -- admin | callcenter | staff
  actor_id text,
  actor_name text,
  branch_id text,                      -- الفرع المتعلق بالعملية (فاضي = عملية عامة)
  op text not null,                    -- كود العملية (order_cancel, deposit_approve, price_change ...)
  order_id text,
  order_number text,                   -- زي ما هو متخزن في الأوردر ('Order 01')
  target text,                         -- اسم الصنف/العرض/الحساب/الفرع
  summary text,                        -- جملة عربي جاهزة للعرض
  details jsonb not null default '{}'::jsonb
);
create index if not exists idx_audit_created on audit_log (created_at desc);
create index if not exists idx_audit_branch on audit_log (branch_id, created_at desc);
create index if not exists idx_audit_actor on audit_log (actor_id, created_at desc);
create index if not exists idx_audit_order on audit_log (order_number);
alter table audit_log enable row level security;

-- بصمة إعدادات الموقع (قبل/بعد الحفظ) علشان نعرف إن الإعدادات اتغيّرت من غير ما نحمّل الصور الكبيرة.
-- plpgsql (مش sql): مبيتحققش من وجود الجدول وقت الإنشاء، ولو site_settings مش موجود بيرجّع null بدل ما يوقّف السكريبت.
create or replace function audit_settings_hash() returns text language plpgsql stable as $$
begin
  if to_regclass('public.site_settings') is null then return null; end if;
  return (select md5(row(s.*)::text) from public.site_settings s where s.id = 1);
end
$$;
