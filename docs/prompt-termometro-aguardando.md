# Termometro soma o pedido fechado que ainda nao virou nota

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Autorizado a editar `src/app/api/tv/placar/route.ts` e `src/app/tv/page.tsx`.

## Por que

Hoje o termometro mede so nota fiscal emitida. Mas emitir a nota nao depende
do comercial: a equipe fecha a venda e a nota sai depois. Medir so a nota
esconde metade do trabalho da semana.

Passa a medir **venda fechada**, separando o que ja virou nota do que ainda
nao virou. O mesmo que a tela de Produtividade do CRM ja faz com o componente
`BarraProgresso`.

## A conta

```
verde    faturado    = fn_tt_faturamento_nf_grupo(inicio, fim)   nota emitida na semana
laranja  aguardando  = fn_tt_aguardando_periodo(inicio, fim)     pedido fechado na semana, sem nota
total                = verde + laranja, e e ele que vai contra a meta
```

A funcao `fn_tt_aguardando_periodo(p_inicio date, p_fim date)` ja existe e
devolve `(pedidos bigint, valor numeric)`.

**O recorte e a semana, nao a fila inteira.** A fila atual tem pedido de
semanas anteriores; somar a fila no termometro faria o mesmo pedido velho
inflar a barra toda semana ate alguem faturar. Com o recorte da semana, cada
pedido conta uma vez: ou ja e nota, ou esta esperando.

## Ajuste 1 — rota

No bloco `faturamento` da `equipe`, acrescentar:

```ts
faturado: number,          // so nota fiscal (o que hoje se chama realizado)
aguardando: number,        // valor dos pedidos sem nota da semana
aguardando_pedidos: number // contagem
```

E **`realizado` passa a ser `faturado + aguardando`**. Tudo que deriva dele —
`percentual`, `percentual_ritmo`, a comparacao com `esperado_agora` e a
decisao de meta batida — passa a usar o total. Nao duplique logica: so mude o
que alimenta `realizado`.

Erro na chamada de `fn_tt_aguardando_periodo` **nao pode derrubar a rota**:
siga o padrao de `urgentesPromessa`, caia para zero e siga. Com zero, o
termometro volta a ser so nota fiscal, que e o comportamento de hoje.

## Ajuste 2 — tela

O termometro vertical passa a ter **dois segmentos empilhados**:

- **Embaixo, verde** (`--bateu`, #22C55E): a altura do `faturado`
- **Acima dele, laranja** (`--marca`, #F05A28): a altura do `aguardando`
- A altura total e `(faturado + aguardando) / meta`, limitada a 100%
- Se o verde sozinho ja passa de 100%, o laranja nao aparece (nao ha espaco)

Ao lado do termometro, os dois valores, um sobre o outro, cada um com um
quadradinho da sua cor:

```
■ Faturado              R$ 18.211
■ Aguardando nota       R$ 21.999 · 7 pedidos
```

Regras:

- Valores sem centavos, para ler de longe.
- O numero grande do termometro passa a ser o **total**. O percentual tambem.
- Laranja **nao e alerta**. E venda fechada, boa noticia. Nada de vermelho,
  nada de icone de aviso, nada de texto sugerindo atraso.
- Se `aguardando` for zero, o termometro fica igual ao de hoje, so verde, e a
  linha "Aguardando nota" some.
- O bloco "AGUARDANDO FATURAMENTO" que fica abaixo do termometro mostra a
  **fila inteira** (sem filtro de data) e continua como esta. Sao numeros
  diferentes de proposito: um e a semana, o outro e a fila. Nao unifique.

## Como testar

1. `npm run dev`, abrir `localhost:3000/tv?token=<TV_TOKEN>`
2. O termometro mostra verde embaixo e laranja em cima
3. O total bate com:
   `select fn_tt_faturamento_nf_grupo('2026-12-14','2026-12-18') + (select valor from fn_tt_aguardando_periodo('2026-12-14','2026-12-18'));`
4. Se o total passar de 40.000, o selo de meta batida aparece
