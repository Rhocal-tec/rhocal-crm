# Tirar o Destaque e parabenizar quem bateu a meta

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite `src/app/tv/page.tsx`.

## Motivo

A cena de Destaque elege uma pessoa por dia. Isso significa que todo dia as
outras tres aparecem como nao escolhidas, na parede, na frente de todo mundo.
O reconhecimento passa a ser individual: quem bateu a propria meta e
parabenizado na propria cena, sem ranking e sem comparacao.

## Ajuste 1 — remover o Destaque por completo

Remover, sem deixar codigo morto:

- o membro `{ tipo: 'destaque' }` do tipo `CenaTv` (linha ~98)
- `interface Destaque` e a funcao `destaqueDe` (secao `---------- destaque ----------`, ~274-310)
- o componente `CenaDestaque` (~717-726)
- `const destaque = destaqueDe(pessoas)` (~890)
- a entrada da cena no array `cenas` (~899)
- o ramo que renderiza `CenaDestaque` (~1023)
- as classes CSS `tt-dest-*`, se nao forem usadas em outro lugar
- atualizar o comentario do topo do arquivo (linha ~9), que descreve a ordem
  das cenas e cita o Destaque

Manter o `Confete` (~1027) e o `bateuAtual` (~951): a comemoracao continua,
so deixa de existir o ranking.

## Ajuste 2 — a frase de parabens tem que ser verdade

Hoje `FRASES` e escolhido pelo nivel de **cor**, e a cor mede ritmo
(`percentualDaCor` usa `esperado_agora`). Resultado: as 9h da manha, quem
esta adiantado no ritmo ja le "Meta batida. Agora e lucro." com 30% da meta
feita.

Separe as duas coisas:

- A **cor** continua medindo ritmo. Nao mexer nisso.
- As frases do nivel `bateu` so podem aparecer quando `realizado >= meta`
  de verdade. Se o nivel da cor for `bateu` mas a meta ainda nao foi
  atingida, use as frases de `quase`.

## Ajuste 3 — parabens na cena da pessoa

Na cena da pessoa, quando ela tiver **pelo menos um indicador com
`realizado >= meta`**, mostrar uma faixa de parabens logo abaixo do nome.

Conteudo:

- Um indicador batido: `Parabéns, <primeiro nome>! Meta de <rótulo> batida.`
- Mais de um: `Parabéns, <primeiro nome>! <n> metas batidas hoje.`

Use so o primeiro nome. Estilo: verde `--bateu` (#22C55E), peso forte, mesma
animacao de entrada dos outros elementos da cena. Visivel de longe, mas sem
competir com os numeros.

Quando nenhum indicador foi batido, a faixa nao existe — **sem placeholder,
sem "ainda nao bateu", sem espaco vazio reservado**. Ausencia de parabens nao
pode virar uma mensagem.

Considerar apenas indicadores do **dia**. Indicador mensal (`conversao`,
`cotacoes_prazo`) nao conta para essa faixa: parabenizar todo dia pelo mesmo
numero do mes esvazia o elogio.

## Como testar

1. `npm run dev`, abrir `localhost:3000/tv?token=<TV_TOKEN>`
2. O ciclo nao tem mais a cena de Destaque
3. Na cena da Laís (que tem Contatos batidos hoje) aparece a faixa de parabens
4. Nas cenas de quem nao bateu nada, nenhuma faixa e nenhum espaco sobrando
5. Nenhuma pessoa com meta nao batida mostra frase do nivel `bateu`
