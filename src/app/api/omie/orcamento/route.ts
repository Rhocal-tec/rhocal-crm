import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { registrarErro } from '@/lib/omie/registrar-erro'
import {
  buscarComFallbackRhocal,
  chamarOmie,
  obterCredenciaisOmiePorEmpresaId,
  type CredenciaisOmie,
} from '@/lib/omie/chamar-omie'
import { atuaComoComercial } from '@/lib/permissoes/comercial'

// Nunca expor OMIE_APP_KEY_*/OMIE_APP_SECRET_* no client — só lidas aqui, server-side.
const OMIE_CLIENTES_URL = 'https://app.omie.com.br/api/v1/geral/clientes/'
const OMIE_PEDIDO_URL = 'https://app.omie.com.br/api/v1/produtos/pedido/'
const OMIE_CATEGORIAS_URL = 'https://app.omie.com.br/api/v1/geral/categorias/'
const OMIE_PARCELAS_URL = 'https://app.omie.com.br/api/v1/geral/parcelas/'
const OMIE_CONTA_CORRENTE_URL = 'https://app.omie.com.br/api/v1/geral/contacorrente/'

interface ClienteOmie {
  codigoClienteOmie: number
  razaoSocial: string
  nomeFantasia: string | null
  cnpjCpf: string | null
  inativo: boolean
}

function formatarDataOmie(data: Date): string {
  const dia = String(data.getDate()).padStart(2, '0')
  const mes = String(data.getMonth() + 1).padStart(2, '0')
  return `${dia}/${mes}/${data.getFullYear()}`
}

// Texto do campo "Observações do item" no Omie (obs_item, limitado a 500
// caracteres por segurança): a observação digitada no CRM e, quando houver,
// CA, tamanho, número e cor do item.
function observacaoDoItem(item: {
  observacao: string | null
  ca: string | null
  tamanho: string | null
  numero: string | null
  cor: string | null
}): string {
  const partes = [
    item.observacao?.trim(),
    item.ca?.trim() ? `CA ${item.ca.trim()}` : null,
    item.tamanho?.trim() ? `Tam. ${item.tamanho.trim()}` : null,
    item.numero?.trim() ? `Nº ${item.numero.trim()}` : null,
    item.cor?.trim() ? `Cor ${item.cor.trim()}` : null,
  ].filter((p): p is string => !!p)
  return partes.join(' | ').slice(0, 500)
}

// Procura no Omie uma condição de pagamento JÁ CADASTRADA equivalente aos
// prazos (ex: [30,60,90] -> "30/60/90 dias"; [0] -> "À vista"). Usar o código
// cadastrado é o que faz o Omie exibir a condição certa no orçamento (o
// parcelamento personalizado "999" pode cair como "à vista"). Devolve null
// se nada bater — aí o chamador usa o parcelamento personalizado.
async function buscarCodigoCondicao(
  credenciais: CredenciaisOmie,
  prazos: number[],
): Promise<string | null> {
  try {
    const r = await chamarOmie(
      OMIE_PARCELAS_URL,
      'ListarParcelas',
      { pagina: 1, registros_por_pagina: 200 },
      credenciais,
    )
    const lista = Array.isArray(r.cadastros) ? (r.cadastros as Record<string, unknown>[]) : []
    const alvo = prazos.join('/')
    const achada = lista.find((c) => {
      const desc = String(c.cDescricao ?? '').toLowerCase()
      const nums = (desc.match(/\d+/g) ?? []).join('/')
      if (prazos.length === 1 && prazos[0] === 0) return /vista/.test(desc)
      return nums === alvo && /dia/.test(desc) && Number(c.nParcelas ?? prazos.length) === prazos.length
    })
    if (!achada || achada.nCodigo === undefined || achada.nCodigo === null) return null
    return String(achada.nCodigo).padStart(3, '0')
  } catch {
    return null
  }
}

// Converte o "modo_faturamento" do pedido no CRM (ex: "21 dias", "30/60/90
// dias", "PIX", "Cartão") nos prazos em dias de cada parcela. Sem "dias" no
// texto (PIX/Cartão), vira uma parcela única à vista.
function prazosDoModoFaturamento(modo: string | null): number[] | null {
  if (!modo || !modo.trim()) return null
  if (/dias?/i.test(modo)) {
    const prazos = (modo.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0 && n <= 365)
    return prazos.length > 0 ? prazos : null
  }
  return [0]
}

