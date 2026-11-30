import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { chamarOmie, obterCredenciaisOmiePorSlug, type CredenciaisOmie } from '@/lib/omie/chamar-omie'

// DIAGNÓSTICO (só leitura) para a aba Fornecedores do relatório de Vendas.
// 1. O que são as notas de ENTRADA já importadas (CFOP, finalidade, quem é a parte).
// 2. Quais APIs do Omie trazem as notas RECEBIDAS dos fornecedores e em que formato.
// Não grava nada. Só gestor.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Obj = Record<string, unknown>
const BASE = 'https://app.omie.com.br/api/v1'
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})

// Estrutura (só nomes de campos, 2 níveis) — para descobrir o formato sem trazer dados.
function estrutura(v: unknown, nivel = 0): unknown {
  if (Array.isArray(v)) return v.length ? [estrutura(v[0], nivel)] : []
  if (v && typeof v === 'object') {
    if (nivel >= 2) return Object.keys(v as Obj)
    return Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, estrutura(x, nivel + 1)]))
  }
  return typeof v
}

async function testar(cred: CredenciaisOmie, endpoint: string, call: string, param: Obj) {
  await esperar(400)
  try {
    const r = await chamarOmie(`${BASE}/${endpoint}/`, call, param, cred)
    return { ok: true, endpoint, call, estrutura: estrutura(r) }
  } catch (err) {
    return { ok: false, endpoint, call, erro: err instanceof Error ? err.message : 'erro' }
  }
}

export async function GET() {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ erro: 'Não autenticado.' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('setor').eq('id', user.id).maybeSingle()
  if (!profile || profile.setor !== 'gestor') return NextResponse.json({ erro: 'Somente gestor.' }, { status: 403 })

  const { data: empresas } = await supabase.from('empresas').select('id, slug')
  const resultado: Obj = {}

  for (const e of empresas ?? []) {
    // ----- 1. Notas de entrada já importadas -----
    const { data: notas } = await supabase
      .from('vendas_notas')
      .select('id, finalidade, parte_nome, valor_total')
      .eq('empresa_id', e.id)
      .eq('tipo', 'entrada')
      .limit(1000)
    const { data: itens } = await supabase
      .from('vendas_notas_itens')
      .select('cfop, valor_total')
      .eq('empresa_id', e.id)
      .eq('tipo', 'entrada')
      .limit(5000)
    const porFinalidade: Record<string, number> = {}
    const porParte: Record<string, number> = {}
    for (const n of notas ?? []) {
      porFinalidade[n.finalidade ?? '?'] = (porFinalidade[n.finalidade ?? '?'] ?? 0) + 1
      const p = n.parte_nome ?? '(sem nome)'
      porParte[p] = (porParte[p] ?? 0) + 1
    }
    const porCfop: Record<string, { itens: number; valor: number }> = {}
    for (const i of itens ?? []) {
      const c = i.cfop ?? '?'
      porCfop[c] = porCfop[c] ?? { itens: 0, valor: 0 }
      porCfop[c].itens++
      porCfop[c].valor = Math.round((porCfop[c].valor + Number(i.valor_total)) * 100) / 100
    }

    // ----- 2. APIs de notas recebidas / compras -----
    let apis: unknown[] = []
    try {
      const cred = obterCredenciaisOmiePorSlug(e.slug)
      apis = [
        await testar(cred, 'produtos/recebimentonfe', 'ListarRecebimentos', { nPagina: 1, nRegistrosPorPagina: 2 }),
        await testar(cred, 'produtos/recebimentonfe', 'ListarRecebimentos', { pagina: 1, registros_por_pagina: 2 }),
        await testar(cred, 'produtos/pedidocompra', 'PesquisarPedCompra', { nPagina: 1, nRegsPorPagina: 2 }),
        await testar(cred, 'geral/vendedores', 'ListarVendedores', { pagina: 1, registros_por_pagina: 2 }),
      ]
    } catch (err) {
      apis = [{ erro: err instanceof Error ? err.message : 'sem credenciais' }]
    }

    resultado[e.slug] = {
      entradas_importadas: {
        notas: notas?.length ?? 0,
        por_finalidade: porFinalidade,
        por_cfop: porCfop,
        partes_mais_frequentes: Object.entries(porParte)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8),
      },
      apis,
    }
  }

  return NextResponse.json({ gerado_em: new Date().toISOString(), resultado: obj(resultado) })
}
