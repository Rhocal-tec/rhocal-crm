-- Fila do dia / módulo CS: precisa dos pedidos e clientes de todos os vendedores,
-- mesmo com o isolamento da Laís. Só CS e gestor recebem dados.
create or replace function public.cs_dados_pedidos(p_empresa uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.meu_setor() not in ('cs', 'gestor') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'numero', p.numero, 'cliente_nome', p.cliente_nome,
      'cliente_cnpj', p.cliente_cnpj, 'cliente_omie_id', p.cliente_omie_id,
      'cliente_telefone', p.cliente_telefone, 'cliente_contato', p.cliente_contato,
      'status', p.status, 'criado_em', p.criado_em, 'criado_por', p.criado_por,
      'valor_frete', p.valor_frete) order by p.id)
    from public.pedidos p
    where p.empresa_id = p_empresa
  ), '[]'::jsonb);
end $$;

create or replace function public.cs_dados_clientes()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.meu_setor() not in ('cs', 'gestor') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'razao_social', c.razao_social, 'nome_fantasia', c.nome_fantasia,
      'cnpj', c.cnpj, 'email', c.email, 'telefone', c.telefone, 'contato', c.contato,
      'cidade', c.cidade, 'estado', c.estado, 'cep', c.cep,
      'observacoes', c.observacoes, 'omie_cliente_id', c.omie_cliente_id) order by c.id)
    from public.clientes c
  ), '[]'::jsonb);
end $$;

grant execute on function public.cs_dados_pedidos(uuid) to authenticated;
grant execute on function public.cs_dados_clientes() to authenticated;
