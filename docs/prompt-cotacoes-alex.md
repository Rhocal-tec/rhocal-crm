# Cena do Alex: contador de cotacoes sem meta

NAO faca commit, NAO faca push, NAO faca deploy. Apenas edite os arquivos.
Autorizado a editar `src/app/api/tv/placar/route.ts` e `src/app/tv/page.tsx`.

## Contexto

O Alex **nao tem meta de quantidade de cotacoes**. A unica cobranca dele e o
prazo (`cotacoes_prazo`, 85% no mes). A meta de `cotacoes_feitas` ja foi
zerada no banco, entao o card com a barra some sozinho — o painel monta card
a partir da meta, e meta 0 esconde o card. Nao mexa nessa logica.

O que precisa entrar no lugar: um bloco de **numeros puros, sem barra e sem
percentual**, mostrando quantas cotacoes foram feitas e quantas estao na fila.

A funcao `fn_tt_cotacoes_pendentes(p_empresa_id uuid) returns bigint` ja existe
no banco. Ela conta `pedidos` com `status in ('PEDIDO','EM_COTACAO')` — o mesmo
criterio de `fn_tt_urgentes_pendentes`, sem o filtro `urgente = true`.

## Ajuste 1 — rota

Chame a funcao nova junto das outras RPCs. Siga o padrao ja usado por
`urgentesPromessa` (route.ts:423): erro nessa chamada **nao pode derrubar a
rota**, cai para null e segue.

```ts
const pendentesPromessa = Promise.resolve(
  supabase.rpc("fn_tt_cotacoes_pendentes", { p_empresa_id: empresaId })
).catch((e: unknown) => ({ data: null, error: e as { message?: string } }));
```

Acrescente ao JSON da pessoa que tem meta de `cotacoes_prazo` (hoje so o Alex)
um bloco novo, **independente de meta**:

```ts
cotacoes_painel: {
  feitas_dia: Number(feitasDaPessoa?.dia ?? 0),
  feitas_semana: feitasDaPessoa?.semana === undefined ? null : Number(feitasDaPessoa.semana),
  feitas_mes: Number(feitasDaPessoa?.mes ?? 0),
  pendentes: pendentes.error ? null : Number(pendentes.data ?? 0),
}
```

Para as demais pessoas, `cotacoes_painel: null`.

Identifique "a pessoa das cotacoes" por **ter meta de `cotacoes_prazo`**, nao
pelo nome. Se `feitas_semana` vier null (funcao antiga sem a coluna semana),
a pagina omite so esse numero.

## Ajuste 2 — pagina

Na cena da pessoa, quando `cotacoes_painel` nao for null, renderize o bloco
acima do card de `Cotações no prazo`:

- Rotulo pequeno: **Cotações feitas**
- Tres numeros grandes lado a lado, cada um com seu rotulo embaixo:
  `hoje` / `semana` / `mês`
  Omita `semana` se vier null.
- Abaixo, em destaque menor: **Na fila: N**

Regras visuais:

- **Sem barra, sem percentual, sem cor de meta.** Numeros em branco, rotulos
  em cinza. Este bloco nao e uma meta e nao pode parecer uma.
- Nao use vermelho em lugar nenhum (regra do painel inteiro).
- Se `pendentes` vier null, omita a linha "Na fila".

O card `Cotações no prazo` com a barra de 85% continua exatamente como esta —
essa e a meta de verdade dele.

A faixa de cotacoes urgentes (page.tsx:475) tambem continua como esta.

## Limpeza opcional

`page.tsx:475` identifica o Alex por `semAcento(pessoa.nome).startsWith('alexsandro')`.
Isso quebra se ele sair da empresa ou se outra pessoa assumir as cotacoes.
Troque pela mesma regra do ajuste 1: a pessoa que tem `cotacoes_painel`
(ou meta de `cotacoes_prazo`). Nome proprio no codigo e divida tecnica.

## Como testar

1. `npm run dev`
2. `localhost:3000/tv?token=<TV_TOKEN>`
3. Na cena do Alex: sem barra de "Cotações feitas", com os numeros puros,
   e o card de 85% no prazo intacto.
