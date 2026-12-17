import { NextResponse } from 'next/server'
import { sincronizarBloqueios } from '@/lib/omie/bloqueios'
import { supabase } from '@/lib/recompra/supabase-client'

// Rotina diária: copia "Bloquear faturamento"/"Inativo" dos clientes do Omie para o CRM.
// Só GET (Vercel Cron), protegido pelo CRON_SECRET, igual aos outros crons.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const resultados = await sincronizarBloqueios()
    return NextResponse.json({ ok: true, executado_em: new Date().toISOString(), resultados })
  } catch (err) {
    const mensagem = err instanceof Error ? err.message : 'Erro desconhecido na sincronização de bloqueios.'
    console.error('[cron omie-bloqueios] erro:', err)
    try {
      await supabase.from('error_log').insert({ rota: '/api/cron/omie-bloqueios', mensagem, colaborador: null })
    } catch {
      // melhor esforço
    }
    return NextResponse.json({ ok: false, erro: mensagem }, { status: 500 })
  }
}
