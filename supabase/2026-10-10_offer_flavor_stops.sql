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
