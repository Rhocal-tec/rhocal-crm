-- Custo de cada item vendido, no momento da venda (nCMCUnitario/nCMCTotal da NF-e no Omie).
alter table public.vendas_notas_itens add column if not exists custo_unitario numeric(14,4) not null default 0;
alter table public.vendas_notas_itens add column if not exists custo_total numeric(14,2) not null default 0;
notify pgrst, 'reload schema';
