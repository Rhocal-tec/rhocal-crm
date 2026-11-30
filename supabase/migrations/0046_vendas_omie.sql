-- Relatório de Vendas — etapa 1: cópia das notas fiscais do Omie.
--
-- vendas_notas        1 linha por NF-e (saída = venda; entrada = compra/devolução),
--                     com o JSON bruto do Omie guardado para reprocessar sem
--                     consultar o Omie de novo.
-- vendas_notas_itens  1 linha por item da nota, com os campos da nota repetidos
--                     (data, parte, flags) para o relatório consultar rápido.
-- produtos_custo      custo médio (CMC) atual de cada produto no estoque do Omie.
-- vendas_sync         quando cada empresa/mês foi importado pela última vez.
--
-- Só o gestor lê e escreve (a tela de Vendas é só dele). Nada é apagado:
-- reimportar atualiza as mesmas linhas.
--
-- Rodar no SQL Editor do Supabase, em partes (1 a 5), na ordem.

-- ===== Parte 1: notas =====
create table if not exists public.vendas_notas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id),
  chave text not null,
  tipo text not null,
  numero text,
  serie text,
  data_emissao date,
  finalidade text,
  cancelada boolean not null default false,
  devolucao boolean not null default false,
  intercompany boolean not null default false,
  considerar boolean not null default false,
  parte_omie_id bigint,
  parte_cnpj text,
  parte_nome text,
  pedido_omie_id bigint,
  valor_total numeric(14,2) not null default 0,
  valor_produtos numeric(14,2) not null default 0,
  bruto jsonb,
  importado_em timestamptz not null default now(),
  unique (empresa_id, chave)
);
create index if not exists vendas_notas_data_idx on public.vendas_notas (empresa_id, data_emissao);

-- ===== Parte 2: itens das notas =====
create table if not exists public.vendas_notas_itens (
  id uuid primary key default gen_random_uuid(),
  nota_id uuid not null references public.vendas_notas(id),
  empresa_id uuid not null references public.empresas(id),
  seq integer not null,
  tipo text not null,
  data_emissao date,
  considerar boolean not null default false,
  parte_omie_id bigint,
  parte_cnpj text,
  parte_nome text,
  produto_omie_id bigint,
  produto_codigo text,
  descricao text,
  unidade text,
  ncm text,
  cfop text,
  quantidade numeric(14,4) not null default 0,
  valor_unitario numeric(14,4) not null default 0,
  valor_total numeric(14,2) not null default 0,
  desconto numeric(14,2) not null default 0,
  importado_em timestamptz not null default now(),
  unique (nota_id, seq)
);
create index if not exists vendas_itens_data_idx on public.vendas_notas_itens (empresa_id, data_emissao);
create index if not exists vendas_itens_produto_idx on public.vendas_notas_itens (produto_omie_id);

-- ===== Parte 3: custo médio e controle de importação =====
create table if not exists public.produtos_custo (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id),
  produto_omie_id bigint not null,
  produto_codigo text,
  descricao text,
  custo_medio numeric(14,4) not null default 0,
  preco_cadastro numeric(14,4) not null default 0,
  saldo numeric(14,4) not null default 0,
  atualizado_em timestamptz not null default now(),
  unique (empresa_id, produto_omie_id)
);

create table if not exists public.vendas_sync (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id),
  referencia text not null,
  notas integer not null default 0,
  itens integer not null default 0,
  erro text,
  sincronizado_em timestamptz not null default now(),
  unique (empresa_id, referencia)
);

-- ===== Parte 4: segurança (só gestor) =====
alter table public.vendas_notas enable row level security;
alter table public.vendas_notas_itens enable row level security;
alter table public.produtos_custo enable row level security;
alter table public.vendas_sync enable row level security;

do $$
declare t text;
begin
  foreach t in array array['vendas_notas','vendas_notas_itens','produtos_custo','vendas_sync'] loop
    execute format('drop policy if exists "%1$s gestor leitura" on public.%1$s', t);
    execute format('create policy "%1$s gestor leitura" on public.%1$s for select to authenticated using (public.meu_setor() = ''gestor'')', t);
    execute format('drop policy if exists "%1$s gestor insert" on public.%1$s', t);
    execute format('create policy "%1$s gestor insert" on public.%1$s for insert to authenticated with check (public.meu_setor() = ''gestor'')', t);
    execute format('drop policy if exists "%1$s gestor update" on public.%1$s', t);
    execute format('create policy "%1$s gestor update" on public.%1$s for update to authenticated using (public.meu_setor() = ''gestor'') with check (public.meu_setor() = ''gestor'')', t);
  end loop;
end $$;

-- ===== Parte 5: recarregar =====
notify pgrst, 'reload schema';
