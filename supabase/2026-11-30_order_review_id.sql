-- الأوردر يفتكر خصم التقييم اللي استهلكه، عشان يرجع لو الدفع الأونلاين ما اكتملش
alter table orders add column if not exists review_id text;
