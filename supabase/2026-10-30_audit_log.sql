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
