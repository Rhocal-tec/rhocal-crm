# Pedidos efetuados e nao faturados na TV

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Autorizado a editar `src/app/api/tv/placar/route.ts` e `src/app/tv/page.tsx`.

## Contexto

O termometro mostra nota fiscal emitida (semana). Falta na parede o que
aconteceu com os pedidos: quantos foram efetuados e quanto esta aprovado pelo
cliente mas ainda nao virou compra.

A funcao `fn_tt_pedidos_periodo(p_inicio date, p_fim date)` ja existe no banco
e devolve uma linha com quatro colunas:

```
efetuados bigint, efetuado_valor numeric, nao_faturados bigint, nao_faturado_valor numeric
```

Valores conferidos em dezembro/2026: 21 pedidos / R$ 40.224,70 efetuados,
10 pedidos / R$ 29.199,54 nao faturados. Batem com a tela de Produtividade do
CRM, que usa as mesmas definicoes (`src/lib/produtividade/calculo.ts`):

- **efetuado** = passou por `PEDIDO_EFETUADO` ou `ENTREGUE` no periodo
- **nao faturado** = criado no periodo e com status atual `APROVADO_CLIENTE`

## Ajuste 1 — rota

Em `src/app/api/tv/placar/route.ts`, chamar a funcao com o **mes atual**
(primeiro e ultimo dia do mes em America/Sao_Paulo — o mesmo `ano`/`mes` que a
rota ja calcula) e devolver dentro do bloco `equipe`:

```ts
pedidos: {
  efetuados: number,
  efetuado_valor: number,
  nao_faturados: number,
  nao_faturado_valor: number,
} | null
```

Erro nessa chamada **nao pode derrubar a rota**: seguir o padrao de
`urgentesPromessa`, cair para null e seguir. Com null, a tela nao mostra o
bloco.

Atencao: o periodo e o **mes**, nao a semana do termometro. E proposital — e o
mesmo recorte da tela de Produtividade, para os dois numeros concordarem.

## Ajuste 2 — tela

Em `src/app/tv/page.tsx`, na cena da equipe, **abaixo do termometro e acima da
linha "Omie ate"**, dois blocos lado a lado:

```
PEDIDOS EFETUADOS NO MÊS          NÃO FATURADOS NO MÊS
R$ 40.224 · 21 pedidos            R$ 29.199 · 10 pedidos
```

Regras:

- Valor grande, contagem menor ao lado ou embaixo. Rotulo pequeno em cinza.
- **Sem barra, sem percentual, sem meta.** Isso e informacao de operacao, nao
  placar. Nao pode parecer que alguem esta devendo alguma coisa.
- Numeros em branco. **Nunca vermelho** — regra do painel inteiro. "Nao
  faturado" tambem fica branco: e dinheiro esperando, nao erro de ninguem.
- Moeda sem centavos (R$ 40.224), para ler de longe.
- Se `pedidos` vier null, os dois blocos nao aparecem — sem placeholder.
- Menor que o termometro. O numero principal da cena continua sendo o
  faturamento da semana.

## Como testar

1. `npm run dev`, abrir `localhost:3000/tv?token=<TV_TOKEN>`
2. Na cena da equipe, os dois blocos aparecem abaixo do termometro
3. Os valores batem com o que a tela de Produtividade mostra no mes
4. A linha "Omie ate" continua embaixo de tudo
