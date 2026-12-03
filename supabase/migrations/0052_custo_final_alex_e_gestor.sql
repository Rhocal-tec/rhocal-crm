-- Custo final: o Alex (Compras) e o gestor podem definir/alterar.
create or replace function public.restringe_custo_final_alex()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.custo_final is distinct from old.custo_final and auth.uid() is not null then
    if not exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and (lower(p.nome) like 'alex%' or p.setor = 'gestor')
    ) then
      raise exception 'Somente o Alex ou o gestor podem definir o custo final.';
    end if;
  end if;
  return new;
end $$;
