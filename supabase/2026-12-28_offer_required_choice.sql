-- Offers get an optional required choice, same shape as menu_items.required_choice: {label,options:[...]}
alter table offers add column if not exists required_choice jsonb;
notify pgrst, 'reload schema';
