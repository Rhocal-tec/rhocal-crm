-- Custo de referência por produto, informado pelo gestor na tela de Vendas
-- (aba "Produtos sem custo"). Usado quando a NF-e do Omie não traz custo confiável.
create table if not exists public.produtos_custo_referencia (
  id uuid primary key default gen_random_uuid(),
  chave text not null unique,
  produto_omie_id bigint,
  produto_codigo text,
  descricao text,
  custo numeric(14,4) not null,
  atualizado_por uuid references public.profiles(id),
  atualizado_em timestamptz not null default now()
);

alter table public.produtos_custo_referencia enable row level security;

drop policy if exists "custo_ref gestor leitura" on public.produtos_custo_referencia;
create policy "custo_ref gestor leitura" on public.produtos_custo_referencia
  for select to authenticated using (public.meu_setor() = 'gestor');
drop policy if exists "custo_ref gestor insert" on public.produtos_custo_referencia;
create policy "custo_ref gestor insert" on public.produtos_custo_referencia
  for insert to authenticated with check (public.meu_setor() = 'gestor');
drop policy if exists "custo_ref gestor update" on public.produtos_custo_referencia;
create policy "custo_ref gestor update" on public.produtos_custo_referencia
  for update to authenticated using (public.meu_setor() = 'gestor') with check (public.meu_setor() = 'gestor');

notify pgrst, 'reload schema';
