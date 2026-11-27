'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { formatarCnpjInput, formatarTelefoneInput } from '@/lib/kanban/formatacao'
import type { ClienteInteligencia } from '@/lib/inteligencia/agregar'
import type { ClienteOmieCompleto } from '@/lib/omie/cliente-completo'

// Todos os jeitos de falar com o cliente, reunidos num lugar só: o cadastro do
// CRM, o Omie, os pedidos e oportunidades já feitos com ele e os contatos
// adicionados à mão pela equipe (tabela cliente_contatos).

interface Entrada {
  origem: string
  nome: string | null
  cargo: string | null
  telefone: string | null
  email: string | null
  extraId?: string
}

interface ContatoUnico {
  chave: string
  nome: string | null
  cargo: string | null
  telefones: string[]
  emails: string[]
  origens: string[]
  extraId: string | null
}

interface ExtraRow {
  id: string
  nome: string | null
  cargo: string | null
  telefone: string | null
  email: string | null
}

function limpo(v: string | null | undefined): string | null {
  const t = (v ?? '').trim()
  return t ? t : null
}

function digitosTelefone(v: string): string {
  const d = v.replace(/\D/g, '')
  return d.length > 11 && d.startsWith('55') ? d.slice(2) : d
}

function ehCelular(digitos: string): boolean {
  return digitos.length === 11 && digitos[2] === '9'
}

function unificar(entradas: Entrada[]): ContatoUnico[] {
  const mapa = new Map<string, ContatoUnico>()
  for (const e of entradas) {
    const tel = e.telefone ? digitosTelefone(e.telefone) : ''
    const email = e.email ? e.email.toLowerCase() : ''
    const nome = limpo(e.nome)
    const chave = tel || email || (nome ? nome.toLowerCase() : '')
    if (!chave) continue
    const atual = mapa.get(chave)
    if (!atual) {
      mapa.set(chave, {
        chave,
        nome,
        cargo: limpo(e.cargo),
        telefones: tel ? [tel] : [],
        emails: email ? [email] : [],
        origens: [e.origem],
        extraId: e.extraId ?? null,
      })
      continue
    }
    if (!atual.nome && nome) atual.nome = nome
    if (!atual.cargo && limpo(e.cargo)) atual.cargo = limpo(e.cargo)
    if (tel && !atual.telefones.includes(tel)) atual.telefones.push(tel)
    if (email && !atual.emails.includes(email)) atual.emails.push(email)
    if (!atual.origens.includes(e.origem)) atual.origens.push(e.origem)
    if (!atual.extraId && e.extraId) atual.extraId = e.extraId
  }
  return Array.from(mapa.values())
}

