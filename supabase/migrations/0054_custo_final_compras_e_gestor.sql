-- Custo final: Compras e gestor podem definir/alterar (antes: só Alex e gestor).
create or replace function public.restringe_custo_final_alex()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.custo_final is distinct from old.custo_final and auth.uid() is not null then
    if not exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.setor in ('compras', 'gestor')
    ) then
      raise exception 'Somente Compras ou o gestor podem definir o custo final.';
    end if;
  end if;
  return new;
end $$;
