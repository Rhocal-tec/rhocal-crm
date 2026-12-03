'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useEmpresa } from '@/contexts/EmpresaContext'
import { useAuth } from '@/contexts/AuthContext'
import { formatarMoeda } from '@/lib/kanban/formatacao'
import { paginar, emLotes } from '@/lib/newsroom/paginar'
import { GraficoBarras, type BarraDado } from '@/components/painel/GraficoBarras'
import {
  calcularItens,
  clientesParados,
  ehCfopCompra,
  normCodigo,
  porFornecedor,
  porVendedor,
  historicoCompras,
  ultimaCompraPorProduto,
  type ItemCompra,
  calcularPeriodo,
  noPeriodo,
  orcadoNaoVendido,
  periodoAnterior,
  porCliente,
  porProduto,
  resumir,
  type FontesCusto,
  type ItemCRM,
  type ItemVenda,
  type NotaVenda,
  type PedidoCRM,
  type PresetPeriodo,
  type Resumo,
} from '@/lib/vendas/analise'
import { AbaABC, AbaClientes, AbaFornecedores, AbaNaoVendido, AbaParados, AbaProdutos, AbaSemCusto, AbaVendedores } from './AbasVendas'

export const INICIO_HISTORICO = '2026-07'
// Compras carregadas desde jan/2026 (último preço pago de produtos do estoque antigo).
const INICIO_COMPRAS = '2026-01'

type PedidoCRMVend = PedidoCRM & { omie_orcamento_id: number | null; criado_por: string }

const NOMES_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
export const rotuloMes = (ref: string) => {
  const [a, m] = ref.split('-')
  return `${NOMES_MES[Number(m) - 1]}/${a}`
}
const rotuloData = (d: string) => d.split('-').reverse().join('/')

