-- Relatório de Vendas — custo real pela NF de entrada (Simples Nacional: IPI, ST,
-- frete, seguro e outras despesas entram no custo; desconto sai).
alter table public.vendas_notas_itens add column if not exists valor_ipi numeric(14,2) not null default 0;
alter table public.vendas_notas_itens add column if not exists valor_st numeric(14,2) not null default 0;
alter table public.vendas_notas_itens add column if not exists valor_frete numeric(14,2) not null default 0;
alter table public.vendas_notas_itens add column if not exists valor_seguro numeric(14,2) not null default 0;
alter table public.vendas_notas_itens add column if not exists valor_outras numeric(14,2) not null default 0;
alter table public.vendas_notas_itens add column if not exists custo_entrada_unitario numeric(14,4) not null default 0;
