import { chamarOmie, obterCredenciaisOmiePorSlug } from '@/lib/omie/chamar-omie'
import { supabase } from '@/lib/recompra/supabase-client'

// Sincroniza o bloqueio de clientes do Omie para o CRM. "Bloqueado" = cadastro com
// "Bloquear faturamento" = S OU "Inativo" = S. Roda sem sessão (service role), pelo cron.
const OMIE_CLIENTES_URL = 'https://app.omie.com.br/api/v1/geral/clientes/'
const TAMANHO_PAGINA = 100
const ORCAMENTO_MS = 45_000 // sobra de folga dentro do maxDuration=60s do cron
const SLUGS = ['rhocal', 'matseg']

type Estado = { bloqueado: boolean; motivo: string | null }

function motivoDe(c: Record<string, unknown>): string | null {
  const partes: string[] = []
  if (c.bloquear_faturamento === 'S') partes.push('Faturamento bloqueado')
  if (c.inativo === 'S') partes.push('Cliente inativo')
  return partes.length ? partes.join(' + ') : null
}

async function lerCursor(chave: string): Promise<number> {
  const { data } = await supabase.from('sync_estado').select('valor').eq('chave', chave).maybeSingle()
  const n = Number(data?.valor)
  return Number.isFinite(n) && n >= 1 ? n : 1
}

async function gravarCursor(chave: string, pagina: number) {
  await supabase
    .from('sync_estado')
    .upsert({ chave, valor: String(pagina), atualizado_em: new Date().toISOString() })
}

async function aplicar(mapa: Map<number, Estado>) {
  if (mapa.size === 0) return { atualizados: 0 }
  const ids = Array.from(mapa.keys())
  let atualizados = 0
  for (let i = 0; i < ids.length; i += 200) {
    const lote = ids.slice(i, i + 200)
    const { data: atuais, error } = await supabase
      .from('clientes')
      .select('omie_cliente_id, omie_bloqueado, omie_bloqueio_motivo')
      .in('omie_cliente_id', lote)
    if (error) throw error
    for (const linha of atuais ?? []) {
      const novo = mapa.get(Number(linha.omie_cliente_id))
      if (!novo) continue
      const mudou = linha.omie_bloqueado !== novo.bloqueado || (linha.omie_bloqueio_motivo ?? null) !== novo.motivo
      if (!mudou) continue
      const { error: erroUp } = await supabase
        .from('clientes')
        .update({
          omie_bloqueado: novo.bloqueado,
          omie_bloqueio_motivo: novo.motivo,
          omie_bloqueio_verificado_em: new Date().toISOString(),
        })
        .eq('omie_cliente_id', linha.omie_cliente_id)
      if (erroUp) throw erroUp
      atualizados += 1
    }
  }
  return { atualizados }
}

export async function sincronizarBloqueios() {
  const inicio = Date.now()
  const resultados: Record<string, unknown>[] = []

  for (const slug of SLUGS) {
    let credenciais
    try {
      credenciais = obterCredenciaisOmiePorSlug(slug)
    } catch {
      resultados.push({ empresa: slug, ignorada: 'sem credenciais' })
      continue
    }

    const chaveCursor = `omie_bloqueios_pagina_${slug}`
    let pagina = await lerCursor(chaveCursor)
    let totalPaginas = pagina
    let lidos = 0
    let atualizados = 0
    let terminou = false

    while (Date.now() - inicio < ORCAMENTO_MS) {
      let resposta: Record<string, unknown>
      try {
        resposta = await chamarOmie(
          OMIE_CLIENTES_URL,
          'ListarClientes',
          { pagina, registros_por_pagina: TAMANHO_PAGINA, apenas_importado_api: 'N' },
          credenciais,
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : ''
        if (msg.toLowerCase().includes('não existem registros')) {
          terminou = true
          break
        }
        throw err
      }

      const lista = Array.isArray(resposta.clientes_cadastro)
        ? (resposta.clientes_cadastro as Record<string, unknown>[])
        : []
      const mapa = new Map<number, Estado>()
      for (const c of lista) {
        const id = typeof c.codigo_cliente_omie === 'number' ? c.codigo_cliente_omie : null
        if (!id) continue
        const motivo = motivoDe(c)
        mapa.set(id, { bloqueado: motivo !== null, motivo })
      }
      lidos += mapa.size
      atualizados += (await aplicar(mapa)).atualizados

      totalPaginas = typeof resposta.total_de_paginas === 'number' ? resposta.total_de_paginas : pagina
      pagina += 1
      if (pagina > totalPaginas) {
        terminou = true
        break
      }
    }

    // Terminou o ciclo: volta para a página 1 na próxima rodada; senão continua de onde parou.
    await gravarCursor(chaveCursor, terminou ? 1 : pagina)
    resultados.push({ empresa: slug, lidos, atualizados, ciclo_completo: terminou, proxima_pagina: terminou ? 1 : pagina })
  }

  return resultados
}
