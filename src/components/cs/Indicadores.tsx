'use client'

import { useMemo, useState } from 'react'
import { useEmpresa } from '@/contexts/EmpresaContext'
import { formatarDataSomente, formatarMoeda } from '@/lib/kanban/formatacao'
import { CANAIS, FASES_ORDEM, FASE_LABELS, RESULTADOS_REPASSE, DESTINOS_REPASSE, type FaseCS } from '@/lib/cs/constantes'
import type { DadosCS } from '@/lib/cs/useDadosCS'

// Janelas móveis ('hoje', '7', '30', '90', 'tudo') ou mês fechado ('mes:AAAA-MM').
type Periodo = string

const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const refMes = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const nomeMes = (ref: string) => {
  const [a, m] = ref.split('-').map(Number)
  return `${NOMES_MES[m - 1]}/${a}`
}

// Limites [inicio, fim) em ISO; fim vazio = até agora.
function limitesPeriodo(periodo: Periodo, agora: Date): { inicio: string; fim: string } {
  if (periodo.startsWith('mes:')) {
    const [a, m] = periodo.slice(4).split('-').map(Number)
    return { inicio: new Date(a, m - 1, 1).toISOString(), fim: new Date(a, m, 1).toISOString() }
  }
  if (periodo === 'hoje') {
    const i = new Date(agora)
    i.setHours(0, 0, 0, 0)
    return { inicio: i.toISOString(), fim: '' }
  }
  if (periodo === 'tudo') return { inicio: '', fim: '' }
  return { inicio: new Date(agora.getTime() - Number(periodo) * MS_DIA).toISOString(), fim: '' }
}

function rotuloPeriodo(periodo: Periodo): string {
  if (periodo.startsWith('mes:')) return nomeMes(periodo.slice(4))
  return { hoje: 'Hoje', '7': 'Últimos 7 dias', '30': 'Últimos 30 dias', '90': 'Últimos 90 dias', tudo: 'Todo o período' }[periodo] ?? periodo
}

const escHtml = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
const MS_DIA = 86_400_000

function contar<T>(itens: T[], chave: (i: T) => string | string[] | null | undefined): [string, number][] {
  const m = new Map<string, number>()
  for (const i of itens) {
    const k = chave(i)
    for (const v of Array.isArray(k) ? k : [k]) {
      const t = v?.toString().trim()
      if (t) m.set(t, (m.get(t) ?? 0) + 1)
    }
  }
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1])
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')
const dia = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function Card({ titulo, valor, sub, alerta }: { titulo: string; valor: string; sub?: string; alerta?: boolean }) {
  return (
    <div className="rounded-lg border border-white/10 bg-surface p-4">
      <p className="text-[11px] uppercase tracking-wide text-muted">{titulo}</p>
      <p className={`mt-1 text-2xl font-semibold ${alerta ? 'text-accent-danger' : 'text-primary'}`}>{valor}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  )
}