// Monta a lista de parcelas (percentual, valor, vencimento) do orçamento a
// partir dos prazos; o centavo de arredondamento fica na última parcela.
function montarParcelasOrcamento(prazos: number[], total: number) {
  const base = Math.floor((100 / prazos.length) * 100) / 100
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  let acumulado = 0
  return prazos.map((dias, i) => {
    const ultima = i === prazos.length - 1
    const percentual = ultima ? Math.round((100 - base * (prazos.length - 1)) * 100) / 100 : base
    const valor = ultima
      ? Math.round((total - acumulado) * 100) / 100
      : Math.round(((total * percentual) / 100) * 100) / 100
    acumulado += valor
    const venc = new Date(hoje)
    venc.setDate(venc.getDate() + dias)
    return {
      numero_parcela: i + 1,
      percentual,
      valor,
      quantidade_dias: dias,
      data_vencimento: formatarDataOmie(venc),
    }
  })
}

// A resposta de ConsultarPedido devolve, dentro de cabecalho e de cada
// det.ide, campos calculados/de auditoria (numero_pedido, sequencial,
// codigo_item, etc.) que a própria documentação do Omie marca como
// "preenchimento automático - não informar" — só que, diferente de
// total_pedido/infoCadastro/exportacao (que ficam fora desses blocos e por
// isso é fácil não reenviar), esses ficam misturados com campos válidos
// dentro de cabecalho/ide. Reenviá-los faz o AlterarPedidoVenda rejeitar a
// chamada inteira (ex: "A tag [numero_pedido] não deve ser enviada na
// alteração!"). Allowlist explícita em vez de excluir campo por campo — mais
// seguro contra campos novos que a Omie venha a adicionar no futuro.
const CABECALHO_CAMPOS_ENTRADA = [
  'codigo_pedido',
  'codigo_pedido_integracao',
  'codigo_cliente',
  'codigo_cliente_integracao',
  'data_previsao',
  'etapa',
  'codigo_parcela',
  'qtde_parcelas',
  'codigo_cenario_impostos',
  'tipo_desconto_pedido',
  'perc_desconto_pedido',
  'valor_desconto_pedido',
  'nao_gerar_boleto',
] as const

const IDE_CAMPOS_ENTRADA = ['codigo_item_integracao', 'simples_nacional', 'acao_item'] as const

function filtrarCamposEntrada(
  origem: Record<string, unknown>,
  campos: readonly string[],
): Record<string, unknown> {
  const filtrado: Record<string, unknown> = {}
  for (const campo of campos) {
    if (origem[campo] !== undefined) filtrado[campo] = origem[campo]
  }
  return filtrado
}

// Mesma lógica para cada item de "det": mantém ide/produto/observacao/inf_adic
// (campos de entrada válidos), descarta os campos calculados de "ide", e
// nunca reenvia o bloco "imposto" — a própria documentação recomenda omiti-lo
// para o Omie recalcular os impostos, em vez de travar valores computados
// numa consulta anterior (que aqui vieram todos zerados, por ser um orçamento
// simples sem cenário fiscal definido).
function filtrarItemEntrada(item: Record<string, unknown>): Record<string, unknown> {
  const filtrado: Record<string, unknown> = {}
  const ide = item.ide as Record<string, unknown> | undefined
  if (ide) filtrado.ide = filtrarCamposEntrada(ide, IDE_CAMPOS_ENTRADA)
  if (item.produto) filtrado.produto = item.produto
  if (item.observacao) filtrado.observacao = item.observacao
  if (item.inf_adic) filtrado.inf_adic = item.inf_adic
  return filtrado
}

// Cache simples em memória do processo — evita chamar ListarCategorias a cada
// orçamento gerado. Sem TTL: a categoria financeira padrão de cada conta Omie
// não muda com frequência: reiniciar o servidor já é o suficiente para
// renovar. Chaveado por app_key: cada empresa é uma conta Omie separada, com
// categorias e contas correntes próprias — um cache único misturaria a
// categoria de uma empresa nos orçamentos da outra.
const categoriaReceitaCachePorEmpresa = new Map<string, string>()

