// Leitura das NF-e devolvidas pelo ListarNF do Omie (produtos/nfconsultar).
//
// Confirmado ao vivo (30/11/2026): cada nota vem com
//   topo:  compl, det, ide, info, nfDestInt, nfEmitInt, pedido, titulos, total
//   ide:   cDeneg, dCan, dEmi, dInut, dReg, dSaiEnt, finNFe, hEmi, hSaiEnt, indPag,
//          mod, nNF, serie, tpAmb, tpNF
//   total: CBSTot, IBSTot, ICMSTot, ISSQNtot, retTrib
//   compl:     cChaveNFe, nIdNF, nIdPedido, cCodCateg…
//   nfDestInt: cRazao, cnpj_cpf, nCodCli
//   det[]:     prod (cProd, xProd, qCom, uCom, vUnCom, vProd, vDesc, NCM, CFOP,
//              nCMCUnitario = custo médio na hora da venda) e
//              nfProdInt (nCodProd)
// A nota inteira também fica guardada em `bruto` (dá para reprocessar sem o Omie).

export type Obj = Record<string, unknown>

export const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
export const lista = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : [])
export function num(v: unknown): number {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) ? n : 0
}
function texto(v: unknown): string | null {
  if (typeof v === 'number') return String(v)
  return typeof v === 'string' && v.trim() ? v.trim() : null
}
const digitos = (v: unknown) => (texto(v) ?? '').replace(/\D/g, '')

// Primeiro valor (em profundidade) cuja chave case com o padrão.
function achar(o: unknown, padrao: RegExp, prof = 0): unknown {
  if (prof > 3) return undefined
  const atual = obj(o)
  for (const [k, v] of Object.entries(atual)) {
    if (padrao.test(k) && v !== null && v !== '' && typeof v !== 'object') return v
  }
  for (const v of Object.values(atual)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const r = achar(v, padrao, prof + 1)
      if (r !== undefined) return r
    }
  }
  return undefined
}

// dd/mm/aaaa -> aaaa-mm-dd
export function dataIso(v: unknown): string | null {
  const t = texto(v)
  if (!t) return null
  const m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/)
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null
}

interface Parte {
  omieId: number | null
  cnpj: string | null
  nome: string | null
}

function lerParte(o: unknown): Parte {
  const cnpj = digitos(achar(o, /cnpj|cpf/i))
  const id = num(achar(o, /^(nCod(Cli|For|Cliente)?|codigo_cliente(_omie)?|nCodigo)$/i))
  return {
    omieId: id > 0 ? id : null,
    cnpj: cnpj.length === 11 || cnpj.length === 14 ? cnpj : null,
    nome: texto(achar(o, /raz|xNome|nome/i)),
  }
}

export interface NotaLida {
  chave: string
  tipo: 'saida' | 'entrada'
  numero: string | null
  serie: string | null
  dataEmissao: string | null
  finalidade: string | null
  cancelada: boolean
  devolucao: boolean
  parte: Parte
  pedidoOmieId: number | null
  valorTotal: number
  valorProdutos: number
}

export interface ItemLido {
  seq: number
  produtoOmieId: number | null
  produtoCodigo: string | null
  descricao: string | null
  unidade: string | null
  ncm: string | null
  cfop: string | null
  quantidade: number
  valorUnitario: number
  valorTotal: number
  desconto: number
  custoUnitario: number
  custoTotal: number
  valorIpi: number
  valorSt: number
  valorFrete: number
  valorSeguro: number
  valorOutras: number
  custoEntradaUnitario: number // (produtos + IPI + ST + frete + seguro + outras − desconto) ÷ quantidade
}

export function lerNota(n: Obj, cnpjsProprios: Set<string>): NotaLida {
  const ide = obj(n.ide)
  const icms = obj(obj(n.total).ICMSTot)
  const tipo = texto(ide.tpNF) === '1' ? 'saida' : 'entrada'
  const numero = texto(ide.nNF)
  const serie = texto(ide.serie)

  const idNota = texto(achar(n.compl, /^nIdNF$|idNF|nCodNF/i)) ?? texto(achar(n.compl, /chave/i))
  const chave = idNota ?? `${tipo}-${serie ?? ''}-${numero ?? ''}-${texto(ide.dEmi) ?? ''}`

  // A parte é quem está do outro lado: o destinatário numa venda; numa nota de
  // entrada pode ser o emitente (nota de fornecedor) ou o destinatário (nota
  // emitida pela própria empresa). Fica com o que não for CNPJ nosso.
  const dest = lerParte(n.nfDestInt)
  const emit = lerParte(n.nfEmitInt)
  let parte = dest
  if (tipo === 'entrada' && (!dest.cnpj || cnpjsProprios.has(dest.cnpj)) && emit.cnpj && !cnpjsProprios.has(emit.cnpj)) {
    parte = emit
  }

  const cancelamento = texto(ide.dCan)
  const denegada = /^s/i.test(texto(ide.cDeneg) ?? '')
  const finalidade = texto(ide.finNFe)
  const pedido = num(obj(n.compl).nIdPedido ?? achar(n.pedido, /idPedido|codigo_pedido|nCodPed/i))

  return {
    chave,
    tipo,
    numero,
    serie,
    dataEmissao: dataIso(ide.dEmi),
    finalidade,
    cancelada: Boolean(cancelamento) || denegada,
    devolucao: finalidade === '4',
    parte,
    pedidoOmieId: pedido > 0 ? pedido : null,
    valorTotal: num(icms.vNF),
    valorProdutos: num(icms.vProd),
  }
}

