'use client'

import { Fragment, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { formatarCnpjInput, formatarDataSomente, formatarMoeda } from '@/lib/kanban/formatacao'
import {
  baixarCsv,
  curvaABC,
  porProduto,
  produtosComprados,
  type LinhaCliente,
  type LinhaFornecedor,
  type LinhaNaoVendido,
  type LinhaParado,
  type LinhaProduto,
  type LinhaVendedor,
  type OrigemCusto,
} from '@/lib/vendas/analise'

const ORIGEM_ROTULO: Record<string, string> = {
  nota: 'custo do Omie na venda',
  ref: 'referência',
  compra: 'NF de entrada',
  cmc: 'custo médio atual',
  crm: 'CRM',
}

function margemCor(m: number | null): string {
  if (m === null) return 'text-muted'
  if (m < 15) return 'text-accent-danger'
  if (m < 30) return 'text-amber-300'
  return 'text-accent-success'
}
const pctTxt = (m: number | null) => (m === null ? '—' : `${m.toFixed(1)}%`)
const origensTxt = (o: OrigemCusto[]) => o.map((x) => (x ? ORIGEM_ROTULO[x] : '')).filter(Boolean).join(', ')
const qtdTxt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })

function Busca({ valor, onChange, placeholder }: { valor: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <input
      value={valor}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full max-w-xs rounded-md border border-white/15 bg-surface px-3 py-1.5 text-sm text-primary outline-none focus:border-accent-primary"
    />
  )
}

function BotaoExportar({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 hover:bg-white/10"
    >
      ⬇ Exportar Excel
    </button>
  )
}

const th = 'px-2 py-2 font-medium'
const td = 'px-2 py-2'
const tabela = 'w-full text-sm'
const caixa = 'overflow-x-auto rounded-lg border border-white/10 bg-surface'
const cabeca = 'bg-surface-alt text-left text-xs text-muted'

// ===================== PRODUTOS =====================

