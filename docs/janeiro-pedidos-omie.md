# Janeiro: importar Pedidos de Venda do Omie

Escrito em 16/12/2026. Resolve DUAS coisas que o Leo pediu no mesmo dia.

## O que foi descoberto

A Ana cria o orcamento no CRM, que envia pro Omie. Mas a **conversao em Pedido
de Venda ela faz dentro do Omie**, nao pelo botao do CRM.

Prova:

```
pedidos com omie_convertido_pedido = true ... 2   (em toda a historia)
em dezembro ............................... 0
Pedidos de Venda esperando faturamento no Omie ... 6 (numeros 430 a 440, R$ 16.588,75)
```

O botao do CRM (`ConverterPedidoVendaSection.tsx` -> `/api/omie/orcamento`,
acao `converter_pedido_venda`) grava `omie_convertido_pedido = true`
(`route.ts:735`) e **nao muda o status**. Como quase ninguem usa esse botao, o
CRM nao tem registro nenhum da conversao.

### Consequencia 1 — o indicador da Ana esta errado

A TV conta `pedidos` pela passagem por `PEDIDO_EFETUADO`, que no CRM e um card
arrastado a mao, depois, por quem estiver por perto. Em dezembro deu 14 contra
meta de 120: a TV mostra a Ana em 12% por trabalho que ela fez e o CRM nao viu.

### Consequencia 2 — falta o bloco de pedidos na parede

O Leo quer na TV os **pedidos efetuados e nao faturados**, que e a tela do Omie
"Pedido de Venda (Separar Estoque)". Esse dado nao existe no CRM.

## A solucao: uma importacao serve para as duas

### 1. Tabela nova

`vendas_pedidos` (ou nome equivalente), com no minimo:

```
empresa_id, codigo_pedido (do Omie), numero_pedido, cliente_nome,
valor_total, etapa, situacao, codigo_vendedor, data_previsao,
faturado (bool ou numero da NF), criado_em_omie, sincronizado_em
```

Chave: `(empresa_id, codigo_pedido)`.

### 2. Importacao

`produtos/pedido` / `ListarPedidos` **ja e chamado** em
`src/app/api/vendas/sincronizar/route.ts:67` — hoje so para descobrir o
vendedor de cada nota. A paginacao, as credenciais e o tratamento de limite de
consumo do Omie ja estao prontos ali.

Acrescentar uma `referencia` nova (ex: `pedidos`) que percorre a mesma chamada
e grava as linhas na tabela. Depois, uma linha de cron por empresa, no mesmo
horario das outras (`0 11-21 * * 1-5`).

Conferir nos campos devolvidos quais marcam "faturado" e qual e a etapa
("Separar Estoque" na tela). O `cabecalho.codigo_pedido` e
`informacoes_adicionais.codVend` ja sao lidos hoje e servem de referencia.

### 3. Indicador da Ana

Trocar a fonte de `pedidos` em `fn_tt_placar_dia`: em vez da passagem por
`PEDIDO_EFETUADO` no kanban, contar **Pedido de Venda criado no Omie**, pelo
vendedor (`codVend`), na data de criacao.

Precisa do de-para entre `codVend` do Omie e `profiles.id` do CRM. A coluna
`profiles.mobcall_user_id` existe para o Mobcall; algo equivalente vai ser
preciso aqui (ou usar `geral/vendedores`, que a rota ja sabe listar).

**Revisar a meta depois disso.** Hoje a Ana tem 10 pedidos/dia e marca 14 no
mes. Com a fonte certa o numero muda, e a meta precisa ser recalibrada em cima
do novo numero — nao em cima do antigo.

### 4. Bloco na TV

Com a tabela pronta, uma funcao simples devolve contagem e valor dos pedidos
sem nota, e a cena da equipe ganha:

```
PEDIDOS EFETUADOS          AGUARDANDO FATURAMENTO
R$ xx.xxx · N pedidos      R$ 16.588 · 6 pedidos
```

Regras visuais do painel: sem barra, sem percentual, nunca vermelho. E
informacao de operacao, nao cobranca.

O arquivo `docs/prompt-pedidos-na-tv.md` tem o desenho dessa cena, mas foi
escrito quando se achava que o dado vinha do CRM. **Aproveitar so a parte
visual; a fonte de dados daquele prompt esta errada.**

## O que NAO fazer

A funcao `fn_tt_pedidos_periodo` foi criada em 16/12 lendo status do CRM. Ela
devolve numeros que batem com a tela de Produtividade, mas que medem card
arrastado, nao pedido feito. **Nao usar na TV.** Esta no banco sem uso.
