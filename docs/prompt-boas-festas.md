# Ajuste do recesso 2026 — TalentTrack

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Voce esta autorizado a editar `src/app/api/tv/placar/route.ts` e `src/app/tv/page.tsx`.

## Contexto

A RHOCAL trabalha ate sexta **18/12/2026** e so volta em **04/01/2027**.

Hoje `route.ts:407` liga o fechamento do mes no ultimo dia util do calendario,
que seria 31/12 — com a empresa fechada. O fechamento precisa cair no dia 18,
que e o ultimo dia com a equipe na sala.

## Ajuste 1 — antecipar o fechamento do mes (route.ts)

Crie duas constantes no topo do arquivo:

```ts
// Recesso 2026: a empresa fecha em 18/12 e volta em 04/01/2027.
// Vazio = sem override. So vale para o mes da propria data.
const ULTIMO_DIA_UTIL_DO_MES = '2026-12-18'
const BOAS_FESTAS_EM = '2026-12-18'
```

Dentro do handler, onde hoje estao as linhas 406-407:

```ts
const mesAtual = `${ano}-${String(mes).padStart(2, '0')}`
const overrideEsteMes = ULTIMO_DIA_UTIL_DO_MES.startsWith(mesAtual)

// Com override, o mes "termina" na data configurada: tanto a flag de
// fechamento quanto a contagem de dias uteis param nela. Sem override,
// a regra normal do calendario continua valendo, mes a mes.
const diasUteisMes = overrideEsteMes
  ? contarDiasUteis(ano, mes, Number(ULTIMO_DIA_UTIL_DO_MES.slice(8, 10)))
  : contarDiasUteis(ano, mes)

const fechamentoMes = overrideEsteMes
  ? data === ULTIMO_DIA_UTIL_DO_MES
  : diaUtil && contarDiasUteis(ano, mes, diaHoje) === diasUteisMes
```

Pontos de atencao:

- `diasUteisMes` TEM que encolher junto. Se ficar nos 23 dias uteis do
  calendario, o fechamento do dia 18 compara o resultado contra uma meta de
  um mes inteiro, sendo que 5 desses dias nunca vao existir — o painel
  mostraria uns 70% por aritmetica, na tela de despedida. Com a contagem ate
  o dia 18 sao **14 dias uteis**, e o percentual fica justo.
- O rotulo `dias_uteis_mes` no JSON passa a ser 14, e a pagina ja escreve
  "dezembro · meta diaria × 14 dias uteis". Correto, nao mexa.
- `fechamentoSemana` fica como esta. Dia 18 e sexta, entao a cena da semana
  liga sozinha. Como `page.tsx:802-803` ja monta semana antes de mes, no dia
  18 aparecem as duas, com o mes por ultimo. E o comportamento desejado.
- Nao remova a logica do calendario. Em janeiro a constante continua apontando
  para dezembro, `overrideEsteMes` da false e tudo volta ao normal sozinho.

## Ajuste 2 — cena de boas festas

### Na rota

Acrescente ao JSON de resposta, junto do bloco `fechamento`:

```ts
boas_festas: BOAS_FESTAS_EM !== '' && data === BOAS_FESTAS_EM,
```

### Na pagina

Leia a flag nova na interface do placar e acrescente a cena ao fim do array
`cenas` (page.tsx:799-806), **depois** de Destaque:

```ts
...(placar?.boas_festas ? [{ tipo: 'boasfestas' } as CenaTv] : []),
```

Crie o componente da cena com a mesma identidade visual da abertura: mascote
a esquerda (`/mascote.png`), logo da RHOCAL, laranja da marca `#F05A28`,
fundo escuro, mesma animacao de entrada das outras cenas.

Conteudo, nesta ordem:

1. Titulo grande: **BOAS FESTAS!**
2. Destaque: Obrigado por cada remada em 2026.
3. Linha: Que 2027 venha com saude, uniao e muitas vitorias.
4. Linha menor: Nos vemos dia 04/01.
5. Versiculo em italico: "O Senhor te abencoe e te guarde." — Numeros 6:24

Use os acentos corretos no texto exibido.

Duracao: 40 s, **se** a rotacao suportar duracao por cena sem refatorar o
timer. Se o intervalo for fixo em 25 s, mantenha 25 s e nao mexa no timer —
faltam 3 dias para o recesso e estabilidade vale mais que 15 segundos.

Nos demais dias do ano a cena nao entra na rotacao.

## Limpeza opcional

O comentario em `page.tsx:812` ainda diz "os 10 s passaram". A abertura agora
e de 60 s. Atualize o comentario.

## Como testar

1. `npm run dev`
2. Abra `localhost:3000/tv?token=<TV_TOKEN>`
3. Para ver a cena sem esperar sexta, troque as duas constantes para a data de
   hoje. **Volte para `2026-12-18` antes de terminar.**
