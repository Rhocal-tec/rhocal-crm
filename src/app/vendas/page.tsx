'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useEmpresa } from '@/contexts/EmpresaContext'
import { createClient } from '@/lib/supabase/client'
import { AppHeader } from '@/components/layout/AppHeader'
import { formatarMoeda } from '@/lib/kanban/formatacao'
import { paginar } from '@/lib/newsroom/paginar'

// Relatório de Vendas — ETAPA 1: importação das notas fiscais do Omie e
// conferência mês a mês. A análise (clientes, produtos, margem…) vem na etapa 2.

const INICIO_HISTORICO = '2026-07'
const HORAS_PARA_ATUALIZAR = 3

function mesesDesde(inicio: string): string[] {
  const [a, m] = inicio.split('-').map(Number)
  const hoje = new Date()
  const r: string[] = []
  for (let d = new Date(a, m - 1, 1); d <= hoje; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    r.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return r
}

const NOMES_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const rotuloMes = (ref: string) => {
  const [a, m] = ref.split('-')
  return `${NOMES_MES[Number(m) - 1]}/${a}`
}

interface NotaResumo {
  empresa_id: string
  data_emissao: string | null
  tipo: string
  considerar: boolean
  cancelada: boolean
  devolucao: boolean
  intercompany: boolean
  valor_total: number
}

interface ItemResumo {
  empresa_id: string
  data_emissao: string | null
  valor_total: number
  custo_total: number
}

interface SyncRow {
  empresa_id: string
  referencia: string
  notas: number
  itens: number
  erro: string | null
  sincronizado_em: string
}

interface Celula {
  vendas: number
  valor: number
  canceladas: number
  entreEmpresas: number
  entradas: number
  custo: number
  valorItens: number
  itens: number
  itensComCusto: number
  valorComCusto: number
}

export default function VendasPage() {
  const { profile, loading } = useAuth()
  const { empresas } = useEmpresa()
  const router = useRouter()
  const [supabase] = useState(() => createClient())
  const ehGestor = profile?.setor === 'gestor'

  const [notas, setNotas] = useState<NotaResumo[]>([])
  const [itensVenda, setItensVenda] = useState<ItemResumo[]>([])
  const [syncs, setSyncs] = useState<SyncRow[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [rodando, setRodando] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [ultimoDetalhe, setUltimoDetalhe] = useState<unknown>(null)
  const autoFeito = useRef(false)

  const meses = useMemo(() => mesesDesde(INICIO_HISTORICO), [])
  const mesAtual = meses[meses.length - 1]
  const empresasOrdenadas = useMemo(() => [...empresas].sort((a, b) => a.slug.localeCompare(b.slug)), [empresas])

  useEffect(() => {
    if (!loading && profile && !ehGestor) router.replace('/dashboard')
  }, [loading, profile, ehGestor, router])

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro(null)
    try {
      const [listaNotas, listaItens, { data: listaSync, error: erroSync }] = await Promise.all([
        paginar<NotaResumo>((de, ate) =>
          supabase
            .from('vendas_notas')
            .select('empresa_id, data_emissao, tipo, considerar, cancelada, devolucao, intercompany, valor_total')
            .gte('data_emissao', `${INICIO_HISTORICO}-01`)
            .order('id')
            .range(de, ate),
        ),
        paginar<ItemResumo>((de, ate) =>
          supabase
            .from('vendas_notas_itens')
            .select('empresa_id, data_emissao, valor_total, custo_total')
            .eq('considerar', true)
            .gte('data_emissao', `${INICIO_HISTORICO}-01`)
            .order('id')
            .range(de, ate),
        ),
        supabase.from('vendas_sync').select('empresa_id, referencia, notas, itens, erro, sincronizado_em'),
      ])
      if (erroSync) throw new Error(erroSync.message)
      setNotas(listaNotas)
      setItensVenda(listaItens)
      setSyncs(listaSync ?? [])
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao carregar.'
      setErro(
        /relation|does not exist|schema cache/i.test(msg)
          ? 'As tabelas de vendas ainda não existem no banco. Rode o SQL da migração 0046 no Supabase.'
          : msg,
      )
    } finally {
      setCarregando(false)
    }
  }, [supabase])

  useEffect(() => {
    if (ehGestor) void carregar()
  }, [ehGestor, carregar])

  const sincronizar = useCallback(
    async (referencias: string[], incluirCustos: boolean) => {
      if (empresasOrdenadas.length === 0) return
      setRodando(true)
      setLog([])
      const passos: { slug: string; referencia: string }[] = []
      for (const e of empresasOrdenadas) {
        if (incluirCustos) passos.push({ slug: e.slug, referencia: 'custos' })
        for (const r of referencias) passos.push({ slug: e.slug, referencia: r })
      }
      for (const passo of passos) {
        const rotulo = `${passo.slug.toUpperCase()} · ${passo.referencia === 'custos' ? 'custo médio' : rotuloMes(passo.referencia)}`
        setLog((l) => [...l, `⏳ ${rotulo}…`])
        try {
          const r = await fetch('/api/vendas/sincronizar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empresaSlug: passo.slug, referencia: passo.referencia }),
          })
          const j = await r.json().catch(() => null)
          if (!r.ok || !j || j.erro) throw new Error(j?.erro ?? `HTTP ${r.status}`)
          if (j.exemplo) setUltimoDetalhe(j)
          const resumo =
            passo.referencia === 'custos'
              ? `${j.produtos} produtos (${j.com_custo} com custo)`
              : `${j.vendas_consideradas} vendas · ${formatarMoeda(j.valor_vendas)} · custo ${formatarMoeda(j.custo_vendas ?? 0)} (${j.itens_venda_com_custo ?? 0}/${j.itens_venda ?? 0} itens com custo) · ${j.notas} notas no total`
          setLog((l) => [...l.slice(0, -1), `✓ ${rotulo}: ${resumo}`])
        } catch (e) {
          setLog((l) => [...l.slice(0, -1), `✗ ${rotulo}: ${e instanceof Error ? e.message : 'erro'}`])
        }
      }
      setRodando(false)
      await carregar()
    },
    [empresasOrdenadas, carregar],
  )

  // Ao abrir a tela: se o mês atual não foi importado nas últimas horas, importa sozinho.
  useEffect(() => {
    if (!ehGestor || carregando || erro || autoFeito.current || empresasOrdenadas.length === 0) return
    autoFeito.current = true
    const limite = Date.now() - HORAS_PARA_ATUALIZAR * 3600_000
    const desatualizado = empresasOrdenadas.some((e) => {
      const s = syncs.find((x) => x.empresa_id === e.id && x.referencia === mesAtual)
      return !s || new Date(s.sincronizado_em).getTime() < limite
    })
    if (desatualizado) void sincronizar([mesAtual], false)
  }, [ehGestor, carregando, erro, empresasOrdenadas, syncs, mesAtual, sincronizar])

  const grade = useMemo(() => {
    const vazia = (): Celula => ({
      vendas: 0,
      valor: 0,
      canceladas: 0,
      entreEmpresas: 0,
      entradas: 0,
      custo: 0,
      valorItens: 0,
      itens: 0,
      itensComCusto: 0,
      valorComCusto: 0,
    })
    const g = new Map<string, Celula>()
    for (const n of notas) {
      if (!n.data_emissao) continue
      const chave = `${n.empresa_id}|${n.data_emissao.slice(0, 7)}`
      const c = g.get(chave) ?? vazia()
      if (n.considerar) {
        c.vendas++
        c.valor += Number(n.valor_total)
      }
      if (n.tipo === 'saida' && n.cancelada) c.canceladas++
      if (n.tipo === 'saida' && n.intercompany && !n.cancelada) c.entreEmpresas++
      if (n.tipo === 'entrada') c.entradas++
      g.set(chave, c)
    }
    for (const i of itensVenda) {
      if (!i.data_emissao) continue
      const chave = `${i.empresa_id}|${i.data_emissao.slice(0, 7)}`
      const c = g.get(chave) ?? vazia()
      c.itens++
      c.valorItens += Number(i.valor_total)
      if (Number(i.custo_total) > 0) {
        c.itensComCusto++
        c.custo += Number(i.custo_total)
        c.valorComCusto += Number(i.valor_total)
      }
      g.set(chave, c)
    }
    return g
  }, [notas, itensVenda])

  const syncDe = (empresaId: string, referencia: string) =>
    syncs.find((s) => s.empresa_id === empresaId && s.referencia === referencia)

  if (loading || !profile || !ehGestor) {
    return <div className="flex min-h-screen items-center justify-center bg-base text-muted">Carregando…</div>
  }

  return (
    <div className="flex min-h-screen flex-col bg-base">
      <AppHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <h1 className="font-heading text-2xl font-semibold tracking-wide text-primary">Vendas</h1>
        <p className="mt-1 text-sm text-muted">
          Etapa 1 — importação das notas fiscais do Omie e conferência por mês. A análise de clientes,
          produtos e margem entra na próxima etapa.
        </p>

        <div className="mt-6 rounded-lg border border-white/10 bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-xs font-medium uppercase tracking-wide text-muted">Importação do Omie</p>
            <button
              type="button"
              disabled={rodando || empresasOrdenadas.length === 0}
              onClick={() => void sincronizar([mesAtual], false)}
              className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 hover:bg-white/10 disabled:opacity-50"
            >
              Atualizar mês atual
            </button>
            <button
              type="button"
              disabled={rodando || empresasOrdenadas.length === 0}
              onClick={() => void sincronizar(meses, true)}
              className="rounded-md bg-accent-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-primary-dark disabled:opacity-50"
            >
              {rodando ? 'Importando…' : `Importar tudo (desde ${rotuloMes(INICIO_HISTORICO)}) + custos`}
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">
            Venda = nota fiscal de saída emitida, sem canceladas, devoluções e notas entre RHOCAL e MATSEG.
            O mês atual se atualiza sozinho ao abrir esta tela (se passou de {HORAS_PARA_ATUALIZAR} h).
          </p>
          {log.length > 0 && (
            <ul className="mt-3 space-y-0.5 rounded-md bg-white/5 p-2 font-mono text-xs text-primary/90">
              {log.map((linha, i) => (
                <li key={i}>{linha}</li>
              ))}
            </ul>
          )}
        </div>

        {erro && <p className="mt-4 text-sm text-accent-danger">{erro}</p>}

        <div className="mt-6 overflow-x-auto rounded-lg border border-white/10 bg-surface">
          <table className="w-full text-sm">
            <thead className="bg-surface-alt text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2">Mês</th>
                {empresasOrdenadas.map((e) => (
                  <th key={e.id} className="px-3 py-2 text-right">
                    {e.nome_fantasia}
                  </th>
                ))}
                <th className="px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...meses].reverse().map((ref) => {
                let total = 0
                return (
                  <tr key={ref} className="border-t border-white/10 align-top">
                    <td className="px-3 py-2 font-medium text-primary">{rotuloMes(ref)}</td>
                    {empresasOrdenadas.map((e) => {
                      const c = grade.get(`${e.id}|${ref}`)
                      const s = syncDe(e.id, ref)
                      total += c?.valor ?? 0
                      return (
                        <td key={e.id} className="px-3 py-2 text-right">
                          {c ? (
                            <>
                              <span className="font-mono font-semibold text-primary">{formatarMoeda(c.valor)}</span>
                              <span className="block text-xs text-muted">
                                {c.vendas} vendas
                                {c.canceladas > 0 && ` · ${c.canceladas} canc.`}
                                {c.entreEmpresas > 0 && ` · ${c.entreEmpresas} entre empresas`}
                              </span>
                              {c.itens > 0 && (
                                <span className="block text-xs text-muted">
                                  custo {formatarMoeda(c.custo)}
                                  {c.valorComCusto > 0 &&
                                    ` · margem ${(((c.valorComCusto - c.custo) / c.valorComCusto) * 100).toFixed(1)}%`}
                                  <span className={c.itensComCusto < c.itens ? ' text-amber-300' : ''}>
                                    {' '}
                                    ({c.itensComCusto}/{c.itens} itens c/ custo)
                                  </span>
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-muted">{s ? 'sem notas' : 'não importado'}</span>
                          )}
                          {s?.erro && <span className="block text-xs text-accent-danger">Erro: {s.erro}</span>}
                        </td>
                      )
                    })}
                    <td className="px-3 py-2 text-right font-mono font-semibold text-primary">{formatarMoeda(total)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {carregando && <p className="p-3 text-xs text-muted">Carregando…</p>}
        </div>

        {ultimoDetalhe !== null && (
          <details className="mt-6 rounded-lg border border-white/10 bg-surface p-3 text-xs">
            <summary className="cursor-pointer text-muted">Detalhes técnicos da última importação (para conferência)</summary>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all text-primary/80">
              {JSON.stringify(ultimoDetalhe, null, 2)}
            </pre>
          </details>
        )}
      </main>
    </div>
  )
}
