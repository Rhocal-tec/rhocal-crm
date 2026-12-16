-- Pedidos de Venda do Omie.
--
-- Por que existe: a Ana converte o orçamento em Pedido de Venda DENTRO do Omie,
-- não pelo botão do CRM (usado 2 vezes na vida inteira). O CRM não tem registro
-- nenhum disso, então:
--   1) o indicador "pedidos" da TV conta card arrastado à mão, não trabalho dela;
--   2) não há como mostrar "efetuados e não faturados" na parede.
-- Esta tabela traz o dado da fonte certa.
--
-- O Omie trata Orçamento e Pedido de Venda como o MESMO documento
-- (pedido_venda_produto), diferenciados só por cabecalho.etapa — e a etapa é um
-- código configurável por conta. Por isso guardamos a etapa crua e o cabeçalho
-- inteiro em jsonb: o mapa de etapas se descobre consultando o dado, não
-- chutando número.

create table if not exists public.vendas_pedidos (
  empresa_id      uuid    not null references public.empresas(id),
  codigo_pedido   bigint  not null,          -- cabecalho.codigo_pedido
  numero_pedido   text,                      -- cabecalho.numero_pedido
  etapa           text,                      -- cabecalho.etapa (código do Omie)
  codigo_cliente  bigint,
  cliente_nome    text,
  codigo_vendedor bigint,                    -- informacoes_adicionais.codVend
  valor_total     numeric,
  data_previsao   date,
  data_inclusao   date,
  cabecalho       jsonb,                     -- bruto, para descobrir campos sem reimportar
  importado_em    timestamptz not null default now(),
  primary key (empresa_id, codigo_pedido)
);

create index if not exists vendas_pedidos_etapa_idx
  on public.vendas_pedidos (empresa_id, etapa);

create index if not exists vendas_pedidos_data_idx
  on public.vendas_pedidos (empresa_id, data_inclusao desc);

create index if not exists vendas_pedidos_vendedor_idx
  on public.vendas_pedidos (empresa_id, codigo_vendedor, data_inclusao desc);

-- Mesma política das outras tabelas de vendas (0046): leitura e escrita só
-- gestor. O cron e a TV usam service role, que passa por fora da RLS.
alter table public.vendas_pedidos enable row level security;

drop policy if exists "vendas_pedidos gestor leitura" on public.vendas_pedidos;
create policy "vendas_pedidos gestor leitura" on public.vendas_pedidos
  for select to authenticated using (public.meu_setor() = 'gestor');

drop policy if exists "vendas_pedidos gestor insert" on public.vendas_pedidos;
create policy "vendas_pedidos gestor insert" on public.vendas_pedidos
  for insert to authenticated with check (public.meu_setor() = 'gestor');

drop policy if exists "vendas_pedidos gestor update" on public.vendas_pedidos;
create policy "vendas_pedidos gestor update" on public.vendas_pedidos
  for update to authenticated using (public.meu_setor() = 'gestor')
  with check (public.meu_setor() = 'gestor');

notify pgrst, 'reload schema';
