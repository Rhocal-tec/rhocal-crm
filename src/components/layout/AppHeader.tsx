'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useEmpresa } from '@/contexts/EmpresaContext'
import { podeAcessarTarefas } from '@/lib/tarefas/permissions'
import { podeAcessarRecompra } from '@/lib/recompra/permissions'
import { podeAcessarProdutividade } from '@/lib/produtividade/permissions'
import { podeAcessarCS, podeUsarKanban } from '@/lib/cs/permissions'
import { podeAcessarBancoPrecos } from '@/lib/banco-precos/permissions'
import { NewsroomBell } from '@/components/newsroom/NewsroomBell'
import type { SetorTipo } from '@/types/database'
import { atuaComoComercial } from '@/lib/permissoes/comercial'

const SETOR_LABEL: Record<SetorTipo, string> = {
  compras: 'Compras',
  comercial: 'Comercial',
  gestor: 'Gestor',
  cs: 'CS',
}

// Cor sutil de identificação por perfil: comercial em tom neutro, compras em
// accent-compras, gestor em accent-primary.
const SETOR_BADGE_CLASSES: Record<SetorTipo, string> = {
  comercial: 'bg-white/10 text-primary/80',
  compras: 'bg-accent-compras/15 text-accent-compras',
  gestor: 'bg-accent-primary/15 text-accent-primary',
  cs: 'bg-accent-success/15 text-accent-success',
}

// Ordem de exibição fixa no header: Kanban, Tarefas (que agora também
// hospeda o kanban de Oportunidades como aba interna — ver /tarefas),
// Hora de Recomprar, Clientes, Busca, Arquivados, Painel, Produtividade,
// Inteligência.
// `check` restringe a visibilidade por perfil; ausência de `check` = visível a todos.
const NAV_ITEMS: { href: string; label: string; check?: (setor: SetorTipo) => boolean }[] = [
  { href: '/dashboard', label: 'Kanban', check: podeUsarKanban },
  { href: '/cs', label: 'CS', check: podeAcessarCS },
  { href: '/tarefas', label: 'Tarefas', check: podeAcessarTarefas },
  { href: '/recompra', label: 'Hora de Recomprar', check: podeAcessarRecompra },
  { href: '/banco-precos', label: 'Banco de Preços', check: podeAcessarBancoPrecos },
  { href: '/clientes', label: 'Clientes' },
  { href: '/newsroom', label: 'Newsroom' },
  { href: '/busca', label: 'Busca', check: podeUsarKanban },
  { href: '/arquivados', label: 'Arquivados', check: podeUsarKanban },
  { href: '/painel', label: 'Painel', check: (setor) => setor === 'gestor' },
  { href: '/vendas', label: 'Vendas', check: (setor) => setor === 'gestor' },
  { href: '/produtividade', label: 'Produtividade', check: podeAcessarProdutividade },
  {
    href: '/inteligencia',
    label: 'Inteligência',
    check: (setor) => setor === 'gestor' || atuaComoComercial(setor),
  },
]

export function AppHeader() {
  const pathname = usePathname()
  const router = useRouter()
  const { user, profile, signOut } = useAuth()
  const { empresaAtiva } = useEmpresa()

  async function handleLogout() {
    await signOut()
    router.replace('/login')
    router.refresh()
  }

  return (
    <header className="flex flex-wrap items-center justify-between gap-y-3 border-b border-white/10 bg-surface px-6 py-4">
      <div className="flex flex-wrap items-center gap-6">
        <div className="flex items-center gap-2.5">
          <Image
            src={empresaAtiva?.logo_path ?? '/rhocal-logo.png'}
            alt={empresaAtiva?.nome_fantasia ?? 'RHOCAL'}
            width={28}
            height={28}
            className="rounded-md"
          />
          <span className="font-heading text-lg font-semibold tracking-wide text-primary">
            {empresaAtiva?.nome_fantasia ?? 'RHOCAL'} CRM
          </span>
          {profile && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold uppercase ${SETOR_BADGE_CLASSES[profile.setor]}`}
            >
              {profile.setor}
            </span>
          )}
        </div>
        <nav className="flex items-center gap-4">
          {NAV_ITEMS.filter((link) => !link.check || (profile && link.check(profile.setor))).map(
            (link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`text-sm font-medium ${
                  pathname === link.href ? 'text-primary' : 'text-muted hover:text-primary/80'
                }`}
              >
                {link.label}
              </Link>
            )
          )}
        </nav>
      </div>
      <div className="flex items-center gap-3">
        <EmpresaSwitcher />
        <NewsroomBell />
        <span className="text-sm text-primary/70">
          {profile?.nome ?? user?.email}{' '}
          <span className="text-muted">({profile ? SETOR_LABEL[profile.setor] : '—'})</span>
        </span>
        <Link
          href="/configuracoes"
          aria-label="Configurações"
          title="Configurações"
          className={`rounded-md p-2 text-lg leading-none transition-colors hover:bg-white/5 ${
            pathname === '/configuracoes' ? 'bg-white/5' : ''
          }`}
        >
          <span aria-hidden="true">⚙️</span>
        </Link>
        <button
          onClick={handleLogout}
          className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 transition-colors hover:bg-white/5"
        >
          Sair
        </button>
      </div>
    </header>
  )
}

// Seletor de empresa ativa (RHOCAL/MATSEG) — troca o workspace inteiro
// (visual + escopo de dados), disponível para qualquer perfil.
function EmpresaSwitcher() {
  const { empresas, empresaAtiva, loading, trocarEmpresa } = useEmpresa()

  if (loading || empresas.length < 2) return null

  return (
    <div
      role="group"
      aria-label="Empresa ativa"
      className="flex items-center gap-1 rounded-full border border-white/10 bg-surface-alt p-1"
    >
      {empresas.map((empresa) => {
        const ativa = empresa.slug === empresaAtiva?.slug
        return (
          <button
            key={empresa.slug}
            type="button"
            onClick={() => trocarEmpresa(empresa.slug)}
            aria-pressed={ativa}
            title={empresa.nome_fantasia}
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
              ativa
                ? 'bg-accent-primary text-white'
                : 'text-muted hover:text-primary/80'
            }`}
          >
            <Image
              src={empresa.logo_path}
              alt=""
              width={16}
              height={16}
              className="rounded-sm"
            />
            {empresa.nome_fantasia}
          </button>
        )
      })}
    </div>
  )
}
