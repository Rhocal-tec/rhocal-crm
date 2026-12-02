'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { AppHeader } from '@/components/layout/AppHeader'
import { KanbanBoard } from '@/components/kanban/KanbanBoard'

export default function DashboardPage() {
  const { profile, loading } = useAuth()
  const router = useRouter()

  // Perfil CS começa o dia no módulo CS (só na primeira entrada da sessão);
  // depois, o menu "Kanban" abre o kanban normalmente — o CS também vende.
  useEffect(() => {
    if (profile?.setor !== 'cs') return
    let jaEntrou = false
    try {
      jaEntrou = sessionStorage.getItem('cs-inicio-feito') === '1'
      sessionStorage.setItem('cs-inicio-feito', '1')
    } catch {
      jaEntrou = true
    }
    if (!jaEntrou) router.replace('/cs')
  }, [profile, router])

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-base text-muted">
        Carregando…
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col bg-base">
      <AppHeader />
      {profile && <KanbanBoard setor={profile.setor} />}
    </div>
  )
}