export function lerItens(n: Obj): ItemLido[] {
  const dets = lista(n.det)
  const icms = obj(obj(n.total).ICMSTot)
  const somaProd = dets.reduce((s, d) => {
    const p = Object.keys(obj(d.prod)).length > 0 ? obj(d.prod) : d
    return s + num(p.vProd ?? achar(p, /^vProd$|valor_total/i))
  }, 0)
  const rateio = (cabecalho: number, itensSoma: number, valorItem: number) =>
    itensSoma === 0 && cabecalho > 0 && somaProd > 0 ? (cabecalho * valorItem) / somaProd : 0
  // soma por item (frete, seguro e outras despesas): se a nota só informa no total, rateia por valor.
  const freteItens = dets.reduce((s, d) => s + num(achar(d, /^vFrete$/i)), 0)
  const seguroItens = dets.reduce((s, d) => s + num(achar(d, /^vSeg$/i)), 0)
  const outrasItens = dets.reduce((s, d) => s + num(achar(d, /^vOutro$/i)), 0)
  return dets.map((d, i) => {
    const prod = Object.keys(obj(d.prod)).length > 0 ? obj(d.prod) : d
    const idProduto = num(achar(d.nfProdInt, /nCodProd|codigo_produto$/i) ?? achar(d, /^nCodProd$/i))
    const quantidade = num(prod.qCom ?? achar(prod, /^q(Com|Trib)$|quantidade/i))
    const valorTotal = num(prod.vProd ?? achar(prod, /^vProd$|valor_total/i))
    const unit = num(prod.vUnCom ?? achar(prod, /^vUn(Com|Trib)$|valor_unitario/i))
    // nCMCUnitario = custo médio do produto na hora da venda. NÃO usar nCMCTotal:
    // é o valor total do estoque após a saída (vem negativo e enorme quando o
    // estoque fica negativo). O custo do item é sempre unitário × quantidade.
    const custoUnitario = Math.abs(num(prod.nCMCUnitario))
    const custoTotal = custoUnitario * quantidade
    const desconto = num(prod.vDesc ?? achar(prod, /^vDesc$/i))
    const ipi = num(achar(d, /^vIPI$/i))
    const st = num(achar(d, /^vICMSST$/i))
    const frete = num(achar(d, /^vFrete$/i)) || rateio(num(icms.vFrete), freteItens, valorTotal)
    const seguro = num(achar(d, /^vSeg$/i)) || rateio(num(icms.vSeg), seguroItens, valorTotal)
    const outras = num(achar(d, /^vOutro$/i)) || rateio(num(icms.vOutro), outrasItens, valorTotal)
    const custoEntrada = quantidade > 0 ? (valorTotal + ipi + st + frete + seguro + outras - desconto) / quantidade : 0
    return {
      seq: i + 1,
      produtoOmieId: idProduto > 0 ? idProduto : null,
      produtoCodigo: texto(prod.cProd ?? achar(prod, /^cProd$|^codigo$/i)),
      descricao: texto(prod.xProd ?? achar(prod, /^xProd$|descricao/i)),
      unidade: texto(prod.uCom ?? achar(prod, /^uCom$|unidade/i)),
      ncm: texto(prod.NCM ?? achar(prod, /^ncm$/i)),
      cfop: texto(prod.CFOP ?? achar(prod, /^cfop$/i)),
      quantidade,
      valorUnitario: unit || (quantidade > 0 ? valorTotal / quantidade : 0),
      valorTotal,
      desconto,
      custoUnitario,
      custoTotal: Math.round(custoTotal * 100) / 100,
      valorIpi: Math.round(ipi * 100) / 100,
      valorSt: Math.round(st * 100) / 100,
      valorFrete: Math.round(frete * 100) / 100,
      valorSeguro: Math.round(seguro * 100) / 100,
      valorOutras: Math.round(outras * 100) / 100,
      custoEntradaUnitario: Math.round(custoEntrada * 10000) / 10000,
    }
  })
}

export function estruturaExemplo(n: Obj) {
  const d0 = lista(n.det)[0] ?? {}
  return {
    compl: obj(n.compl),
    nfDestInt: obj(n.nfDestInt),
    nfEmitInt: Object.keys(obj(n.nfEmitInt)),
    pedido: obj(n.pedido),
    det_chaves: Object.keys(d0),
    det_prod_chaves: Object.keys(obj(d0.prod)),
    det_nfProdInt: obj(d0.nfProdInt),
  }
}
