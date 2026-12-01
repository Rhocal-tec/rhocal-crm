-- Colaborador desativado (profiles.ativo = false) não consegue mais entrar:
-- o desligamento passa a bloquear o login no Supabase Auth (banned_until).
-- Reativar (ativo = true) libera de novo. Nada é apagado.

create or replace function public.fn_sync_bloqueio_usuario()
returns trigger language plpgsql security definer set search_path = public, auth as $$
begin
  if new.ativo is distinct from old.ativo then
    update auth.users
       set banned_until = case when new.ativo then null else '2999-12-31 00:00:00+00'::timestamptz end
     where id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists trg_profiles_bloqueio on public.profiles;
create trigger trg_profiles_bloqueio
  after update of ativo on public.profiles
  for each row execute function public.fn_sync_bloqueio_usuario();

-- Aplica em quem já está desativado hoje.
update auth.users
   set banned_until = '2999-12-31 00:00:00+00'::timestamptz
 where id in (select id from public.profiles where ativo = false);
