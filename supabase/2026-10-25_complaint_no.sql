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
