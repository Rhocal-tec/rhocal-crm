# Janeiro: TV tem que medir nota fiscal, não pedido efetuado

## O problema

As metas de faturamento (40k/semana em dez, 60k/semana e 240k/mes em jan)
foram definidas pelo Rodrigo olhando a tela **Vendas** do CRM, que soma
**nota fiscal de saida emitida no Omie**.

A TV mede outra coisa: pedidos que chegaram em `PEDIDO_EFETUADO` ou
`ENTREGUE`, valorizados por `preco_venda x quantidade` em `pedido_itens`
(funcao `fn_tt_faturamento_periodo`).

Medicao real da semana 14-18/12/2026:

| fonte | valor |
|---|---|
| CRM, tela Vendas (nota fiscal) | 18.211,01 |
| TV, pedido efetuado | 12.360,42 |

A TV mede **32% abaixo** da meta que o gestor cobra. Sem corrigir, o
termometro passa o ano mostrando menos do que a equipe produziu.

## A fonte certa

Tabela `vendas_notas`, preenchida por `/api/vendas/sincronizar`.
Colunas: `empresa_id, data_emissao, tipo, considerar, cancelada,
devolucao, intercompany, valor_total`.

O flag `considerar` ja significa "saida, nao cancelada, nao devolucao, nao
intercompany" (ver `ImportacaoOmie.tsx:184`). Entao o filtro e so ele.

## O que falta fazer, em ordem

### 1. Tornar a sincronizacao automatica (o bloqueio de verdade)

`/api/vendas/sincronizar` hoje exige sessao de gestor (checa
`profiles.setor`). Cron da Vercel nao tem sessao.

Caminho: aceitar tambem um header com segredo (`CRON_SECRET` em env var);
quando ele bate, usar o client service-role e pular a checagem de usuario.
Manter a checagem de gestor para chamadas com sessao.

Depois, no `vercel.json`:

```json
{ "path": "/api/vendas/sincronizar?referencia=<mes-atual>", "schedule": "0 * * * *" }
```

Atencao: a rota importa **uma empresa por chamada** e tem
`maxDuration = 60`. Conferir se uma chamada horaria da conta do mes inteiro
ou se precisa importar so os ultimos dias.

### 2. Funcao nova no banco

```sql
create or replace function public.fn_tt_faturamento_nf(
  p_empresa_id uuid, p_inicio date, p_fim date
) returns numeric
language sql stable security definer
set search_path to 'public'
as $function$
  select coalesce(sum(n.valor_total), 0)::numeric
    from vendas_notas n
   where n.empresa_id = p_empresa_id
     and n.considerar = true
     and n.data_emissao >= p_inicio
     and n.data_emissao <= p_fim;
$function$;
```

Conferir antes de usar: o tipo de `data_emissao` (date ou timestamptz) e se
`considerar` sozinho reproduz os 18.211,01 da semana 14-18/12.

### 3. Trocar na rota da TV

`src/app/api/tv/placar/route.ts`, por volta da linha 499: trocar
`fn_tt_faturamento_periodo` por `fn_tt_faturamento_nf`. O resto do bloco
(meta, esperado_agora, percentual_ritmo) continua igual.

### 4. Mostrar a frescura do dado

Com dado importado, a TV precisa dizer ate quando ele vale. Pegar o
`atualizado_em` mais recente de `vendas_sync` e mostrar pequeno embaixo do
termometro: "Omie ate 06/01 14:00". Se a sincronizacao falhar, aparece na
tela em vez de a equipe achar que vendeu menos.

## Enquanto nao for feito

O rotulo do faturamento na TV foi trocado para **"Pedidos efetuados"**, para
nao contradizer a tela do Rodrigo. Ao fazer a troca acima, o rotulo volta a
ser "Faturamento".

## Para conversar com o Rodrigo

Ele cobra por nota fiscal. Vale confirmar com ele se a TV deve mostrar nota
fiscal (o numero dele, mas que so atualiza quando o Omie sincroniza) ou
pedido efetuado (imediato, mas numa escala diferente da meta). Se for pedido
efetuado, as metas e que precisam ser recalculadas para essa escala.
