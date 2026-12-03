// Relatório de Vendas — cálculos (sem acesso ao banco: recebe as linhas já carregadas).
//
// Venda = item de NF-e de saída "considerar" (sem cancelada, devolução e notas
// entre RHOCAL e MATSEG), importado do Omie em vendas_notas_itens.
//
// Custo de cada item, nesta ordem:
//   1. ref    — custo de referência informado pelo gestor na tela;
//   2. compra — custo REAL da última NF de entrada do produto ANTES da data da venda
//               (qualquer empresa; sem compra anterior, a mais próxima depois).
//               RHOCAL e MATSEG são Simples Nacional: IPI, ICMS-ST, frete, seguro e
//               outras despesas entram no custo e o desconto sai. Limite de 1,5× o preço;
//   3. nota   — custo médio do Omie na hora da venda (nCMCUnitario), se > 0 e no
//               máximo 1,5× o preço (acima disso é custo distorcido por estoque negativo);
//   4. cmc    — custo médio atual do produto no estoque do Omie (mesma regra);
//   5. crm    — último custo final informado por Compras no CRM (mesma regra);
//   senão o item fica sem custo: entra no faturamento, não entra na margem.

export const LIMITE_CUSTO = 1.5

export interface ItemVenda {
  id: string
  nota_id: string
  empresa_id: string
  data_emissao: string | null
  parte_omie_id: number | null
  parte_cnpj: string | null
  parte_nome: string | null
  produto_omie_id: number | null
  produto_codigo: string | null
  descricao: string | null
  quantidade: number
  valor_unitario: number
  valor_total: number
  custo_unitario: number
}

export interface NotaVenda {
  id: string
  empresa_id: string
  data_emissao: string | null
  numero: string | null
  valor_total: number
  parte_omie_id: number | null
  parte_cnpj: string | null
  parte_nome: string | null
  pedido_omie_id: number | null
  vendedor_nome: string | null
}

export type OrigemCusto = 'nota' | 'ref' | 'compra' | 'cmc' | 'crm' | null

// RHOCAL e MATSEG são apps separados no Omie: o MESMO produto tem um número
// interno (nCodProd) diferente em cada um, mas o mesmo CÓDIGO (ex.: RV015).
// Por isso compras, custos e o agrupamento cruzam pelo código.
export interface FontesCusto {
  referencia: Map<string, number> // chave do produto -> custo
  compra: Map<string, CompraRef[]> // código do produto -> compras (custo real unitário), da mais antiga à mais nova
  cmc: Map<string, number> // código do produto -> custo médio atual (maior entre as empresas)
  crm: Map<string, number> // código do produto -> último custo final do CRM
  codigoPorId: Map<number, string> // nCodProd (qualquer empresa) -> código do produto
}

export const normCodigo = (c: string | null | undefined) => (c ?? '').trim().toUpperCase() || null

// Código do produto num item de VENDA (o cProd da nota de saída é o nosso código).
export function codigoDoItem(i: { produto_omie_id: number | null; produto_codigo: string | null }, codigoPorId: Map<number, string>): string | null {
  return normCodigo(i.produto_codigo) ?? (i.produto_omie_id ? codigoPorId.get(i.produto_omie_id) ?? null : null)
}

export function chaveProduto(i: { produto_omie_id: number | null; produto_codigo: string | null; descricao: string | null }): string {
  const c = normCodigo(i.produto_codigo)
  if (c) return `c:${c}`
  if (i.produto_omie_id) return `p:${i.produto_omie_id}`
  return `d:${(i.descricao ?? '').trim().toUpperCase()}`
}

export function chaveCliente(x: { parte_omie_id: number | null; parte_cnpj: string | null; parte_nome: string | null }): string {
  if (x.parte_cnpj) return `j:${x.parte_cnpj}`
  if (x.parte_omie_id) return `o:${x.parte_omie_id}`
  return `n:${(x.parte_nome ?? 'Sem cliente').trim().toUpperCase()}`
}

const dentro = (custo: number, preco: number) => custo > 0 && (preco <= 0 || custo <= preco * LIMITE_CUSTO)

export interface CompraRef {
  data: string
  unit: number
}