export function AbaProdutos({
  linhas,
  totalFaturado,
  precoCompra,
}: {
  linhas: LinhaProduto[]
  totalFaturado: number
  precoCompra: Map<string, number> // código do produto -> último preço de compra
}) {
  const [busca, setBusca] = useState('')
  const [ordem, setOrdem] = useState<'valor' | 'quantidade' | 'margem'>('valor')
  const [aberto, setAberto] = useState<string | null>(null)

  const visiveis = useMemo(() => {
    const t = busca.trim().toUpperCase()
    const f = t ? linhas.filter((l) => l.descricao.toUpperCase().includes(t) || (l.codigo ?? '').toUpperCase().includes(t)) : linhas
    return [...f].sort((a, b) =>
      ordem === 'quantidade' ? b.quantidade - a.quantidade : ordem === 'margem' ? (b.margem ?? -999) - (a.margem ?? -999) : b.faturado - a.faturado,
    )
  }, [linhas, busca, ordem])

  function exportar() {
    baixarCsv(
      'vendas-produtos',
      ['Produto', 'Código', 'Quantidade', 'Faturado', '% do total', 'Preço médio', 'Preço mín.', 'Preço máx.', 'Última entrada (custo real un.)', 'Custo usado (un.)', 'Custo Omie na venda (un.)', 'Margem %', 'Clientes', 'Vendas', 'Origem do custo'],
      visiveis.map((l) => [
        l.descricao,
        l.codigo,
        l.quantidade,
        l.faturado,
        totalFaturado ? (l.faturado / totalFaturado) * 100 : 0,
        l.precoMedio,
        l.precoMin,
        l.precoMax,
        l.codigo ? precoCompra.get(l.codigo.trim().toUpperCase()) ?? null : null,
        l.custoMedio,
        l.custoOmie,
        l.margem,
        l.clientes,
        l.vendas,
        origensTxt(l.origens),
      ]),
    )
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar produto ou código" />
        <select value={ordem} onChange={(e) => setOrdem(e.target.value as typeof ordem)} className="rounded-md border border-white/15 bg-surface px-2 py-1.5 text-sm text-primary">
          <option value="valor">Mais vendidos em valor</option>
          <option value="quantidade">Mais vendidos em quantidade</option>
          <option value="margem">Maior margem</option>
        </select>
        <span className="text-xs text-muted">{visiveis.length} produtos</span>
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Produto</th>
              <th className={`${th} text-right`}>Qtd.</th>
              <th className={`${th} text-right`}>Faturado</th>
              <th className={`${th} text-right`}>% total</th>
              <th className={`${th} text-right`}>Preço médio</th>
              <th className={`${th} text-right`} title="Custo real da última NF de entrada (produto + IPI + ST + frete + seguro + outras − desconto)">Últ. entrada</th>
              <th className={`${th} text-right`} title="Custo usado na margem: NF de entrada anterior à venda">Custo usado</th>
              <th className={`${th} text-right`} title="Custo médio do estoque no Omie na hora da venda">Custo Omie</th>
              <th className={`${th} text-right`}>Margem</th>
              <th className={`${th} text-right`}>Clientes</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l, idx) => (
              <Fragment key={l.chave}>
                <tr className="cursor-pointer border-t border-white/10 hover:bg-white/5" onClick={() => setAberto(aberto === l.chave ? null : l.chave)}>
                  <td className={`${td} text-muted`}>{idx + 1}</td>
                  <td className={td}>
                    <span className="text-primary">{l.descricao}</span>
                    <span className="block text-xs text-muted">
                      {l.codigo ?? 's/ código'} · preço {formatarMoeda(l.precoMin)} a {formatarMoeda(l.precoMax)}
                      {l.semCusto > 0 && <span className="text-amber-300"> · {formatarMoeda(l.semCusto)} sem custo</span>}
                    </span>
                  </td>
                  <td className={`${td} text-right font-mono`}>{qtdTxt(l.quantidade)}</td>
                  <td className={`${td} text-right font-mono text-primary`}>{formatarMoeda(l.faturado)}</td>
                  <td className={`${td} text-right text-muted`}>{totalFaturado ? ((l.faturado / totalFaturado) * 100).toFixed(1) : 0}%</td>
                  <td className={`${td} text-right font-mono`}>{formatarMoeda(l.precoMedio)}</td>
                  <td className={`${td} text-right font-mono text-muted`}>
                    {(() => {
                      const pc = l.codigo ? precoCompra.get(l.codigo.trim().toUpperCase()) : undefined
                      return pc ? formatarMoeda(pc) : '—'
                    })()}
                  </td>
                  <td className={`${td} text-right font-mono`} title={origensTxt(l.origens)}>
                    {l.custoMedio !== null ? formatarMoeda(l.custoMedio) : '—'}
                  </td>
                  <td className={`${td} text-right font-mono text-muted`}>
                    {l.custoOmie !== null ? formatarMoeda(l.custoOmie) : '—'}
                    {l.custoOmie !== null && l.custoMedio !== null && l.custoOmie > 0 && Math.abs(l.custoMedio - l.custoOmie) / l.custoOmie > 0.02 && (
                      <span className={`block text-[10px] ${l.custoMedio > l.custoOmie ? 'text-amber-300' : 'text-accent-success'}`}>
                        {l.custoMedio > l.custoOmie ? '+' : ''}
                        {(((l.custoMedio - l.custoOmie) / l.custoOmie) * 100).toFixed(0)}% usado
                      </span>
                    )}
                  </td>
                  <td className={`${td} text-right font-mono ${margemCor(l.margem)}`}>{pctTxt(l.margem)}</td>
                  <td className={`${td} text-right`}>{l.clientes}</td>
                </tr>
                {aberto === l.chave && (
                  <tr className="bg-white/5">
                    <td colSpan={11} className="px-4 py-3">
                      <p className="mb-1 text-xs text-muted">
                        Quem comprou{l.origens.length > 0 && ` · custo vindo de: ${origensTxt(l.origens)}`}
                      </p>
                      <ul className="space-y-0.5 text-xs">
                        {l.itens
                          .slice()
                          .sort((a, b) => (a.data_emissao ?? '') < (b.data_emissao ?? '') ? 1 : -1)
                          .map((i) => (
                            <li key={i.id} className="text-primary/90">
                              {formatarDataSomente(i.data_emissao)} · {i.parte_nome ?? '—'} · {qtdTxt(Number(i.quantidade))} × {formatarMoeda(Number(i.valor_unitario))} ={' '}
                              {formatarMoeda(Number(i.valor_total))}
                              {i.origem ? ` · custo ${formatarMoeda(i.custo)}` : ' · sem custo'}
                            </li>
                          ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted">
                  Nenhuma venda no período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== CLIENTES =====================

export function AbaClientes({ linhas, totalFaturado }: { linhas: LinhaCliente[]; totalFaturado: number }) {
  const [busca, setBusca] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)

  const visiveis = useMemo(() => {
    const t = busca.trim().toUpperCase()
    const d = busca.replace(/\D/g, '')
    if (!t) return linhas
    return linhas.filter((l) => l.nome.toUpperCase().includes(t) || (d.length >= 3 && (l.cnpj ?? '').includes(d)))
  }, [linhas, busca])

  function exportar() {
    baixarCsv(
      'vendas-clientes',
      ['Cliente', 'CNPJ', 'Vendas', 'Faturado', '% do total', 'Ticket médio', 'Margem %', 'Produtos diferentes', 'Última compra'],
      visiveis.map((l) => [
        l.nome,
        l.cnpj ? formatarCnpjInput(l.cnpj) : null,
        l.vendas,
        l.faturado,
        totalFaturado ? (l.faturado / totalFaturado) * 100 : 0,
        l.ticket,
        l.margem,
        l.produtos,
        l.ultimaCompra ? formatarDataSomente(l.ultimaCompra) : null,
      ]),
    )
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar cliente ou CNPJ" />
        <span className="text-xs text-muted">{visiveis.length} clientes</span>
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Cliente</th>
              <th className={`${th} text-right`}>Vendas</th>
              <th className={`${th} text-right`}>Faturado</th>
              <th className={`${th} text-right`}>% total</th>
              <th className={`${th} text-right`}>Ticket</th>
              <th className={`${th} text-right`}>Margem</th>
              <th className={`${th} text-right`}>Última compra</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l, idx) => {
              const produtos = aberto === l.chave ? porProduto(l.itens) : []
              return (
                <Fragment key={l.chave}>
                  <tr className="cursor-pointer border-t border-white/10 hover:bg-white/5" onClick={() => setAberto(aberto === l.chave ? null : l.chave)}>
                    <td className={`${td} text-muted`}>{idx + 1}</td>
                    <td className={td}>
                      <span className="text-primary">{l.nome}</span>
                      <span className="block text-xs text-muted">
                        {l.cnpj ? formatarCnpjInput(l.cnpj) : 's/ CNPJ'} · {l.produtos} produtos diferentes
                      </span>
                    </td>
                    <td className={`${td} text-right`}>{l.vendas}</td>
                    <td className={`${td} text-right font-mono text-primary`}>{formatarMoeda(l.faturado)}</td>
                    <td className={`${td} text-right text-muted`}>{totalFaturado ? ((l.faturado / totalFaturado) * 100).toFixed(1) : 0}%</td>
                    <td className={`${td} text-right font-mono`}>{formatarMoeda(l.ticket)}</td>
                    <td className={`${td} text-right font-mono ${margemCor(l.margem)}`}>{pctTxt(l.margem)}</td>
                    <td className={`${td} text-right text-muted`}>{l.ultimaCompra ? formatarDataSomente(l.ultimaCompra) : '—'}</td>
                  </tr>
                  {aberto === l.chave && (
                    <tr className="bg-white/5">
                      <td colSpan={8} className="px-4 py-3">
                        <p className="mb-1 text-xs text-muted">O que este cliente comprou no período</p>
                        <ul className="space-y-0.5 text-xs">
                          {produtos.map((p) => (
                            <li key={p.chave} className="text-primary/90">
                              {p.descricao} · {qtdTxt(p.quantidade)} un. · {formatarMoeda(p.faturado)} · preço médio {formatarMoeda(p.precoMedio)}
                              {p.margem !== null && <span className={margemCor(p.margem)}> · margem {pctTxt(p.margem)}</span>}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-muted">
                  Nenhuma venda no período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== CURVA ABC =====================

export function AbaABC({ produtos, clientes }: { produtos: LinhaProduto[]; clientes: LinhaCliente[] }) {
  const [tipo, setTipo] = useState<'produtos' | 'clientes'>('produtos')
  const linhas = useMemo(
    () =>
      curvaABC(
        tipo === 'produtos'
          ? produtos.map((p) => ({ chave: p.chave, nome: p.descricao, valor: p.faturado }))
          : clientes.map((c) => ({ chave: c.chave, nome: c.nome, valor: c.faturado })),
      ),
    [tipo, produtos, clientes],
  )
  const resumo = (['A', 'B', 'C'] as const).map((c) => {
    const ls = linhas.filter((l) => l.classe === c)
    return { classe: c, qtd: ls.length, pctQtd: linhas.length ? (ls.length / linhas.length) * 100 : 0, pctValor: ls.reduce((s, l) => s + l.pct, 0) }
  })
  const corClasse = { A: 'text-accent-success', B: 'text-amber-300', C: 'text-muted' }

  function exportar() {
    baixarCsv(
      `curva-abc-${tipo}`,
      ['Classe', tipo === 'produtos' ? 'Produto' : 'Cliente', 'Faturado', '% do total', '% acumulado'],
      linhas.map((l) => [l.classe, l.nome, l.valor, l.pct, l.acumulado]),
    )
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(['produtos', 'clientes'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTipo(t)}
            className={`rounded-full px-3 py-1 text-sm ${tipo === t ? 'bg-accent-primary text-white' : 'bg-white/5 text-primary/80 hover:bg-white/10'}`}
          >
            {t === 'produtos' ? 'Produtos' : 'Clientes'}
          </button>
        ))}
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {resumo.map((r) => (
          <div key={r.classe} className="rounded-lg border border-white/10 bg-surface p-3 text-sm">
            <p className={`font-semibold ${corClasse[r.classe]}`}>Classe {r.classe}</p>
            <p className="text-primary">
              {r.qtd} {tipo} ({r.pctQtd.toFixed(0)}%) fazem <b>{r.pctValor.toFixed(0)}%</b> do faturado
            </p>
            <p className="text-xs text-muted">
              {r.classe === 'A' ? 'Os que sustentam o negócio: priorizar estoque, preço e atenção.' : r.classe === 'B' ? 'Importância média: acompanhar.' : 'Pouco peso no faturado: avaliar se vale manter.'}
            </p>
          </div>
        ))}
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>Classe</th>
              <th className={th}>{tipo === 'produtos' ? 'Produto' : 'Cliente'}</th>
              <th className={`${th} text-right`}>Faturado</th>
              <th className={`${th} text-right`}>% total</th>
              <th className={`${th} text-right`}>% acumulado</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.chave} className="border-t border-white/10">
                <td className={`${td} font-semibold ${corClasse[l.classe]}`}>{l.classe}</td>
                <td className={`${td} text-primary`}>{l.nome}</td>
                <td className={`${td} text-right font-mono`}>{formatarMoeda(l.valor)}</td>
                <td className={`${td} text-right text-muted`}>{l.pct.toFixed(1)}%</td>
                <td className={`${td} text-right text-muted`}>{l.acumulado.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== ORÇADO E NÃO VENDIDO =====================

export function AbaNaoVendido({
  dados,
}: {
  dados: { linhas: LinhaNaoVendido[]; motivos: { motivo: string; qtd: number; valor: number }[]; valorTotal: number; pedidosPerdidos: number }
}) {
  const [busca, setBusca] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const visiveis = useMemo(() => {
    const t = busca.trim().toUpperCase()
    return t ? dados.linhas.filter((l) => l.descricao.toUpperCase().includes(t)) : dados.linhas
  }, [dados.linhas, busca])

  function exportar() {
    baixarCsv(
      'orcado-nao-vendido',
      ['Produto', 'Vezes orçado', 'Vezes não vendido', 'Vezes vendido', 'Conversão %', 'Qtd. não vendida', 'Valor não vendido', 'Principal motivo'],
      visiveis.map((l) => [l.descricao, l.vezesOrcado, l.vezesNaoVendido, l.vezesVendido, l.conversao, l.quantidadePerdida, l.valorPerdido, l.motivos[0]?.motivo ?? null]),
    )
  }

  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        Fonte: orçamentos do CRM criados no período que foram perdidos ou arquivados sem virar venda. Orçamentos ainda em negociação não entram.
      </p>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-white/10 bg-surface p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Valor orçado e não vendido</p>
          <p className="font-mono text-xl font-semibold text-accent-danger">{formatarMoeda(dados.valorTotal)}</p>
          <p className="text-xs text-muted">{dados.pedidosPerdidos} orçamentos</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-surface p-3 sm:col-span-2">
          <p className="text-xs uppercase tracking-wide text-muted">Motivos de perda</p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {dados.motivos.slice(0, 6).map((m) => (
              <li key={m.motivo} className="flex justify-between gap-2 text-primary/90">
                <span>{m.motivo}</span>
                <span className="font-mono text-xs text-muted">
                  {m.qtd} orç. · {formatarMoeda(m.valor)}
                </span>
              </li>
            ))}
            {dados.motivos.length === 0 && <li className="text-muted">Nenhum orçamento perdido no período.</li>}
          </ul>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar produto" />
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>Produto</th>
              <th className={`${th} text-right`}>Orçado</th>
              <th className={`${th} text-right`}>Não vendido</th>
              <th className={`${th} text-right`}>Conversão</th>
              <th className={`${th} text-right`}>Qtd. perdida</th>
              <th className={`${th} text-right`}>Valor perdido</th>
              <th className={th}>Principal motivo</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l) => (
              <Fragment key={l.chave}>
                <tr className="cursor-pointer border-t border-white/10 hover:bg-white/5" onClick={() => setAberto(aberto === l.chave ? null : l.chave)}>
                  <td className={`${td} text-primary`}>{l.descricao}</td>
                  <td className={`${td} text-right`}>{l.vezesOrcado}x</td>
                  <td className={`${td} text-right`}>{l.vezesNaoVendido}x</td>
                  <td className={`${td} text-right ${l.conversao < 30 ? 'text-accent-danger' : 'text-primary/80'}`}>{l.conversao.toFixed(0)}%</td>
                  <td className={`${td} text-right font-mono`}>{qtdTxt(l.quantidadePerdida)}</td>
                  <td className={`${td} text-right font-mono text-primary`}>{formatarMoeda(l.valorPerdido)}</td>
                  <td className={`${td} text-xs text-muted`}>{l.motivos[0]?.motivo ?? '—'}</td>
                </tr>
                {aberto === l.chave && (
                  <tr className="bg-white/5">
                    <td colSpan={7} className="px-4 py-3">
                      <ul className="space-y-0.5 text-xs">
                        {l.pedidos.map((p, i) => (
                          <li key={`${p.numero}-${i}`} className="text-primary/90">
                            Orçamento #{p.numero} · {p.cliente} · {formatarMoeda(p.valor)} · {p.motivo}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted">
                  Nenhum orçamento perdido no período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== PRODUTOS SEM CUSTO =====================

export function AbaSemCusto({
  linhas,
  referencia,
  usuarioId,
  onSalvo,
}: {
  linhas: LinhaProduto[]
  referencia: Map<string, number>
  usuarioId: string | null
  onSalvo: (chave: string, custo: number) => void
}) {
  const [supabase] = useState(() => createClient())
  const [valores, setValores] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const pendentes = useMemo(() => linhas.filter((l) => l.semCusto > 0 || l.suspeito).sort((a, b) => b.semCusto - a.semCusto), [linhas])
  const totalSemCusto = pendentes.reduce((s, l) => s + l.semCusto, 0)

  async function salvar(l: LinhaProduto) {
    setErro(null)
    const custo = Number((valores[l.chave] ?? '').replace(/\./g, '').replace(',', '.'))
    if (!Number.isFinite(custo) || custo <= 0) {
      setErro('Informe um custo maior que zero.')
      return
    }
    setSalvando(l.chave)
    const { error } = await supabase.from('produtos_custo_referencia').upsert(
      {
        chave: l.chave,
        produto_omie_id: l.produtoOmieId,
        produto_codigo: l.codigo,
        descricao: l.descricao,
        custo,
        atualizado_por: usuarioId,
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: 'chave' },
    )
    setSalvando(null)
    if (error) {
      setErro(/relation|schema cache/i.test(error.message) ? 'Rode o SQL da migração 0048 no Supabase.' : error.message)
      return
    }
    onSalvo(l.chave, custo)
  }

  function exportar() {
    baixarCsv(
      'produtos-sem-custo',
      ['Produto', 'Código', 'Valor vendido sem custo', 'Qtd. vendida', 'Preço médio', 'Custo na nota (suspeito)', 'Custo de referência'],
      pendentes.map((l) => [l.descricao, l.codigo, l.semCusto, l.quantidade, l.precoMedio, l.custoNotaSuspeito, referencia.get(l.chave) ?? null]),
    )
  }

  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        Produtos vendidos desde julho sem custo confiável — somam <b className="text-amber-300">{formatarMoeda(totalSemCusto)}</b> fora da margem.
        Informe o custo de referência (por unidade) dos que mais vendem: a margem é recalculada na hora. A causa no Omie costuma ser
        produto vendido sem entrada no estoque (estoque negativo).
      </p>
      <div className="mb-3 flex items-center">
        {erro && <span className="text-sm text-accent-danger">{erro}</span>}
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>Produto</th>
              <th className={`${th} text-right`}>Vendido sem custo</th>
              <th className={`${th} text-right`}>Qtd.</th>
              <th className={`${th} text-right`}>Preço médio</th>
              <th className={`${th} text-right`}>Custo na nota</th>
              <th className={`${th} text-right`}>Custo de referência (un.)</th>
            </tr>
          </thead>
          <tbody>
            {pendentes.map((l) => {
              const atual = referencia.get(l.chave)
              return (
                <tr key={l.chave} className="border-t border-white/10">
                  <td className={td}>
                    <span className="text-primary">{l.descricao}</span>
                    <span className="block text-xs text-muted">{l.codigo ?? 's/ código'}</span>
                  </td>
                  <td className={`${td} text-right font-mono text-amber-300`}>{formatarMoeda(l.semCusto)}</td>
                  <td className={`${td} text-right font-mono`}>{qtdTxt(l.quantidade)}</td>
                  <td className={`${td} text-right font-mono`}>{formatarMoeda(l.precoMedio)}</td>
                  <td className={`${td} text-right font-mono`}>
                    {l.custoNotaSuspeito !== null ? <span className="text-accent-danger" title="Acima de 1,5× o preço de venda">{formatarMoeda(l.custoNotaSuspeito)} ⚠</span> : '0'}
                  </td>
                  <td className={`${td} text-right`}>
                    <div className="flex items-center justify-end gap-1.5">
                      {atual !== undefined && <span className="text-xs text-accent-success">atual {formatarMoeda(atual)}</span>}
                      <input
                        inputMode="decimal"
                        placeholder="0,00"
                        value={valores[l.chave] ?? ''}
                        onChange={(e) => setValores((v) => ({ ...v, [l.chave]: e.target.value }))}
                        className="w-24 rounded-md border border-white/15 bg-transparent px-2 py-1 text-right text-sm text-primary outline-none focus:border-accent-primary"
                      />
                      <button
                        type="button"
                        onClick={() => void salvar(l)}
                        disabled={salvando === l.chave}
                        className="rounded-md bg-accent-primary px-2 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {salvando === l.chave ? '…' : 'Salvar'}
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {pendentes.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-accent-success">
                  Todos os produtos vendidos têm custo.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== VENDEDORES =====================

export function AbaVendedores({ linhas, totalFaturado }: { linhas: LinhaVendedor[]; totalFaturado: number }) {
  const [aberto, setAberto] = useState<string | null>(null)

  function exportar() {
    baixarCsv(
      'vendas-vendedores',
      ['Vendedor', 'Vendas', 'Faturado', '% do total', 'Ticket médio', 'Clientes', 'Margem %', 'Margem sobre % do faturado'],
      linhas.map((l) => [l.nome, l.vendas, l.faturado, totalFaturado ? (l.faturado / totalFaturado) * 100 : 0, l.ticket, l.clientes, l.margem, l.cobertura]),
    )
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted">
          Vendedor do pedido de venda no Omie; quando o Omie não informa, quem criou o orçamento no CRM.
        </p>
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>Vendedor</th>
              <th className={`${th} text-right`}>Vendas</th>
              <th className={`${th} text-right`}>Faturado</th>
              <th className={`${th} text-right`}>% total</th>
              <th className={`${th} text-right`}>Ticket</th>
              <th className={`${th} text-right`}>Clientes</th>
              <th className={`${th} text-right`}>Margem</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <Fragment key={l.nome}>
                <tr className="cursor-pointer border-t border-white/10 hover:bg-white/5" onClick={() => setAberto(aberto === l.nome ? null : l.nome)}>
                  <td className={`${td} text-primary`}>{l.nome}</td>
                  <td className={`${td} text-right`}>{l.vendas}</td>
                  <td className={`${td} text-right font-mono text-primary`}>{formatarMoeda(l.faturado)}</td>
                  <td className={`${td} text-right text-muted`}>{totalFaturado ? ((l.faturado / totalFaturado) * 100).toFixed(1) : 0}%</td>
                  <td className={`${td} text-right font-mono`}>{formatarMoeda(l.ticket)}</td>
                  <td className={`${td} text-right`}>{l.clientes}</td>
                  <td className={`${td} text-right font-mono ${margemCor(l.margem)}`} title={l.cobertura !== null ? `calculada sobre ${l.cobertura.toFixed(0)}% do faturado` : undefined}>
                    {pctTxt(l.margem)}
                  </td>
                </tr>
                {aberto === l.nome && (
                  <tr className="bg-white/5">
                    <td colSpan={7} className="px-4 py-3">
                      <p className="mb-1 text-xs text-muted">Principais clientes no período</p>
                      <ul className="space-y-0.5 text-xs">
                        {l.topClientes.map((c) => (
                          <li key={c.nome} className="text-primary/90">
                            {c.nome} · {formatarMoeda(c.valor)}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {linhas.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted">
                  Nenhuma venda no período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== CLIENTES QUE PARARAM =====================

export function AbaParados({ linhas }: { linhas: LinhaParado[] }) {
  const [filtro, setFiltro] = useState<'todos' | 'atrasado' | 'unica'>('atrasado')
  const visiveis = filtro === 'todos' ? linhas : linhas.filter((l) => l.situacao === filtro)
  const total = visiveis.reduce((s, l) => s + l.valorEstimado, 0)

  function exportar() {
    baixarCsv(
      'clientes-que-pararam',
      ['Cliente', 'CNPJ', 'Situação', 'Compras', 'Faturado', 'Ticket médio', 'Primeira compra', 'Última compra', 'Dias sem comprar', 'Intervalo médio (dias)', 'Valor estimado que deixou de entrar'],
      visiveis.map((l) => [
        l.nome,
        l.cnpj ? formatarCnpjInput(l.cnpj) : null,
        l.situacao === 'atrasado' ? 'Comprava e parou' : 'Comprou uma vez',
        l.compras,
        l.faturado,
        l.ticket,
        formatarDataSomente(l.primeiraCompra),
        formatarDataSomente(l.ultimaCompra),
        l.diasSemComprar,
        l.intervaloMedio,
        l.valorEstimado,
      ]),
    )
  }

  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        Usa todo o histórico importado (desde jul/2026), não o período escolhido. &quot;Comprava e parou&quot;: comprou 2+ vezes e já passou
        1,5× o intervalo normal dele (mín. 30 dias). &quot;Comprou uma vez&quot;: não voltou há 60+ dias. O valor é uma estimativa: ticket médio ×
        compras que já deveriam ter acontecido. Com poucos meses de histórico, a estimativa é aproximada.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(
          [
            ['atrasado', 'Comprava e parou'],
            ['unica', 'Comprou uma vez'],
            ['todos', 'Todos'],
          ] as const
        ).map(([v, r]) => (
          <button
            key={v}
            type="button"
            onClick={() => setFiltro(v)}
            className={`rounded-full px-3 py-1 text-sm ${filtro === v ? 'bg-accent-primary text-white' : 'bg-white/5 text-primary/80 hover:bg-white/10'}`}
          >
            {r} ({v === 'todos' ? linhas.length : linhas.filter((l) => l.situacao === v).length})
          </button>
        ))}
        <span className="text-sm text-muted">
          · estimativa que deixou de entrar: <b className="text-accent-danger">{formatarMoeda(total)}</b>
        </span>
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>Cliente</th>
              <th className={`${th} text-right`}>Compras</th>
              <th className={`${th} text-right`}>Faturado</th>
              <th className={`${th} text-right`}>Ticket</th>
              <th className={`${th} text-right`}>Última compra</th>
              <th className={`${th} text-right`}>Dias sem comprar</th>
              <th className={`${th} text-right`}>Comprava a cada</th>
              <th className={`${th} text-right`}>Deixou de entrar (est.)</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l) => (
              <tr key={l.chave} className="border-t border-white/10">
                <td className={td}>
                  <span className="text-primary">{l.nome}</span>
                  <span className="block text-xs text-muted">{l.cnpj ? formatarCnpjInput(l.cnpj) : 's/ CNPJ'}</span>
                </td>
                <td className={`${td} text-right`}>{l.compras}</td>
                <td className={`${td} text-right font-mono`}>{formatarMoeda(l.faturado)}</td>
                <td className={`${td} text-right font-mono`}>{formatarMoeda(l.ticket)}</td>
                <td className={`${td} text-right text-muted`}>{formatarDataSomente(l.ultimaCompra)}</td>
                <td className={`${td} text-right font-mono text-amber-300`}>{l.diasSemComprar}</td>
                <td className={`${td} text-right text-muted`}>{l.intervaloMedio !== null ? `${Math.round(l.intervaloMedio)} dias` : '—'}</td>
                <td className={`${td} text-right font-mono text-accent-danger`}>{formatarMoeda(l.valorEstimado)}</td>
              </tr>
            ))}
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-muted">
                  Nenhum cliente nessa situação.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ===================== FORNECEDORES =====================

export function AbaFornecedores({ linhas }: { linhas: LinhaFornecedor[] }) {
  const [busca, setBusca] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const total = linhas.reduce((s, l) => s + l.valor, 0)
  const visiveis = useMemo(() => {
    const t = busca.trim().toUpperCase()
    return t ? linhas.filter((l) => l.nome.toUpperCase().includes(t)) : linhas
  }, [linhas, busca])

  function exportar() {
    baixarCsv(
      'compras-fornecedores',
      ['Fornecedor', 'CNPJ', 'Notas', 'Valor comprado', '% do total', 'Produtos diferentes', 'Última compra'],
      visiveis.map((l) => [
        l.nome,
        l.cnpj ? formatarCnpjInput(l.cnpj) : null,
        l.notas,
        l.valor,
        total ? (l.valor / total) * 100 : 0,
        l.produtos,
        l.ultimaCompra ? formatarDataSomente(l.ultimaCompra) : null,
      ]),
    )
  }

  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        Fonte: notas fiscais de entrada do Omie com CFOP de compra, sem canceladas e devoluções. Valor dos produtos (sem frete e impostos destacados).
      </p>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-white/10 bg-surface p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Comprado no período</p>
          <p className="font-mono text-xl font-semibold text-primary">{formatarMoeda(total)}</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-surface p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Fornecedores</p>
          <p className="font-mono text-xl font-semibold text-primary">{linhas.length}</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-surface p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Notas de compra</p>
          <p className="font-mono text-xl font-semibold text-primary">{linhas.reduce((s, l) => s + l.notas, 0)}</p>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar fornecedor" />
        <span className="ml-auto" />
        <BotaoExportar onClick={exportar} />
      </div>
      <div className={caixa}>
        <table className={tabela}>
          <thead className={cabeca}>
            <tr>
              <th className={th}>Fornecedor</th>
              <th className={`${th} text-right`}>Notas</th>
              <th className={`${th} text-right`}>Comprado</th>
              <th className={`${th} text-right`}>% total</th>
              <th className={`${th} text-right`}>Produtos</th>
              <th className={`${th} text-right`}>Última compra</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l) => {
              const produtos = aberto === l.chave ? produtosComprados(l.itens) : []
              return (
                <Fragment key={l.chave}>
                  <tr className="cursor-pointer border-t border-white/10 hover:bg-white/5" onClick={() => setAberto(aberto === l.chave ? null : l.chave)}>
                    <td className={td}>
                      <span className="text-primary">{l.nome}</span>
                      <span className="block text-xs text-muted">{l.cnpj ? formatarCnpjInput(l.cnpj) : 's/ CNPJ'}</span>
                    </td>
                    <td className={`${td} text-right`}>{l.notas}</td>
                    <td className={`${td} text-right font-mono text-primary`}>{formatarMoeda(l.valor)}</td>
                    <td className={`${td} text-right text-muted`}>{total ? ((l.valor / total) * 100).toFixed(1) : 0}%</td>
                    <td className={`${td} text-right`}>{l.produtos}</td>
                    <td className={`${td} text-right text-muted`}>{l.ultimaCompra ? formatarDataSomente(l.ultimaCompra) : '—'}</td>
                  </tr>
                  {aberto === l.chave && (
                    <tr className="bg-white/5">
                      <td colSpan={6} className="px-4 py-3">
                        <p className="mb-1 text-xs text-muted">O que compramos deste fornecedor no período</p>
                        <table className="w-full text-xs">
                          <thead className="text-left text-muted">
                            <tr>
                              <th className="py-1">Produto</th>
                              <th className="py-1 text-right">Qtd.</th>
                              <th className="py-1 text-right">Valor</th>
                              <th className="py-1 text-right">Preço médio</th>
                              <th className="py-1 text-right">Mín. – máx.</th>
                              <th className="py-1 text-right">Último preço</th>
                            </tr>
                          </thead>
                          <tbody>
                            {produtos.map((p) => (
                              <tr key={p.chave} className="text-primary/90">
                                <td className="py-0.5">{p.descricao}</td>
                                <td className="py-0.5 text-right font-mono">{qtdTxt(p.quantidade)}</td>
                                <td className="py-0.5 text-right font-mono">{formatarMoeda(p.valor)}</td>
                                <td className="py-0.5 text-right font-mono">{formatarMoeda(p.precoMedio)}</td>
                                <td className="py-0.5 text-right font-mono text-muted">
                                  {formatarMoeda(p.precoMin)} – {formatarMoeda(p.precoMax)}
                                </td>
                                <td className="py-0.5 text-right font-mono">
                                  {formatarMoeda(p.ultimoPreco)}
                                  {p.ultimaData && <span className="text-muted"> ({formatarDataSomente(p.ultimaData)})</span>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  Nenhuma compra no período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
