import { NextResponse } from 'next/server'
import { createClient as createServiceClient, type SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { chamarOmie, obterCredenciaisOmiePorSlug, type CredenciaisOmie } from '@/lib/omie/chamar-omie'
import type { Database, Json } from '@/types/database'
import { estruturaExemplo, lerItens, lerNota, lista, num, obj, type Obj } from '@/lib/vendas/notas-omie'

// Importa do Omie para o CRM (relatório de Vendas), uma empresa por chamada:
//   referencia = 'AAAA-MM' -> NF-e emitidas no mês (saídas e entradas) com itens
//   referencia = 'custos'  -> custo médio (CMC) atual dos produtos no estoque
//   referencia = 'produtos' -> cadastro completo de produtos (nCodProd -> código).
//                             O mesmo produto tem nCodProd diferente na RHOCAL e na
//                             MATSEG, mas o mesmo código: é isso que cruza as empresas.
//   referencia = 'pedidos' -> pedidos de venda incluídos nos últimos 90 dias, em
//                             qualquer etapa (orçamento e pedido são o mesmo documento)
// Só leitura no Omie. Reimportar atualiza as mesmas linhas.
// POST: tela Vendas, só gestor. GET: Vercel Cron, só com CRON_SECRET.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BASE = 'https://app.omie.com.br/api/v1'
const MAX_PAGINAS = 40
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function chamar(cred: CredenciaisOmie, endpoint: string, call: string, param: Obj): Promise<Obj> {
  await esperar(300)
  for (let tentativa = 0; ; tentativa++) {
    try {
      return await chamarOmie(`${BASE}/${endpoint}/`, call, param, cred)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (tentativa < 2 && /consumo|bloque|aguarde|redundante|conectar/i.test(msg)) {
        await esperar(2500)
        continue
      }
      throw err
    }
  }
}

function emLotes<T>(itens: T[], tamanho: number): T[][] {
  const r: T[][] = []
  for (let i = 0; i < itens.length; i += tamanho) r.push(itens.slice(i, i + tamanho))
  return r
}

const fmt = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`

// Vendedor de cada pedido de venda (informacoes_adicionais.codVend), lendo os
// pedidos incluídos do 3º mês anterior até o fim do mês das notas. Pedidos mais
// antigos que isso ficam sem vendedor (a tela usa o vendedor do CRM, se houver).
async function vendedoresDosPedidos(
  cred: CredenciaisOmie,
  referencia: string,
  pedidosBuscados: Set<number>,
): Promise<Map<number, number>> {
  const r = new Map<number, number>()
  if (pedidosBuscados.size === 0) return r
  const [a, m] = referencia.split('-').map(Number)
  const base: Obj = {
    registros_por_pagina: 100,
    apenas_importado_api: 'N',
    filtrar_apenas_inclusao: 'S',
    filtrar_por_data_de: fmt(new Date(a, m - 4, 1)),
    filtrar_por_data_ate: fmt(new Date(a, m, 0)),
  }
  for (let pagina = 1; pagina <= 8; pagina++) {
    const resp = await chamar(cred, 'produtos/pedido', 'ListarPedidos', { ...base, pagina })
    for (const p of lista(resp.pedido_venda_produto)) {
      const codigo = num(obj(p.cabecalho).codigo_pedido)
      const vend = num(obj(p.informacoes_adicionais).codVend)
      if (codigo > 0 && vend > 0) r.set(codigo, vend)
    }
    if (Array.from(pedidosBuscados).every((id) => r.has(id))) break
    if (pagina >= num(resp.total_de_paginas)) break
  }
  return r
}

const DIAS_PEDIDOS = 90
const MAX_PAGINAS_PEDIDOS = 20

// dd/mm/aaaa (Omie) -> aaaa-mm-dd; qualquer outra coisa vira null.
function dataIso(v: unknown): string | null {
  const m = typeof v === 'string' ? v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) : null
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

const textoOuNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null)
const idOuNull = (v: unknown) => (num(v) > 0 ? num(v) : null)

async function nomesVendedores(cred: CredenciaisOmie): Promise<Map<number, string>> {
  const r = new Map<number, string>()
  const resp = await chamar(cred, 'geral/vendedores', 'ListarVendedores', { pagina: 1, registros_por_pagina: 200 })
  const listaV = lista(resp.cadastros ?? resp.cadastro ?? resp.vendedores)
  for (const v of listaV) {
    const codigo = num(v.codigo ?? v.codVend ?? v.nCodVend)
    const nome = typeof v.nome === 'string' ? v.nome.trim() : ''
    if (codigo > 0 && nome) r.set(codigo, nome)
  }
  return r
}

function limitesDoMes(referencia: string): { de: string; ate: string } | null {
  const m = referencia.match(/^(\d{4})-(\d{2})$/)
  if (!m) return null
  const ano = Number(m[1])
  const mes = Number(m[2])
  const ultimo = new Date(ano, mes, 0).getDate()
  return { de: `01/${m[2]}/${ano}`, ate: `${String(ultimo).padStart(2, '0')}/${m[2]}/${ano}` }
}

export async function POST(request: Request) {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ erro: 'Não autenticado.' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('setor').eq('id', user.id).maybeSingle()
  if (!profile || profile.setor !== 'gestor') return NextResponse.json({ erro: 'Somente gestor.' }, { status: 403 })

  const body = obj(await request.json().catch(() => null))
  const slug = typeof body.empresaSlug === 'string' ? body.empresaSlug : ''
  const referencia = typeof body.referencia === 'string' ? body.referencia : ''

  return sincronizar(supabase, slug, referencia)
}

// Vercel Cron: sem usuário, por isso usa a service role.
export async function GET(request: Request) {
  const segredo = process.env.CRON_SECRET
  const cabecalho = request.headers.get('authorization')
  if (!segredo || cabecalho !== `Bearer ${segredo}`) {
    return NextResponse.json({ erro: 'Não autorizado.' }, { status: 401 })
  }

  const params = new URL(request.url).searchParams
  const slug = params.get('empresaSlug') ?? ''
  if (!slug) return NextResponse.json({ erro: 'empresaSlug é obrigatório.' }, { status: 400 })
  // Sem referência: mês atual em São Paulo (o servidor roda em UTC).
  const referencia =
    params.get('referencia') ||
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date())

  const supabase = createServiceClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: { persistSession: false },
      // Sem no-store o Next cacheia as leituras do supabase-js num GET.
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
    },
  )

  return sincronizar(supabase, slug, referencia)
}

async function sincronizar(supabase: SupabaseClient<Database>, slug: string, referencia: string): Promise<Response> {
  const { data: empresas, error: erroEmpresas } = await supabase.from('empresas').select('id, slug, cnpj')
  if (erroEmpresas) return NextResponse.json({ erro: erroEmpresas.message }, { status: 500 })
  const empresa = (empresas ?? []).find((e) => e.slug === slug)
  if (!empresa) return NextResponse.json({ erro: 'Empresa não encontrada.' }, { status: 400 })
  const cnpjsProprios = new Set((empresas ?? []).map((e) => e.cnpj.replace(/\D/g, '')).filter(Boolean))

  let cred: CredenciaisOmie
  try {
    cred = obterCredenciaisOmiePorSlug(slug)
  } catch (err) {
    return NextResponse.json({ erro: err instanceof Error ? err.message : 'Sem credenciais.' }, { status: 400 })
  }

  async function registrar(notas: number, itens: number, erro: string | null) {
    await supabase
      .from('vendas_sync')
      .upsert(
        { empresa_id: empresa!.id, referencia, notas, itens, erro, sincronizado_em: new Date().toISOString() },
        { onConflict: 'empresa_id,referencia' },
      )
  }

  try {
    // ===== Cadastro de produtos (número interno -> código) =====
    if (referencia === 'produtos') {
      const linhas: {
        empresa_id: string
        produto_omie_id: number
        produto_codigo: string | null
        descricao: string | null
        atualizado_em: string
      }[] = []
      let totalPaginas = 1
      for (let pagina = 1; pagina <= Math.min(totalPaginas, 40); pagina++) {
        const r = await chamar(cred, 'geral/produtos', 'ListarProdutos', {
          pagina,
          registros_por_pagina: 100,
          apenas_importado_api: 'N',
          filtrar_apenas_omiepdv: 'N',
        })
        totalPaginas = Math.max(1, num(r.total_de_paginas))
        for (const p of lista(r.produto_servico_cadastro)) {
          const id = num(p.codigo_produto)
          if (id <= 0) continue
          linhas.push({
            empresa_id: empresa.id,
            produto_omie_id: id,
            produto_codigo: typeof p.codigo === 'string' ? p.codigo : null,
            descricao: typeof p.descricao === 'string' ? p.descricao : null,
            atualizado_em: new Date().toISOString(),
          })
        }
      }
      // Só código/descrição: o custo médio de quem já está na tabela é preservado.
      for (const lote of emLotes(linhas, 500)) {
        const { error } = await supabase.from('produtos_custo').upsert(lote, { onConflict: 'empresa_id,produto_omie_id' })
        if (error) throw new Error(error.message)
      }
      await registrar(0, linhas.length, null)
      return NextResponse.json({ ok: true, produtos: linhas.length, paginas: totalPaginas })
    }

    // ===== Custo médio dos produtos =====
    if (referencia === 'custos') {
      const hoje = new Date()
      const data = `${String(hoje.getDate()).padStart(2, '0')}/${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`
      const linhas: {
        empresa_id: string
        produto_omie_id: number
        produto_codigo: string | null
        descricao: string | null
        custo_medio: number
        preco_cadastro: number
        saldo: number
        atualizado_em: string
      }[] = []
      for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
        const r = await chamar(cred, 'estoque/consulta', 'ListarPosEstoque', {
          nPagina: pagina,
          nRegPorPagina: 100,
          dDataPosicao: data,
          // 'S' traz todos os produtos (inclusive sem saldo): serve também de
          // tabela nCodProd -> código, que cruza o mesmo produto entre as empresas.
          cExibeTodos: 'S',
          codigo_local_estoque: 0,
        })
        const produtos = lista(r.produtos)
        for (const p of produtos) {
          const id = num(p.nCodProd)
          if (id <= 0) continue
          linhas.push({
            empresa_id: empresa.id,
            produto_omie_id: id,
            produto_codigo: typeof p.cCodigo === 'string' ? p.cCodigo : null,
            descricao: typeof p.cDescricao === 'string' ? p.cDescricao : null,
            custo_medio: num(p.nCMC),
            preco_cadastro: num(p.nPrecoUnitario),
            saldo: num(p.nSaldo),
            atualizado_em: new Date().toISOString(),
          })
        }
        // O Omie pode devolver menos que o pedido por página (ex.: 50): para só
        // quando a página vier vazia ou já tiver lido o total informado.
        const total = num(r.nTotRegistros ?? r.total_de_registros)
        if (produtos.length === 0 || (total > 0 && linhas.length >= total)) break
      }
      for (const lote of emLotes(linhas, 500)) {
        const { error } = await supabase.from('produtos_custo').upsert(lote, { onConflict: 'empresa_id,produto_omie_id' })
        if (error) throw new Error(error.message)
      }
      await registrar(0, linhas.length, null)
      return NextResponse.json({
        ok: true,
        produtos: linhas.length,
        com_custo: linhas.filter((l) => l.custo_medio > 0).length,
      })
    }

    // ===== Pedidos de venda (etapa crua: o código é configurável por conta) =====
    if (referencia === 'pedidos') {
      const hoje = new Date()
      const base: Obj = {
        registros_por_pagina: 100,
        apenas_importado_api: 'N',
        filtrar_apenas_inclusao: 'S',
        filtrar_por_data_de: fmt(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - DIAS_PEDIDOS)),
        filtrar_por_data_ate: fmt(hoje),
      }
      // Por código: o upsert falha se o mesmo pedido vier duas vezes no lote.
      const documentos = new Map<number, Obj>()
      let totalPaginas = 1
      for (let pagina = 1; pagina <= Math.min(totalPaginas, MAX_PAGINAS_PEDIDOS); pagina++) {
        const r = await chamar(cred, 'produtos/pedido', 'ListarPedidos', { ...base, pagina })
        totalPaginas = Math.max(1, num(r.total_de_paginas))
        for (const p of lista(r.pedido_venda_produto)) {
          const codigo = num(obj(p.cabecalho).codigo_pedido)
          if (codigo > 0) documentos.set(codigo, p)
        }
      }

      // vendas_pedidos (migration 0057) ainda não está em types/database.
      const semTipos = supabase as unknown as SupabaseClient

      // virou_pedido_em (a primeira observação é a que vale). Lê o que já está
      // no banco (etapa e data) para decidir em TypeScript, linha a linha:
      //  1. já tem data -> mantém, nunca sobrescreve;
      //  2. existia na etapa '00' e agora não é '00' -> virou entre duas importações: now();
      //  3. linha nova fora de '00': só now() se dInc é hoje (America/Sao_Paulo);
      //     dInc antigo = virou no passado, data desconhecida -> null (não carimba o legado).
      const existentes = new Map<number, { etapa: string | null; virou: string | null }>()
      for (const lote of emLotes(Array.from(documentos.keys()), 200)) {
        const { data, error } = await semTipos
          .from('vendas_pedidos')
          .select('codigo_pedido, etapa, virou_pedido_em')
          .eq('empresa_id', empresa.id)
          .in('codigo_pedido', lote)
        if (error) throw new Error(error.message)
        for (const row of (data ?? []) as { codigo_pedido: number; etapa: string | null; virou_pedido_em: string | null }[]) {
          existentes.set(Number(row.codigo_pedido), { etapa: row.etapa, virou: row.virou_pedido_em })
        }
      }
      const agora = new Date().toISOString()
      const hojeSp = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date())

      // Nome do vendedor: uma chamada por execução. Falha não derruba a importação.
      let nomesVend = new Map<number, string>()
      try {
        nomesVend = await nomesVendedores(cred)
      } catch {
        // segue com vendedor_nome nulo
      }

      const linhas = Array.from(documentos, ([codigo, p]) => {
        const cab = obj(p.cabecalho)
        const etapaDoc = textoOuNull(cab.etapa)
        const dInc = dataIso(obj(p.infoCadastro).dInc)
        const antes = existentes.get(codigo)
        const virou = etapaDoc !== null && etapaDoc !== '00'
        let virouPedidoEm: string | null
        if (antes?.virou) virouPedidoEm = antes.virou
        else if (!virou) virouPedidoEm = null
        else if (antes) virouPedidoEm = antes.etapa === '00' ? agora : null
        else virouPedidoEm = dInc === hojeSp ? agora : null
        const codVend = idOuNull(obj(p.informacoes_adicionais).codVend)
        const semItens: Obj = { ...p }
        delete semItens.det
        const total = obj(p.total_pedido).valor_total_pedido
        return {
          empresa_id: empresa.id,
          codigo_pedido: codigo,
          numero_pedido: textoOuNull(cab.numero_pedido),
          etapa: textoOuNull(cab.etapa),
          codigo_cliente: idOuNull(cab.codigo_cliente),
          codigo_vendedor: codVend,
          vendedor_nome: codVend ? nomesVend.get(codVend) ?? null : null,
          data_previsao: dataIso(cab.data_previsao),
          data_inclusao: dInc,
          valor_total: total === undefined || total === null ? null : num(total),
          cabecalho: semItens as Json,
          virou_pedido_em: virouPedidoEm,
          importado_em: new Date().toISOString(),
        }
      })
      for (const lote of emLotes(linhas, 500)) {
        const { error } = await semTipos.from('vendas_pedidos').upsert(lote, { onConflict: 'empresa_id,codigo_pedido' })
        if (error) throw new Error(error.message)
      }

      const porEtapa: Record<string, number> = {}
      for (const l of linhas) {
        const etapa = l.etapa ?? 'sem etapa'
        porEtapa[etapa] = (porEtapa[etapa] ?? 0) + 1
      }
      await registrar(0, linhas.length, null)
      return NextResponse.json({
        ok: true,
        pedidos: linhas.length,
        por_etapa: porEtapa,
        paginas: totalPaginas,
        // O Omie lista do mais antigo para o mais novo: se truncar, faltam os recentes.
        truncado: totalPaginas > MAX_PAGINAS_PEDIDOS,
        sem_valor: linhas.filter((l) => l.valor_total === null).length,
        sem_data_inclusao: linhas.filter((l) => l.data_inclusao === null).length,
      })
    }

    // ===== Notas fiscais do mês =====
    const limites = limitesDoMes(referencia)
    if (!limites) return NextResponse.json({ erro: 'Referência inválida.' }, { status: 400 })

    const base: Obj = { registros_por_pagina: 100, apenas_importado_api: 'N', dEmiInicial: limites.de, dEmiFinal: limites.ate }
    const primeira = await chamar(cred, 'produtos/nfconsultar', 'ListarNF', { ...base, pagina: 1 })
    const notasBrutas = [...lista(primeira.nfCadastro)]
    const totalPaginas = Math.max(1, num(primeira.total_de_paginas))
    for (let p = 2; p <= Math.min(totalPaginas, MAX_PAGINAS); p++) {
      const r = await chamar(cred, 'produtos/nfconsultar', 'ListarNF', { ...base, pagina: p })
      notasBrutas.push(...lista(r.nfCadastro))
    }

    const lidas = notasBrutas.map((bruto) => {
      const nota = lerNota(bruto, cnpjsProprios)
      const intercompany = !!nota.parte.cnpj && cnpjsProprios.has(nota.parte.cnpj)
      const considerar = nota.tipo === 'saida' && !nota.cancelada && !nota.devolucao && !intercompany
      return { bruto, nota, intercompany, considerar, itens: lerItens(bruto) }
    })

    // Vendedor (não interrompe a importação se o Omie recusar).
    let vendPorPedido = new Map<number, number>()
    let nomesVend = new Map<number, string>()
    let erroVendedor: string | null = null
    try {
      const pedidosBuscados = new Set(
        lidas.filter((l) => l.nota.tipo === 'saida' && l.nota.pedidoOmieId).map((l) => l.nota.pedidoOmieId as number),
      )
      vendPorPedido = await vendedoresDosPedidos(cred, referencia, pedidosBuscados)
      if (vendPorPedido.size > 0) nomesVend = await nomesVendedores(cred)
    } catch (err) {
      erroVendedor = err instanceof Error ? err.message : 'erro ao buscar vendedores'
    }

    const idPorChave = new Map<string, string>()
    for (const lote of emLotes(lidas, 100)) {
      const { data, error } = await supabase
        .from('vendas_notas')
        .upsert(
          lote.map(({ bruto, nota, intercompany, considerar }) => ({
            empresa_id: empresa.id,
            chave: nota.chave,
            tipo: nota.tipo,
            numero: nota.numero,
            serie: nota.serie,
            data_emissao: nota.dataEmissao,
            finalidade: nota.finalidade,
            cancelada: nota.cancelada,
            devolucao: nota.devolucao,
            intercompany,
            considerar,
            parte_omie_id: nota.parte.omieId,
            parte_cnpj: nota.parte.cnpj,
            parte_nome: nota.parte.nome,
            pedido_omie_id: nota.pedidoOmieId,
            vendedor_omie_id: nota.pedidoOmieId ? vendPorPedido.get(nota.pedidoOmieId) ?? null : null,
            vendedor_nome: (() => {
              const v = nota.pedidoOmieId ? vendPorPedido.get(nota.pedidoOmieId) : undefined
              return v ? nomesVend.get(v) ?? `Vendedor ${v}` : null
            })(),
            valor_total: nota.valorTotal,
            valor_produtos: nota.valorProdutos,
            bruto: bruto as Json,
            importado_em: new Date().toISOString(),
          })),
          { onConflict: 'empresa_id,chave' },
        )
        .select('id, chave')
      if (error) throw new Error(error.message)
      for (const r of data ?? []) idPorChave.set(r.chave, r.id)
    }

    const itensLinhas = lidas.flatMap(({ nota, considerar, itens }) => {
      const notaId = idPorChave.get(nota.chave)
      if (!notaId) return []
      return itens.map((it) => ({
        nota_id: notaId,
        empresa_id: empresa.id,
        seq: it.seq,
        tipo: nota.tipo,
        data_emissao: nota.dataEmissao,
        considerar,
        parte_omie_id: nota.parte.omieId,
        parte_cnpj: nota.parte.cnpj,
        parte_nome: nota.parte.nome,
        produto_omie_id: it.produtoOmieId,
        produto_codigo: it.produtoCodigo,
        descricao: it.descricao,
        unidade: it.unidade,
        ncm: it.ncm,
        cfop: it.cfop,
        quantidade: it.quantidade,
        valor_unitario: it.valorUnitario,
        valor_total: it.valorTotal,
        desconto: it.desconto,
        custo_unitario: it.custoUnitario,
        custo_total: it.custoTotal,
        valor_ipi: it.valorIpi,
        valor_st: it.valorSt,
        valor_frete: it.valorFrete,
        valor_seguro: it.valorSeguro,
        valor_outras: it.valorOutras,
        custo_entrada_unitario: it.custoEntradaUnitario,
        importado_em: new Date().toISOString(),
      }))
    })
    for (const lote of emLotes(itensLinhas, 300)) {
      const { error } = await supabase.from('vendas_notas_itens').upsert(lote, { onConflict: 'nota_id,seq' })
      if (error) throw new Error(error.message)
    }

    await registrar(lidas.length, itensLinhas.length, null)

    const consideradas = lidas.filter((l) => l.considerar)
    const primeiraSaida = notasBrutas.find((_, i) => lidas[i].nota.tipo === 'saida')
    return NextResponse.json({
      ok: true,
      notas: lidas.length,
      saidas: lidas.filter((l) => l.nota.tipo === 'saida').length,
      entradas: lidas.filter((l) => l.nota.tipo === 'entrada').length,
      canceladas: lidas.filter((l) => l.nota.cancelada).length,
      devolucoes: lidas.filter((l) => l.nota.devolucao).length,
      entre_empresas: lidas.filter((l) => l.intercompany).length,
      vendas_consideradas: consideradas.length,
      valor_vendas: Math.round(consideradas.reduce((s, l) => s + l.nota.valorTotal, 0) * 100) / 100,
      itens: itensLinhas.length,
      itens_sem_codigo_produto: itensLinhas.filter((i) => !i.produto_omie_id).length,
      itens_venda: itensLinhas.filter((i) => i.considerar).length,
      itens_venda_com_custo: itensLinhas.filter((i) => i.considerar && i.custo_total > 0).length,
      custo_vendas: Math.round(itensLinhas.filter((i) => i.considerar).reduce((s, i) => s + i.custo_total, 0) * 100) / 100,
      vendas_com_vendedor: consideradas.filter((l) => l.nota.pedidoOmieId && vendPorPedido.has(l.nota.pedidoOmieId)).length,
      vendedores_encontrados: nomesVend.size,
      erro_vendedor: erroVendedor,
      notas_sem_cliente: lidas.filter((l) => !l.nota.parte.cnpj && !l.nota.parte.omieId).length,
      exemplo: primeiraSaida ? estruturaExemplo(primeiraSaida) : null,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro desconhecido'
    await registrar(0, 0, msg)
    return NextResponse.json({ erro: msg }, { status: 500 })
  }
}