// Busca a primeira categoria financeira do tipo RECEITA cadastrada na conta
// Omie, para usar como codigo_categoria padrão dos orçamentos gerados pelo CRM.
async function obterCategoriaReceitaPadrao(credenciais: CredenciaisOmie): Promise<string> {
  const cacheado = categoriaReceitaCachePorEmpresa.get(credenciais.appKey)
  if (cacheado) return cacheado

  const resultado = await chamarOmie(
    OMIE_CATEGORIAS_URL,
    'ListarCategorias',
    {
      pagina: 1,
      registros_por_pagina: 50,
      filtrar_apenas_ativo: 'S',
      filtrar_por_tipo: 'R',
    },
    credenciais,
  )

  const bruto = Array.isArray(resultado.categoria_cadastro) ? resultado.categoria_cadastro : []
  const receita = bruto.find((cat: Record<string, unknown>) => {
    if (cat.totalizadora === 'S') return false // categoria de agrupamento, não usável diretamente
    if (cat.nao_exibir === 'S') return false
    if (cat.conta_inativa === 'S') return false
    if (cat.conta_receita !== undefined && cat.conta_receita !== 'S') return false
    return true
  })

  const codigo = receita?.codigo
  if (typeof codigo !== 'string' || !codigo) {
    throw new Error(
      'Não foi possível determinar a categoria financeira no Omie. Contate o administrador da conta Omie para verificar o cadastro de categorias.',
    )
  }

  categoriaReceitaCachePorEmpresa.set(credenciais.appKey, codigo)
  return codigo
}

// Mesmo cache simples em memória do processo, chaveado por empresa, para a
// conta corrente padrão.
const contaCorrentePadraoCachePorEmpresa = new Map<string, { codigo: number; descricao: string }>()

// Busca a primeira conta corrente ATIVA cadastrada na conta Omie, para usar
// como codigo_conta_corrente padrão dos orçamentos gerados pelo CRM.
async function obterContaCorrentePadrao(
  credenciais: CredenciaisOmie,
): Promise<{ codigo: number; descricao: string }> {
  const cacheado = contaCorrentePadraoCachePorEmpresa.get(credenciais.appKey)
  if (cacheado) return cacheado

  const resultado = await chamarOmie(
    OMIE_CONTA_CORRENTE_URL,
    'ListarContasCorrentes',
    {
      pagina: 1,
      registros_por_pagina: 50,
      apenas_importado_api: 'N',
    },
    credenciais,
  )

  const bruto = Array.isArray(resultado.ListarContasCorrentes)
    ? resultado.ListarContasCorrentes
    : []
  const ativa = bruto.find((c: Record<string, unknown>) => c.inativo !== 'S')

  const codigo = ativa?.nCodCC
  if (typeof codigo !== 'number') {
    throw new Error(
      'Não foi possível determinar a conta corrente no Omie. Contate o administrador da conta Omie para verificar o cadastro de contas correntes.',
    )
  }

  const resolvida = { codigo, descricao: (ativa.descricao as string) ?? '' }
  contaCorrentePadraoCachePorEmpresa.set(credenciais.appKey, resolvida)
  return resolvida
}

// Cliente bloqueado no Omie (sincronizado pelo cron /api/cron/omie-bloqueios).
async function motivoBloqueioCliente(
  supabase: ReturnType<typeof createClient>,
  omieClienteId: number | null | undefined,
): Promise<string | null> {
  if (!omieClienteId) return null
  const { data } = await supabase
    .from('clientes')
    .select('omie_bloqueio_motivo')
    .eq('omie_cliente_id', omieClienteId)
    .eq('omie_bloqueado', true)
    .limit(1)
  return data && data.length > 0 ? data[0].omie_bloqueio_motivo ?? 'Cliente bloqueado no Omie' : null
}

