-- Vendedor de cada venda (do pedido de venda no Omie: informacoes_adicionais.codVend).
alter table public.vendas_notas add column if not exists vendedor_omie_id bigint;
alter table public.vendas_notas add column if not exists vendedor_nome text;
notify pgrst, 'reload schema';
