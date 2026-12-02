'use client'

import { useMemo, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { PedidoResumoModal } from '@/components/cs/PedidoResumoModal'
import { formatarMoeda } from '@/lib/kanban/formatacao'
import { STATUS_LABELS } from '@/lib/kanban/status'
import { OPORTUNIDADE_STATUS_LABELS } from '@/lib/oportunidades/status'
import type { DetalheProdutividade } from '@/lib/produtividade/calculo'
import type { OportunidadeStatus, PedidoStatus } from '@/types/database'

// Data e hora de um registro: timestamp -> "dd/mm/aaaa às hh:mm";
// data pura ('AAAA-MM-DD') -> "dd/mm/aaaa" + hora prevista, se houver.
function dataHora(d: DetalheProdutividade): string {
  if (!d.quando) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(d.quando)) {
    const data = d.quando.split('-').reverse().join('/')
    return d.hora ? `${data} às ${d.hora.slice(0, 5)}` : data
  }
  const dt = new Date(d.quando)
  if (Number.isNaN(dt.getTime())) return d.quando
  return `${dt.toLocaleDateString('pt-BR')} às ${dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}

function statusTexto(d: DetalheProdutividade): string {
  if (!d.status) return '—'
  if (d.tipo === 'pedido') return STATUS_LABELS[d.status as PedidoStatus] ?? d.status
  if (d.tipo === 'oportunidade') return OPORTUNIDADE_STATUS_LABELS[d.status as OportunidadeStatus] ?? d.status
  return d.status
}

// Lista analítica por trás de um contador da Produtividade.
export function DetalheContadorModal({
  titulo,
  itens,
  onClose,
}: {
  titulo: string | null
  itens: DetalheProdutividade[]
  onClose: () => void
}) {
  const [pedidoAberto, setPedidoAberto] = useState<{ id: string; numero: number | null } | null>(null)
  const [busca, setBusca] = useState('')

  const ordenados = useMemo(() => {
    const t = busca.trim().toUpperCase()
    const f = t
      ? itens.filter((d) =>
          [d.cliente, d.descricao, d.numero ? String(d.numero) : null, statusTexto(d)].some((v) => (v ?? '').toUpperCase().includes(t)),
        )
      : itens
    return [...f].sort((a, b) => ((a.quando ?? '') < (b.quando ?? '') ? 1 : -1))
  }, [itens, busca])

  const temValor = itens.some((d) => d.valor !== undefined && d.valor !== null)
  const temDescricao = itens.some((d) => d.descricao)
  const total = ordenados.reduce((s, d) => s + Number(d.valor ?? 0), 0)

  return (
    <>
      <Modal open={titulo !== null} onClose={onClose} title={titulo ?? ''} widthClassName="max-w-4xl">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar cliente, nº ou descrição"
            className="w-full max-w-xs rounded-md border border-white/15 bg-transparent px-3 py-1.5 text-sm text-primary outline-none focus:border-accent-primary"
          />
          <span className="text-xs text-muted">
            {ordenados.length} registro(s){temValor && ` · ${formatarMoeda(total)}`}
          </span>
        </div>
        {ordenados.length === 0 ? (
          <p className="text-sm text-muted">Nenhum registro.</p>
        ) : (
          <div className="max-h-[60vh] overflow-auto rounded-md border border-white/10">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface-alt text-left text-xs text-muted">
                <tr>
                  <th className="px-2 py-2 font-medium">Data / hora</th>
                  <th className="px-2 py-2 font-medium">Nº</th>
                  <th className="px-2 py-2 font-medium">Cliente</th>
                  {temDescricao && <th className="px-2 py-2 font-medium">Descrição</th>}
                  <th className="px-2 py-2 font-medium">Situação</th>
                  {temValor && <th className="px-2 py-2 text-right font-medium">Valor</th>}
                </tr>
              </thead>
              <tbody>
                {ordenados.map((d, i) => (
                  <tr key={`${d.id}-${i}`} className="border-t border-white/10 align-top">
                    <td className="whitespace-nowrap px-2 py-1.5 text-primary/90">
                      {dataHora(d)}
                      <span className="block text-[10px] text-muted">{d.rotuloData}</span>
                    </td>
                    <td className="px-2 py-1.5">
                      {d.tipo === 'pedido' && d.numero ? (
                        <button
                          type="button"
                          onClick={() => setPedidoAberto({ id: d.id, numero: d.numero ?? null })}
                          title="Ver o pedido"
                          className="rounded border border-accent-primary/40 bg-accent-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-accent-primary hover:bg-accent-primary/20"
                        >
                          #{d.numero}
                        </button>
                      ) : d.numero ? (
                        <span className="font-mono text-xs text-primary/80">#{d.numero}</span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-primary">{d.cliente ?? '—'}</td>
                    {temDescricao && <td className="px-2 py-1.5 text-primary/80">{d.descricao || '—'}</td>}
                    <td className="px-2 py-1.5 text-xs text-primary/80">{statusTexto(d)}</td>
                    {temValor && <td className="px-2 py-1.5 text-right font-mono text-primary">{formatarMoeda(Number(d.valor ?? 0))}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
      <PedidoResumoModal pedidoId={pedidoAberto?.id ?? null} numero={pedidoAberto?.numero ?? null} onClose={() => setPedidoAberto(null)} />
    </>
  )
}
