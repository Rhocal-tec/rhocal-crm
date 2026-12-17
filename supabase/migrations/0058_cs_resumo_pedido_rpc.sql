-- CS (Laís) precisa abrir qualquer pedido para consulta, mesmo com o isolamento por vendedor.
-- Só CS e gestor recebem dados; custo e margem não são enviados.
create or replace function public.cs_pedido_resumo(p_pedido uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_pedido jsonb;
begin
  if public.meu_setor() not in ('cs', 'gestor') then
    return null;
  end if;
  select to_jsonb(p) into v_pedido from public.pedidos p where p.id = p_pedido;
  if v_pedido is null then
    return null;
  end if;
  return jsonb_build_object(
    'pedido', v_pedido,
    'itens', coalesce((
      select jsonb_agg((to_jsonb(i) - 'custo_final' - 'margem_pct') order by i.criado_em)
      from public.pedido_itens i
      where i.pedido_id = p_pedido and i.excluido = false
    ), '[]'::jsonb),
    'vendedor', (select pr.nome from public.profiles pr where pr.id = (v_pedido->>'criado_por')::uuid)
  );
end $$;

create or replace function public.cs_pedidos_contatos(p_omie bigint, p_cnpjs text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.meu_setor() not in ('cs', 'gestor') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'cliente_contato', t.cliente_contato, 'cliente_telefone', t.cliente_telefone))
    from (
      select p.cliente_contato, p.cliente_telefone
      from public.pedidos p
      where (p_omie is not null and p.cliente_omie_id = p_omie)
         or p.cliente_cnpj = any (p_cnpjs)
      order by p.criado_em desc
      limit 200
    ) t
  ), '[]'::jsonb);
end $$;

grant execute on function public.cs_pedido_resumo(uuid) to authenticated;
grant execute on function public.cs_pedidos_contatos(bigint, text[]) to authenticated;
