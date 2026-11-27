-- Contatos extras de um cliente, adicionados à mão pela equipe (CS, comercial…).
-- Complementa o contato principal do cadastro/Omie. Nunca apaga: "ocultar" só
-- marca ativo = false.
create table if not exists public.cliente_contatos (
  id uuid primary key default gen_random_uuid(),
  cliente_chave text not null,
  cliente_cnpj text,
  nome text,
  cargo text,
  telefone text,
  email text,
  observacao text,
  ativo boolean not null default true,
  criado_por uuid references public.profiles(id),
  criado_em timestamptz not null default now()
);

create index if not exists cliente_contatos_chave_idx on public.cliente_contatos (cliente_chave);

alter table public.cliente_contatos enable row level security;

drop policy if exists "cliente_contatos leitura" on public.cliente_contatos;
create policy "cliente_contatos leitura" on public.cliente_contatos
  for select to authenticated using (true);

drop policy if exists "cliente_contatos insert" on public.cliente_contatos;
create policy "cliente_contatos insert" on public.cliente_contatos
  for insert to authenticated with check (true);

drop policy if exists "cliente_contatos update" on public.cliente_contatos;
create policy "cliente_contatos update" on public.cliente_contatos
  for update to authenticated using (true) with check (true);

notify pgrst, 'reload schema';
