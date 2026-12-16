# Faturamento da TV: o que ja foi feito e o que falta

Atualizado em 16/12/2026.

## O problema (resolvido em parte)

As metas de faturamento (40k na semana 14-18/12, 60k/semana e 240k no mes em
janeiro) foram definidas pelo Rodrigo olhando a tela **Vendas** do CRM, que
soma **nota fiscal de saida emitida no Omie**.

A TV media outra coisa: pedidos que chegaram em `PEDIDO_EFETUADO` ou
`ENTREGUE`, valorizados por `preco_venda x quantidade` em `pedido_itens`.
Na semana 14-18/12 isso dava **12.360,42** contra **18.211,01** na tela do
gestor — 32% a menos.

## FEITO em 16/12 (commit c432d7d)

- Criada `fn_tt_faturamento_nf(p_empresa_id, p_inicio, p_fim)`: soma
  `vendas_notas.valor_total` onde `considerar = true`. O flag `considerar`
  ja significa "saida, nao cancelada, nao devolucao, nao intercompany"
  (ver `ImportacaoOmie.tsx:184`). Validada: reproduz 18.211,01 exato.
- `src/app/api/tv/placar/route.ts` passou a chamar essa funcao no lugar de
  `fn_tt_faturamento_periodo`. A antiga continua no banco, sem uso, como
  rede de seguranca.
- O rotulo "Faturamento da semana" (`page.tsx:582`) ficou como estava,
  porque agora e verdade.

## FALTA 1 — sincronizacao automatica (o mais importante)

**Enquanto isso nao for feito, o termometro so muda quando um gestor entra
em Vendas e importa do Omie.** Se ninguem importar, a equipe olha a TV e
acha que vendeu menos do que vendeu.

`/api/vendas/sincronizar` exige sessao de gestor (checa `profiles.setor`).
Cron da Vercel nao tem sessao.

Caminho: aceitar tambem um header com segredo (`CRON_SECRET` em env var);
quando ele bate, usar o client service-role e pular a checagem de usuario.
Manter a checagem de gestor para chamadas com sessao.

Depois, no `vercel.json`:

```json
{ "path": "/api/vendas/sincronizar?referencia=<mes-atual>", "schedule": "0 * * * *" }
```

Atencao: a rota importa **uma empresa por chamada** e tem
`maxDuration = 60`. Conferir se uma chamada horaria da conta do mes inteiro
ou se precisa importar so os ultimos dias. O `referencia` e no formato
`AAAA-MM`, entao o cron precisa montar o mes atual sozinho.

## FALTA 2 — mostrar de quando e o dado

Com dado importado, a TV precisa dizer ate quando ele vale. Pegar o
`atualizado_em` mais recente de `vendas_sync` e mostrar pequeno embaixo do
termometro: "Omie ate 06/01 14:00". Se a sincronizacao falhar, aparece na
tela em vez de a equipe achar que vendeu menos.

Isso continua util mesmo depois do cron: e como se descobre que o cron
parou.

## Rotina manual ate o cron existir

Importar do Omie **pelo menos uma vez por dia**, e sempre antes de um
fechamento (ultimo dia util da semana ou do mes).

## Para conversar com o Rodrigo

Ele cobra por nota fiscal, e a TV agora mostra nota fiscal — os dois numeros
batem. Vale avisar que o numero da TV so e tao recente quanto a ultima
importacao do Omie, ate o cron ficar pronto.
