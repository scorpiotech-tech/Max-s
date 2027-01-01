-- Offers get sizes + flavors, same shape as menu items: [{id,name,extraPrice,active}]
-- Run once in the Supabase SQL editor BEFORE deploying this version.
alter table offers add column if not exists sizes   jsonb not null default '[]'::jsonb;
alter table offers add column if not exists flavors jsonb not null default '[]'::jsonb;
