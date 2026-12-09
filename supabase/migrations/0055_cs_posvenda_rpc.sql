-- Lista de contatos do pós-venda (CS): precisa dos pedidos ENTREGUE de todos os
-- vendedores, mesmo com o isolamento da Laís no Kanban. Funções security definer,
-- liberadas só para CS e gestor, devolvendo apenas as colunas da lista.
create or replace function public.cs_posvenda_pedidos(p_empresa uuid, p_desde timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.meu_setor() not in ('cs', 'gestor') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'cliente_nome', p.cliente_nome,
      'cliente_cnpj', p.cliente_cnpj,
      'cliente_omie_id', p.cliente_omie_id,
      'cliente_telefone', p.cliente_telefone,
      'cliente_contato', p.cliente_contato,
      'entregue_em', p.entregue_em,
      'data_entrega_real', p.data_entrega_real,
      'ultima_movimentacao', p.ultima_movimentacao))
    from public.pedidos p
    where p.empresa_id = p_empresa and p.status = 'ENTREGUE' and p.ultima_movimentacao >= p_desde
  ), '[]'::jsonb);
end $$;

create or replace function public.cs_posvenda_clientes(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.meu_setor() not in ('cs', 'gestor') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'razao_social', c.razao_social, 'nome_fantasia', c.nome_fantasia, 'cnpj', c.cnpj,
      'email', c.email, 'telefone', c.telefone, 'contato', c.contato,
      'cidade', c.cidade, 'estado', c.estado, 'omie_cliente_id', c.omie_cliente_id))
    from public.clientes c
    where c.empresa_id = p_empresa
  ), '[]'::jsonb);
end $$;

grant execute on function public.cs_posvenda_pedidos(uuid, timestamptz) to authenticated;
grant execute on function public.cs_posvenda_clientes(uuid) to authenticated;
