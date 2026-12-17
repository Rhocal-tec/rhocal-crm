# Bloco de pedidos na cena da equipe

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Autorizado a editar `src/app/api/tv/placar/route.ts` e `src/app/tv/page.tsx`.

## Contexto

A funcao `fn_tt_pedidos_omie(p_inicio date, p_fim date)` ja existe no banco e
devolve uma linha com quatro colunas:

```
efetuados bigint, efetuado_valor numeric, nao_faturados bigint, nao_faturado_valor numeric
```

- **efetuados / efetuado_valor**: documentos que viraram Pedido de Venda
  dentro do periodo pedido.
- **nao_faturados / nao_faturado_valor**: fila atual — Pedido de Venda sem
  nota fiscal, **sem filtro de data**. E estado de agora, nao fluxo do
  periodo. Hoje: 9 pedidos, R$ 24.093,21, validado contra a tela do Omie.

Os dados vem da tabela `vendas_pedidos`, alimentada pelo cron de hora em hora.

## Ajuste 1 — rota

Em `src/app/api/tv/placar/route.ts`, chamar a funcao com **o dia de hoje nas
duas pontas** (`p_inicio = p_fim = data de hoje em America/Sao_Paulo`, que a
rota ja calcula na variavel `data`).

Devolver dentro do bloco `equipe`:

```ts
pedidos: {
  efetuados: number,
  efetuado_valor: number,
  nao_faturados: number,
  nao_faturado_valor: number,
} | null
```

Erro nessa chamada **nao pode derrubar a rota**: siga o padrao de
`urgentesPromessa`, caia para null e siga. Com null, a tela nao mostra o
bloco.

## Ajuste 2 — tela

Em `src/app/tv/page.tsx`, na cena da equipe, **abaixo do termometro e acima da
linha "Omie ate"**, dois blocos lado a lado:

```
PEDIDOS HOJE                 AGUARDANDO FATURAMENTO
3 · R$ 8.420                 9 · R$ 24.093
```

Regras:

- Contagem e valor na mesma linha, valor sem centavos (R$ 24.093) para ler de
  longe. Rotulo pequeno em cinza acima.
- **Sem barra, sem percentual, sem meta.** E informacao de operacao, nao
  placar. Ninguem esta devendo nada.
- Numeros em branco. **Nunca vermelho** — regra do painel inteiro. "Aguardando
  faturamento" tambem fica branco: e dinheiro esperando, nao erro de ninguem.
- Menor que o termometro, que continua sendo o numero principal da cena.
- Se `pedidos` vier null, os dois blocos somem. Sem placeholder.
- Se `efetuados` for 0, mostrar `0` normalmente — e uma informacao verdadeira
  as 9h da manha, nao um erro.

## Como testar

1. `npm run dev`, abrir `localhost:3000/tv?token=<TV_TOKEN>`
2. Na cena da equipe os dois blocos aparecem abaixo do termometro
3. "Aguardando faturamento" tem que mostrar os mesmos numeros de
   `select * from fn_tt_pedidos_omie(current_date, current_date);`
4. A linha "Omie ate" continua embaixo de tudo
