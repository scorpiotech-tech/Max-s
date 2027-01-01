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
