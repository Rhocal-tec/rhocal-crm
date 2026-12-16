# Sincronizacao automatica do Omie + "Omie ate" na TV

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Autorizado a editar:
- `src/app/api/vendas/sincronizar/route.ts`
- `src/app/api/tv/placar/route.ts`
- `src/app/tv/page.tsx`
- `vercel.json`

## Contexto

O termometro da TV agora mede nota fiscal (`fn_tt_faturamento_nf` sobre
`vendas_notas`). Mas `vendas_notas` so e preenchida quando um gestor entra na
tela Vendas e importa do Omie. Se ninguem importar, a TV mostra menos do que a
equipe vendeu.

Hoje `/api/vendas/sincronizar` e `POST`, exige sessao de gestor
(`profiles.setor === 'gestor'`) e recebe `{ empresaSlug, referencia }` no corpo.
Cron da Vercel faz `GET` e nao manda corpo. Dai os dois ajustes abaixo.

## Ajuste 1 — handler GET para o cron

### 1a. Extrair a logica

A funcao `POST` hoje faz: autentica, le `empresaSlug`/`referencia` do corpo,
e entao executa a importacao. Extraia **tudo que vem depois da checagem de
gestor** para uma funcao nova no mesmo arquivo:

```ts
async function sincronizar(
  supabase: SupabaseClient,
  slug: string,
  referencia: string
): Promise<Response>
```

O `POST` passa a ser: autentica, le o corpo, chama `sincronizar(...)`.
**O comportamento do POST nao pode mudar em nada** — a tela Vendas continua
funcionando igual.

### 1b. Novo handler GET

```ts
export async function GET(request: Request) {
  const segredo = process.env.CRON_SECRET
  const cabecalho = request.headers.get('authorization')
  if (!segredo || cabecalho !== `Bearer ${segredo}`) {
    return NextResponse.json({ erro: 'Nao autorizado.' }, { status: 401 })
  }
  // ... ver abaixo
}
```

Regras:

- Se `CRON_SECRET` nao estiver definida, **recuse** (401). Nunca liberar por
  ausencia de configuracao.
- Comparar o header inteiro com `Bearer ${segredo}`. Nada de comparacao
  parcial ou `startsWith`.
- Ler `empresaSlug` da query string. Obrigatorio; sem ele, 400.
- Ler `referencia` da query string. **Se vier vazio, montar o mes atual no
  fuso America/Sao_Paulo** no formato `AAAA-MM`. Nao usar o fuso do servidor,
  que e UTC — vira o mes errado na virada.
- Usar o **client service-role**, nao o de sessao: o cron nao tem usuario.
  Seguir o padrao que `/api/tv/placar/route.ts` ja usa para criar esse client.
- Chamar a mesma funcao `sincronizar(...)` do POST.

### 1c. vercel.json

Acrescentar **duas** linhas de cron, uma por empresa:

```json
{ "path": "/api/vendas/sincronizar?empresaSlug=matseg", "schedule": "0 11-21 * * 1-5" },
{ "path": "/api/vendas/sincronizar?empresaSlug=rhocal", "schedule": "0 11-21 * * 1-5" }
```

As duas porque o termometro passa a somar o faturamento das duas empresas
(ver Ajuste 3). Se so uma for importada, a outra aparece como zero.

`11-21` UTC = 8h as 18h em Sao Paulo, segunda a sexta. Nenhuma nota e
emitida depois das 18h, entao nao precisa de execucao fora disso.

Manter os crons que ja existem, sem alterar.

## Ajuste 2 — "Omie ate" na TV

### 2a. Na rota do placar

`src/app/api/tv/placar/route.ts`: buscar em `vendas_sync` as linhas **das duas
empresas** para a referencia do mes atual (`AAAA-MM`, fuso America/Sao_Paulo) e
devolver no JSON, junto do bloco `equipe`:

```ts
omie: {
  ate: string | null,   // sincronizado_em em ISO, ou null se nao houver linha
  erro: string | null,  // a coluna erro da ultima sincronizacao
}
```

**Use o `sincronizado_em` MAIS ANTIGO entre as duas empresas.** O numero na
tela so e tao recente quanto a empresa que sincronizou ha mais tempo; mostrar
o mais novo esconderia uma importacao parada. Se qualquer uma das duas tiver
`erro` nao nulo, mostrar o estado de falha.

Erro nessa consulta **nao pode derrubar a rota**: seguir o padrao de
`urgentesPromessa`, cair para null e seguir.

### 2b. Na tela

`src/app/tv/page.tsx`, logo abaixo do termometro (perto da linha 582, onde
esta "Faturamento da semana"), mostrar em texto pequeno e cinza:

- `Omie até 16/12 10:08` — formatando `omie.ate` em America/Sao_Paulo
- Se `omie.ate` for null: `Omie: sem importação`
- Se `omie.erro` nao for null: `Omie: falha na importação` em amarelo
  (`--quase`, #A3E635). **Nunca vermelho** — regra do painel inteiro.
- Se o dado tiver mais de 3 horas, mostrar tambem em amarelo. Dado velho e o
  mesmo problema de dado faltando: a equipe parece estar vendendo menos.

Texto discreto: isso e nota de rodape, nao pode competir com o numero.

## Como testar

1. `npm run dev`
2. O POST continua funcionando: abrir a tela Vendas e importar normalmente.
3. O GET recusa sem segredo:
   `curl -i "http://localhost:3000/api/vendas/sincronizar?empresaSlug=matseg"`
   tem que dar **401**.
4. O GET aceita com segredo (pondo `CRON_SECRET` no `.env.local`):
   `curl -i -H "Authorization: Bearer <SEGREDO>" "http://localhost:3000/api/vendas/sincronizar?empresaSlug=matseg"`
5. `localhost:3000/tv?token=<TV_TOKEN>`: o "Omie ate" aparece embaixo do
   termometro com a data da ultima importacao.

## Ajuste 3 — termometro soma as duas empresas

O faturamento da TV passa a ser o do grupo (MATSEG + RHOCAL), igual a tela
Vendas do CRM com "Todas as empresas", que e onde o gestor definiu as metas.

Em `src/app/api/tv/placar/route.ts`, por volta da linha 499, trocar a chamada:

```ts
const fat = await supabase.rpc("fn_tt_faturamento_nf_grupo", {
  p_inicio: semana.inicioISO,
  p_fim: semana.fimISO,
});
```

Era `fn_tt_faturamento_nf` com tres parametros. A funcao nova nao recebe
`p_empresa_id` — **remova esse parametro da chamada**, senao o Postgres nao
acha a funcao.

O resto do bloco (meta, `esperado_agora`, `percentual_ritmo`, `periodo_label`)
continua igual. `TV_EMPRESA_ID` continua valendo para todo o resto do painel:
muda so o faturamento.
