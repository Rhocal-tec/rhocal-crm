-- 0053 — Isolamento: Joyce e Laís só enxergam o que é delas.
-- Policies RESTRICTIVE (somam com AND às atuais): os demais usuários não mudam.

alter table public.profiles add column if not exists ve_so_proprio boolean not null default false;

update public.profiles set ve_so_proprio = true
 where lower(nome) like 'joyce%' or lower(nome) like 'la_s%';

create or replace function public.so_proprio()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select ve_so_proprio from public.profiles where id = auth.uid()), false);
$$;

create or replace function public.meu_vendedor_omie()
returns text language sql stable security definer set search_path = public as $$
  select vendedor_omie_id from public.profiles where id = auth.uid();
$$;

drop policy if exists "isolamento pedidos" on public.pedidos;
create policy "isolamento pedidos" on public.pedidos
  as restrictive for select to authenticated
  using (not public.so_proprio() or criado_por = auth.uid());

drop policy if exists "isolamento oportunidades" on public.oportunidades;
create policy "isolamento oportunidades" on public.oportunidades
  as restrictive for select to authenticated
  using (not public.so_proprio() or criado_por = auth.uid());

drop policy if exists "isolamento tarefas" on public.tarefas;
create policy "isolamento tarefas" on public.tarefas
  as restrictive for select to authenticated
  using (not public.so_proprio() or responsavel = auth.uid() or criado_por = auth.uid());

drop policy if exists "isolamento recompra" on public.recompra_previsao;
create policy "isolamento recompra" on public.recompra_previsao
  as restrictive for select to authenticated
  using (not public.so_proprio() or vendedor_omie_id = public.meu_vendedor_omie());

drop policy if exists "isolamento clientes" on public.clientes;
create policy "isolamento clientes" on public.clientes
  as restrictive for select to authenticated
  using (
    not public.so_proprio()
    or criado_por = auth.uid()
    or exists (
      select 1 from public.pedidos p
       where p.criado_por = auth.uid()
         and ((p.cliente_omie_id is not null and p.cliente_omie_id = clientes.omie_cliente_id)
           or (p.cliente_cnpj is not null and p.cliente_cnpj = clientes.cnpj))
    )
  );

select nome, setor, ve_so_proprio from public.profiles where ve_so_proprio;
