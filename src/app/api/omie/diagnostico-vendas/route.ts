import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { chamarOmie, obterCredenciaisOmiePorSlug, type CredenciaisOmie } from '@/lib/omie/chamar-omie'

// DIAGNÓSTICO (só leitura) para o futuro relatório de Vendas.
// Consulta o Omie de RHOCAL e MATSEG em set/out/nov-2026 e responde:
//   1. quantos pedidos de venda há por mês, por etapa, e o valor;
//   2. quantas NF-e de saída foram emitidas por mês e o valor;
//   3. se o Omie entrega o custo médio (CMC) dos produtos no estoque.
// Não grava nada em lugar nenhum. Só gestor.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BASE = 'https://app.omie.com.br/api/v1'
const EMPRESAS = ['rhocal', 'matseg']
const MESES = [
  { mes: '2026-09', de: '01/09/2026', ate: '30/09/2026' },
  { mes: '2026-10', de: '01/10/2026', ate: '31/10/2026' },
  { mes: '2026-11', de: '01/11/2026', ate: '30/11/2026' },
]
const MAX_PAGINAS = 10

type Obj = Record<string, unknown>

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : [])
const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) ? n : 0
}
const arred = (n: number) => Math.round(n * 100) / 100

async function chamar(cred: CredenciaisOmie, endpoint: string, call: string, param: Obj): Promise<Obj> {
  await esperar(350)
  return chamarOmie(`${BASE}/${endpoint}/`, call, param, cred)
}

async function pedidosDoMes(cred: CredenciaisOmie, de: string, ate: string) {
  // Tenta filtrar pela data de INCLUSÃO; se o Omie recusar o parâmetro, cai no
  // filtro padrão (data da última alteração).
  let filtro = 'inclusao'
  const base: Obj = { registros_por_pagina: 100, apenas_importado_api: 'N', filtrar_por_data_de: de, filtrar_por_data_ate: ate }
  let primeira: Obj
  try {
    primeira = await chamar(cred, 'produtos/pedido', 'ListarPedidos', { ...base, pagina: 1, filtrar_apenas_inclusao: 'S' })
  } catch {
    filtro = 'alteracao'
    primeira = await chamar(cred, 'produtos/pedido', 'ListarPedidos', { ...base, pagina: 1 })
  }

  const totalPaginas = Math.max(1, num(primeira.total_de_paginas))
  const pedidos = [...lista(primeira.pedido_venda_produto)]
  for (let p = 2; p <= Math.min(totalPaginas, MAX_PAGINAS); p++) {
    const r = await chamar(cred, 'produtos/pedido', 'ListarPedidos', {
      ...base,
      pagina: p,
      ...(filtro === 'inclusao' ? { filtrar_apenas_inclusao: 'S' } : {}),
    })
    pedidos.push(...lista(r.pedido_venda_produto))
  }

  const porEtapa: Record<string, { qtd: number; valor: number }> = {}
  let valorTotal = 0
  let itens = 0
  let cancelados = 0
  for (const p of pedidos) {
    const cab = obj(p.cabecalho)
    const etapa = String(cab.etapa ?? '?')
    const valor = num(obj(p.total_pedido).valor_total_pedido)
    const info = obj(p.infoCadastro)
    if (info.cancelado === 'S') cancelados++
    porEtapa[etapa] = porEtapa[etapa] ?? { qtd: 0, valor: 0 }
    porEtapa[etapa].qtd++
    porEtapa[etapa].valor = arred(porEtapa[etapa].valor + valor)
    valorTotal += valor
    itens += lista(p.det).length
  }

  return {
    filtro_data: filtro,
    total_omie: num(primeira.total_de_registros),
    lidos: pedidos.length,
    valor_total: arred(valorTotal),
    itens,
    cancelados,
    por_etapa: porEtapa,
    campos_exemplo: pedidos[0]
      ? {
          topo: Object.keys(pedidos[0]),
          cabecalho: Object.keys(obj(pedidos[0].cabecalho)),
          total_pedido: Object.keys(obj(pedidos[0].total_pedido)),
          info: Object.keys(obj(pedidos[0].infoCadastro)),
        }
      : null,
  }
}

