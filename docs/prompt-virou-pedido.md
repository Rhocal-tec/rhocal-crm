# Gravar a virada em Pedido de Venda e o nome do vendedor

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite
`src/app/api/vendas/sincronizar/route.ts`.

## Contexto

O Omie usa o mesmo documento para Orcamento e Pedido de Venda, separados pela
etapa. Comprovado nos dados das duas empresas:

```
etapa 00                  = orcamento
etapa <> 00               = ja virou pedido de venda
infoCadastro.faturado     = S/N
infoCadastro.cancelado    = S/N
```

Validacao contra a tela do Omie da MATSEG ("Pedido de Venda (Separar
Estoque)"): etapas 20 e 50, nao faturados, nao cancelados = 6 pedidos,
R$ 16.588,75 — o rodape da tela, exato.

**A data em que o documento virou pedido o Omie nao devolve.** Ele da `dInc`
(nascimento do orcamento) e `dAlt` (ultima alteracao qualquer). Entao a virada
tem que ser observada pela propria importacao, que roda de hora em hora.

## O ajuste

A coluna `vendas_pedidos.virou_pedido_em timestamptz` ja existe.

No upsert da importacao de pedidos, a regra tem tres casos:

1. **Linha ja existe no banco com `virou_pedido_em` preenchido** -> nao
   sobrescrever nunca. A primeira observacao e a que vale.

2. **Linha ja existe com `virou_pedido_em` nulo e etapa `'00'`, e agora a
   etapa veio diferente de `'00'`** -> a virada aconteceu entre as duas
   importacoes. Gravar `virou_pedido_em = now()`.

3. **Linha nova (nunca vista) com etapa diferente de `'00'`** -> olhar o
   `dInc` do documento:
   - `dInc` e **hoje** (fuso America/Sao_Paulo) -> nasceu e virou pedido no
     mesmo dia, entre duas importacoes. Gravar `virou_pedido_em = now()`.
   - `dInc` e mais antigo -> virou pedido em algum momento do passado que nao
     da para saber. Deixar **null**.

Etapa `'00'` sempre deixa null.

**O caso 3 e o que impede o desastre.** Sem ele, a primeira importacao depois
desta mudanca carimbaria `now()` em todos os ~200 pedidos antigos que ja estao
em etapa diferente de `00`, e a TV mostraria "200 pedidos efetuados hoje".

O upsert e em lote: leia antes, para cada `codigo_pedido` daquela empresa, o
que ja esta no banco (`etapa` e `virou_pedido_em`), e so entao monte as linhas
em TypeScript. Nao resolva isso em SQL cru.

## Ajuste 2 — nome do vendedor

A coluna `vendas_pedidos.vendedor_nome text` ja existe.

O `uInc` do `infoCadastro` vem como `WEBSERVICE` em toda a MATSEG — os
documentos nascem pela API, entao esse campo nao identifica pessoa. Quem
identifica e `informacoes_adicionais.codVend`, ja gravado em
`codigo_vendedor`. Falta o nome.

A rota **ja tem** a funcao `nomesVendedores(cred)`, que chama
`geral/vendedores` / `ListarVendedores` e devolve um Map de codigo -> nome.
Ela e usada hoje na importacao de notas.

Na importacao de pedidos: chamar `nomesVendedores(cred)` **uma vez por
execucao** (nao por pedido) e gravar `vendedor_nome` em cada linha a partir do
`codigo_vendedor`. Codigo sem nome correspondente grava null, sem quebrar.

## O que isso NAO resolve

Os pedidos que ja estao em etapa diferente de `00` agora vao receber
`virou_pedido_em = now()` na primeira importacao depois dessa mudanca, mesmo
tendo virado pedido semanas atras. Isso e esperado e foi decidido: o indicador
comeca limpo a partir de amanha, em vez de carregar uma data aproximada.

Nao tente adivinhar a data da virada com `dAlt`.

## Como testar

1. `npm run dev`
2. `curl -i -H "Authorization: Bearer <CRON_SECRET>" "http://localhost:3000/api/vendas/sincronizar?empresaSlug=rhocal&referencia=pedidos"`
3. No Supabase:
   `select etapa, count(*) filter (where virou_pedido_em is not null) as com_data, count(*) from vendas_pedidos group by etapa order by etapa;`
   Etapa `00` tem que ficar com `com_data = 0`; as demais, com data.
4. Rodar o curl de novo e conferir que `virou_pedido_em` **nao mudou** (a
   primeira observacao e a que vale).
