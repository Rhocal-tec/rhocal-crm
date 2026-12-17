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


  // Apresentação mensal: páginas A4 na horizontal (uma por assunto), prontas para
  // imprimir ou salvar em PDF. Usa os mesmos números das telas de Indicadores.
  function abrirApresentacao() {
    const empresa = empresaAtiva?.nome_fantasia ?? 'CS'
    const cor = empresaAtiva?.slug === 'matseg' ? '#E0A800' : '#F1592A'
    const mes = rotuloPeriodo(periodo)
    const geradoEm = new Date().toLocaleString('pt-BR')

    const barras = (linhas: [string, number][], max = 8) => {
      const top = linhas.slice(0, max)
      const maior = Math.max(1, ...top.map((l) => l[1]))
      if (top.length === 0) return '<p class="vazio">Sem dados no período.</p>'
      return top
        .map(
          ([r, v]) =>
            `<div class="barra"><span class="rot">${escHtml(r)}</span><span class="trilho"><span class="cheio" style="width:${Math.max(3, Math.round((v / maior) * 100))}%"></span></span><span class="num">${v}</span></div>`,
        )
        .join('')
    }
    const kpi = (titulo: string, valor: string, sub?: string, alerta?: boolean) =>
      `<div class="kpi"><div class="kt">${escHtml(titulo)}</div><div class="kv${alerta ? ' al' : ''}">${escHtml(valor)}</div>${sub ? `<div class="ks">${escHtml(sub)}</div>` : ''}</div>`
    const tabela = (colunas: string[], linhas: (string | number)[][]) =>
      linhas.length === 0
        ? '<p class="vazio">Sem dados no período.</p>'
        : `<table><thead><tr>${colunas.map((c) => `<th>${escHtml(c)}</th>`).join('')}</tr></thead><tbody>${linhas
            .map((l) => `<tr>${l.map((v) => `<td>${escHtml(v)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>`
    const slide = (titulo: string, corpo: string, n: number) =>
      `<section class="slide"><header><h2>${escHtml(titulo)}</h2><span>${escHtml(empresa)} · ${escHtml(mes)}</span></header><div class="corpo">${corpo}</div><footer><span>Relatório mensal do CS</span><span>${n}</span></footer></section>`

    const porDiaOrdenado = [...d.dias].sort((a, b) => a[0].localeCompare(b[0])).slice(-31)
    const maxDia = Math.max(meta, ...porDiaOrdenado.map(([, v]) => v.total), 1)
    const colunasDia = porDiaOrdenado
      .map(
        ([k, v]) =>
          `<div class="col"><div class="pilha"><div class="pino${v.total >= meta ? ' ok' : ''}" style="height:${Math.round((v.total / maxDia) * 100)}%"></div></div><div class="eixo">${escHtml(k.slice(8))}</div></div>`,
      )
      .join('')
    const linhaMeta = Math.round((meta / maxDia) * 100)

    const faixaNps =
      d.comNota.length === 0
        ? '<p class="vazio">Nenhuma pesquisa com nota no período.</p>'
        : `<div class="nps"><div class="det" style="flex:${Math.max(d.det, 0.0001)}">${d.det} detratores</div><div class="neu" style="flex:${Math.max(d.neut, 0.0001)}">${d.neut} neutros</div><div class="pro" style="flex:${Math.max(d.prom, 0.0001)}">${d.prom} promotores</div></div>`

    const slides = [
      `<section class="slide capa"><div class="faixa"></div><div class="capa-txt"><p class="eyebrow">${escHtml(empresa)}</p><h1>Relatório mensal<br/>do CS</h1><p class="mes">${escHtml(mes)}</p><p class="ger">Pós-venda e relacionamento com o cliente · gerado em ${escHtml(geradoEm)}</p></div></section>`,
      slide(
        'Visão geral',
        `<div class="kpis g4">${kpi('Contatos feitos', String(d.contatos.length), `${diasMeta} dia(s) com meta de ${meta} batida`)}${kpi('Taxa de resposta', pct(respondeu, d.contatos.length), `${respondeu} responderam · ${semRetorno} sem retorno`)}${kpi('NPS', d.nps === null ? '—' : String(d.nps), `${d.comNota.length} pesquisa(s) com nota`)}${kpi('Nota média', d.media === null ? '—' : d.media.toFixed(1), 'de 0 a 10')}</div><div class="kpis g4">${kpi('Reclamações no período', String(d.reclam.length), `${d.abertas.length} abertas · ${d.fechadas.length} resolvidas`)}${kpi('Reclamações vencidas', String(d.vencidas.length), 'prazo de retorno estourado', d.vencidas.length > 0)}${kpi('Repasses', String(d.rep.length), `${d.rep.filter((r) => r.resultado === 'pendente').length} pendentes`)}${kpi('Valor fechado em repasses', formatarMoeda(valorFechado), `${d.fechados.length} pedido(s) fechado(s)`)}</div>`,
        2,
      ),
      slide(
        'Atendimento',
        `<div class="duas"><div><h3>Contatos por dia <small>(linha tracejada = meta de ${meta})</small></h3><div class="grafico"><div class="meta" style="bottom:${linhaMeta}%"></div>${colunasDia || '<p class="vazio">Sem contatos no período.</p>'}</div></div><div><h3>Por fase</h3>${tabela(['Fase', 'Contatos', 'Resposta', 'Sem retorno', 'Nota'], porFase)}<h3>Por canal</h3>${barras(contar(d.contatos, (c) => CANAIS.find((x) => x.valor === c.canal)?.label ?? c.canal) as [string, number][], 6)}</div></div>`,
        3,
      ),
      slide(
        'Equipe',
        `<div class="uma">${tabela(['Atendente', 'Contatos', 'Com retorno', 'Sem retorno', 'Reclamações', 'Repasses'], atendentes)}</div>`,
        4,
      ),
      slide(
        'Satisfação dos clientes',
        `<div class="kpis g3">${kpi('NPS', d.nps === null ? '—' : String(d.nps), '% promotores − % detratores')}${kpi('Nota média', d.media === null ? '—' : d.media.toFixed(1), `${d.comNota.length} pesquisa(s)`)}${kpi('Promotores', pct(d.prom, d.comNota.length), 'notas 9 e 10')}</div>${faixaNps}<div class="duas"><div><h3>Distribuição das notas</h3>${barras(contar(d.comNota, (p) => String(p.nota)).sort((a, b) => Number(b[0]) - Number(a[0])) as [string, number][], 11)}</div><div><h3>Motivos das notas</h3>${barras(contar(d.pesquisas, (p) => p.motivos) as [string, number][], 8)}</div></div>`,
        5,
      ),
      slide(
        'O que os clientes dizem',
        `<div class="tres"><div><h3>Uma palavra que descreve a marca</h3>${barras(contar(d.pesquisas, (p) => p.p1_palavra?.toLowerCase()) as [string, number][], 8)}</div><div><h3>Por que escolheram</h3>${barras(contar(d.pesquisas, (p) => p.p2_motivos) as [string, number][], 8)}</div><div><h3>Como conheceram</h3>${barras(contar(d.pesquisas, (p) => p.p5_origem) as [string, number][], 8)}</div></div>`,
        6,
      ),
      slide(
        'Reclamações',
        `<div class="kpis g4">${kpi('No período', String(d.reclam.length))}${kpi('Abertas', String(d.abertas.length))}${kpi('Vencidas', String(d.vencidas.length), undefined, d.vencidas.length > 0)}${kpi('Retorno no prazo', pct(d.noPrazo, d.comRetorno.length), d.horasMedias === null ? 'Sem retornos ainda' : `média de ${d.horasMedias.toFixed(0)} h`)}</div><div class="duas"><div><h3>Por categoria</h3>${barras(contar(d.reclam, (r) => r.categoria) as [string, number][], 8)}</div><div><h3>Por área responsável</h3>${barras(contar(d.reclam, (r) => r.area_responsavel) as [string, number][], 8)}</div></div>`,
        7,
      ),
      slide(
        'Repasses para vendas',
        `<div class="kpis g4">${kpi('Repasses', String(d.rep.length))}${kpi('Pendentes', String(d.rep.filter((r) => r.resultado === 'pendente').length))}${kpi('Fecharam pedido', pct(d.fechados.length, d.encerrados.length), `${d.fechados.length} pedido(s)`)}${kpi('Valor fechado', formatarMoeda(valorFechado))}</div><div class="duas"><div><h3>Por destino</h3>${tabela(['Destino', 'Total', 'Fechados', 'Pendentes'], DESTINOS_REPASSE.map((x) => {
          const r = d.rep.filter((i) => i.destino === x.valor)
          return [x.label, r.length, r.filter((i) => i.resultado === 'pedido_fechado').length, r.filter((i) => i.resultado === 'pendente').length]
        }).filter((l) => (l[1] as number) > 0))}</div><div><h3>Por resultado</h3>${barras(RESULTADOS_REPASSE.map((x) => [x.label, d.rep.filter((i) => i.resultado === x.valor).length] as [string, number]).filter((l) => l[1] > 0), 8)}</div></div>`,
        8,
      ),
    ].join('')

    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Apresentação CS · ${escHtml(empresa)} · ${escHtml(mes)}</title>
<style>
@page{size:A4 landscape;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
:root{--cor:${cor}}
body{margin:0;background:#e9e9ec;font-family:Arial,Helvetica,sans-serif;color:#1d1d22}
.barra-topo{position:sticky;top:0;z-index:5;background:#1d1d22;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;justify-content:space-between;font-size:13px}
.barra-topo button{background:var(--cor);color:#fff;border:0;border-radius:6px;padding:8px 16px;font-size:13px;font-weight:bold;cursor:pointer}
.slide{width:297mm;height:210mm;margin:16px auto;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.2);padding:14mm 16mm;display:flex;flex-direction:column;page-break-after:always;break-after:page;overflow:hidden;position:relative}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid var(--cor);padding-bottom:6px;margin-bottom:10mm}
header h2{margin:0;font-size:26px}header span{color:#777;font-size:12px}
.corpo{flex:1;display:flex;flex-direction:column;gap:8mm}
footer{display:flex;justify-content:space-between;color:#999;font-size:10px;margin-top:6mm}
.capa{background:#15151a;color:#fff;justify-content:center}
.capa .faixa{position:absolute;left:0;top:0;bottom:0;width:14mm;background:var(--cor)}
.capa-txt{padding-left:18mm}
.eyebrow{text-transform:uppercase;letter-spacing:4px;color:var(--cor);font-weight:bold;margin:0 0 8mm}
.capa h1{font-size:54px;line-height:1.05;margin:0 0 8mm}
.mes{font-size:28px;margin:0 0 4mm;text-transform:capitalize}.ger{color:#aaa;font-size:13px;margin:0}
.kpis{display:grid;gap:6mm}.g4{grid-template-columns:repeat(4,1fr)}.g3{grid-template-columns:repeat(3,1fr)}
.kpi{border:1px solid #e1e1e6;border-top:4px solid var(--cor);border-radius:6px;padding:5mm}
.kt{font-size:11px;text-transform:uppercase;color:#777;letter-spacing:.5px}.kv{font-size:38px;font-weight:bold;margin:2mm 0}.kv.al{color:#c0392b}.ks{font-size:11px;color:#777}
.duas{display:grid;grid-template-columns:1fr 1fr;gap:10mm}.tres{display:grid;grid-template-columns:repeat(3,1fr);gap:8mm}.uma{max-width:100%}
h3{font-size:14px;margin:0 0 3mm}h3 small{font-weight:normal;color:#888;font-size:11px}
.barra{display:grid;grid-template-columns:34% 1fr 30px;gap:6px;align-items:center;margin-bottom:5px;font-size:12px}
.rot{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.trilho{background:#eee;border-radius:4px;height:12px;display:block}
.cheio{background:var(--cor);height:12px;border-radius:4px;display:block}.num{text-align:right;font-weight:bold}
table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:5mm}th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #eee}th{color:#777;font-weight:normal;font-size:11px}
.vazio{color:#999;font-size:12px}
.grafico{position:relative;height:62mm;display:flex;align-items:flex-end;gap:3px;border-bottom:1px solid #ccc;padding-bottom:0}
.col{flex:1;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end}
.pilha{width:100%;flex:1;display:flex;align-items:flex-end}.pino{width:100%;background:#c9c9d1;border-radius:3px 3px 0 0}.pino.ok{background:var(--cor)}
.eixo{font-size:8px;color:#888;margin-top:2px}
.meta{position:absolute;left:0;right:0;border-top:2px dashed #555;height:0}
.nps{display:flex;height:11mm;border-radius:6px;overflow:hidden;color:#fff;font-size:12px;font-weight:bold}
.nps div{display:flex;align-items:center;justify-content:center;min-width:24mm}
.det{background:#c0392b}.neu{background:#9a9aa5}.pro{background:#2e9e5b}
@media print{body{background:#fff}.barra-topo{display:none}.slide{margin:0;box-shadow:none}}
</style></head><body>
<div class="barra-topo"><span>Apresentação mensal do CS · ${escHtml(empresa)} · ${escHtml(mes)} — na janela de impressão, escolha <b>Salvar como PDF</b> ou a impressora, papel A4 na horizontal, sem margens.</span><button onclick="window.print()">Imprimir / salvar PDF</button></div>
${slides}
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
          <button onClick={abrirApresentacao} className="rounded-md bg-accent-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-primary-dark">
            📊 Apresentação mensal (imprimir)
          </button>
          <button onClick={abrirRelatorio} className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 hover:bg-white/10">
            📄 Relatório em tabelas (PDF)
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