function Tabela({ titulo, colunas, linhas }: { titulo: string; colunas: string[]; linhas: (string | number)[][] }) {
  return (
    <section className="rounded-lg border border-white/10 bg-surface p-4">
      <h3 className="mb-2 text-sm font-semibold text-primary">{titulo}</h3>
      {linhas.length === 0 ? (
        <p className="text-xs text-muted">Sem dados no período.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-muted">
                {colunas.map((c) => (
                  <th key={c} className="px-2 py-1 font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {linhas.map((l, i) => (
                <tr key={i} className="border-t border-white/5 text-primary/90">
                  {l.map((v, j) => (
                    <td key={j} className="px-2 py-1">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function Indicadores({ dados }: { dados: DadosCS }) {
  const { empresaAtiva } = useEmpresa()
  const [periodo, setPeriodo] = useState<Periodo>(() => `mes:${refMes(new Date())}`)

  // Meses com algum contato, do mais recente ao mais antigo (sempre inclui o atual).
  const meses = useMemo(() => {
    const atual = refMes(new Date())
    const set = new Set<string>([atual])
    for (const c of dados.contatos) set.add(c.criado_em.slice(0, 7))
    return Array.from(set).sort().reverse()
  }, [dados.contatos])
  const nome = (id: string | null) => (id ? (dados.nomesPorProfileId[id] ?? 'Desconhecido') : '—')
  const meta = dados.config.meta_dia ?? 20

  const d = useMemo(() => {
    const agora = new Date()
    const { inicio, fim } = limitesPeriodo(periodo, agora)
    const noPeriodo = (iso: string) => (!inicio || iso >= inicio) && (!fim || iso < fim)

    const contatos = dados.contatos.filter((c) => c.status !== 'em_andamento' && noPeriodo(c.criado_em))
    const idsContatos = new Set(contatos.map((c) => c.id))
    const contatoPorId = new Map(dados.contatos.map((c) => [c.id, c]))
    const pesquisas = dados.pesquisas.filter((p) => idsContatos.has(p.contato_id))
    const comNota = pesquisas.filter((p) => p.nota !== null)
    const prom = comNota.filter((p) => (p.nota as number) >= 9).length
    const neut = comNota.filter((p) => (p.nota as number) >= 7 && (p.nota as number) <= 8).length
    const det = comNota.filter((p) => (p.nota as number) <= 6).length
    const nps = comNota.length ? Math.round(((prom - det) / comNota.length) * 100) : null
    const media = comNota.length ? comNota.reduce((s, p) => s + (p.nota as number), 0) / comNota.length : null

    const reclam = dados.reclamacoes.filter((r) => noPeriodo(r.aberta_em))
    const abertas = reclam.filter((r) => r.status === 'aberta' || r.status === 'com_a_area')
    const vencidas = abertas.filter((r) => new Date(r.prazo_em) < agora)
    const fechadas = reclam.filter((r) => r.status === 'resolvida' || r.status === 'retorno_dado')
    const comRetorno = reclam.filter((r) => r.retorno_em)
    const noPrazo = comRetorno.filter((r) => (r.retorno_em as string) <= r.prazo_em).length
    const horasMedias = comRetorno.length
      ? comRetorno.reduce((s, r) => s + (new Date(r.retorno_em as string).getTime() - new Date(r.aberta_em).getTime()) / 3_600_000, 0) /
        comRetorno.length
      : null

    const rep = dados.repasses.filter((r) => noPeriodo(r.criado_em))
    const fechados = rep.filter((r) => r.resultado === 'pedido_fechado')
    const encerrados = rep.filter((r) => r.resultado !== 'pendente')

    // Dia a dia
    const porDia = new Map<string, { total: number; resp: number; sem: number; recl: number }>()
    for (const c of contatos) {
      const k = dia(c.criado_em)
      const x = porDia.get(k) ?? { total: 0, resp: 0, sem: 0, recl: 0 }
      x.total += 1
      if (c.status === 'respondeu' || c.status === 'repassado') x.resp += 1
      if (c.status === 'sem_retorno') x.sem += 1
      if (c.status === 'reclamacao_aberta') x.recl += 1
      porDia.set(k, x)
    }
    const dias = Array.from(porDia.entries()).sort((a, b) => b[0].localeCompare(a[0]))

    return { contatos, pesquisas, comNota, prom, neut, det, nps, media, reclam, abertas, vencidas, fechadas, noPrazo, comRetorno, horasMedias, rep, fechados, encerrados, dias, contatoPorId }
  }, [dados, periodo])

  const respondeu = d.contatos.filter((c) => c.status === 'respondeu' || c.status === 'reclamacao_aberta' || c.status === 'repassado').length
  const semRetorno = d.contatos.filter((c) => c.status === 'sem_retorno').length
  const valorFechado = d.fechados.reduce((s, r) => s + (r.valor ?? 0), 0)
  const diasMeta = d.dias.filter(([, v]) => v.total >= meta).length

  function exportarCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const pesquisaPorContato = new Map(d.pesquisas.map((p) => [p.contato_id, p]))
    const linhas = [
      ['Data', 'Cliente', 'CNPJ', 'Fase', 'Canal', 'Status', 'Atendente', 'Nota', 'Motivos da nota', 'P1 palavra', 'P2 motivos', 'Outros fornecedores', 'Fornecedor', 'P4 mudaria', 'P5 origem', 'Próx. reposição', 'Observação'],
      ...d.contatos.map((c) => {
        const p = pesquisaPorContato.get(c.id)
        return [
          formatarDataSomente(c.criado_em), c.cliente_nome, c.cliente_cnpj ?? '', FASE_LABELS[c.fase as FaseCS] ?? c.fase,
          c.canal ?? '', c.status, nome(c.usuario_id), p?.nota ?? '', (p?.motivos ?? []).join('; '), p?.p1_palavra ?? '',
          (p?.p2_motivos ?? []).join('; '), p?.p3_outros_fornecedores === null || p === undefined ? '' : p.p3_outros_fornecedores ? 'Sim' : 'Não',
          p?.p3_nome ?? '', p?.p4_mudaria ?? '', p?.p5_origem ?? '', p?.proxima_reposicao ?? '', c.observacao ?? '',
        ]
      }),
    ]
    const csv = '﻿' + linhas.map((l) => l.map(esc).join(';')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `cs-contatos-${rotuloPeriodo(periodo).replace(/[^\w-]+/g, '-')}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const porFase = FASES_ORDEM.map((f) => {
    const cs = d.contatos.filter((c) => c.fase === f)
    const notas = d.pesquisas.filter((p) => p.nota !== null && cs.some((c) => c.id === p.contato_id))
    const m = notas.length ? (notas.reduce((s, p) => s + (p.nota as number), 0) / notas.length).toFixed(1) : '—'
    return [FASE_LABELS[f], cs.length, pct(cs.filter((c) => c.status !== 'sem_retorno').length, cs.length), cs.filter((c) => c.status === 'sem_retorno').length, m]
  }).filter((l) => (l[1] as number) > 0)

  const atendentes = Array.from(new Set(d.contatos.map((c) => c.usuario_id))).map((id) => {
    const cs = d.contatos.filter((c) => c.usuario_id === id)
    return [nome(id), cs.length, cs.filter((c) => c.status !== 'sem_retorno').length, cs.filter((c) => c.status === 'sem_retorno').length, d.reclam.filter((r) => r.criado_por === id).length, d.rep.filter((r) => r.criado_por === id).length]
  })

  const resumo: { titulo: string; valor: string; sub?: string; alerta?: boolean }[] = [
    { titulo: 'Contatos feitos', valor: String(d.contatos.length), sub: `${diasMeta} dia(s) com meta de ${meta} batida` },
    { titulo: 'Taxa de resposta', valor: pct(respondeu, d.contatos.length), sub: `${respondeu} responderam · ${semRetorno} sem retorno` },
    { titulo: 'NPS', valor: d.nps === null ? '—' : String(d.nps), sub: `${d.prom} promotores · ${d.neut} neutros · ${d.det} detratores` },
    { titulo: 'Nota média', valor: d.media === null ? '—' : d.media.toFixed(1), sub: `${d.comNota.length} pesquisa(s) com nota` },
    { titulo: 'Reclamações abertas', valor: String(d.abertas.length), sub: `${d.reclam.length} no período` },
    { titulo: 'Reclamações vencidas', valor: String(d.vencidas.length), alerta: d.vencidas.length > 0, sub: `${d.fechadas.length} resolvidas` },
    {
      titulo: 'Retorno no prazo',
      valor: pct(d.noPrazo, d.comRetorno.length),
      sub: d.horasMedias === null ? 'Sem retornos ainda' : `Média de ${d.horasMedias.toFixed(0)} h até o retorno`,
    },
    { titulo: 'Repasses', valor: String(d.rep.length), sub: `${d.rep.filter((r) => r.resultado === 'pendente').length} pendentes` },
    { titulo: 'Repasses que fecharam', valor: pct(d.fechados.length, d.encerrados.length), sub: `${d.fechados.length} pedido(s) fechado(s)` },
    { titulo: 'Valor fechado em repasses', valor: formatarMoeda(valorFechado) },
  ]

  const tabelas: { titulo: string; colunas: string[]; linhas: (string | number)[][] }[] = [
    {
      titulo: 'Por dia',
      colunas: ['Dia', 'Contatos', 'Responderam', 'Sem retorno', 'Reclamações', 'Meta'],
      linhas: d.dias.slice(0, 31).map(([k, v]) => [k.split('-').reverse().join('/'), v.total, v.resp, v.sem, v.recl, v.total >= meta ? '✓' : `${v.total}/${meta}`]),
    },
    { titulo: 'Por fase', colunas: ['Fase', 'Contatos', 'Resposta', 'Sem retorno', 'Nota média'], linhas: porFase },
    { titulo: 'Por atendente', colunas: ['Atendente', 'Contatos', 'Com retorno', 'Sem retorno', 'Reclamações', 'Repasses'], linhas: atendentes },
    { titulo: 'Por canal', colunas: ['Canal', 'Contatos'], linhas: contar(d.contatos, (c) => CANAIS.find((x) => x.valor === c.canal)?.label ?? c.canal) },
    {
      titulo: 'Distribuição das notas',
      colunas: ['Nota', 'Quantidade'],
      linhas: contar(d.comNota, (p) => String(p.nota)).sort((a, b) => Number(b[0]) - Number(a[0])),
    },
    { titulo: 'Motivos das notas', colunas: ['Motivo', 'Vezes'], linhas: contar(d.pesquisas, (p) => p.motivos) },
    { titulo: 'P1 · Palavra que descreve a marca', colunas: ['Palavra', 'Vezes'], linhas: contar(d.pesquisas, (p) => p.p1_palavra?.toLowerCase()).slice(0, 15) },
    { titulo: 'P2 · Por que escolheu', colunas: ['Motivo', 'Vezes'], linhas: contar(d.pesquisas, (p) => p.p2_motivos) },
    {
      titulo: 'P3 · Compra de outros fornecedores',
      colunas: ['Fornecedor', 'Vezes'],
      linhas: [['Responderam que SIM', d.pesquisas.filter((p) => p.p3_outros_fornecedores === true).length], ...contar(d.pesquisas, (p) => p.p3_nome).slice(0, 10)],
    },
    { titulo: 'P5 · Como conheceu', colunas: ['Origem', 'Vezes'], linhas: contar(d.pesquisas, (p) => p.p5_origem) },
    { titulo: 'Reclamações por categoria', colunas: ['Categoria', 'Quantidade'], linhas: contar(d.reclam, (r) => r.categoria) },
    { titulo: 'Reclamações por área', colunas: ['Área', 'Quantidade'], linhas: contar(d.reclam, (r) => r.area_responsavel) },
    {
      titulo: 'Repasses por destino',
      colunas: ['Destino', 'Total', 'Fechados', 'Pendentes'],
      linhas: DESTINOS_REPASSE.map((x) => {
        const r = d.rep.filter((i) => i.destino === x.valor)
        return [x.label, r.length, r.filter((i) => i.resultado === 'pedido_fechado').length, r.filter((i) => i.resultado === 'pendente').length]
      }).filter((l) => (l[1] as number) > 0),
    },
    {
      titulo: 'Repasses por resultado',
      colunas: ['Resultado', 'Quantidade'],
      linhas: RESULTADOS_REPASSE.map((x) => [x.label, d.rep.filter((i) => i.resultado === x.valor).length]).filter((l) => (l[1] as number) > 0),
    },
  ]

  // Relatório pronto para imprimir / salvar em PDF (nova janela, fundo branco).
  function abrirRelatorio() {
    const empresa = empresaAtiva?.nome_fantasia ?? ''
    const cards = resumo
      .map((c) => `<div class="card"><div class="t">${escHtml(c.titulo)}</div><div class="v${c.alerta ? ' a' : ''}">${escHtml(c.valor)}</div>${c.sub ? `<div class="s">${escHtml(c.sub)}</div>` : ''}</div>`)
      .join('')
    const secoes = tabelas
      .filter((t) => t.linhas.length > 0)
      .map(
        (t) =>
          `<section><h2>${escHtml(t.titulo)}</h2><table><thead><tr>${t.colunas.map((c) => `<th>${escHtml(c)}</th>`).join('')}</tr></thead><tbody>${t.linhas
            .map((l) => `<tr>${l.map((v) => `<td>${escHtml(v)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></section>`,
      )
      .join('')
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório CS · ${escHtml(rotuloPeriodo(periodo))}</title>
<style>
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;margin:24px;font-size:12px}
h1{font-size:20px;margin:0}.sub{color:#666;margin:4px 0 16px}
.cards{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:16px}
.card{border:1px solid #ddd;border-radius:6px;padding:8px}.t{font-size:10px;text-transform:uppercase;color:#777}
.v{font-size:18px;font-weight:bold;margin-top:2px}.v.a{color:#c0392b}.s{font-size:10px;color:#777}
.grid{columns:2;column-gap:16px}section{break-inside:avoid;margin-bottom:14px}
h2{font-size:13px;margin:0 0 4px;border-bottom:2px solid #F1592A;padding-bottom:2px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:3px 4px;border-bottom:1px solid #eee}th{color:#666;font-weight:normal}
.rod{margin-top:16px;color:#999;font-size:10px}@media print{body{margin:10mm}button{display:none}}
</style></head><body>
<button onclick="window.print()" style="float:right;padding:6px 12px">Imprimir / salvar PDF</button>
<h1>Relatório do CS${empresa ? ` · ${escHtml(empresa)}` : ''}</h1>
<div class="sub">Período: ${escHtml(rotuloPeriodo(periodo))} · gerado em ${escHtml(new Date().toLocaleString('pt-BR'))}</div>
<div class="cards">${cards}</div>
<div class="grid">${secoes}</div>
<div class="rod">Contatos considerados: atendimentos finalizados no período. NPS = % promotores (9–10) − % detratores (0–6).</div>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script>
</body></html>`
    const janela = window.open('', '_blank')
    if (!janela) {
      alert('O navegador bloqueou a nova janela. Libere pop-ups para o CRM e tente de novo.')
      return
    }
    janela.document.write(html)
    janela.document.close()
  }

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-primary">Indicadores do CS · {rotuloPeriodo(periodo)}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select value={periodo} onChange={(e) => setPeriodo(e.target.value)} className="input-field rounded-md px-2.5 py-1.5 text-sm">
            <optgroup label="Mês">
              {meses.map((m) => (
                <option key={m} value={`mes:${m}`}>
                  {nomeMes(m)}
                  {m === refMes(new Date()) ? ' (atual)' : ''}
                </option>
              ))}
            </optgroup>
            <optgroup label="Janela móvel">
              <option value="hoje">Hoje</option>
              <option value="7">Últimos 7 dias</option>
              <option value="30">Últimos 30 dias</option>
              <option value="90">Últimos 90 dias</option>
              <option value="tudo">Todo o período</option>
            </optgroup>
          </select>
          <button onClick={abrirRelatorio} className="rounded-md bg-accent-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-primary-dark">
            📄 Relatório do período (PDF)
          </button>
          <button onClick={exportarCsv} className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 hover:bg-white/10">
            ⬇ Exportar contatos (CSV)
          </button>
        </div>
      </div>

      {/* ===== SINTÉTICO ===== */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {resumo.map((c) => (
          <Card key={c.titulo} titulo={c.titulo} valor={c.valor} sub={c.sub} alerta={c.alerta} />
        ))}
      </div>

      {/* ===== ANALÍTICO ===== */}
      <div className="grid gap-4 lg:grid-cols-2">
        {tabelas.map((t) => (
          <Tabela key={t.titulo} titulo={t.titulo} colunas={t.colunas} linhas={t.linhas} />
        ))}
      </div>

      <Tabela
        titulo="Contatos detalhados (mais recentes primeiro)"
        colunas={['Data', 'Cliente', 'Fase', 'Status', 'Atendente', 'Nota', 'Observação']}
        linhas={d.contatos.slice(0, 200).map((c) => [
          formatarDataSomente(c.criado_em), c.cliente_nome, FASE_LABELS[c.fase as FaseCS] ?? c.fase, c.status.replace(/_/g, ' '), nome(c.usuario_id),
          d.pesquisas.find((p) => p.contato_id === c.id)?.nota ?? '—', c.observacao ?? '',
        ])}
      />
    </div>
  )
}
