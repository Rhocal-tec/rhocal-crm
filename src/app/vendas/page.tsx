'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { AppHeader } from '@/components/layout/AppHeader'
import { ImportacaoOmie } from '@/components/vendas/ImportacaoOmie'
import { VendasAnalise } from '@/components/vendas/VendasAnalise'

// Relatório de Vendas (só gestor): vendas = NF-e de saída importadas do Omie.
export default function VendasPage() {
  const { profile, loading } = useAuth()
  const router = useRouter()
  const ehGestor = profile?.setor === 'gestor'
  const [versao, setVersao] = useState(0)
  const aoImportar = useCallback(() => setVersao((v) => v + 1), [])

  useEffect(() => {
    if (!loading && profile && !ehGestor) router.replace('/dashboard')
  }, [loading, profile, ehGestor, router])

  if (loading || !profile || !ehGestor) {
    return <div className="flex min-h-screen items-center justify-center bg-base text-muted">Carregando…</div>
  }

  return (
    <div className="flex min-h-screen flex-col bg-base">
      <AppHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <h1 className="font-heading text-2xl font-semibold tracking-wide text-primary">Vendas</h1>
        <p className="mt-1 text-sm text-muted">
          Venda = nota fiscal de saída emitida no Omie (sem canceladas, devoluções e notas entre RHOCAL e MATSEG).
        </p>
        <ImportacaoOmie onImportado={aoImportar} />
        <VendasAnalise versaoDados={versao} />
      </main>
    </div>
  )
}