// Última compra com data <= data da venda; sem nenhuma anterior, a mais próxima depois.
export function compraParaVenda(lista: CompraRef[] | undefined, dataVenda: string | null): number | undefined {
  if (!lista || lista.length === 0) return undefined
  if (!dataVenda) return lista[lista.length - 1].unit
  let anterior: CompraRef | undefined
  for (const c of lista) {
    if (c.data <= dataVenda) anterior = c
    else break
  }
  return (anterior ?? lista[0]).unit
}

export function custoDoItem(i: ItemVenda, fontes: FontesCusto): { unit: number; origem: OrigemCusto } {
  const preco = Number(i.valor_unitario)
  const nota = Number(i.custo_unitario)
  const ref = fontes.referencia.get(chaveProduto(i)) ?? (i.produto_omie_id ? fontes.referencia.get(`p:${i.produto_omie_id}`) : undefined)
  if (ref && ref > 0) return { unit: ref, origem: 'ref' }
  const codigo = codigoDoItem(i, fontes.codigoPorId)
  if (codigo) {
    const compra = compraParaVenda(fontes.compra.get(codigo), i.data_emissao)
    if (compra && dentro(compra, preco)) return { unit: compra, origem: 'compra' }
  }
  if (dentro(nota, preco)) return { unit: nota, origem: 'nota' }
  if (codigo) {
    const cmc = fontes.cmc.get(codigo)
    if (cmc && dentro(cmc, preco)) return { unit: cmc, origem: 'cmc' }
    const crm = fontes.crm.get(codigo)
    if (crm && dentro(crm, preco)) return { unit: crm, origem: 'crm' }
  }
  return { unit: 0, origem: null }
}

export interface ItemCalculado extends ItemVenda {
  custo: number // total do item (0 se sem custo)
  origem: OrigemCusto
  custoSuspeito: boolean // custo da nota existia, mas fora do limite
  custoOmie: number // custo médio do Omie na venda (total do item; 0 se não veio ou fora do limite)
}

export function calcularItens(itens: ItemVenda[], fontes: FontesCusto): ItemCalculado[] {
  return itens.map((i) => {
    const c = custoDoItem(i, fontes)
    const nota = Number(i.custo_unitario)
    return {
      ...i,
      custo: c.unit * Number(i.quantidade),
      custoOmie: dentro(nota, Number(i.valor_unitario)) ? nota * Number(i.quantidade) : 0,
      origem: c.origem,
      custoSuspeito: nota > 0 && !dentro(nota, Number(i.valor_unitario)),
    }
  })
}

// ===== Período =====

export type PresetPeriodo = 'mes_atual' | 'mes_anterior' | 'mes' | 'ultimos_3' | 'ano' | 'personalizado'

