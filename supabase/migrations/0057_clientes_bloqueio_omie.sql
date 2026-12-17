-- Cliente bloqueado no Omie (Bloquear faturamento OU Inativo) fica bloqueado no CRM.
-- Preenchido por rotina diária (/api/cron/omie-bloqueios).
alter table public.clientes add column if not exists omie_bloqueado boolean not null default false;
alter table public.clientes add column if not exists omie_bloqueio_motivo text;
alter table public.clientes add column if not exists omie_bloqueio_verificado_em timestamptz;
notify pgrst, 'reload schema';
