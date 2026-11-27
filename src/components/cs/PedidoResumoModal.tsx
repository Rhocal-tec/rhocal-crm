'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Modal } from '@/components/ui/Modal'
import { STATUS_LABELS } from '@/lib/kanban/status'
import { formatarDataSomente, formatarMoeda } from '@/lib/kanban/formatacao'
import type { Database } from '@/types/database'

type Pedido = Database['public']['Tables']['pedidos']['Row']
type PedidoItem = Database['public']['Tables']['pedido_itens']['Row']

// Só leitura: mostra o pedido (itens, valores, datas) para a CS consultar sem
// sair do atendimento.
export function PedidoResumoModal({
  pedidoId,
  numero,
  onClose,
}: {
  pedidoId: string | null
  numero: number | null
  onClose: () => void
}) {
  const [supabase] = useState(() => createClient())
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [itens, setItens] = useState<PedidoItem[]>([])
  const [vendedor, setVendedor] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (!pedidoId) return
    let ativo = true
    async function carregar() {
      setCarregando(true)
      setErro(null)
      setPedido(null)
      setItens([])
      setVendedor(null)
      const [pedidoResp, itensResp] = await Promise.all([
        supabase.from('pedidos').select('*').eq('id', pedidoId as string).maybeSingle(),
        supabase
          .from('pedido_itens')
          .select('*')
          .eq('pedido_id', pedidoId as string)
          .eq('excluido', false)
          .order('criado_em', { ascending: true }),
      ])
      if (!ativo) return
      if (pedidoResp.error || !pedidoResp.data) {
        setErro('Não foi possível carregar este pedido.')
        setCarregando(false)
        return
      }
      setPedido(pedidoResp.data)
      setItens(itensResp.data ?? [])
      const { data: perfil } = await supabase
        .from('profiles')
        .select('nome')
        .eq('id', pedidoResp.data.criado_por)
        .maybeSingle()
      if (!ativo) return
      setVendedor(perfil?.nome ?? null)
      setCarregando(false)
    }
    void carregar()
    return () => {
      ativo = false
    }
  }, [supabase, pedidoId])

  const totalItens = itens.reduce((s, i) => s + Number(i.preco_venda ?? 0) * Number(i.quantidade), 0)
  const frete = Number(pedido?.valor_frete ?? 0)

  return (
    <Modal
      open={pedidoId !== null}
      onClose={onClose}
      title={`Pedido #${numero ?? ''}`}
      widthClassName="max-w-2xl"
    >
      {carregando && <p className="text-sm text-muted">Carregando…</p>}
      {erro && <p className="text-sm text-accent-danger">{erro}</p>}

      {pedido && (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <div>
              <dt className="text-xs text-muted">Cliente</dt>
              <dd className="font-medium text-primary">{pedido.cliente_nome}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Situação</dt>
              <dd className="font-medium text-primary">{STATUS_LABELS[pedido.status] ?? pedido.status}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Criado em</dt>
              <dd className="text-primary">{formatarDataSomente(pedido.criado_em)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Vendedor</dt>
              <dd className="text-primary">{vendedor ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Condição de pagamento</dt>
              <dd className="text-primary">{pedido.modo_faturamento ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Previsão de chegada</dt>
              <dd className="text-primary">
                {pedido.previsao_chegada ? formatarDataSomente(pedido.previsao_chegada) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Entrega prometida ao cliente</dt>
              <dd className="text-primary">
                {pedido.data_entrega_cliente ? formatarDataSomente(pedido.data_entrega_cliente) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Entregue em</dt>
              <dd className="text-primary">
                {pedido.data_entrega_real
                  ? formatarDataSomente(pedido.data_entrega_real)
                  : pedido.entregue_em
                    ? formatarDataSomente(pedido.entregue_em)
                    : '—'}
              </dd>
            </div>
          </dl>

          <div>
            <p className="mb-1 text-xs uppercase tracking-wide text-muted">Itens</p>
            <div className="overflow-x-auto rounded-md border border-white/10">
              <table className="w-full text-xs">
                <thead className="bg-surface-alt text-left text-muted">
                  <tr>
                    <th className="px-2 py-1.5">Descrição</th>
                    <th className="px-2 py-1.5">CA</th>
                    <th className="px-2 py-1.5 text-right">Qtd.</th>
                    <th className="px-2 py-1.5 text-right">Unit.</th>
                    <th className="px-2 py-1.5 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {itens.map((i) => {
                    const detalhes = [
                      i.tamanho?.trim() ? `Tam. ${i.tamanho.trim()}` : null,
                      i.numero?.trim() ? `Nº ${i.numero.trim()}` : null,
                      i.cor?.trim() ? `Cor ${i.cor.trim()}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    const unit = Number(i.preco_venda ?? 0)
                    return (
                      <tr key={i.id} className="border-t border-white/10 align-top">
                        <td className="px-2 py-1.5 text-primary">
                          {i.descricao}
                          {detalhes && <span className="block text-muted">{detalhes}</span>}
                          {i.observacao?.trim() && <span className="block italic text-muted">Obs.: {i.observacao}</span>}
                        </td>
                        <td className="px-2 py-1.5 text-primary/80">{i.ca || '—'}</td>
                        <td className="px-2 py-1.5 text-right text-primary/80">{i.quantidade}</td>
                        <td className="px-2 py-1.5 text-right text-primary/80">{unit > 0 ? formatarMoeda(unit) : '—'}</td>
                        <td className="px-2 py-1.5 text-right text-primary">
                          {unit > 0 ? formatarMoeda(unit * Number(i.quantidade)) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                  {itens.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-2 py-3 text-center text-muted">
                        Sem itens.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-2 space-y-0.5 text-right text-xs">
              {frete > 0 && <p className="text-muted">Frete: {formatarMoeda(frete)}</p>}
              <p className="text-sm font-semibold text-primary">Total: {formatarMoeda(totalItens + frete)}</p>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
