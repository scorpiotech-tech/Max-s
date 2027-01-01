alter table customers add column if not exists cod_block_until timestamptz;
alter table customers add column if not exists cod_block_reason text;
alter table customers add column if not exists cod_block_by text;
alter table customers add column if not exists cod_block_at timestamptz;
notify pgrst, 'reload schema';