export async function POST(request: Request) {
  const supabase = createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ erro: 'Não autenticado.' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('setor')
    .eq('id', user.id)
    .single()

  if (!profile || (!atuaComoComercial(profile.setor) && profile.setor !== 'gestor')) {
    return NextResponse.json(
      { erro: 'Seu perfil não pode gerar orçamentos no Omie.' },
      { status: 403 },
    )
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body.acao !== 'string') {
    return NextResponse.json({ erro: 'Requisição inválida.' }, { status: 400 })
  }

  // Usado só para o log de erros (fase 25): todas as ações que operam sobre
  // um pedido já existente (criar_orcamento, converter_pedido_venda) mandam
  // pedidoId no corpo — buscar_cliente não tem pedido associado, e fica null.
  const pedidoIdParaLog = typeof body.pedidoId === 'string' ? body.pedidoId : null

  try {
    if (body.acao === 'buscar_cliente') {
      const clienteNome = typeof body.clienteNome === 'string' ? body.clienteNome.trim() : ''
      if (!clienteNome) {
        return NextResponse.json({ erro: 'Nome do cliente não informado.' }, { status: 400 })
      }

      const bruto = await buscarComFallbackRhocal<Record<string, unknown>>(
        supabase,
        body,
        async (credenciais) => {
          try {
            const resultado = await chamarOmie(
              OMIE_CLIENTES_URL,
              'ListarClientes',
              {
                pagina: 1,
                registros_por_pagina: 50,
                apenas_importado_api: 'N',
                clientesFiltro: { razao_social: clienteNome },
              },
              credenciais,
            )
            return Array.isArray(resultado.clientes_cadastro) ? resultado.clientes_cadastro : []
          } catch (err) {
            // O Omie sinaliza "nenhum cliente" como falha, não como lista vazia.
            const mensagem = err instanceof Error ? err.message : ''
            if (mensagem.toLowerCase().includes('não existem registros')) return []
            throw err
          }
        },
      )
      const clientes: ClienteOmie[] = bruto.map((c: Record<string, unknown>) => ({
        codigoClienteOmie: c.codigo_cliente_omie as number,
        razaoSocial: c.razao_social as string,
        nomeFantasia: (c.nome_fantasia as string) ?? null,
        cnpjCpf: (c.cnpj_cpf as string) ?? null,
        inativo: c.inativo === 'S',
      }))
      // Cadastros ativos primeiro; os inativos aparecem sinalizados na tela.
      clientes.sort((a, b) => Number(a.inativo) - Number(b.inativo))

      return NextResponse.json({ clientes })
    }

    if (body.acao === 'criar_orcamento') {
      const pedidoId = typeof body.pedidoId === 'string' ? body.pedidoId : null
      if (!pedidoId) {
        return NextResponse.json({ erro: 'Pedido não informado.' }, { status: 400 })
      }
      const codigoClienteOmie: number | null =
        typeof body.codigoClienteOmie === 'number' ? body.codigoClienteOmie : null

      // Recarrega pedido + itens direto do banco — nunca confia em valores
      // vindos do client para montar o payload enviado ao Omie.
      const { data: pedido, error: erroPedido } = await supabase
        .from('pedidos')
        .select('*')
        .eq('id', pedidoId)
        .single()

      if (erroPedido || !pedido) {
        return NextResponse.json({ erro: 'Pedido não encontrado.' }, { status: 404 })
      }
      const bloqueioCriar = await motivoBloqueioCliente(supabase, codigoClienteOmie ?? pedido.cliente_omie_id)
      if (bloqueioCriar) {
        return NextResponse.json(
          { erro: `Cliente BLOQUEADO no Omie (${bloqueioCriar}). Não é possível gerar o orçamento.` },
          { status: 409 },
        )
      }
      // Qualquer etapa a partir da cotação — não precisa mais ser exatamente
      // PEDIDO_COTADO, já que o pedido pode ter avançado no fluxo.
      const statusPermitidos: (typeof pedido.status)[] = [
        'PEDIDO_COTADO',
        'APROVADO_CLIENTE',
        'PEDIDO_EFETUADO',
      ]
      if (!statusPermitidos.includes(pedido.status)) {
        return NextResponse.json(
          {
            erro: 'O pedido precisa ter passado pela cotação antes de gerar o orçamento no Omie.',
          },
          { status: 409 },
        )
      }

      const { data: itens, error: erroItens } = await supabase
        .from('pedido_itens')
        .select('*')
        .eq('pedido_id', pedidoId)
        .eq('excluido', false)

      if (erroItens || !itens || itens.length === 0) {
        return NextResponse.json({ erro: 'O pedido não tem itens.' }, { status: 400 })
      }
      // Number(...) normaliza o caso do Postgres devolver `numeric` como
      // string (ex: "150.00"), e trata preco_venda === 0 como não preenchido.
      const itemSemPreco = itens.find(
        (item) => item.preco_venda === null || !(Number(item.preco_venda) > 0),
      )
      if (itemSemPreco) {
        return NextResponse.json(
          { erro: `Falta preço de venda no item "${itemSemPreco.descricao}".` },
          { status: 400 },
        )
      }
      // Defesa extra além da trava no client: nenhum item pode ir pro Omie
      // sem estar vinculado a um produto cadastrado lá.
      const itemSemProduto = itens.find((item) => item.codigo_produto_omie === null)
      if (itemSemProduto) {
        return NextResponse.json(
          {
            erro: `Todos os itens precisam estar vinculados a um produto do Omie antes de gerar o orçamento. Falta vincular: "${itemSemProduto.descricao}".`,
          },
          { status: 400 },
        )
      }

      // Empresa DONA do pedido — não a empresa ativa no seletor do header no
      // momento da chamada (fase 30 do CLAUDE.md).
      const credenciais = await obterCredenciaisOmiePorEmpresaId(supabase, pedido.empresa_id)
      const codigoCategoria = await obterCategoriaReceitaPadrao(credenciais)
      const contaCorrente = await obterContaCorrentePadrao(credenciais)

      const payloadBase: Record<string, unknown> = {
        // codigo_parcela/qtde_parcelas (condição de pagamento) entram só em
        // payloadComParcelas, abaixo, quando o pedido tem modo_faturamento.
        cabecalho: {
          codigo_cliente: codigoClienteOmie ?? 0,
          data_previsao: formatarDataOmie(new Date()),
          // "00" = Orçamento (não Pedido de Venda completo).
          etapa: '00',
          origem_pedido: 'API',
          // Identificador único nosso, exigido pelo Omie para rastrear/evitar
          // duplicidade — não é o codigo_pedido (esse é gerado pelo Omie na resposta).
          codigo_pedido_integracao: `RHOCAL-CRM-${pedido.numero}`,
        },
        det: itens.map((item, index) => ({
          // Identificador único do item na nossa integração, exigido pelo
          // Omie — mesmo papel do codigo_pedido_integracao, mas por item.
          ide: {
            codigo_item_integracao: `RHOCAL-CRM-${pedido.numero}-${index + 1}`,
          },
          produto: {
            codigo_produto: item.codigo_produto_omie,
            descricao: item.descricao,
            quantidade: Number(item.quantidade),
            valor_unitario: Number(item.preco_venda),
          },
          // Observação do item (ex: o que é o produto genérico) + CA/tamanho/
          // número/cor, quando preenchidos — vai no campo "Observações do
          // item" do Omie, que aparece no pedido/orçamento e é preservado na
          // conversão em Pedido de Venda.
          ...(observacaoDoItem(item) ? { observacao: { obs_item: observacaoDoItem(item) } } : {}),
        })),
        informacoes_adicionais: {
          consumidor_final: 'S',
          codigo_categoria: codigoCategoria,
          codigo_conta_corrente: contaCorrente.codigo,
        },
      }

      // Frete e condição de pagamento preenchidos no CRM (aba Dados) também
      // sobem para o Omie.
      const valorFrete = Number(pedido.valor_frete ?? 0)
      const totalItens = itens.reduce(
        (soma, item) => soma + Number(item.quantidade) * Number(item.preco_venda),
        0,
      )
      const payloadCompleto: Record<string, unknown> = { ...payloadBase }
      if (valorFrete > 0) {
        payloadCompleto.frete = { modalidade: '0', valor_frete: valorFrete }
      }
      const prazos = prazosDoModoFaturamento(pedido.modo_faturamento)
      const cabecalhoBase = payloadBase.cabecalho as Record<string, unknown>

      // 1ª opção: condição já cadastrada no Omie (exibe certinho no orçamento).
      // 2ª: parcelamento personalizado ("999" + lista_parcelas).
      const codigoCondicao = prazos ? await buscarCodigoCondicao(credenciais, prazos) : null
      const payloadComCondicaoCadastrada: Record<string, unknown> | null = codigoCondicao
        ? {
            ...payloadCompleto,
            cabecalho: { ...cabecalhoBase, codigo_parcela: codigoCondicao },
          }
        : null
      const payloadComParcelas: Record<string, unknown> | null = prazos
        ? {
            ...payloadCompleto,
            cabecalho: { ...cabecalhoBase, codigo_parcela: '999', qtde_parcelas: prazos.length },
            lista_parcelas: {
              parcela: montarParcelasOrcamento(prazos, totalItens + valorFrete),
            },
          }
        : null

      const tentativas = [payloadComCondicaoCadastrada, payloadComParcelas, payloadCompleto].filter(
        (t): t is Record<string, unknown> => t !== null,
      )
      let resultado: Record<string, unknown> | null = null
      let avisoCondicao: string | null = null
      let ultimoErro: unknown = null
      for (let i = 0; i < tentativas.length; i++) {
        try {
          resultado = await chamarOmie(OMIE_PEDIDO_URL, 'IncluirPedido', tentativas[i], credenciais)
          // Última tentativa (sem condição) com condição desejada = não subiu.
          if (prazos && tentativas[i] === payloadCompleto) {
            avisoCondicao = `A condição "${pedido.modo_faturamento}" não foi aceita pelo Omie${
              ultimoErro instanceof Error ? ` (${ultimoErro.message})` : ''
            }. Ajuste a condição de pagamento manualmente no orçamento do Omie.`
          }
          break
        } catch (err) {
          ultimoErro = err
          const msg = err instanceof Error ? err.message.toLowerCase() : ''
          // Só tenta a próxima alternativa quando o problema parece ser a condição.
          if (i === tentativas.length - 1 || !/parcela|condi/.test(msg)) throw err
        }
      }
      if (!resultado) throw ultimoErro instanceof Error ? ultimoErro : new Error('Falha ao criar orçamento.')

      const codigoPedido = resultado.codigo_pedido as number | undefined
      if (!codigoPedido) {
        return NextResponse.json(
          { erro: 'O Omie não retornou um número de pedido válido.' },
          { status: 502 },
        )
      }

      return NextResponse.json({ codigoPedido, aviso: avisoCondicao })
    }

    if (body.acao === 'converter_pedido_venda') {
      const pedidoId = typeof body.pedidoId === 'string' ? body.pedidoId : null
      if (!pedidoId) {
        return NextResponse.json({ erro: 'Pedido não informado.' }, { status: 400 })
      }

      const condicao = body.condicaoPagamento as
        | { tipo: 'a_vista'; dataVencimento?: unknown }
        | { tipo: 'parcelado'; numeroParcelas?: unknown; intervaloDias?: unknown }
        | undefined
      if (!condicao || (condicao.tipo !== 'a_vista' && condicao.tipo !== 'parcelado')) {
        return NextResponse.json({ erro: 'Condição de pagamento inválida.' }, { status: 400 })
      }

      const { data: pedido, error: erroPedido } = await supabase
        .from('pedidos')
        .select('*')
        .eq('id', pedidoId)
        .single()

      if (erroPedido || !pedido) {
        return NextResponse.json({ erro: 'Pedido não encontrado.' }, { status: 404 })
      }
      const bloqueioConverter = await motivoBloqueioCliente(supabase, pedido.cliente_omie_id)
      if (bloqueioConverter) {
        return NextResponse.json(
          { erro: `Cliente BLOQUEADO no Omie (${bloqueioConverter}). Não é possível converter em Pedido de Venda.` },
          { status: 409 },
        )
      }
      if (pedido.status !== 'APROVADO_CLIENTE') {
        return NextResponse.json(
          { erro: 'O pedido precisa estar em PEDIDO APROVADO para ser convertido em Pedido de Venda.' },
          { status: 409 },
        )
      }
      if (pedido.omie_orcamento_id === null) {
        return NextResponse.json(
          { erro: 'Este pedido ainda não tem um orçamento gerado no Omie.' },
          { status: 409 },
        )
      }
      if (pedido.omie_convertido_pedido) {
        return NextResponse.json(
          { erro: 'Este pedido já foi convertido em Pedido de Venda.' },
          { status: 409 },
        )
      }
      // O Omie aceita codigo_cliente = 0 ("sem vincular cliente") ao criar um
      // orçamento, mas exige um cliente real ao converter em Pedido de Venda
      // (fault "O preenchimento das tags [codigo_cliente] ou
      // [codigo_cliente_integracao] é obrigatório!"). O client já deve
      // vincular um cliente antes de chegar aqui — checagem de defesa.
      if (pedido.cliente_omie_id === null) {
        return NextResponse.json(
          {
            erro:
              'Este pedido precisa estar vinculado a um cliente cadastrado no Omie antes de virar Pedido de Venda.',
          },
          { status: 409 },
        )
      }

      // Monta o esqueleto das parcelas (percentual + prazo) a partir da
      // condição de pagamento escolhida manualmente pelo comercial nesta
      // conversão — nunca um padrão fixo. O valor em R$ de cada parcela só dá
      // pra calcular depois de saber o total do pedido (mais abaixo).
      const hoje = new Date()
      hoje.setHours(0, 0, 0, 0)

      let parcelasBase: { numero_parcela: number; percentual: number; quantidade_dias: number }[]
      if (condicao.tipo === 'a_vista') {
        const dataVencimento =
          typeof condicao.dataVencimento === 'string' ? condicao.dataVencimento : ''
        if (!dataVencimento) {
          return NextResponse.json({ erro: 'Informe a data de vencimento.' }, { status: 400 })
        }
        const vencimento = new Date(`${dataVencimento}T00:00:00`)
        if (Number.isNaN(vencimento.getTime())) {
          return NextResponse.json({ erro: 'Data de vencimento inválida.' }, { status: 400 })
        }
        const dias = Math.max(0, Math.round((vencimento.getTime() - hoje.getTime()) / 86400000))
        parcelasBase = [{ numero_parcela: 1, percentual: 100, quantidade_dias: dias }]
      } else {
        const numeroParcelas = Number(condicao.numeroParcelas)
        const intervaloDias = Number(condicao.intervaloDias)
        if (!Number.isFinite(numeroParcelas) || numeroParcelas < 2 || numeroParcelas > 999) {
          return NextResponse.json({ erro: 'Número de parcelas inválido.' }, { status: 400 })
        }
        if (!Number.isFinite(intervaloDias) || intervaloDias <= 0) {
          return NextResponse.json(
            { erro: 'Informe um intervalo em dias maior que zero entre as parcelas.' },
            { status: 400 },
          )
        }
        // Divide o percentual igualmente entre as parcelas, jogando o
        // arredondamento (centavos) inteiro pra última — garante que a soma
        // bate exatamente 100%, como o Omie exige.
        const percentualBase = Math.floor((100 / numeroParcelas) * 100) / 100
        parcelasBase = Array.from({ length: numeroParcelas }, (_, i) => ({
          numero_parcela: i + 1,
          percentual:
            i === numeroParcelas - 1
              ? Math.round((100 - percentualBase * (numeroParcelas - 1)) * 100) / 100
              : percentualBase,
          quantidade_dias: intervaloDias * (i + 1),
        }))
      }

      // Empresa DONA do pedido — não a empresa ativa no seletor do header no
      // momento da chamada (fase 30 do CLAUDE.md).
      const credenciais = await obterCredenciaisOmiePorEmpresaId(supabase, pedido.empresa_id)

      // Busca o pedido como está hoje no Omie — preserva qualquer edição feita
      // manualmente lá (endereço, frete, itens) em vez de reconstruir tudo do
      // zero a partir do nosso banco, que poderia estar desatualizado.
      const atual = await chamarOmie(
        OMIE_PEDIDO_URL,
        'ConsultarPedido',
        {
          codigo_pedido: pedido.omie_orcamento_id,
        },
        credenciais,
      )
      const pedidoOmie = atual.pedido_venda_produto as Record<string, unknown> | undefined
      if (!pedidoOmie || !pedidoOmie.cabecalho || !pedidoOmie.det) {
        return NextResponse.json(
          { erro: 'Não foi possível consultar o pedido no Omie antes de convertê-lo.' },
          { status: 502 },
        )
      }

      // total_pedido é "preenchimento automático - não informar" (não
      // reenviamos), mas soma quantidade × valor_unitário de cada item dá o
      // mesmo valor e serve pra calcular o "valor" (R$) de cada parcela —
      // campo obrigatório em "parcela", separado do "percentual".
      const totalPedido = (pedidoOmie.det as Record<string, unknown>[]).reduce((soma, item) => {
        const produto = item.produto as Record<string, unknown> | undefined
        const quantidade = Number(produto?.quantidade ?? 0)
        const valorUnitario = Number(produto?.valor_unitario ?? 0)
        return soma + quantidade * valorUnitario
      }, 0)
      if (!(totalPedido > 0)) {
        return NextResponse.json(
          { erro: 'Não foi possível calcular o valor total do pedido para montar as parcelas.' },
          { status: 502 },
        )
      }

      // Completa cada parcela com "valor" (R$) e "data_vencimento" — os dois
      // também obrigatórios e ausentes até aqui. O valor é derivado do
      // percentual, com o arredondamento (centavos) jogado pra última parcela
      // pra bater exatamente o total, em vez de acumular diferença de centavos.
      let valorAcumulado = 0
      const parcelas = parcelasBase.map((p, i) => {
        const vencimento = new Date(hoje)
        vencimento.setDate(vencimento.getDate() + p.quantidade_dias)
        const ehUltima = i === parcelasBase.length - 1
        const valor = ehUltima
          ? Math.round((totalPedido - valorAcumulado) * 100) / 100
          : Math.round(((totalPedido * p.percentual) / 100) * 100) / 100
        valorAcumulado += valor
        return { ...p, valor, data_vencimento: formatarDataOmie(vencimento) }
      })

      const codigoCategoria = await obterCategoriaReceitaPadrao(credenciais)
      const contaCorrente = await obterContaCorrentePadrao(credenciais)

      // Só os campos de ENTRADA aceitos por AlterarPedidoVenda — nunca reenviar
      // os blocos que o próprio Omie devolve como calculados/de auditoria na
      // consulta (total_pedido, infoCadastro, exportacao): a documentação do
      // Omie marca esses como "preenchimento automático - não informar", e
      // reenviá-los arriscaria corromper o pedido.
      const detEntrada = Array.isArray(pedidoOmie.det)
        ? pedidoOmie.det.map((item) => filtrarItemEntrada(item as Record<string, unknown>))
        : pedidoOmie.det

      const payload: Record<string, unknown> = {
        cabecalho: {
          ...filtrarCamposEntrada(
            pedidoOmie.cabecalho as Record<string, unknown>,
            CABECALHO_CAMPOS_ENTRADA,
          ),
          // "10" = "Pedido de Venda" nesta conta — confirmado via
          // ListarEtapasFaturamento (operação "Venda de Produto"), não assumido.
          etapa: '10',
          codigo_parcela: '999',
          qtde_parcelas: parcelas.length,
          // Sempre a partir do nosso banco, nunca do que o Omie devolveu na
          // consulta: se o orçamento foi gerado sem vincular cliente,
          // codigo_cliente volta como 0 e a conversão falha (ver checagem
          // acima). Como cliente_omie_id já foi validado como não-nulo, este
          // é sempre um código de cliente real.
          codigo_cliente: pedido.cliente_omie_id,
        },
        det: detEntrada,
        informacoes_adicionais: {
          ...(pedidoOmie.informacoes_adicionais as Record<string, unknown>),
          codigo_categoria: codigoCategoria,
          codigo_conta_corrente: contaCorrente.codigo,
          // codVend (vendedor) e codProj (projeto) são referências opcionais
          // a cadastros que podem ter sido desativados desde que o orçamento
          // foi criado — confirmado ao vivo com "O vendedor está inativo!
          // - tag: [codVend]" ao reenviar o codVend antigo do pedido. Omitir
          // (undefined some do JSON.stringify) em vez de arriscar reenviar
          // uma referência que virou inválida.
          codVend: undefined,
          codProj: undefined,
        },
        lista_parcelas: { parcela: parcelas },
      }
      if (pedidoOmie.frete) payload.frete = pedidoOmie.frete
      if (Array.isArray(pedidoOmie.departamentos) && pedidoOmie.departamentos.length > 0) {
        payload.departamentos = pedidoOmie.departamentos
      }
      if (pedidoOmie.observacoes) payload.observacoes = pedidoOmie.observacoes

      await chamarOmie(OMIE_PEDIDO_URL, 'AlterarPedidoVenda', payload, credenciais)

      const { error: erroUpdate } = await supabase
        .from('pedidos')
        .update({ omie_convertido_pedido: true })
        .eq('id', pedidoId)

      if (erroUpdate) {
        return NextResponse.json(
          {
            erro:
              'O pedido foi convertido no Omie, mas houve um erro ao atualizar o status no CRM. Recarregue a página para conferir.',
          },
          { status: 500 },
        )
      }

      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ erro: 'Ação inválida.' }, { status: 400 })
  } catch (err) {
    const mensagem = err instanceof Error ? err.message : 'Erro desconhecido ao falar com o Omie.'
    await registrarErro(supabase, {
      rota: '/api/omie/orcamento',
      mensagem,
      pedidoId: pedidoIdParaLog,
      colaboradorId: user.id,
    })
    return NextResponse.json({ erro: mensagem }, { status: 502 })
  }
}