export function ContatosCliente({
  cliente,
  omie,
  usuarioId,
}: {
  cliente: ClienteInteligencia
  omie: ClienteOmieCompleto | null
  usuarioId: string
}) {
  const [supabase] = useState(() => createClient())
  const cnpjDigitos = cliente.cnpj?.replace(/\D/g, '') || null
  const omieId = omie?.omieId ?? null

  const [historico, setHistorico] = useState<Entrada[]>([])
  const [extras, setExtras] = useState<ExtraRow[]>([])
  const [extrasIndisponivel, setExtrasIndisponivel] = useState(false)
  const [versao, setVersao] = useState(0)

  const [adicionando, setAdicionando] = useState(false)
  const [nome, setNome] = useState('')
  const [cargo, setCargo] = useState('')
  const [telefone, setTelefone] = useState('')
  const [email, setEmail] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  // Contatos que apareceram em pedidos e oportunidades deste cliente.
  useEffect(() => {
    let ativo = true
    async function carregar() {
      const filtrosPedido: string[] = []
      if (omieId) filtrosPedido.push(`cliente_omie_id.eq.${omieId}`)
      if (cnpjDigitos) {
        filtrosPedido.push(`cliente_cnpj.eq.${cnpjDigitos}`)
        filtrosPedido.push(`cliente_cnpj.eq.${formatarCnpjInput(cnpjDigitos)}`)
      }
      if (filtrosPedido.length === 0) return

      const filtrosOp = filtrosPedido.filter((f) => f.startsWith('cliente_cnpj'))
      const [pedidos, ops] = await Promise.all([
        supabase
          .from('pedidos')
          .select('cliente_contato, cliente_telefone')
          .or(filtrosPedido.join(','))
          .order('criado_em', { ascending: false })
          .limit(200),
        filtrosOp.length > 0
          ? supabase
              .from('oportunidades')
              .select(
                'cliente_contato, cliente_telefone, contato_nome, contato_cargo, contato_email, contato_telefone, whatsapp_empresa',
              )
              .or(filtrosOp.join(','))
              .order('criado_em', { ascending: false })
              .limit(200)
          : Promise.resolve({ data: null }),
      ])
      if (!ativo) return

      const lista: Entrada[] = []
      for (const p of pedidos.data ?? []) {
        lista.push({
          origem: 'Pedido',
          nome: p.cliente_contato,
          cargo: null,
          telefone: p.cliente_telefone,
          email: null,
        })
      }
      for (const o of ops.data ?? []) {
        lista.push({
          origem: 'Oportunidade',
          nome: o.contato_nome ?? o.cliente_contato,
          cargo: o.contato_cargo,
          telefone: o.contato_telefone ?? o.cliente_telefone,
          email: o.contato_email,
        })
        if (o.whatsapp_empresa) {
          lista.push({ origem: 'Oportunidade', nome: null, cargo: null, telefone: o.whatsapp_empresa, email: null })
        }
      }
      setHistorico(lista)
    }
    void carregar()
    return () => {
      ativo = false
    }
  }, [supabase, omieId, cnpjDigitos])

  // Contatos adicionados à mão (nunca apagados: só ocultados).
  useEffect(() => {
    let ativo = true
    async function carregar() {
      const { data, error } = await supabase
        .from('cliente_contatos')
        .select('id, nome, cargo, telefone, email')
        .eq('cliente_chave', cliente.chave)
        .eq('ativo', true)
        .order('criado_em', { ascending: true })
      if (!ativo) return
      if (error) {
        setExtrasIndisponivel(true)
        return
      }
      setExtrasIndisponivel(false)
      setExtras(data ?? [])
    }
    void carregar()
    return () => {
      ativo = false
    }
  }, [supabase, cliente.chave, versao])

  const contatos = useMemo(() => {
    const entradas: Entrada[] = [
      { origem: 'Cadastro', nome: cliente.contato, cargo: null, telefone: cliente.telefone, email: cliente.email },
      {
        origem: 'Omie',
        nome: omie?.contato ?? null,
        cargo: null,
        telefone: omie?.telefone1 ?? null,
        email: omie?.email ?? null,
      },
      { origem: 'Omie', nome: null, cargo: null, telefone: omie?.telefone2 ?? null, email: null },
      ...extras.map((x) => ({
        origem: 'Adicionado',
        nome: x.nome,
        cargo: x.cargo,
        telefone: x.telefone,
        email: x.email,
        extraId: x.id,
      })),
      ...historico,
    ]
    return unificar(entradas)
  }, [cliente.contato, cliente.telefone, cliente.email, omie, extras, historico])

  function abrirForm() {
    setNome('')
    setCargo('')
    setTelefone('')
    setEmail('')
    setErro(null)
    setAdicionando(true)
  }

  async function adicionar() {
    setErro(null)
    const tel = telefone.replace(/\D/g, '')
    const mail = email.trim()
    if (!tel && !mail) {
      setErro('Informe ao menos um telefone ou e-mail.')
      return
    }
    if (mail && !/^\S+@\S+\.\S+$/.test(mail)) {
      setErro('E-mail inválido.')
      return
    }
    setSalvando(true)
    const { error } = await supabase.from('cliente_contatos').insert({
      cliente_chave: cliente.chave,
      cliente_cnpj: cnpjDigitos,
      nome: nome.trim() || null,
      cargo: cargo.trim() || null,
      telefone: tel || null,
      email: mail || null,
      criado_por: usuarioId,
    })
    setSalvando(false)
    if (error) {
      setErro('Não foi possível salvar o contato. Tente novamente.')
      return
    }
    setAdicionando(false)
    setVersao((v) => v + 1)
  }

  const ocultar = useCallback(
    async (id: string) => {
      const { error } = await supabase.from('cliente_contatos').update({ ativo: false }).eq('id', id)
      if (!error) setVersao((v) => v + 1)
    },
    [supabase],
  )

  const inputClasse =
    'w-full rounded-md border border-white/15 bg-transparent px-2 py-1 text-xs text-primary outline-none focus:border-accent-primary'

  return (
    <div className="rounded-lg border border-white/10 bg-surface p-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide text-muted">
          Contatos para falar com o cliente ({contatos.length})
        </p>
        {!extrasIndisponivel && !adicionando && (
          <button
            type="button"
            onClick={abrirForm}
            className="rounded-md border border-white/15 px-2 py-0.5 text-xs text-primary/80 hover:bg-white/10"
          >
            ＋ Adicionar
          </button>
        )}
      </div>

      {contatos.length === 0 && <p className="mt-1 text-xs text-accent-danger">Nenhum contato encontrado.</p>}

      <ul className="mt-2 space-y-2">
        {contatos.map((c) => (
          <li key={c.chave} className="rounded-md bg-white/5 p-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium text-primary">
                {c.nome ?? 'Sem nome'}
                {c.cargo && <span className="font-normal text-muted"> · {c.cargo}</span>}
              </p>
              {c.extraId && (
                <button
                  type="button"
                  onClick={() => void ocultar(c.extraId as string)}
                  title="Ocultar este contato"
                  className="text-muted hover:text-accent-danger"
                >
                  ×
                </button>
              )}
            </div>

            {c.telefones.map((t) => {
              const completo = `55${t}`
              return (
                <div key={t} className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-primary/90">
                    📞 {formatarTelefoneInput(t)} {!ehCelular(t) && <span className="text-muted">(fixo)</span>}
                  </span>
                  <a
                    href={`tel:+${completo}`}
                    className="rounded border border-white/15 px-1.5 py-0.5 text-[11px] text-primary/80 hover:bg-white/10"
                  >
                    Ligar
                  </a>
                  {ehCelular(t) && (
                    <a
                      href={`https://wa.me/${completo}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded border border-accent-success/40 bg-accent-success/10 px-1.5 py-0.5 text-[11px] text-accent-success hover:bg-accent-success/20"
                    >
                      WhatsApp
                    </a>
                  )}
                </div>
              )
            })}

            {c.emails.map((m) => (
              <div key={m} className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="break-all text-primary/90">✉ {m}</span>
                <a
                  href={`mailto:${m}`}
                  className="rounded border border-white/15 px-1.5 py-0.5 text-[11px] text-primary/80 hover:bg-white/10"
                >
                  E-mail
                </a>
              </div>
            ))}

            <p className="mt-1 text-[10px] text-muted/70">{c.origens.join(' · ')}</p>
          </li>
        ))}
      </ul>

      {adicionando && (
        <div className="mt-2 space-y-1.5 rounded-md border border-white/10 p-2">
          <input className={inputClasse} placeholder="Nome" value={nome} onChange={(e) => setNome(e.target.value)} />
          <input
            className={inputClasse}
            placeholder="Cargo / setor (opcional)"
            value={cargo}
            onChange={(e) => setCargo(e.target.value)}
          />
          <input
            className={inputClasse}
            placeholder="Telefone / WhatsApp"
            inputMode="numeric"
            value={telefone}
            onChange={(e) => setTelefone(formatarTelefoneInput(e.target.value))}
          />
          <input
            className={inputClasse}
            placeholder="E-mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {erro && <p className="text-xs text-accent-danger">{erro}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void adicionar()}
              disabled={salvando}
              className="rounded-md bg-accent-primary px-2 py-1 text-xs font-medium text-white disabled:opacity-60"
            >
              {salvando ? 'Salvando…' : 'Salvar contato'}
            </button>
            <button
              type="button"
              onClick={() => setAdicionando(false)}
              disabled={salvando}
              className="rounded-md border border-white/15 px-2 py-1 text-xs text-primary/80 hover:bg-white/10"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {extrasIndisponivel && (
        <p className="mt-2 text-[10px] text-muted/70">
          Cadastro de contatos extras ainda não ativado no banco (rodar a migração 0045).
        </p>
      )}
    </div>
  )
}