function mesesDesde(inicio: string): string[] {
  const [a, m] = inicio.split('-').map(Number)
  const hoje = new Date()
  const r: string[] = []
  for (let d = new Date(a, m - 1, 1); d <= hoje; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    r.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return r
}

const PRESETS: { valor: PresetPeriodo; rotulo: string }[] = [
  { valor: 'mes_atual', rotulo: 'Mês atual' },
  { valor: 'mes_anterior', rotulo: 'Mês anterior' },
  { valor: 'mes', rotulo: 'Escolher mês' },
  { valor: 'ultimos_3', rotulo: 'Últimos 3 meses' },
  { valor: 'ano', rotulo: 'Ano' },
  { valor: 'personalizado', rotulo: 'Personalizado' },
]

const ABAS = [
  { valor: 'produtos', rotulo: 'Produtos' },
  { valor: 'clientes', rotulo: 'Clientes' },
  { valor: 'vendedores', rotulo: 'Vendedores' },
  { valor: 'parados', rotulo: 'Clientes que pararam' },
  { valor: 'abc', rotulo: 'Curva ABC' },
  { valor: 'nao_vendido', rotulo: 'Orçado e não vendido' },
  { valor: 'fornecedores', rotulo: 'Fornecedores' },
  { valor: 'sem_custo', rotulo: 'Produtos sem custo' },
] as const
type Aba = (typeof ABAS)[number]['valor']

export function corMargem(m: number | null): string {
  if (m === null) return 'text-muted'
  if (m < 15) return 'text-accent-danger'
  if (m < 30) return 'text-amber-300'
  return 'text-accent-success'
}

function Variacao({ atual, anterior }: { atual: number; anterior: number }) {
  if (!anterior) return null
  const pct = ((atual - anterior) / anterior) * 100
  return (
    <span className={`ml-1 text-xs ${pct >= 0 ? 'text-accent-success' : 'text-accent-danger'}`}>
      {pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}%
    </span>
  )
}

function Card({ titulo, children, rodape }: { titulo: string; children: React.ReactNode; rodape?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-white/10 bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{titulo}</p>
      <div className="mt-2 font-mono text-xl font-semibold text-primary">{children}</div>
      {rodape && <div className="mt-1 text-xs text-muted">{rodape}</div>}
    </div>
  )
}

export function VendasAnalise({ versaoDados }: { versaoDados: number }) {
  const { empresas } = useEmpresa()
  const { profile } = useAuth()
  const [supabase] = useState(() => createClient())

  const meses = useMemo(() => mesesDesde(INICIO_HISTORICO), [])
  const [preset, setPreset] = useState<PresetPeriodo>('mes_atual')
  const [mesEscolhido, setMesEscolhido] = useState(meses[meses.length - 1])
  const [deInput, setDeInput] = useState('')
  const [ateInput, setAteInput] = useState('')
  const [personalizado, setPersonalizado] = useState({ de: '', ate: '' })
  const [empresaFiltro, setEmpresaFiltro] = useState<string>('todas')
  const [somenteEntrada, setSomenteEntrada] = useState(false)
  const [aba, setAba] = useState<Aba>('produtos')

  const [itens, setItens] = useState<ItemVenda[]>([])
  const [notas, setNotas] = useState<NotaVenda[]>([])
  const [cmc, setCmc] = useState<Map<string, number>>(new Map())
  const [crmCusto, setCrmCusto] = useState<Map<string, number>>(new Map())
  const [codigoPorId, setCodigoPorId] = useState<Map<number, string>>(new Map())
  const [referencia, setReferencia] = useState<Map<string, number>>(new Map())
  const [pedidosCRM, setPedidosCRM] = useState<PedidoCRMVend[]>([])
  const [compras, setCompras] = useState<ItemCompra[]>([])
  const [nomesPerfis, setNomesPerfis] = useState<Map<string, string>>(new Map())
  const [itensCRM, setItensCRM] = useState<ItemCRM[]>([])
  const [efetuados, setEfetuados] = useState<Set<string>>(new Set())
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (empresas.length === 0) return
    let ativo = true
    async function carregar() {
      setCarregando(true)
      setErro(null)
      try {
        const desde = `${INICIO_HISTORICO}-01`
        const [listaItens, listaNotas, custos, refs, pedidos, perfis, itensEntrada, notasEntrada] = await Promise.all([
          paginar<ItemVenda>((de, ate) =>
            supabase
              .from('vendas_notas_itens')
              .select(
                'id, nota_id, empresa_id, data_emissao, parte_omie_id, parte_cnpj, parte_nome, produto_omie_id, produto_codigo, descricao, quantidade, valor_unitario, valor_total, custo_unitario',
              )
              .eq('considerar', true)
              .gte('data_emissao', desde)
              .order('id')
              .range(de, ate),
          ),
          paginar<NotaVenda>((de, ate) =>
            supabase
              .from('vendas_notas')
              .select('id, empresa_id, data_emissao, numero, valor_total, parte_omie_id, parte_cnpj, parte_nome, pedido_omie_id, vendedor_nome')
              .eq('considerar', true)
              .gte('data_emissao', desde)
              .order('id')
              .range(de, ate),
          ),
          paginar<{ produto_omie_id: number; produto_codigo: string | null; custo_medio: number }>((de, ate) =>
            supabase.from('produtos_custo').select('produto_omie_id, produto_codigo, custo_medio').order('id').range(de, ate),
          ),
          paginar<{ chave: string; custo: number }>((de, ate) =>
            supabase.from('produtos_custo_referencia').select('chave, custo').order('id').range(de, ate),
          ).catch(() => []),
          paginar<PedidoCRMVend>((de, ate) =>
            supabase
              .from('pedidos')
              .select('id, numero, empresa_id, status, criado_em, motivo_perda, cliente_nome, omie_orcamento_id, criado_por')
              .gte('criado_em', `${desde}T00:00:00`)
              .order('id')
              .range(de, ate),
          ),
          supabase.from('profiles').select('id, nome'),
          paginar<ItemCompra>((de, ate) =>
            supabase
              .from('vendas_notas_itens')
              .select('id, nota_id, empresa_id, data_emissao, parte_cnpj, parte_nome, produto_omie_id, produto_codigo, descricao, quantidade, valor_unitario, valor_total, cfop, custo_entrada_unitario')
              .eq('tipo', 'entrada')
              .gte('data_emissao', `${INICIO_COMPRAS}-01`)
              .order('id')
              .range(de, ate),
          ),
          paginar<{ id: string; cancelada: boolean; finalidade: string | null }>((de, ate) =>
            supabase
              .from('vendas_notas')
              .select('id, cancelada, finalidade')
              .eq('tipo', 'entrada')
              .gte('data_emissao', `${INICIO_COMPRAS}-01`)
              .order('id')
              .range(de, ate),
          ),
        ])
        // Compras = itens de NF de entrada com CFOP de compra, sem nota cancelada nem devolução.
        const notasValidas = new Set(notasEntrada.filter((n) => !n.cancelada && n.finalidade !== '4').map((n) => n.id))
        const listaCompras = itensEntrada.filter((i) => notasValidas.has(i.nota_id) && ehCfopCompra(i.cfop))

        const itensPedidos: (ItemCRM & { custo_final: number | null; criado_em: string })[] = []
        for (const lote of emLotes(pedidos.map((p) => p.id), 100)) {
          const parte = await paginar<ItemCRM & { custo_final: number | null; criado_em: string }>((de, ate) =>
            supabase
              .from('pedido_itens')
              .select('pedido_id, descricao, codigo_produto_omie, quantidade, preco_venda, custo_final, criado_em')
              .in('pedido_id', lote)
              .eq('excluido', false)
              .order('id')
              .range(de, ate),
          )
          itensPedidos.push(...parte)
        }

        const ids = new Set<string>()
        for (const e of empresas) {
          const { data } = await supabase.rpc('fn_pedidos_marcos', { p_empresa_id: e.id }).range(0, 9999)
          for (const m of data ?? []) if (m.efetuado_em) ids.add(m.pedido_id)
        }

        const mapaCodigo = new Map<number, string>()
        const mapaCmc = new Map<string, number>()
        for (const c of custos) {
          const codigo = normCodigo(c.produto_codigo)
          if (!codigo) continue
          mapaCodigo.set(c.produto_omie_id, codigo)
          const v = Number(c.custo_medio)
          if (v > 0) mapaCmc.set(codigo, Math.max(mapaCmc.get(codigo) ?? 0, v))
        }
        const mapaCrm = new Map<string, number>()
        for (const i of [...itensPedidos].sort((a, b) => (a.criado_em < b.criado_em ? -1 : 1))) {
          const v = Number(i.custo_final ?? 0)
          const codigo = i.codigo_produto_omie ? mapaCodigo.get(i.codigo_produto_omie) : undefined
          if (codigo && v > 0) mapaCrm.set(codigo, v)
        }

        if (!ativo) return
        setItens(listaItens)
        setNotas(listaNotas)
        setCmc(mapaCmc)
        setCodigoPorId(mapaCodigo)
        setCrmCusto(mapaCrm)
        setReferencia(new Map(refs.map((r) => [r.chave, Number(r.custo)])))
        setPedidosCRM(pedidos)
        setCompras(listaCompras)
        setNomesPerfis(new Map((perfis.data ?? []).map((p) => [p.id, p.nome])))
        setItensCRM(itensPedidos)
        setEfetuados(ids)
      } catch (e) {
        if (ativo) setErro(e instanceof Error ? e.message : 'Erro ao carregar as vendas.')
      } finally {
        if (ativo) setCarregando(false)
      }
    }
    void carregar()
    return () => {
      ativo = false
    }
  }, [supabase, empresas, versaoDados])

  const periodo = useMemo(
    () => calcularPeriodo(preset, mesEscolhido, personalizado.de, personalizado.ate),
    [preset, mesEscolhido, personalizado],
  )
  const anterior = useMemo(() => periodoAnterior(periodo), [periodo])

  const histCompras = useMemo(() => historicoCompras(compras, codigoPorId), [compras, codigoPorId])
  const precoCompra = useMemo(() => ultimaCompraPorProduto(histCompras), [histCompras])
  const fontes: FontesCusto = useMemo(
    () => ({ referencia, compra: histCompras, cmc, crm: crmCusto, codigoPorId }),
    [referencia, histCompras, cmc, crmCusto, codigoPorId],
  )
  const daEmpresa = useCallback(
    (x: { empresa_id: string | null }) => empresaFiltro === 'todas' || x.empresa_id === empresaFiltro,
    [empresaFiltro],
  )

  // "Somente NF de entrada": a margem usa só itens cujo custo veio de uma compra; os demais
  // (Omie, estoque, CRM, referência) ficam fora da margem e entram em "sem custo".
  const itensCalc = useMemo(() => {
    const calc = calcularItens(itens.filter(daEmpresa), fontes)
    return somenteEntrada ? calc.map((i) => (i.origem === 'compra' ? i : { ...i, origem: null, custo: 0 })) : calc
  }, [itens, fontes, daEmpresa, somenteEntrada])
  const notasEmp = useMemo(() => notas.filter(daEmpresa), [notas, daEmpresa])

  const itensP = useMemo(() => itensCalc.filter((i) => noPeriodo(i.data_emissao, periodo)), [itensCalc, periodo])
  const notasP = useMemo(() => notasEmp.filter((n) => noPeriodo(n.data_emissao, periodo)), [notasEmp, periodo])
  const resumo: Resumo = useMemo(() => resumir(notasP, itensP), [notasP, itensP])
  const resumoAnt: Resumo = useMemo(
    () =>
      resumir(
        notasEmp.filter((n) => noPeriodo(n.data_emissao, anterior)),
        itensCalc.filter((i) => noPeriodo(i.data_emissao, anterior)),
      ),
    [notasEmp, itensCalc, anterior],
  )

  const produtos = useMemo(() => porProduto(itensP), [itensP])
  const clientes = useMemo(() => porCliente(notasP, itensP), [notasP, itensP])
  const produtosHistorico = useMemo(() => porProduto(itensCalc), [itensCalc])

  const naoVendido = useMemo(() => {
    const pedidosP = pedidosCRM.filter((p) => daEmpresa(p) && noPeriodo(p.criado_em.slice(0, 10), periodo))
    const ids = new Set(pedidosP.map((p) => p.id))
    return orcadoNaoVendido(pedidosP, itensCRM.filter((i) => ids.has(i.pedido_id)), efetuados)
  }, [pedidosCRM, itensCRM, efetuados, periodo, daEmpresa])

  const grafico: BarraDado[] = useMemo(
    () =>
      [...meses].reverse().map((ref) => {
        const r = resumir(
          notasEmp.filter((n) => n.data_emissao?.startsWith(ref)),
          itensCalc.filter((i) => i.data_emissao?.startsWith(ref)),
        )
        return {
          chave: ref,
          rotulo: rotuloMes(ref),
          valor: r.faturado,
          rotuloValor: `${formatarMoeda(r.faturado)}${r.margem !== null ? ` · ${r.margem.toFixed(0)}%` : ''}`,
        }
      }),
    [meses, notasEmp, itensCalc],
  )

  // Vendedor da nota: o do pedido no Omie; senão quem criou o orçamento no CRM.
  const vendedorDe = useMemo(() => {
    const porPedidoOmie = new Map<number, string>()
    for (const p of pedidosCRM) {
      if (p.omie_orcamento_id) porPedidoOmie.set(p.omie_orcamento_id, nomesPerfis.get(p.criado_por) ?? 'Sem vendedor')
    }
    return (n: NotaVenda) =>
      n.vendedor_nome ?? (n.pedido_omie_id ? porPedidoOmie.get(n.pedido_omie_id) : undefined) ?? 'Sem vendedor'
  }, [pedidosCRM, nomesPerfis])
  const vendedores = useMemo(() => porVendedor(notasP, itensP, vendedorDe), [notasP, itensP, vendedorDe])
  const parados = useMemo(() => clientesParados(notasEmp), [notasEmp])
  const comprasP = useMemo(
    () => compras.filter((i) => daEmpresa(i) && noPeriodo(i.data_emissao, periodo)),
    [compras, daEmpresa, periodo],
  )
  const fornecedores = useMemo(() => porFornecedor(comprasP), [comprasP])

  const topProduto = produtos[0]

  const btn = (ativo: boolean) =>
    `rounded-full px-3 py-1 text-sm transition-colors ${ativo ? 'bg-accent-primary text-white' : 'bg-white/5 text-primary/80 hover:bg-white/10'}`

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.valor} type="button" className={btn(preset === p.valor)} onClick={() => setPreset(p.valor)}>
            {p.rotulo}
          </button>
        ))}
        <label
          className="ml-auto flex items-center gap-1.5 text-sm text-primary"
          title="Liga: a margem usa só o custo das NFs de entrada (produto + IPI + ST + frete + seguro + outras − desconto). Itens sem compra ficam fora da margem."
        >
          <input type="checkbox" checked={somenteEntrada} onChange={(e) => setSomenteEntrada(e.target.checked)} />
          Somente NF de entrada
        </label>
        <select
          value={empresaFiltro}
          onChange={(e) => setEmpresaFiltro(e.target.value)}
          className="rounded-md border border-white/15 bg-surface px-2 py-1 text-sm text-primary"
        >
          <option value="todas">Todas as empresas</option>
          {empresas.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nome_fantasia}
            </option>
          ))}
        </select>
      </div>

      {preset === 'mes' && (
        <select
          value={mesEscolhido}
          onChange={(e) => setMesEscolhido(e.target.value)}
          className="mt-2 rounded-md border border-white/15 bg-surface px-2 py-1 text-sm text-primary"
        >
          {[...meses].reverse().map((m) => (
            <option key={m} value={m}>
              {rotuloMes(m)}
            </option>
          ))}
        </select>
      )}
      {preset === 'personalizado' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <input type="date" value={deInput} onChange={(e) => setDeInput(e.target.value)} className="rounded-md border border-white/15 bg-surface px-2 py-1 text-primary" />
          <span className="text-muted">até</span>
          <input type="date" value={ateInput} onChange={(e) => setAteInput(e.target.value)} className="rounded-md border border-white/15 bg-surface px-2 py-1 text-primary" />
          <button type="button" onClick={() => setPersonalizado({ de: deInput, ate: ateInput })} className="rounded-md bg-accent-primary px-3 py-1 text-white">
            Aplicar
          </button>
        </div>
      )}

      <p className="mt-2 text-xs text-muted">
        Período: {rotuloData(periodo.de)} a {rotuloData(periodo.ate)} · comparando com {rotuloData(anterior.de)} a {rotuloData(anterior.ate)}
        {periodo.de < `${INICIO_HISTORICO}-01` && ` · o histórico importado começa em ${rotuloMes(INICIO_HISTORICO)}`}
      </p>

      {erro && <p className="mt-3 text-sm text-accent-danger">{erro}</p>}
      {carregando ? (
        <p className="mt-6 text-sm text-muted">Carregando vendas…</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card titulo="Faturado" rodape={<>anterior {formatarMoeda(resumoAnt.faturado)}</>}>
              {formatarMoeda(resumo.faturado)}
              <Variacao atual={resumo.faturado} anterior={resumoAnt.faturado} />
            </Card>
            <Card titulo="Vendas (notas)" rodape={<>anterior {resumoAnt.vendas}</>}>
              {resumo.vendas}
              <Variacao atual={resumo.vendas} anterior={resumoAnt.vendas} />
            </Card>
            <Card titulo="Ticket médio" rodape={<>anterior {formatarMoeda(resumoAnt.ticket)}</>}>
              {formatarMoeda(resumo.ticket)}
              <Variacao atual={resumo.ticket} anterior={resumoAnt.ticket} />
            </Card>
            <Card titulo="Clientes que compraram" rodape={<>anterior {resumoAnt.clientes}</>}>
              {resumo.clientes}
              <Variacao atual={resumo.clientes} anterior={resumoAnt.clientes} />
            </Card>
            <Card titulo="Custo dos produtos" rodape={<>dos itens com custo conhecido</>}>
              {formatarMoeda(resumo.custo)}
            </Card>
            <Card titulo="Lucro bruto" rodape={<>anterior {formatarMoeda(resumoAnt.lucro)}</>}>
              {formatarMoeda(resumo.lucro)}
            </Card>
            <Card
              titulo="Margem bruta"
              rodape={
                <span className={resumo.cobertura !== null && resumo.cobertura < 80 ? 'text-amber-300' : ''}>
                  calculada sobre {resumo.cobertura !== null ? resumo.cobertura.toFixed(0) : 0}% do faturado
                  {resumoAnt.margem !== null && ` · anterior ${resumoAnt.margem.toFixed(1)}%`}
                </span>
              }
            >
              <span className={corMargem(resumo.margem)}>{resumo.margem !== null ? `${resumo.margem.toFixed(1)}%` : '—'}</span>
            </Card>
            <Card
              titulo="Produto que mais vendeu"
              rodape={
                topProduto ? (
                  <>
                    {topProduto.quantidade.toLocaleString('pt-BR')} un. · preço médio {formatarMoeda(topProduto.precoMedio)}
                  </>
                ) : undefined
              }
            >
              {topProduto ? (
                <>
                  <span className="block truncate font-sans text-sm" title={topProduto.descricao}>
                    {topProduto.descricao}
                  </span>
                  {formatarMoeda(topProduto.faturado)}
                </>
              ) : (
                '—'
              )}
            </Card>
          </div>

          <div className="mt-4 rounded-lg border border-white/10 bg-surface p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Faturado mês a mês (e margem)</p>
            <GraficoBarras dados={grafico} corPadrao="var(--accent-primary)" vazioTexto="Sem vendas importadas." larguraValor="w-48" />
          </div>

          <div className="mt-6 flex flex-wrap gap-1 border-b border-white/10">
            {ABAS.map((a) => (
              <button
                key={a.valor}
                type="button"
                onClick={() => setAba(a.valor)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.valor ? 'border-accent-primary text-primary' : 'border-transparent text-muted hover:text-primary'}`}
              >
                {a.rotulo}
              </button>
            ))}
          </div>

          <div className="mt-4">
            {aba === 'produtos' && <AbaProdutos linhas={produtos} totalFaturado={resumo.valorItens} precoCompra={precoCompra} />}
            {aba === 'fornecedores' && <AbaFornecedores linhas={fornecedores} />}
            {aba === 'clientes' && <AbaClientes linhas={clientes} totalFaturado={resumo.faturado} />}
            {aba === 'vendedores' && <AbaVendedores linhas={vendedores} totalFaturado={resumo.faturado} />}
            {aba === 'parados' && <AbaParados linhas={parados} />}
            {aba === 'abc' && <AbaABC produtos={produtos} clientes={clientes} />}
            {aba === 'nao_vendido' && <AbaNaoVendido dados={naoVendido} />}
            {aba === 'sem_custo' && (
              <AbaSemCusto
                linhas={produtosHistorico}
                referencia={referencia}
                usuarioId={profile?.id ?? null}
                onSalvo={(chave, custo) =>
                  setReferencia((m) => {
                    const n = new Map(m)
                    n.set(chave, custo)
                    return n
                  })
                }
              />
            )}
          </div>
        </>
      )}
    </div>
  )
}
