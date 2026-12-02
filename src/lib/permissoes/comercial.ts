import type { SetorTipo } from '@/types/database'

// Setores que trabalham como o comercial (telas e ações de vendas): o próprio
// comercial e o CS, que além do módulo de pós-venda também vende (orçamentos,
// kanban, tarefas, oportunidades, recompra, inteligência). Gestor tem tudo à parte.
export function atuaComoComercial(setor: SetorTipo | null | undefined): boolean {
  return setor === 'comercial' || setor === 'cs'
}
