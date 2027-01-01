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
