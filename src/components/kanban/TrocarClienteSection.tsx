'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useEmpresa } from '@/contexts/EmpresaContext'
import { Modal } from '@/components/ui/Modal'
import { formatarCnpjInput, formatarTelefoneInput } from '@/lib/kanban/formatacao'
import { buscarClientesLocalPorNome, buscarClienteLocalPorCnpj } from '@/lib/clientes/buscar'
import type { Database, SetorTipo } from '@/types/database'
import { atuaComoComercial } from '@/lib/permissoes/comercial'

type Pedido = Database['public']['Tables']['pedidos']['Row']

const MIN_CARACTERES_BUSCA = 3
const DEBOUNCE_MS = 400

interface Sugestao {
  chave: string
  razaoSocial: string
  cnpj: string | null
  omieClienteId: number | null
  telefone: string | null
  contato: string | null
}

interface ClienteOmieSugestao {
  codigoClienteOmie: number
  razaoSocial: string
  nomeFantasia: string | null
  cnpjCpf: string | null
}

// Troca o cliente/CNPJ de um pedido que já existe (inclusive já efetuado),
// mantendo itens, prazos, frete e condição de pagamento. Serve para o caso de
// uma empresa com mais de um CNPJ: em vez de duplicar o orçamento, só troca o
// destinatário.
//
// Se o pedido já virou Pedido de Venda no Omie, a troca é bloqueada (o pedido
// lá está faturado em nome do cliente antigo). Se só existe o ORÇAMENTO no
// Omie, a troca é permitida e o vínculo com ele é liberado, para gerar um novo
// orçamento no cliente correto (o antigo precisa ser cancelado no Omie).
export function TrocarClienteSection({
  pedido,
  setor,
  onPedidoAtualizado,
}: {
  pedido: Pedido
  setor: SetorTipo
  onPedidoAtualizado: (pedido: Pedido) => void
}) {
  const { empresaAtiva } = useEmpresa()
  const [supabase] = useState(() => createClient())
  const [aberto, setAberto] = useState(false)

  const [nome, setNome] = useState('')
  const [cnpj, setCnpj] = useState('')
  const [omieId, setOmieId] = useState<number | null>(null)
  const [telefone, setTelefone] = useState('')
  const [contato, setContato] = useState('')
  const [sugestoes, setSugestoes] = useState<Sugestao[]>([])
  const [dropdownAberto, setDropdownAberto] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [confirmouOmie, setConfirmouOmie] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const ultimoCnpjRef = useRef('')

  const podeTrocar = atuaComoComercial(setor) || setor === 'gestor'
  const temOrcamentoOmie = pedido.omie_orcamento_id !== null

  function resetar() {
    setNome('')
    setCnpj('')
    setOmieId(null)
    setTelefone('')
    setContato('')
    setSugestoes([])
    setDropdownAberto(false)
    setAviso(null)
    setConfirmouOmie(false)
    setErro(null)
    ultimoCnpjRef.current = ''
  }

  function fechar() {
    if (salvando) return
    setAberto(false)
    resetar()
  }

  async function buscarPorNome(termo: string) {
    setBuscando(true)
    try {
      const [locais, respostaOmie] = await Promise.all([
        buscarClientesLocalPorNome(supabase, termo),
        fetch('/api/omie/buscar-clientes-nome', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nome: termo, empresaSlug: empresaAtiva?.slug }),
        })
          .then((r) => r.json())
          .catch(() => null),
      ])

      const lista: Sugestao[] = locais.map((c) => ({
        chave: `local-${c.id}`,
        razaoSocial: c.razaoSocial,
        cnpj: c.cnpj,
        omieClienteId: c.omieClienteId,
        telefone: c.telefone,
        contato: c.contato,
      }))
      const jaListados = new Set(
        lista.map((u) => u.omieClienteId).filter((id): id is number => id !== null),
      )
      const doOmie: ClienteOmieSugestao[] = Array.isArray(respostaOmie?.clientes)
        ? respostaOmie.clientes
        : []
      for (const c of doOmie) {
        if (jaListados.has(c.codigoClienteOmie)) continue
        lista.push({
          chave: `omie-${c.codigoClienteOmie}`,
          razaoSocial: c.razaoSocial,
          cnpj: c.cnpjCpf,
          omieClienteId: c.codigoClienteOmie,
          telefone: null,
          contato: null,
        })
      }
      setSugestoes(lista)
    } finally {
      setBuscando(false)
    }
  }

  function digitarNome(valor: string) {
    setNome(valor)
    setOmieId(null)
    setAviso(null)
    setDropdownAberto(true)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const termo = valor.trim()
    if (termo.length < MIN_CARACTERES_BUSCA) {
      setSugestoes([])
      return
    }
    debounceRef.current = setTimeout(() => void buscarPorNome(termo), DEBOUNCE_MS)
  }

  function escolher(s: Sugestao) {
    setNome(s.razaoSocial)
    setOmieId(s.omieClienteId)
    if (s.cnpj) setCnpj(formatarCnpjInput(s.cnpj))
    setTelefone(s.telefone ? formatarTelefoneInput(s.telefone) : '')
    setContato(s.contato ?? '')
    setSugestoes([])
    setDropdownAberto(false)
    setAviso(null)
  }

  // Busca automática quando o 14º dígito do CNPJ entra (digitar ou colar).
  useEffect(() => {
    if (!aberto) return
    const digitos = cnpj.replace(/\D/g, '')
    if (digitos.length !== 14) {
      ultimoCnpjRef.current = ''
      return
    }
    if (ultimoCnpjRef.current === digitos) return
    ultimoCnpjRef.current = digitos

    let ativo = true
    async function buscarPorCnpj() {
      setBuscando(true)
      setAviso(null)
      try {
        const local = await buscarClienteLocalPorCnpj(supabase, digitos)
        if (!ativo) return
        if (local) {
          setNome(local.razaoSocial)
          setOmieId(local.omieClienteId)
          setTelefone(local.telefone ? formatarTelefoneInput(local.telefone) : '')
          setContato(local.contato ?? '')
          return
        }
        const resposta = await fetch('/api/omie/buscar-cliente-cnpj', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cnpj: digitos, empresaSlug: empresaAtiva?.slug }),
        })
        const dados = await resposta.json().catch(() => null)
        if (!ativo) return
        if (resposta.ok && dados && !dados.erro && dados.encontrado && dados.cliente) {
          setNome(dados.cliente.razaoSocial)
          setOmieId(dados.cliente.codigoClienteOmie)
          return
        }
        setOmieId(null)
        setAviso(
          'CNPJ não encontrado nos clientes nem no Omie. Digite o nome do cliente; ele ficará sem vínculo com o Omie.',
        )
      } catch {
        if (ativo) setAviso('Não foi possível consultar o Omie agora. Digite o nome manualmente.')
      } finally {
        if (ativo) setBuscando(false)
      }
    }
    void buscarPorCnpj()
    return () => {
      ativo = false
    }
  }, [aberto, cnpj, supabase, empresaAtiva?.slug])

  async function confirmar() {
    setErro(null)
    const nomeFinal = nome.trim()
    if (!nomeFinal) {
      setErro('Informe o cliente novo.')
      return
    }
    if (temOrcamentoOmie && !confirmouOmie) {
      setErro('Marque a confirmação sobre o orçamento do Omie para continuar.')
      return
    }

    setSalvando(true)
    const atualizacao: Partial<Pedido> = {
      cliente_nome: nomeFinal,
      cliente_cnpj: cnpj.trim() || null,
      cliente_omie_id: omieId,
      cliente_telefone: telefone.trim() || null,
      cliente_contato: contato.trim() || null,
    }
    // Libera o vínculo com o orçamento antigo do Omie para poder gerar outro
    // no cliente novo. Os itens já vinculados a produtos do Omie são mantidos.
    if (temOrcamentoOmie) atualizacao.omie_orcamento_id = null

    const { data, error } = await supabase
      .from('pedidos')
      .update(atualizacao)
      .eq('id', pedido.id)
      .select()
      .single()
    setSalvando(false)

    if (error || !data) {
      setErro('Não foi possível trocar o cliente. Tente novamente.')
      return
    }
    onPedidoAtualizado(data)
    setAberto(false)
    resetar()
  }

  if (!podeTrocar) return null

  if (pedido.omie_convertido_pedido) {
    return (
      <p className="mt-3 rounded-md border border-white/10 px-3 py-2 text-xs text-muted">
        Este pedido já virou Pedido de Venda no Omie, então o cliente não pode ser trocado por
        aqui. Cancele ou ajuste no Omie primeiro.
      </p>
    )
  }

  const inputClasse =
    'w-full rounded-md border border-white/15 bg-transparent px-3 py-2 text-sm text-primary outline-none focus:border-accent-primary'

  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="mt-3 rounded-md border border-white/15 px-3 py-1.5 text-sm font-medium text-primary/80 hover:bg-white/10"
      >
        🔄 Trocar cliente / CNPJ
      </button>

      <Modal open={aberto} onClose={fechar} title="Trocar cliente do pedido">
        <p className="text-sm text-muted">
          Cliente atual: <span className="font-medium text-primary">{pedido.cliente_nome}</span>
          {pedido.cliente_cnpj ? ` · ${pedido.cliente_cnpj}` : ''}
        </p>
        <p className="mt-1 text-xs text-muted">
          Os itens, prazos, frete e condição de pagamento continuam iguais. Muda só o cliente.
        </p>

        <div className="mt-4 space-y-3">
          <div>
            <label className="text-xs text-muted">CNPJ do cliente novo</label>
            <input
              type="text"
              inputMode="numeric"
              value={cnpj}
              onChange={(e) => setCnpj(formatarCnpjInput(e.target.value))}
              placeholder="00.000.000/0000-00"
              className={inputClasse}
            />
          </div>

          <div className="relative">
            <label className="text-xs text-muted">Nome do cliente novo</label>
            <input
              type="text"
              value={nome}
              onChange={(e) => digitarNome(e.target.value)}
              onFocus={() => setDropdownAberto(true)}
              placeholder="Digite 3 letras para buscar"
              className={inputClasse}
            />
            {buscando && <span className="mt-1 block text-xs text-muted">Buscando…</span>}
            {dropdownAberto && sugestoes.length > 0 && (
              <ul className="absolute z-10 mt-1 max-h-52 w-full overflow-auto rounded-md border border-white/15 bg-surface shadow-lg">
                {sugestoes.map((s) => (
                  <li key={s.chave}>
                    <button
                      type="button"
                      onClick={() => escolher(s)}
                      className="block w-full px-3 py-2 text-left text-sm text-primary hover:bg-white/10"
                    >
                      <span className="font-medium">{s.razaoSocial}</span>
                      {s.cnpj && <span className="ml-2 text-xs text-muted">{s.cnpj}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {omieId !== null && (
              <span className="mt-1 block text-xs text-accent-success">
                ✓ Vinculado ao Omie (#{omieId})
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted">Telefone</label>
              <input
                type="text"
                value={telefone}
                onChange={(e) => setTelefone(formatarTelefoneInput(e.target.value))}
                className={inputClasse}
              />
            </div>
            <div>
              <label className="text-xs text-muted">Contato</label>
              <input
                type="text"
                value={contato}
                onChange={(e) => setContato(e.target.value)}
                className={inputClasse}
              />
            </div>
          </div>

          {aviso && <p className="text-xs text-accent-alert">{aviso}</p>}

          {temOrcamentoOmie && (
            <label className="flex items-start gap-2 rounded-md border border-accent-alert/40 bg-accent-alert/10 p-3 text-xs text-primary">
              <input
                type="checkbox"
                checked={confirmouOmie}
                onChange={(e) => setConfirmouOmie(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Este pedido já tem o orçamento Omie <strong>#{pedido.omie_orcamento_id}</strong> no
                nome do cliente antigo. Ao trocar, o vínculo é liberado para gerar um novo
                orçamento no cliente novo. <strong>Cancele o #{pedido.omie_orcamento_id} no
                Omie</strong> para não ficar duplicado.
              </span>
            </label>
          )}

          {erro && <p className="text-sm text-accent-danger">{erro}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={fechar}
              disabled={salvando}
              className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 hover:bg-white/10"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={confirmar}
              disabled={salvando}
              className="rounded-md bg-accent-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-primary-dark disabled:opacity-50"
            >
              {salvando ? 'Trocando…' : 'Trocar cliente'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  )
}
