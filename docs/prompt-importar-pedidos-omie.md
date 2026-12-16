# Importar Pedidos de Venda do Omie

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Autorizado a editar `src/app/api/vendas/sincronizar/route.ts` e `vercel.json`.

## Contexto

A Ana converte o orcamento em Pedido de Venda **dentro do Omie**, nao pelo
botao do CRM (`omie_convertido_pedido` esta marcado em 2 pedidos na historia
inteira, zero em dezembro). O CRM nao tem registro disso, entao o indicador
"pedidos" da TV mede card arrastado a mao, e nao existe como mostrar
"efetuados e nao faturados" na parede.

A tabela `vendas_pedidos` ja foi criada (migration 0057). Falta preenche-la.

**Importante:** o Omie trata Orcamento e Pedido de Venda como o mesmo
documento (`pedido_venda_produto`), diferenciados so por `cabecalho.etapa`, e
a etapa e um codigo **configuravel por conta**. Nao chute o significado de
nenhum codigo de etapa. Importe a etapa crua; o mapa se descobre depois,
consultando o dado.

## O ajuste

Em `src/app/api/vendas/sincronizar/route.ts`, acrescentar uma `referencia`
nova: **`pedidos`**.

Hoje a rota ja aceita `AAAA-MM`, `custos` e `produtos`. Siga exatamente o
mesmo padrao dessas: mesma estrutura, mesmo `registrar(...)` no final gravando
em `vendas_sync`, mesmo tratamento de erro.

### Como buscar

`produtos/pedido` / `ListarPedidos` **ja e chamado** na funcao perto da linha
67, so para descobrir o vendedor de cada nota. Reaproveite o padrao: a
paginacao, as credenciais e o backoff de limite de consumo do Omie ja estao
resolvidos ali.

Parametros: janela dos **ultimos 90 dias** por data de inclusao,
`registros_por_pagina: 100`, parando quando `pagina >= total_de_paginas`.
Limite de seguranca de 20 paginas.

### O que gravar

Upsert em `vendas_pedidos` com `onConflict: 'empresa_id,codigo_pedido'`:

```
empresa_id       a empresa do slug da chamada
codigo_pedido    cabecalho.codigo_pedido
numero_pedido    cabecalho.numero_pedido
etapa            cabecalho.etapa                      (texto, cru)
codigo_cliente   cabecalho.codigo_cliente
codigo_vendedor  informacoes_adicionais.codVend
data_previsao    cabecalho.data_previsao              (dd/mm/aaaa -> date)
data_inclusao    a data de inclusao que o Omie devolver
valor_total      o total do pedido
cabecalho        o documento inteiro MENOS o array `det`, como jsonb
importado_em     now()
```

Sobre `valor_total` e `data_inclusao`: **nao invente nomes de campo.** Procure
no documento devolvido (provavelmente em `total_pedido` e em
`informacoes_adicionais`) e use o que existir de fato. Se nao achar, grave
null — o `cabecalho` em jsonb guarda tudo e permite descobrir depois sem
reimportar. E por isso que essa coluna existe.

Use os helpers que o arquivo ja tem (`obj`, `num`, `lista`) e seja defensivo:
campo ausente vira null, nunca quebra a importacao.

`cliente_nome` pode ficar null nesta primeira versao.

### Resposta da rota

Devolva, alem do que ela ja devolve: quantos pedidos foram gravados e a
**contagem por etapa** (`{ "10": 42, "50": 6, ... }`). E com isso que vamos
descobrir qual codigo corresponde a "Separar Estoque" e quais ja estao
faturados.

### vercel.json

Acrescentar duas linhas, uma por empresa, meia hora depois das de notas para
nao bater no Omie ao mesmo tempo:

```json
{ "path": "/api/vendas/sincronizar?empresaSlug=matseg&referencia=pedidos", "schedule": "30 11-21 * * 1-5" },
{ "path": "/api/vendas/sincronizar?empresaSlug=rhocal&referencia=pedidos", "schedule": "30 11-21 * * 1-5" }
```

Confira que o handler GET passa o `referencia` da query string adiante — hoje
ele cai para o mes atual quando vem vazio, e isso precisa continuar valendo
para as linhas de cron que nao mandam `referencia`.

## O que NAO mudar

O caminho das notas fiscais (`referencia = AAAA-MM`) e o POST da tela Vendas
sao usados todo dia pelos gestores. Nao toque neles.

## Como testar

1. `npm run dev`
2. `curl -i -H "Authorization: Bearer <CRON_SECRET>" "http://localhost:3000/api/vendas/sincronizar?empresaSlug=rhocal&referencia=pedidos"`
3. A resposta traz a contagem por etapa
4. `select count(*) from vendas_pedidos;` no Supabase tem que ter linhas