export interface Periodo {
  de: string // AAAA-MM-DD (inclusive)
  ate: string // AAAA-MM-DD (inclusive)
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function periodoDoMes(ref: string): Periodo {
  const [a, m] = ref.split('-').map(Number)
  return { de: iso(new Date(a, m - 1, 1)), ate: iso(new Date(a, m, 0)) }
}

export function calcularPeriodo(preset: PresetPeriodo, mesEscolhido: string, de: string, ate: string): Periodo {
  const hoje = new Date()
  const refAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`
  if (preset === 'mes_atual') return periodoDoMes(refAtual)
  if (preset === 'mes_anterior') {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)
    return periodoDoMes(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  if (preset === 'mes') return periodoDoMes(mesEscolhido || refAtual)
  if (preset === 'ultimos_3') {
    return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1)), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0)) }
  }
  if (preset === 'ano') return { de: `${hoje.getFullYear()}-01-01`, ate: `${hoje.getFullYear()}-12-31` }
  return { de: de || iso(hoje), ate: ate || iso(hoje) }
}

// Período imediatamente anterior, do mesmo tamanho (mês inteiro vira o mês anterior).
export function periodoAnterior(p: Periodo): Periodo {
  const [a1, m1, d1] = p.de.split('-').map(Number)
  const [a2, m2, d2] = p.ate.split('-').map(Number)
  const ini = new Date(a1, m1 - 1, d1)
  const fim = new Date(a2, m2 - 1, d2)
  const mesInteiro = d1 === 1 && new Date(a2, m2, 0).getDate() === d2
  if (mesInteiro) {
    const meses = (a2 - a1) * 12 + (m2 - m1) + 1
    return { de: iso(new Date(a1, m1 - 1 - meses, 1)), ate: iso(new Date(a1, m1 - 1, 0)) }
  }
  const dias = Math.round((fim.getTime() - ini.getTime()) / 86_400_000) + 1
  return { de: iso(new Date(a1, m1 - 1, d1 - dias)), ate: iso(new Date(a1, m1 - 1, d1 - 1)) }
}

export const noPeriodo = (data: string | null, p: Periodo) => !!data && data >= p.de && data <= p.ate

// ===== Resumo =====

export interface Resumo {
  faturado: number
  vendas: number
  ticket: number
  clientes: number
  valorItens: number
  valorComCusto: number
  custo: number
  lucro: number
  margem: number | null
  cobertura: number | null
}

export function resumir(notas: NotaVenda[], itens: ItemCalculado[]): Resumo {
  const faturado = notas.reduce((s, n) => s + Number(n.valor_total), 0)
  const clientes = new Set(notas.map(chaveCliente)).size
  const valorItens = itens.reduce((s, i) => s + Number(i.valor_total), 0)
  const comCusto = itens.filter((i) => i.origem)
  const valorComCusto = comCusto.reduce((s, i) => s + Number(i.valor_total), 0)
  const custo = comCusto.reduce((s, i) => s + i.custo, 0)
  return {
    faturado,
    vendas: notas.length,
    ticket: notas.length ? faturado / notas.length : 0,
    clientes,
    valorItens,
    valorComCusto,
    custo,
    lucro: valorComCusto - custo,
    margem: valorComCusto > 0 ? ((valorComCusto - custo) / valorComCusto) * 100 : null,
    cobertura: valorItens > 0 ? (valorComCusto / valorItens) * 100 : null,
  }
}

// ===== Clientes =====

export interface LinhaCliente {
  chave: string
  nome: string
  cnpj: string | null
  vendas: number
  faturado: number
  ticket: number
  margem: number | null
  ultimaCompra: string | null
  produtos: number
  itens: ItemCalculado[]
}

export function porCliente(notas: NotaVenda[], itens: ItemCalculado[]): LinhaCliente[] {
  const mapa = new Map<string, LinhaCliente & { valorComCusto: number; custo: number; prods: Set<string> }>()
  for (const n of notas) {
    const k = chaveCliente(n)
    const l =
      mapa.get(k) ??
      {
        chave: k,
        nome: n.parte_nome ?? 'Sem cliente',
        cnpj: n.parte_cnpj,
        vendas: 0,
        faturado: 0,
        ticket: 0,
        margem: null,
        ultimaCompra: null,
        produtos: 0,
        itens: [],
        valorComCusto: 0,
        custo: 0,
        prods: new Set<string>(),
      }
    l.vendas++
    l.faturado += Number(n.valor_total)
    if (n.data_emissao && (!l.ultimaCompra || n.data_emissao > l.ultimaCompra)) l.ultimaCompra = n.data_emissao
    mapa.set(k, l)
  }
  for (const i of itens) {
    const l = mapa.get(chaveCliente(i))
    if (!l) continue
    l.itens.push(i)
    l.prods.add(chaveProduto(i))
    if (i.origem) {
      l.valorComCusto += Number(i.valor_total)
      l.custo += i.custo
    }
  }
  return Array.from(mapa.values())
    .map((l) => ({
      chave: l.chave,
      nome: l.nome,
      cnpj: l.cnpj,
      vendas: l.vendas,
      faturado: l.faturado,
      ticket: l.vendas ? l.faturado / l.vendas : 0,
      margem: l.valorComCusto > 0 ? ((l.valorComCusto - l.custo) / l.valorComCusto) * 100 : null,
      ultimaCompra: l.ultimaCompra,
      produtos: l.prods.size,
      itens: l.itens,
    }))
    .sort((a, b) => b.faturado - a.faturado)
}

// ===== Produtos =====

export interface LinhaProduto {
  chave: string
  produtoOmieId: number | null
  codigo: string | null
  descricao: string
  quantidade: number
  faturado: number
  precoMedio: number
  precoMin: number
  precoMax: number
  custoMedio: number | null
  custoOmie: number | null // custo médio do Omie na venda, por unidade (só itens que o têm)
  margem: number | null
  clientes: number
  vendas: number
  origens: OrigemCusto[]
  semCusto: number // valor vendido sem custo
  suspeito: boolean
  custoNotaSuspeito: number | null
  itens: ItemCalculado[]
}

export function porProduto(itens: ItemCalculado[]): LinhaProduto[] {
  const mapa = new Map<
    string,
    {
      linha: LinhaProduto
      valorComCusto: number
      custo: number
      qtdComCusto: number
      custoOmie: number
      qtdOmie: number
      clientes: Set<string>
      notas: Set<string>
      origens: Set<OrigemCusto>
    }
  >()
  for (const i of itens) {
    const k = chaveProduto(i)
    let a = mapa.get(k)
    if (!a) {
      a = {
        linha: {
          chave: k,
          produtoOmieId: i.produto_omie_id,
          codigo: i.produto_codigo,
          descricao: i.descricao ?? '(sem descrição)',
          quantidade: 0,
          faturado: 0,
          precoMedio: 0,
          precoMin: Number.POSITIVE_INFINITY,
          precoMax: 0,
          custoMedio: null,
          custoOmie: null,
          margem: null,
          clientes: 0,
          vendas: 0,
          origens: [],
          semCusto: 0,
          suspeito: false,
          custoNotaSuspeito: null,
          itens: [],
        },
        valorComCusto: 0,
        custo: 0,
        qtdComCusto: 0,
        custoOmie: 0,
        qtdOmie: 0,
        clientes: new Set(),
        notas: new Set(),
        origens: new Set(),
      }
      mapa.set(k, a)
    }
    const l = a.linha
    const qtd = Number(i.quantidade)
    const unit = Number(i.valor_unitario)
    l.itens.push(i)
    l.quantidade += qtd
    l.faturado += Number(i.valor_total)
    if (unit > 0) {
      l.precoMin = Math.min(l.precoMin, unit)
      l.precoMax = Math.max(l.precoMax, unit)
    }
    a.clientes.add(chaveCliente(i))
    a.notas.add(i.nota_id)
    if (i.custoOmie > 0) {
      a.custoOmie += i.custoOmie
      a.qtdOmie += qtd
    }
    if (i.origem) {
      a.valorComCusto += Number(i.valor_total)
      a.custo += i.custo
      a.qtdComCusto += qtd
      a.origens.add(i.origem)
    } else {
      l.semCusto += Number(i.valor_total)
    }
    if (i.custoSuspeito) {
      l.suspeito = true
      l.custoNotaSuspeito = Number(i.custo_unitario)
    }
  }
  return Array.from(mapa.values())
    .map(({ linha, valorComCusto, custo, qtdComCusto, custoOmie, qtdOmie, clientes, notas, origens }) => ({
      ...linha,
      custoOmie: qtdOmie > 0 ? custoOmie / qtdOmie : null,
      precoMedio: linha.quantidade > 0 ? linha.faturado / linha.quantidade : 0,
      precoMin: Number.isFinite(linha.precoMin) ? linha.precoMin : 0,
      custoMedio: qtdComCusto > 0 ? custo / qtdComCusto : null,
      margem: valorComCusto > 0 ? ((valorComCusto - custo) / valorComCusto) * 100 : null,
      clientes: clientes.size,
      vendas: notas.size,
      origens: Array.from(origens),
    }))
    .sort((a, b) => b.faturado - a.faturado)
}

// ===== Compras (NF-e de entrada) =====

export interface ItemCompra {
  id: string
  nota_id: string
  empresa_id: string
  data_emissao: string | null
  parte_cnpj: string | null
  parte_nome: string | null
  produto_omie_id: number | null
  produto_codigo: string | null
  descricao: string | null
  quantidade: number
  valor_unitario: number
  valor_total: number
  cfop: string | null
  custo_entrada_unitario: number // custo real (produto + IPI + ST + frete + seguro + outras − desconto); 0 = reimportar
}

// Custo unitário de uma compra: o real da NF de entrada; sem ele (nota ainda não reimportada), o preço da nota.
export const custoDaCompra = (i: ItemCompra) =>
  Number(i.custo_entrada_unitario) > 0 ? Number(i.custo_entrada_unitario) : Number(i.valor_unitario)

// CFOP de compra: 1.1xx/2.1xx (compra para comercialização/industrialização) e
// 1.4xx/2.4xx (compra com substituição tributária). Devoluções (x.2xx) ficam de fora.
export const ehCfopCompra = (cfop: string | null) => /^[123]\.?[14]/.test((cfop ?? '').trim())

// código do produto -> compras (custo real unitário), da mais antiga à mais nova.
// O nosso código vem do nCodProd (codigoPorId); sem ele, vale o cProd da nota.
export function historicoCompras(itens: ItemCompra[], codigoPorId: Map<number, string>): Map<string, CompraRef[]> {
  const r = new Map<string, CompraRef[]>()
  for (const i of [...itens].sort((a, b) => ((a.data_emissao ?? '') < (b.data_emissao ?? '') ? -1 : 1))) {
    // 1º o número interno do Omie (confiável entre as duas empresas); se o produto ainda não
    // está em produtos_custo, usa o código que vem na própria nota de entrada (cProd).
    const codigo = (i.produto_omie_id ? codigoPorId.get(i.produto_omie_id) : undefined) ?? normCodigo(i.produto_codigo) ?? undefined
    const unit = custoDaCompra(i)
    if (!codigo || !i.data_emissao || unit <= 0) continue
    const l = r.get(codigo) ?? []
    l.push({ data: i.data_emissao, unit })
    r.set(codigo, l)
  }
  return r
}

// código do produto -> custo real da compra mais recente (para exibir na tela).
export function ultimaCompraPorProduto(hist: Map<string, CompraRef[]>): Map<string, number> {
  const r = new Map<string, number>()
  hist.forEach((l, codigo) => {
    if (l.length) r.set(codigo, l[l.length - 1].unit)
  })
  return r
}

export interface LinhaFornecedor {
  chave: string
  nome: string
  cnpj: string | null
  notas: number
  valor: number
  produtos: number
  ultimaCompra: string | null
  itens: ItemCompra[]
}

export function porFornecedor(itens: ItemCompra[]): LinhaFornecedor[] {
  const mapa = new Map<string, LinhaFornecedor & { notasSet: Set<string>; prods: Set<string> }>()
  for (const i of itens) {
    const k = i.parte_cnpj ? `j:${i.parte_cnpj}` : `n:${(i.parte_nome ?? '').toUpperCase()}`
    const l =
      mapa.get(k) ??
      { chave: k, nome: i.parte_nome ?? 'Sem fornecedor', cnpj: i.parte_cnpj, notas: 0, valor: 0, produtos: 0, ultimaCompra: null, itens: [], notasSet: new Set<string>(), prods: new Set<string>() }
    l.itens.push(i)
    l.valor += Number(i.valor_total)
    l.notasSet.add(i.nota_id)
    l.prods.add(i.produto_omie_id ? `p:${i.produto_omie_id}` : `d:${(i.descricao ?? '').toUpperCase()}`)
    if (i.data_emissao && (!l.ultimaCompra || i.data_emissao > l.ultimaCompra)) l.ultimaCompra = i.data_emissao
    mapa.set(k, l)
  }
  return Array.from(mapa.values())
    .map(({ notasSet, prods, ...l }) => ({ ...l, notas: notasSet.size, produtos: prods.size }))
    .sort((a, b) => b.valor - a.valor)
}

export interface LinhaProdutoComprado {
  chave: string
  descricao: string
  quantidade: number
  valor: number
  precoMedio: number
  precoMin: number
  precoMax: number
  ultimoPreco: number
  ultimaData: string | null
}

export function produtosComprados(itens: ItemCompra[]): LinhaProdutoComprado[] {
  const mapa = new Map<string, LinhaProdutoComprado>()
  for (const i of [...itens].sort((a, b) => ((a.data_emissao ?? '') < (b.data_emissao ?? '') ? -1 : 1))) {
    const k = i.produto_omie_id ? `p:${i.produto_omie_id}` : `d:${(i.descricao ?? '').toUpperCase()}`
    const u = Number(i.valor_unitario)
    const l =
      mapa.get(k) ??
      { chave: k, descricao: i.descricao ?? '(sem descrição)', quantidade: 0, valor: 0, precoMedio: 0, precoMin: Number.POSITIVE_INFINITY, precoMax: 0, ultimoPreco: 0, ultimaData: null }
    l.quantidade += Number(i.quantidade)
    l.valor += Number(i.valor_total)
    if (u > 0) {
      l.precoMin = Math.min(l.precoMin, u)
      l.precoMax = Math.max(l.precoMax, u)
      l.ultimoPreco = u
      l.ultimaData = i.data_emissao
    }
    mapa.set(k, l)
  }
  return Array.from(mapa.values())
    .map((l) => ({ ...l, precoMedio: l.quantidade > 0 ? l.valor / l.quantidade : 0, precoMin: Number.isFinite(l.precoMin) ? l.precoMin : 0 }))
    .sort((a, b) => b.valor - a.valor)
}

// ===== Vendedores =====

export interface LinhaVendedor {
  nome: string
  vendas: number
  faturado: number
  ticket: number
  clientes: number
  margem: number | null
  cobertura: number | null
  topClientes: { nome: string; valor: number }[]
}

// vendedorDe: nome do vendedor de cada nota (Omie; senão o do CRM; senão "Sem vendedor").
export function porVendedor(
  notas: NotaVenda[],
  itens: ItemCalculado[],
  vendedorDe: (n: NotaVenda) => string,
): LinhaVendedor[] {
  const vendPorNota = new Map(notas.map((n) => [n.id, vendedorDe(n)]))
  const mapa = new Map<
    string,
    { vendas: number; faturado: number; clientes: Map<string, { nome: string; valor: number }>; valorItens: number; valorComCusto: number; custo: number }
  >()
  for (const n of notas) {
    const v = vendPorNota.get(n.id) as string
    const a = mapa.get(v) ?? { vendas: 0, faturado: 0, clientes: new Map(), valorItens: 0, valorComCusto: 0, custo: 0 }
    a.vendas++
    a.faturado += Number(n.valor_total)
    const kc = chaveCliente(n)
    const c = a.clientes.get(kc) ?? { nome: n.parte_nome ?? 'Sem cliente', valor: 0 }
    c.valor += Number(n.valor_total)
    a.clientes.set(kc, c)
    mapa.set(v, a)
  }
  for (const i of itens) {
    const v = vendPorNota.get(i.nota_id)
    const a = v ? mapa.get(v) : undefined
    if (!a) continue
    a.valorItens += Number(i.valor_total)
    if (i.origem) {
      a.valorComCusto += Number(i.valor_total)
      a.custo += i.custo
    }
  }
  return Array.from(mapa.entries())
    .map(([nome, a]) => ({
      nome,
      vendas: a.vendas,
      faturado: a.faturado,
      ticket: a.vendas ? a.faturado / a.vendas : 0,
      clientes: a.clientes.size,
      margem: a.valorComCusto > 0 ? ((a.valorComCusto - a.custo) / a.valorComCusto) * 100 : null,
      cobertura: a.valorItens > 0 ? (a.valorComCusto / a.valorItens) * 100 : null,
      topClientes: Array.from(a.clientes.values())
        .sort((x, y) => y.valor - x.valor)
        .slice(0, 8),
    }))
    .sort((a, b) => b.faturado - a.faturado)
}

// ===== Clientes que pararam de comprar =====

export interface LinhaParado {
  chave: string
  nome: string
  cnpj: string | null
  compras: number
  faturado: number
  ticket: number
  primeiraCompra: string
  ultimaCompra: string
  diasSemComprar: number
  intervaloMedio: number | null
  esperadoAte: string
  comprasPerdidas: number
  valorEstimado: number
  situacao: 'atrasado' | 'unica'
}

const DIAS_MIN_ATRASO = 30
const DIAS_COMPRA_UNICA = 60

// Cliente "parou" quando:
//  - comprou 2+ vezes e já passou 1,5× o intervalo médio entre compras (mín. 30 dias)
//    desde a última compra; ou
//  - comprou uma única vez e não voltou há 60+ dias.
// Valor estimado = ticket médio × compras que já deveriam ter acontecido.
export function clientesParados(notas: NotaVenda[], hoje = new Date()): LinhaParado[] {
  const porCli = new Map<string, NotaVenda[]>()
  for (const n of notas) {
    if (!n.data_emissao) continue
    const k = chaveCliente(n)
    const l = porCli.get(k) ?? []
    l.push(n)
    porCli.set(k, l)
  }
  const dia = 86_400_000
  const hojeMs = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()).getTime()
  const toMs = (d: string) => {
    const [a, m, dd] = d.split('-').map(Number)
    return new Date(a, m - 1, dd).getTime()
  }
  const r: LinhaParado[] = []
  for (const [chave, lista] of Array.from(porCli.entries())) {
    // compras = dias distintos com nota (duas notas no mesmo dia contam como uma compra)
    const dias = Array.from(new Set(lista.map((n) => n.data_emissao as string))).sort()
    const faturado = lista.reduce((s, n) => s + Number(n.valor_total), 0)
    const compras = dias.length
    const ultima = dias[dias.length - 1]
    const diasSem = Math.floor((hojeMs - toMs(ultima)) / dia)
    const ticket = faturado / compras
    let intervalo: number | null = null
    let limite: number
    if (compras >= 2) {
      intervalo = (toMs(ultima) - toMs(dias[0])) / dia / (compras - 1)
      limite = Math.max(DIAS_MIN_ATRASO, intervalo * 1.5)
    } else {
      limite = DIAS_COMPRA_UNICA
    }
    if (diasSem <= limite) continue
    const perdidas = intervalo && intervalo > 0 ? Math.max(1, Math.floor((diasSem - intervalo) / intervalo)) : 1
    const esperado = new Date(toMs(ultima) + Math.round(intervalo ?? DIAS_COMPRA_UNICA) * dia)
    const n0 = lista[lista.length - 1]
    r.push({
      chave,
      nome: n0.parte_nome ?? 'Sem cliente',
      cnpj: n0.parte_cnpj,
      compras,
      faturado,
      ticket,
      primeiraCompra: dias[0],
      ultimaCompra: ultima,
      diasSemComprar: diasSem,
      intervaloMedio: intervalo,
      esperadoAte: `${esperado.getFullYear()}-${String(esperado.getMonth() + 1).padStart(2, '0')}-${String(esperado.getDate()).padStart(2, '0')}`,
      comprasPerdidas: perdidas,
      valorEstimado: ticket * perdidas,
      situacao: compras >= 2 ? 'atrasado' : 'unica',
    })
  }
  return r.sort((a, b) => b.valorEstimado - a.valorEstimado)
}

// ===== Curva ABC =====

export interface LinhaABC {
  chave: string
  nome: string
  valor: number
  pct: number
  acumulado: number
  classe: 'A' | 'B' | 'C'
}

export function curvaABC(linhas: { chave: string; nome: string; valor: number }[]): LinhaABC[] {
  const total = linhas.reduce((s, l) => s + l.valor, 0)
  let acc = 0
  return [...linhas]
    .sort((a, b) => b.valor - a.valor)
    .map((l) => {
      const pct = total > 0 ? (l.valor / total) * 100 : 0
      const antes = acc
      acc += pct
      const classe: 'A' | 'B' | 'C' = antes < 80 ? 'A' : antes < 95 ? 'B' : 'C'
      return { ...l, pct, acumulado: acc, classe }
    })
}

// ===== Orçado e não vendido (CRM) =====

export interface PedidoCRM {
  id: string
  numero: number
  empresa_id: string | null
  status: string
  criado_em: string
  motivo_perda: string | null
  cliente_nome: string
}

export interface ItemCRM {
  pedido_id: string
  descricao: string
  codigo_produto_omie: number | null
  quantidade: number
  preco_venda: number | null
}

export interface LinhaNaoVendido {
  chave: string
  descricao: string
  vezesOrcado: number
  vezesNaoVendido: number
  vezesVendido: number
  conversao: number
  quantidadePerdida: number
  valorPerdido: number
  motivos: { motivo: string; qtd: number }[]
  pedidos: { numero: number; cliente: string; motivo: string; valor: number }[]
}

export const motivoCurto = (m: string | null) => (m ?? '').split('—')[0]?.trim() || 'Sem motivo'

export function orcadoNaoVendido(
  pedidos: PedidoCRM[],
  itens: ItemCRM[],
  efetuados: Set<string>,
): { linhas: LinhaNaoVendido[]; motivos: { motivo: string; qtd: number; valor: number }[]; valorTotal: number; pedidosPerdidos: number } {
  const pedidoPorId = new Map(pedidos.map((p) => [p.id, p]))
  const perdido = (p: PedidoCRM) => !efetuados.has(p.id) && (p.status === 'PERDIDO' || p.status === 'ARQUIVADO')
  const mapa = new Map<string, LinhaNaoVendido & { orc: Set<string>; nv: Set<string>; vd: Set<string>; mot: Map<string, number> }>()
  const motivosGerais = new Map<string, { qtd: number; valor: number; pedidos: Set<string> }>()
  const pedidosPerdidos = new Set<string>()
  let valorTotal = 0

  for (const i of itens) {
    const p = pedidoPorId.get(i.pedido_id)
    if (!p) continue
    const k = i.codigo_produto_omie ? `p:${i.codigo_produto_omie}` : `d:${i.descricao.trim().toUpperCase()}`
    const l =
      mapa.get(k) ??
      {
        chave: k,
        descricao: i.descricao,
        vezesOrcado: 0,
        vezesNaoVendido: 0,
        vezesVendido: 0,
        conversao: 0,
        quantidadePerdida: 0,
        valorPerdido: 0,
        motivos: [],
        pedidos: [],
        orc: new Set<string>(),
        nv: new Set<string>(),
        vd: new Set<string>(),
        mot: new Map<string, number>(),
      }
    l.orc.add(p.id)
    if (efetuados.has(p.id)) l.vd.add(p.id)
    if (perdido(p)) {
      const valor = Number(i.preco_venda ?? 0) * Number(i.quantidade)
      const motivo = motivoCurto(p.motivo_perda)
      l.nv.add(p.id)
      l.quantidadePerdida += Number(i.quantidade)
      l.valorPerdido += valor
      l.mot.set(motivo, (l.mot.get(motivo) ?? 0) + 1)
      l.pedidos.push({ numero: p.numero, cliente: p.cliente_nome, motivo, valor })
      valorTotal += valor
      pedidosPerdidos.add(p.id)
      const mg = motivosGerais.get(motivo) ?? { qtd: 0, valor: 0, pedidos: new Set<string>() }
      mg.pedidos.add(p.id)
      mg.valor += valor
      motivosGerais.set(motivo, mg)
    }
    mapa.set(k, l)
  }

  const linhas = Array.from(mapa.values())
    .filter((l) => l.nv.size > 0)
    .map((l) => ({
      chave: l.chave,
      descricao: l.descricao,
      vezesOrcado: l.orc.size,
      vezesNaoVendido: l.nv.size,
      vezesVendido: l.vd.size,
      conversao: l.orc.size ? (l.vd.size / l.orc.size) * 100 : 0,
      quantidadePerdida: l.quantidadePerdida,
      valorPerdido: l.valorPerdido,
      motivos: Array.from(l.mot.entries())
        .map(([motivo, qtd]) => ({ motivo, qtd }))
        .sort((a, b) => b.qtd - a.qtd),
      pedidos: l.pedidos,
    }))
    .sort((a, b) => b.valorPerdido - a.valorPerdido || b.vezesNaoVendido - a.vezesNaoVendido)

  const motivos = Array.from(motivosGerais.entries())
    .map(([motivo, m]) => ({ motivo, qtd: m.pedidos.size, valor: m.valor }))
    .sort((a, b) => b.valor - a.valor)

  return { linhas, motivos, valorTotal, pedidosPerdidos: pedidosPerdidos.size }
}

// ===== Exportar (CSV que o Excel abre direto) =====

export function baixarCsv(nome: string, cabecalho: string[], linhas: (string | number | null)[][]) {
  const esc = (v: string | number | null) => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',')
    return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
  }
  const csv = '﻿' + [cabecalho, ...linhas].map((l) => l.map(esc).join(';')).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${nome}-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