async function notasDoMes(cred: CredenciaisOmie, de: string, ate: string) {
  const base: Obj = { registros_por_pagina: 100, apenas_importado_api: 'N', dEmiInicial: de, dEmiFinal: ate }
  const primeira = await chamar(cred, 'produtos/nfconsultar', 'ListarNF', { ...base, pagina: 1 })
  const totalPaginas = Math.max(1, num(primeira.total_de_paginas))
  const notas = [...lista(primeira.nfCadastro)]
  for (let p = 2; p <= Math.min(totalPaginas, MAX_PAGINAS); p++) {
    const r = await chamar(cred, 'produtos/nfconsultar', 'ListarNF', { ...base, pagina: p })
    notas.push(...lista(r.nfCadastro))
  }

  let saida = 0
  let valorSaida = 0
  let foraDoPeriodo = 0
  const porTipo: Record<string, number> = {}
  for (const n of notas) {
    const ide = obj(n.ide)
    const tp = String(ide.tpNF ?? '?')
    porTipo[tp] = (porTipo[tp] ?? 0) + 1
    const dEmi = String(ide.dEmi ?? '')
    const [, m, a] = dEmi.split('/')
    const [, mDe, aDe] = de.split('/')
    if (m && (m !== mDe || a !== aDe)) foraDoPeriodo++
    if (tp === '1') {
      saida++
      valorSaida += num(obj(obj(n.total).ICMSTot).vNF)
    }
  }
  return {
    total_omie: num(primeira.total_de_registros),
    lidas: notas.length,
    por_tipo: porTipo,
    saida_qtd: saida,
    saida_valor: arred(valorSaida),
    fora_do_periodo: foraDoPeriodo,
    campos_exemplo: notas[0]
      ? { topo: Object.keys(notas[0]), ide: Object.keys(obj(notas[0].ide)), total: Object.keys(obj(notas[0].total)) }
      : null,
  }
}

async function custoMedio(cred: CredenciaisOmie) {
  const hoje = new Date()
  const data = `${String(hoje.getDate()).padStart(2, '0')}/${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`
  const r = await chamar(cred, 'estoque/consulta', 'ListarPosEstoque', {
    nPagina: 1,
    nRegPorPagina: 100,
    dDataPosicao: data,
    cExibeTodos: 'N',
    codigo_local_estoque: 0,
  })
  const produtos = lista(r.produtos)
  const comCmc = produtos.filter((p) => num(p.nCMC) > 0)
  return {
    total_produtos: num(r.nTotRegistros ?? r.total_de_registros),
    na_pagina: produtos.length,
    com_custo_medio: comCmc.length,
    exemplos: comCmc.slice(0, 5).map((p) => ({
      descricao: p.cDescricao,
      custo_medio: num(p.nCMC),
      preco_cadastro: num(p.nPrecoUnitario),
      saldo: num(p.nSaldo),
    })),
    campos_exemplo: produtos[0] ? Object.keys(produtos[0]) : Object.keys(r),
  }
}

async function tentar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn()
  } catch (err) {
    return { erro: err instanceof Error ? err.message : 'erro desconhecido' }
  }
}

export async function GET() {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ erro: 'Não autenticado.' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('setor').eq('id', user.id).maybeSingle()
  if (!profile || profile.setor !== 'gestor') {
    return NextResponse.json({ erro: 'Somente gestor.' }, { status: 403 })
  }

  const resultado: Obj = {}
  for (const slug of EMPRESAS) {
    let cred: CredenciaisOmie
    try {
      cred = obterCredenciaisOmiePorSlug(slug)
    } catch (err) {
      resultado[slug] = { erro: err instanceof Error ? err.message : 'sem credenciais' }
      continue
    }
    const meses: Obj = {}
    for (const m of MESES) {
      meses[m.mes] = {
        pedidos: await tentar(() => pedidosDoMes(cred, m.de, m.ate)),
        notas: await tentar(() => notasDoMes(cred, m.de, m.ate)),
      }
    }
    resultado[slug] = { meses, custo_medio_estoque: await tentar(() => custoMedio(cred)) }
  }

  return NextResponse.json({ gerado_em: new Date().toISOString(), resultado })
}
