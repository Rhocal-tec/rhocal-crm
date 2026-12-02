'use client'

// Aba Produtividade — substitui o painel externo de metas do comercial, que
// dependia de digitação manual. Tudo aqui é calculado a partir dos pedidos
// do CRM (critérios em src/lib/produtividade/calculo.ts); só as metas são
// cadastradas, pelo gestor, na própria tela (MetasEditor).
//
// Escopo: empresa ativa (EmpresaContext) + mês selecionado. Gestor vê a
// equipe inteira, o comparativo e edita metas; comercial vê só o próprio
// resultado e o resultado da empresa (recorte de interface — o RLS de
// `pedidos` libera leitura pra todos, como no resto do CRM).

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/contexts/AuthContext'
import { DetalheContadorModal } from './DetalheContador'
import { atuaComoComercial } from '@/lib/permissoes/comercial'
import { DESTINOS_REPASSE, FASE_LABELS, RESULTADOS_REPASSE } from '@/lib/cs/constantes'
import { useEmpresa } from '@/contexts/EmpresaContext'
import { formatarDataSomente, formatarMoeda } from '@/lib/kanban/formatacao'
import {
  agregarProdutividade,
  agregarTarefasOportunidades,
  cancelados,
  dataISO,
  limitesDoMes,
  novasMetricas,
  novasMetricasTarefas,
  taxaConversao,
  temMarcoNoMes,
  type MarcosPedido,
  type MetricasProdutividade,
  type MetricasTarefas,
  type DetalheProdutividade,
  type OportunidadeProdutividade,
  type PedidoProdutividade,
  type TarefaProdutividade,
} from '@/lib/produtividade/calculo'
import { faltaMigracao, MENSAGEM_FALTA_MIGRACAO } from '@/lib/produtividade/erros'
import { calcularDiasUteisMes, type DiasUteisMes } from '@/lib/produtividade/dias-uteis'
import { GraficoBarras, type BarraDado } from '@/components/painel/GraficoBarras'
import { CampanhasProdutividade } from './CampanhasProdutividade'
import { MetasEditor, type MetaLinha } from './MetasEditor'
import { ProdutividadeImpressao } from './ProdutividadeImpressao'
import { ResumoWhatsappEquipe, SecaoWhatsapp, useWhatsappProdutividade } from './WhatsappProdutividade'
import type { RespostaWhatsappProdutividade } from '@/lib/produtividade/whatsapp'
import type { Database } from '@/types/database'

type Profile = Pick<Database['public']['Tables']['profiles']['Row'], 'id' | 'nome' | 'setor' | 'ativo'>

const MESES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
]

// PostgREST devolve no máximo 1000 linhas por chamada — pagina até acabar.
const TAMANHO_PAGINA = 1000
// Lotes de ids no `.in(...)`, pra URL da requisição não estourar.
const TAMANHO_LOTE_IDS = 150

async function paginar<T>(
  buscar: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const todos: T[] = []
  for (let de = 0; ; de += TAMANHO_PAGINA) {
    const { data, error } = await buscar(de, de + TAMANHO_PAGINA - 1)
    if (error) throw error
    todos.push(...(data ?? []))
    if (!data || data.length < TAMANHO_PAGINA) return todos
  }
}

function emLotes<T>(lista: T[]): T[][] {
  const lotes: T[][] = []
  for (let i = 0; i < lista.length; i += TAMANHO_LOTE_IDS) lotes.push(lista.slice(i, i + TAMANHO_LOTE_IDS))
  return lotes
}

// Marcos do funil por pedido (fn_pedidos_marcos, migração 0033). Enquanto a
// 0033 não roda, cai pra fn_pedidos_efetuados (0032) — Faturado e Efetuados
// continuam certos, só Cotados/Aprovados/Entregues ficam "—".
async function buscarMarcos(
  supabase: ReturnType<typeof createClient>,
  empresaId: string,
): Promise<{ mapa: Map<string, MarcosPedido>; completos: boolean }> {
  try {
    const linhas = await paginar<{ pedido_id: string } & MarcosPedido>((de, ate) =>
      supabase.rpc('fn_pedidos_marcos', { p_empresa_id: empresaId }).range(de, ate),
    )
    return { mapa: new Map(linhas.map(({ pedido_id, ...m }) => [pedido_id, m])), completos: true }
  } catch (err) {
    if (!faltaMigracao(err)) throw err
    const linhas = await paginar<{ pedido_id: string; efetuado_em: string }>((de, ate) =>
      supabase.rpc('fn_pedidos_efetuados', { p_empresa_id: empresaId }).range(de, ate),
    )
    return {
      mapa: new Map(
        linhas.map((l) => [
          l.pedido_id,
          { cotado_em: null, aprovado_em: null, efetuado_em: l.efetuado_em, entregue_em: null },
        ]),
      ),
      completos: false,
    }
  }
}

function pct(valor: number, meta: number): number | null {
  if (meta <= 0) return null
  return Math.round((valor / meta) * 100)
}

function formatarPct(valor: number | null): string {
  return valor === null ? '—' : `${valor}%`
}

function mediaDiaria(valor: number, dias: DiasUteisMes): number | null {
  return dias.decorridos > 0 ? valor / dias.decorridos : null
}

function necessarioPorDia(valor: number, meta: number, dias: DiasUteisMes): number | null {
  if (meta <= 0 || dias.restantes === 0) return null
  return Math.max(meta - valor, 0) / dias.restantes
}

function BarraProgresso({ faturado, naoFaturado, meta }: { faturado: number; naoFaturado: number; meta: number }) {
  if (meta <= 0) {
    return <p className="mt-3 text-xs text-muted">Meta não definida para este mês.</p>
  }
  const larguraFaturado = Math.min((faturado / meta) * 100, 100)
  const larguraNaoFaturado = Math.min((naoFaturado / meta) * 100, 100 - larguraFaturado)
  return (
    <div
      className="mt-3 flex h-3 overflow-hidden rounded-full bg-white/5"
      role="img"
      aria-label={`Faturado ${formatarMoeda(faturado)} e não faturado ${formatarMoeda(naoFaturado)} de uma meta de ${formatarMoeda(meta)}`}
    >
      <div className="h-full bg-accent-success" style={{ width: `${larguraFaturado}%` }} />
      <div className="h-full bg-accent-alert/70" style={{ width: `${larguraNaoFaturado}%` }} />
    </div>
  )
}

function Indicador({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe?: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{rotulo}</p>
      <p className="mt-2 font-mono text-xl font-semibold text-primary">{valor}</p>
      {detalhe && <p className="mt-1 text-xs text-muted">{detalhe}</p>}
    </div>
  )
}

function Somatoria({ m, nome }: { m: MetricasProdutividade; nome: string }) {
  const [aberto, setAberto] = useState<{ titulo: string; itens: DetalheProdutividade[] } | null>(null)
  const itens: { rotulo: string; qtd: number; detalhe: string; detalhes: DetalheProdutividade[] }[] = [
    { rotulo: 'Propostas montadas', qtd: m.propostas, detalhe: formatarMoeda(m.propostasValor), detalhes: m.detalhes.propostas },
    { rotulo: 'Pedidos faturados', qtd: m.faturados, detalhe: formatarMoeda(m.faturadoValor), detalhes: m.detalhes.faturados },
    { rotulo: 'Não faturados', qtd: m.naoFaturados, detalhe: formatarMoeda(m.naoFaturadoValor), detalhes: m.detalhes.naoFaturados },
    { rotulo: 'Pendentes', qtd: m.pendentes, detalhe: formatarMoeda(m.pendentesValor), detalhes: m.detalhes.pendentes },
    {
      rotulo: 'Cancelados',
      qtd: cancelados(m),
      detalhe: `${m.perdidos} perdidos · ${m.arquivadosSemEfetuar} arquivados`,
      detalhes: m.detalhes.cancelados,
    },
  ]
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {itens.map((i) => (
        <button
          key={i.rotulo}
          type="button"
          onClick={() => setAberto({ titulo: `${i.rotulo} — ${nome}`, itens: i.detalhes })}
          title="Clique para ver os registros"
          className="rounded-md bg-surface-alt px-3 py-2.5 text-left ring-1 ring-inset ring-transparent transition-colors hover:ring-accent-primary/60"
        >
          <p className="text-xs text-muted">{i.rotulo}</p>
          <p className="mt-1 font-mono text-lg font-semibold text-primary">{i.qtd}</p>
          <p className="text-xs text-muted">{i.detalhe}</p>
        </button>
      ))}
      <DetalheContadorModal titulo={aberto?.titulo ?? null} itens={aberto?.itens ?? []} onClose={() => setAberto(null)} />
    </div>
  )
}

function Contadores({
  itens,
  nome,
}: {
  itens: { rotulo: string; valor: number | null; destaque?: boolean; dica?: string; detalhes?: DetalheProdutividade[] }[]
  nome: string
}) {
  const [aberto, setAberto] = useState<{ titulo: string; itens: DetalheProdutividade[] } | null>(null)
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      {itens.map((i) => {
        const clicavel = !!i.detalhes && i.valor !== null
        return (
          <button
            key={i.rotulo}
            type="button"
            disabled={!clicavel}
            onClick={() => clicavel && setAberto({ titulo: `${i.rotulo} — ${nome}`, itens: i.detalhes ?? [] })}
            title={clicavel ? `${i.dica ? `${i.dica} · ` : ''}Clique para ver os registros` : i.dica}
            className={`rounded-md px-3 py-2.5 text-left ring-1 ring-inset transition-colors ${
              i.destaque ? 'bg-accent-danger/15 ring-accent-danger/40' : 'bg-surface-alt ring-transparent'
            } ${clicavel ? 'hover:ring-accent-primary/60' : 'cursor-default'}`}
          >
            <p className="text-xs text-muted">{i.rotulo}</p>
            <p className={`mt-1 font-mono text-lg font-semibold ${i.destaque ? 'text-accent-danger' : 'text-primary'}`}>
              {i.valor === null ? '—' : i.valor}
            </p>
          </button>
        )
      })}
      <DetalheContadorModal titulo={aberto?.titulo ?? null} itens={aberto?.itens ?? []} onClose={() => setAberto(null)} />
    </div>
  )
}

// Grupo 1 — Tarefas e Oportunidades (critérios em calculo.ts).
function GrupoTarefas({ t, nome }: { t: MetricasTarefas; nome: string }) {
  return (
    <div>
      <Contadores
        nome={nome}
        itens={[
          { rotulo: 'Nova Tarefa', valor: t.novaTarefa, dica: 'Tarefas criadas no mês', detalhes: t.detalhes.novaTarefa },
          { rotulo: 'Hoje', valor: t.hoje, detalhes: t.detalhes.hoje },
          { rotulo: 'Tarefas Futuras', valor: t.futuras, detalhes: t.detalhes.futuras },
          { rotulo: 'Concluídas', valor: t.concluidas, dica: 'Só Realizada — Cancelada não conta', detalhes: t.detalhes.concluidas },
          { rotulo: 'Atrasadas', valor: t.atrasadas, destaque: t.atrasadas > 0, detalhes: t.detalhes.atrasadas },
          { rotulo: 'Oportunidades', valor: t.oportunidades, dica: 'Oportunidades com atividade no mês', detalhes: t.detalhes.oportunidades },
          {
            rotulo: 'Oport. Concluídas',
            valor: t.oportunidadesConcluidas,
            dica: 'Viraram GANHO (Convertida em Orçamento) no mês',
            detalhes: t.detalhes.oportunidadesConcluidas,
          },
        ]}
      />
      {t.atrasadasLista.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-xs text-muted hover:text-primary">
            Ver tarefas atrasadas ({t.atrasadasLista.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {t.atrasadasLista.map((a) => (
              <li key={a.id} className="text-xs text-primary/80">
                <span className="font-mono text-accent-danger">{formatarDataSomente(a.dataPrevista)}</span>
                {a.cliente && <> — {a.cliente}</>} · {a.descricao || '(sem descrição)'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

// Grupo 2 — Orçamentos e Pedidos. Sem os marcos completos (migração 0033
// ainda não rodada), Cotados/Aprovados/Entregues ficam "—" em vez de zero.
function GrupoPedidos({ m, marcosCompletos, nome }: { m: MetricasProdutividade; marcosCompletos: boolean; nome: string }) {
  return (
    <Contadores
      nome={nome}
      itens={[
        { rotulo: 'Orçamentos', valor: m.propostas, dica: 'Criados no mês (diretos + normais)', detalhes: m.detalhes.propostas },
        { rotulo: 'Orçamentos Cotados', valor: marcosCompletos ? m.cotados : null, detalhes: m.detalhes.cotados },
        { rotulo: 'Pedidos Aprovados', valor: marcosCompletos ? m.aprovados : null, detalhes: m.detalhes.aprovados },
        { rotulo: 'Pedidos Efetuados', valor: m.faturados, detalhes: m.detalhes.faturados },
        { rotulo: 'Pedidos Entregues', valor: marcosCompletos ? m.entregues : null, detalhes: m.detalhes.entregues },
      ]}
    />
  )
}

function CardVendedora({
  nome,
  m,
  metaPessoal,
  metaGlobal,
  dias,
  t,
  marcosCompletos,
  perfilId,
  whatsapp,
  carregandoWhatsapp,
}: {
  nome: string
  m: MetricasProdutividade
  metaPessoal: number
  metaGlobal: number
  dias: DiasUteisMes
  t: MetricasTarefas
  marcosCompletos: boolean
  perfilId: string
  whatsapp: RespostaWhatsappProdutividade | null
  carregandoWhatsapp: boolean
}) {
  const media = mediaDiaria(m.faturadoValor, dias)
  const necessario = necessarioPorDia(m.faturadoValor, metaPessoal, dias)
  return (
    <div className="rounded-lg border border-white/10 bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-heading text-lg font-semibold tracking-wide text-primary">{nome}</h3>
        <span className="text-xs text-muted">Meta pessoal: {metaPessoal > 0 ? formatarMoeda(metaPessoal) : '—'}</span>
      </div>
      <p className="mt-3 font-mono text-2xl font-semibold text-primary">{formatarMoeda(m.faturadoValor)}</p>
      <p className="text-xs text-muted">faturado no mês</p>
      <BarraProgresso faturado={m.faturadoValor} naoFaturado={m.naoFaturadoValor} meta={metaPessoal} />
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">% meta pessoal</dt>
          <dd className="font-mono font-semibold text-primary">{formatarPct(pct(m.faturadoValor, metaPessoal))}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">% meta global</dt>
          <dd className="font-mono font-semibold text-primary">{formatarPct(pct(m.faturadoValor, metaGlobal))}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Conversão</dt>
          <dd className="font-mono font-semibold text-primary">{formatarPct(taxaConversao(m))}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Média diária</dt>
          <dd className="font-mono font-semibold text-primary">{media === null ? '—' : formatarMoeda(media)}</dd>
        </div>
      </dl>
      {necessario !== null && (
        <p className="mt-2 text-xs text-muted">
          Necessário por dia útil restante para a meta pessoal:{' '}
          <span className="font-mono text-primary">{formatarMoeda(necessario)}</span>
        </p>
      )}
      <div className="mt-4">
        <Somatoria m={m} nome={nome} />
      </div>
      <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Tarefas e Oportunidades</h4>
      <div className="mt-2">
        <GrupoTarefas t={t} nome={nome} />
      </div>
      <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Orçamentos e Pedidos</h4>
      <div className="mt-2">
        <GrupoPedidos m={m} marcosCompletos={marcosCompletos} nome={nome} />
      </div>
      <SecaoWhatsapp perfilId={perfilId} dados={whatsapp} carregando={carregandoWhatsapp} />
    </div>
  )
}

// ===== Outros setores (CS e Compras) — só gestor =====

interface DadosOutroSetor {
  cs: {
    atendimentos: DetalheProdutividade[]
    comRetorno: DetalheProdutividade[]
    semRetorno: DetalheProdutividade[]
    reclamacoes: DetalheProdutividade[]
    repasses: DetalheProdutividade[]
    repassesFechados: DetalheProdutividade[]
  }
  compras: { cotacoes: DetalheProdutividade[]; horasMedias: number | null }
}

function novoDadosOutroSetor(): DadosOutroSetor {
  return {
    cs: { atendimentos: [], comRetorno: [], semRetorno: [], reclamacoes: [], repasses: [], repassesFechados: [] },
    compras: { cotacoes: [], horasMedias: null },
  }
}

const rotuloDestino = (v: string) => DESTINOS_REPASSE.find((d) => d.valor === v)?.label ?? v
const rotuloResultado = (v: string) => RESULTADOS_REPASSE.find((d) => d.valor === v)?.label ?? v

function CardOutroSetor({
  nome,
  setor,
  dados,
  t,
  perfilId,
  whatsapp,
  carregandoWhatsapp,
}: {
  nome: string
  setor: string
  dados: DadosOutroSetor
  t: MetricasTarefas
  perfilId: string
  whatsapp: RespostaWhatsappProdutividade | null
  carregandoWhatsapp: boolean
}) {
  const ehCs = setor === 'cs'
  return (
    <div className="rounded-lg border border-white/10 bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-heading text-lg font-semibold tracking-wide text-primary">{nome}</h3>
        <span className="text-xs text-muted">{ehCs ? 'CS / pós-venda' : 'Compras'}</span>
      </div>
      <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">{ehCs ? 'Atendimentos do CS' : 'Cotações'}</h4>
      <div className="mt-2">
        {ehCs ? (
          <Contadores
            nome={nome}
            itens={[
              { rotulo: 'Atendimentos', valor: dados.cs.atendimentos.length, dica: 'Contatos finalizados no período', detalhes: dados.cs.atendimentos },
              { rotulo: 'Com retorno', valor: dados.cs.comRetorno.length, detalhes: dados.cs.comRetorno },
              { rotulo: 'Sem retorno', valor: dados.cs.semRetorno.length, detalhes: dados.cs.semRetorno },
              { rotulo: 'Reclamações abertas', valor: dados.cs.reclamacoes.length, detalhes: dados.cs.reclamacoes },
              { rotulo: 'Repasses feitos', valor: dados.cs.repasses.length, detalhes: dados.cs.repasses },
              { rotulo: 'Repasses que viraram pedido', valor: dados.cs.repassesFechados.length, detalhes: dados.cs.repassesFechados },
            ]}
          />
        ) : (
          <Contadores
            nome={nome}
            itens={[
              {
                rotulo: 'Cotações entregues',
                valor: dados.compras.cotacoes.length,
                dica: 'Orçamentos que ele passou para Orçamento Cotado no período',
                detalhes: dados.compras.cotacoes,
              },
              {
                rotulo: 'Tempo médio de cotação (h)',
                valor: dados.compras.horasMedias === null ? null : Math.round(dados.compras.horasMedias * 10) / 10,
                dica: 'Da criação do orçamento até ficar cotado',
              },
            ]}
          />
        )}
      </div>
      <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Tarefas</h4>
      <div className="mt-2">
        <GrupoTarefas t={t} nome={nome} />
      </div>
      <SecaoWhatsapp perfilId={perfilId} dados={whatsapp} carregando={carregandoWhatsapp} />
    </div>
  )
}

export function ProdutividadePainel() {
  const { profile } = useAuth()
  const { empresaAtiva } = useEmpresa()
  const [supabase] = useState(() => createClient())
  const ehGestor = profile?.setor === 'gestor'

  const [periodo, setPeriodo] = useState(() => {
    const hoje = new Date()
    return { ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 }
  })
  const { ano, mes } = periodo
  // Intervalo opcional escolhido pelo gestor. null = mês selecionado (padrão).
  const [intervalo, setIntervalo] = useState<{ de: string; ate: string } | null>(null)
  const [rascunhoIntervalo, setRascunhoIntervalo] = useState({ de: '', ate: '' })
  const intervaloValido = !!intervalo && !!intervalo.de && !!intervalo.ate && intervalo.ate >= intervalo.de
  const personalizado = intervaloValido
  const [limInicioMs, limFimMs] = useMemo(() => {
    if (intervalo && intervaloValido) {
      const ini = new Date(`${intervalo.de}T00:00:00`)
      const fimDia = new Date(`${intervalo.ate}T00:00:00`)
      fimDia.setDate(fimDia.getDate() + 1)
      return [ini.getTime(), fimDia.getTime()]
    }
    const l = limitesDoMes(ano, mes)
    return [l.inicio.getTime(), l.fim.getTime()]
  }, [intervalo, intervaloValido, ano, mes])
  const rotuloPeriodo = personalizado && intervalo
    ? `${formatarDataSomente(intervalo.de)} a ${formatarDataSomente(intervalo.ate)}`
    : `${MESES[mes - 1]}/${ano}`

  // Indicadores de WhatsApp: mesmo período da aba (fim do intervalo é exclusivo).
  const deISO = dataISO(new Date(limInicioMs))
  const ateISO = dataISO(new Date(limFimMs - 1))
  const { dados: whatsapp, carregando: carregandoWhatsapp } = useWhatsappProdutividade(deISO, ateISO)

  const [profiles, setProfiles] = useState<Profile[]>([])
  const [pedidos, setPedidos] = useState<PedidoProdutividade[]>([])
  const [marcos, setMarcos] = useState<Map<string, MarcosPedido>>(new Map())
  // false = fn_pedidos_marcos ainda não existe (migração 0033 pendente) e os
  // marcos vieram só de fn_pedidos_efetuados — sem cotado/aprovado/entregue.
  const [marcosCompletos, setMarcosCompletos] = useState(true)
  const [valorPorPedido, setValorPorPedido] = useState<Map<string, number>>(new Map())
  const [tarefasPeriodo, setTarefasPeriodo] = useState<TarefaProdutividade[]>([])
  const [tarefasDeOportunidade, setTarefasDeOportunidade] = useState<TarefaProdutividade[]>([])
  const [oportunidadesEmpresa, setOportunidadesEmpresa] = useState<OportunidadeProdutividade[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [metas, setMetas] = useState<MetaLinha[]>([])
  const [versaoMetas, setVersaoMetas] = useState(0)
  const [erroMetas, setErroMetas] = useState<string | null>(null)
  const [editandoMetas, setEditandoMetas] = useState(false)

  function mudarMes(delta: number) {
    setPeriodo(({ ano: a, mes: m }) => {
      const d = new Date(a, m - 1 + delta, 1)
      return { ano: d.getFullYear(), mes: d.getMonth() + 1 }
    })
  }

  // Vendas do mês: pedidos criados no mês + pedidos que atingiram algum marco
  // no mês (podem ter sido criados antes), valores dos itens e marcos.
  useEffect(() => {
    if (!empresaAtiva) return
    const empresaId = empresaAtiva.id
    let ativo = true

    async function carregar() {
      setCarregando(true)
      setErro(null)
      try {
        const inicio = new Date(limInicioMs)
        const fim = new Date(limFimMs)
        const colunas = 'id, criado_por, criado_em, status, numero, cliente_nome'

        const [criadosNoMes, { mapa: mapaMarcos, completos }] = await Promise.all([
          paginar<PedidoProdutividade>((de, ate) =>
            supabase
              .from('pedidos')
              .select(colunas)
              .eq('empresa_id', empresaId)
              .gte('criado_em', inicio.toISOString())
              .lt('criado_em', fim.toISOString())
              .order('id')
              .range(de, ate),
          ),
          buscarMarcos(supabase, empresaId),
        ])

        // Pedidos criados em outro mês que atingiram algum marco neste — busca à parte.
        const idsCriados = new Set(criadosNoMes.map((p) => p.id))
        const idsFaltantes = Array.from(mapaMarcos.entries())
          .filter(([id, m]) => !idsCriados.has(id) && temMarcoNoMes(m, inicio, fim))
          .map(([id]) => id)
        const extras: PedidoProdutividade[] = []
        for (const lote of emLotes(idsFaltantes)) {
          const { data, error } = await supabase.from('pedidos').select(colunas).in('id', lote)
          if (error) throw error
          extras.push(...((data ?? []) as PedidoProdutividade[]))
        }
        const todos = [...criadosNoMes, ...extras]

        const valores = new Map<string, number>()
        for (const lote of emLotes(todos.map((p) => p.id))) {
          const itens = await paginar<{ pedido_id: string; preco_venda: number | null; quantidade: number }>(
            (de, ate) =>
              supabase
                .from('pedido_itens')
                .select('pedido_id, preco_venda, quantidade')
                .in('pedido_id', lote)
                .eq('excluido', false)
                .order('id')
                .range(de, ate),
          )
          // preco_venda é unitário — multiplica pela quantidade (sem frete).
          for (const item of itens) {
            valores.set(
              item.pedido_id,
              (valores.get(item.pedido_id) ?? 0) + Number(item.preco_venda ?? 0) * Number(item.quantidade),
            )
          }
        }

        if (!ativo) return
        setPedidos(todos)
        setMarcos(mapaMarcos)
        setMarcosCompletos(completos)
        setValorPorPedido(valores)
      } catch (err) {
        console.error('Erro ao carregar produtividade:', err)
        if (ativo) {
          setErro(
            faltaMigracao(err)
              ? MENSAGEM_FALTA_MIGRACAO
              : 'Não foi possível carregar os dados de produtividade. Tente novamente.',
          )
        }
      } finally {
        if (ativo) setCarregando(false)
      }
    }

    carregar()
    return () => {
      ativo = false
    }
  }, [supabase, empresaAtiva, limInicioMs, limFimMs])

  // Perfis carregados à parte: os nomes aparecem mesmo se a carga de vendas
  // falhar (ex: migração 0032 ainda não rodada).
  useEffect(() => {
    let ativo = true
    supabase
      .from('profiles')
      .select('id, nome, setor, ativo')
      .then(({ data, error }) => {
        if (error) console.error('Erro ao carregar perfis:', error)
        if (ativo) setProfiles((data ?? []) as Profile[])
      })
    return () => {
      ativo = false
    }
  }, [supabase])

  // Grupo "Tarefas e Oportunidades": carga separada das vendas, pra não
  // depender das migrações. Três conjuntos da empresa ativa:
  //   - tarefas do período: data prevista no mês OU criadas no mês
  //     (data_prevista é `date` — compara como texto 'YYYY-MM-DD');
  //   - todas as tarefas de oportunidade, sem recorte (base da atribuição
  //     de responsável, mesma consulta do "Oport. em Andamento");
  //   - todas as oportunidades (a atividade no mês é decidida em JS).
  const [erroOportunidades, setErroOportunidades] = useState<string | null>(null)
  useEffect(() => {
    if (!empresaAtiva) return
    const empresaId = empresaAtiva.id
    let ativo = true

    async function carregar() {
      setErroOportunidades(null)
      try {
        const inicio = new Date(limInicioMs)
        const fim = new Date(limFimMs)
        const colunasBase = 'id, oportunidade_id, responsavel, situacao, data_prevista, hora_prevista, criado_em, descricao, cliente_nome'
        // Com quem concluiu/criou (migração 0036). Se a coluna ainda não existir
        // no banco, cai para as colunas antigas em vez de quebrar o painel.
        const colunasNovas = `${colunasBase}, concluida_por, concluida_em, criado_por, omie_tarefa_id`
        let colunasTarefa = colunasNovas
        const testeColuna = await supabase.from('tarefas').select('concluida_por').limit(1)
        if (testeColuna.error) colunasTarefa = colunasBase
        const filtroConcluidaEm =
          colunasTarefa === colunasNovas
            ? `,and(concluida_em.gte.${inicio.toISOString()},concluida_em.lt.${fim.toISOString()})`
            : ''
        const [periodoMes, deOportunidade, oportunidadesLista] = await Promise.all([
          paginar<TarefaProdutividade>((de, ate) =>
            supabase
              .from('tarefas')
              .select(colunasTarefa)
              .eq('empresa_id', empresaId)
              .eq('excluida', false)
              .or(
                `and(data_prevista.gte.${dataISO(inicio)},data_prevista.lt.${dataISO(fim)}),` +
                  `and(criado_em.gte.${inicio.toISOString()},criado_em.lt.${fim.toISOString()})` +
                  filtroConcluidaEm,
              )
              .returns<TarefaProdutividade[]>()
              .order('id')
              .range(de, ate),
          ),
          paginar<TarefaProdutividade>((de, ate) =>
            supabase
              .from('tarefas')
              .select(colunasTarefa)
              .eq('empresa_id', empresaId)
              .eq('excluida', false)
              .not('oportunidade_id', 'is', null)
              .returns<TarefaProdutividade[]>()
              .order('id')
              .range(de, ate),
          ),
          paginar<OportunidadeProdutividade>((de, ate) =>
            supabase
              .from('oportunidades')
              .select('id, numero, criado_por, movido_por, criado_em, status, ultima_movimentacao, cliente_nome')
              .eq('empresa_id', empresaId)
              .order('id')
              .range(de, ate),
          ),
        ])
        if (!ativo) return
        setTarefasPeriodo(periodoMes)
        setTarefasDeOportunidade(deOportunidade)
        setOportunidadesEmpresa(oportunidadesLista)
      } catch (err) {
        console.error('Erro ao carregar oportunidades da produtividade:', err)
        if (ativo) setErroOportunidades('Não foi possível carregar as tarefas e oportunidades do mês.')
      }
    }

    carregar()
    return () => {
      ativo = false
    }
  }, [supabase, empresaAtiva, limInicioMs, limFimMs])

  useEffect(() => {
    if (!empresaAtiva) return
    let ativo = true
    setErroMetas(null)
    supabase
      .from('metas_comerciais')
      .select('id, funcionario_id, valor_meta, dias_uteis_ajuste')
      .eq('empresa_id', empresaAtiva.id)
      .eq('ano', ano)
      .eq('mes', mes)
      .then(({ data, error }) => {
        if (!ativo) return
        if (error) {
          console.error('Erro ao carregar metas:', error)
          // Falta de migração já aparece no banner principal — não duplica.
          setErroMetas(faltaMigracao(error) ? null : 'Não foi possível carregar as metas do mês.')
          setMetas([])
          return
        }
        setMetas(
          (data ?? []).map((m) => ({
            id: m.id,
            funcionario_id: m.funcionario_id,
            valor_meta: Number(m.valor_meta),
            dias_uteis_ajuste: m.dias_uteis_ajuste,
          })),
        )
      })
    return () => {
      ativo = false
    }
  }, [supabase, empresaAtiva, ano, mes, versaoMetas])

  const { porFuncionario, equipe } = useMemo(() => {
    return agregarProdutividade({
      pedidos,
      marcos,
      valorPorPedido,
      inicio: new Date(limInicioMs),
      fim: new Date(limFimMs),
    })
  }, [pedidos, marcos, valorPorPedido, limInicioMs, limFimMs])

  const tarefas = useMemo(() => {
    const inicio = new Date(limInicioMs)
    const fim = new Date(limFimMs)
    return agregarTarefasOportunidades({
      tarefasPeriodo,
      tarefasDeOportunidade,
      oportunidades: oportunidadesEmpresa,
      inicio,
      fim,
    })
  }, [tarefasPeriodo, tarefasDeOportunidade, oportunidadesEmpresa, limInicioMs, limFimMs])

  // Metas são mensais: num intervalo personalizado ficam de fora (sem % de meta).
  const metaGlobalLinha = personalizado ? null : (metas.find((m) => m.funcionario_id === null) ?? null)
  const metaGlobal = metaGlobalLinha?.valor_meta ?? 0
  const metaPessoalPorId = useMemo(
    () =>
      personalizado
        ? new Map<string, number>()
        : new Map(metas.filter((m) => m.funcionario_id).map((m) => [m.funcionario_id as string, m.valor_meta])),
    [metas, personalizado],
  )
  const dias: DiasUteisMes = personalizado
    ? { total: 0, decorridos: 0, restantes: 0, ajustado: false }
    : calcularDiasUteisMes(ano, mes, metaGlobalLinha?.dias_uteis_ajuste ?? null)

  // Vendedoras: perfis que vendem (comercial e CS) e ativos — nunca gestor, compras
  // ou desativados, mesmo que tenham criado pedido/tarefa no mês (esses
  // continuam somando no total da equipe/resultado da empresa, só não ganham
  // card, meta pessoal nem barra no comparativo). Nada fixo no código.
  const vendedoras = useMemo(
    () =>
      profiles
        .filter((p) => atuaComoComercial(p.setor) && p.ativo)
        .map((p) => ({
          id: p.id,
          nome: p.nome,
          m: porFuncionario.get(p.id) ?? novasMetricas(),
          t: tarefas.porFuncionario.get(p.id) ?? novasMetricasTarefas(),
        }))
        .sort((a, b) => b.m.faturadoValor - a.m.faturadoValor || a.nome.localeCompare(b.nome)),
    [profiles, porFuncionario, tarefas],
  )

  // CS e Compras (só gestor): quadro com os números da área de cada um.
  const outrosSetores = useMemo(
    () => profiles.filter((p) => (p.setor === 'cs' || p.setor === 'compras') && p.ativo).sort((a, b) => a.nome.localeCompare(b.nome)),
    [profiles],
  )
  const [dadosOutros, setDadosOutros] = useState<Map<string, DadosOutroSetor>>(new Map())
  useEffect(() => {
    if (!ehGestor || !empresaAtiva || outrosSetores.length === 0) return
    const empresaId = empresaAtiva.id
    let ativo = true
    async function carregarOutros() {
      const ini = new Date(limInicioMs).toISOString()
      const fim = new Date(limFimMs).toISOString()
      const idsCs = outrosSetores.filter((p) => p.setor === 'cs').map((p) => p.id)
      const idsCompras = outrosSetores.filter((p) => p.setor === 'compras').map((p) => p.id)
      const mapa = new Map<string, DadosOutroSetor>(outrosSetores.map((p) => [p.id, novoDadosOutroSetor()]))
      try {
        if (idsCs.length > 0) {
          const [contatos, reclamacoes, repasses] = await Promise.all([
            paginar<{ id: string; cliente_nome: string; fase: string; canal: string | null; status: string; observacao: string | null; usuario_id: string | null; criado_em: string }>((de, ate) =>
              supabase
                .from('cs_contatos')
                .select('id, cliente_nome, fase, canal, status, observacao, usuario_id, criado_em')
                .eq('empresa_id', empresaId)
                .in('usuario_id', idsCs)
                .neq('status', 'em_andamento')
                .gte('criado_em', ini)
                .lt('criado_em', fim)
                .order('id')
                .range(de, ate),
            ),
            paginar<{ id: string; cliente_nome: string; categoria: string; area_responsavel: string; status: string; criado_por: string | null; aberta_em: string; descricao: string | null }>((de, ate) =>
              supabase
                .from('cs_reclamacoes')
                .select('id, cliente_nome, categoria, area_responsavel, status, criado_por, aberta_em, descricao')
                .eq('empresa_id', empresaId)
                .in('criado_por', idsCs)
                .gte('aberta_em', ini)
                .lt('aberta_em', fim)
                .order('id')
                .range(de, ate),
            ),
            paginar<{ id: string; cliente_nome: string; destino: string; resumo: string; resultado: string; valor: number | null; criado_por: string | null; criado_em: string }>((de, ate) =>
              supabase
                .from('cs_repasses')
                .select('id, cliente_nome, destino, resumo, resultado, valor, criado_por, criado_em')
                .eq('empresa_id', empresaId)
                .in('criado_por', idsCs)
                .gte('criado_em', ini)
                .lt('criado_em', fim)
                .order('id')
                .range(de, ate),
            ),
          ])
          for (const c of contatos) {
            const d = c.usuario_id ? mapa.get(c.usuario_id) : undefined
            if (!d) continue
            const item: DetalheProdutividade = {
              id: c.id,
              tipo: 'outro',
              quando: c.criado_em,
              rotuloData: 'atendido em',
              cliente: c.cliente_nome,
              descricao: [FASE_LABELS[c.fase as keyof typeof FASE_LABELS] ?? c.fase, c.canal, c.observacao].filter(Boolean).join(' · '),
              status: c.status.replace(/_/g, ' '),
            }
            d.cs.atendimentos.push(item)
            if (c.status === 'sem_retorno') d.cs.semRetorno.push(item)
            else d.cs.comRetorno.push(item)
          }
          for (const r of reclamacoes) {
            const d = r.criado_por ? mapa.get(r.criado_por) : undefined
            d?.cs.reclamacoes.push({
              id: r.id,
              tipo: 'outro',
              quando: r.aberta_em,
              rotuloData: 'aberta em',
              cliente: r.cliente_nome,
              descricao: [r.categoria, r.area_responsavel, r.descricao].filter(Boolean).join(' · '),
              status: r.status.replace(/_/g, ' '),
            })
          }
          for (const r of repasses) {
            const d = r.criado_por ? mapa.get(r.criado_por) : undefined
            if (!d) continue
            const item: DetalheProdutividade = {
              id: r.id,
              tipo: 'outro',
              quando: r.criado_em,
              rotuloData: 'repassado em',
              cliente: r.cliente_nome,
              descricao: `${rotuloDestino(r.destino)}: ${r.resumo}`,
              status: rotuloResultado(r.resultado),
              valor: r.valor,
            }
            d.cs.repasses.push(item)
            if (r.resultado === 'pedido_fechado') d.cs.repassesFechados.push(item)
          }
        }
        if (idsCompras.length > 0) {
          const logs = await paginar<{ registro_id: string; data_hora: string; colaborador: string | null; dados_antes: Record<string, unknown> | null; dados_depois: Record<string, unknown> | null }>((de, ate) =>
            supabase
              .from('audit_log')
              .select('registro_id, data_hora, colaborador, dados_antes, dados_depois')
              .eq('tabela', 'pedidos')
              .in('colaborador', idsCompras)
              .gte('data_hora', ini)
              .lt('data_hora', fim)
              .order('id')
              .range(de, ate),
          )
          const horas = new Map<string, number[]>()
          for (const l of logs) {
            const antes = l.dados_antes?.status
            const depois = l.dados_depois?.status
            if (depois !== 'PEDIDO_COTADO' || antes === 'PEDIDO_COTADO') continue
            if (l.dados_depois?.empresa_id && l.dados_depois.empresa_id !== empresaId) continue
            const d = l.colaborador ? mapa.get(l.colaborador) : undefined
            if (!d) continue
            const criado = typeof l.dados_depois?.criado_em === 'string' ? (l.dados_depois.criado_em as string) : null
            const h = criado ? (Date.parse(l.data_hora) - Date.parse(criado)) / 3_600_000 : null
            if (h !== null && h >= 0) horas.set(l.colaborador as string, [...(horas.get(l.colaborador as string) ?? []), h])
            d.compras.cotacoes.push({
              id: l.registro_id,
              tipo: 'pedido',
              quando: l.data_hora,
              rotuloData: 'cotado em',
              numero: typeof l.dados_depois?.numero === 'number' ? (l.dados_depois.numero as number) : null,
              cliente: typeof l.dados_depois?.cliente_nome === 'string' ? (l.dados_depois.cliente_nome as string) : null,
              descricao: h !== null && h >= 0 ? `${h.toFixed(1)} h desde o orçamento` : null,
              status: 'PEDIDO_COTADO',
            })
          }
          for (const [id, lista] of Array.from(horas.entries())) {
            const d = mapa.get(id)
            if (d && lista.length) d.compras.horasMedias = lista.reduce((a, b) => a + b, 0) / lista.length
          }
        }
        if (ativo) setDadosOutros(mapa)
      } catch (err) {
        console.error('Erro ao carregar CS/Compras da produtividade:', err)
      }
    }
    void carregarOutros()
    return () => {
      ativo = false
    }
  }, [ehGestor, empresaAtiva, outrosSetores, limInicioMs, limFimMs, supabase])

  const visiveis = ehGestor ? vendedoras : vendedoras.filter((v) => v.id === profile?.id)
  const minhaLinha =
    !ehGestor && profile && visiveis.length === 0
      ? [
          {
            id: profile.id,
            nome: profile.nome,
            m: porFuncionario.get(profile.id) ?? novasMetricas(),
            t: tarefas.porFuncionario.get(profile.id) ?? novasMetricasTarefas(),
          },
        ]
      : []

  const comparativo: BarraDado[] = vendedoras.map((v) => ({
    chave: v.id,
    rotulo: v.nome,
    valor: v.m.faturadoValor,
    rotuloValor: formatarMoeda(v.m.faturadoValor),
  }))

  const mediaEquipe = mediaDiaria(equipe.faturadoValor, dias)
  const necessarioEquipe = necessarioPorDia(equipe.faturadoValor, metaGlobal, dias)

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-wide text-primary">Produtividade</h1>
          <p className="mt-1 text-sm text-muted">
            Calculado automaticamente a partir dos pedidos de {empresaAtiva?.nome_fantasia ?? '—'}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setIntervalo(null)
              mudarMes(-1)
            }}
            className="rounded-md border border-white/10 bg-surface px-3 py-1.5 text-sm text-primary hover:bg-surface-alt"
            aria-label="Mês anterior"
          >
            ‹
          </button>
          <span className="min-w-[10rem] text-center font-heading text-lg font-semibold text-primary">
            {personalizado ? rotuloPeriodo : `${MESES[mes - 1]}/${ano}`}
          </span>
          <button
            type="button"
            onClick={() => {
              setIntervalo(null)
              mudarMes(1)
            }}
            className="rounded-md border border-white/10 bg-surface px-3 py-1.5 text-sm text-primary hover:bg-surface-alt"
            aria-label="Próximo mês"
          >
            ›
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="ml-2 rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 transition-colors hover:bg-white/10"
          >
            🖨️ Imprimir
          </button>
          {ehGestor && (
            <button
              type="button"
              disabled={personalizado}
              title={personalizado ? 'Metas são mensais: volte ao mês para editar' : undefined}
              onClick={() => setEditandoMetas((v) => !v)}
              className="ml-2 rounded-md bg-accent-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-accent-primary-dark disabled:opacity-50"
            >
              {editandoMetas ? 'Fechar metas' : 'Editar metas'}
            </button>
          )}
        </div>
      </div>

      {ehGestor && <ResumoWhatsappEquipe dados={whatsapp} carregando={carregandoWhatsapp} />}

      {ehGestor && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-white/10 bg-surface p-3 text-sm">
          <span className="text-xs text-muted">Intervalo de datas:</span>
          <label className="flex flex-col gap-0.5 text-xs text-muted">
            De
            <input
              type="date"
              value={rascunhoIntervalo.de}
              onChange={(e) => setRascunhoIntervalo((r) => ({ ...r, de: e.target.value }))}
              className="input-field rounded-md px-2 py-1 text-sm text-primary"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-muted">
            Até
            <input
              type="date"
              value={rascunhoIntervalo.ate}
              onChange={(e) => setRascunhoIntervalo((r) => ({ ...r, ate: e.target.value }))}
              className="input-field rounded-md px-2 py-1 text-sm text-primary"
            />
          </label>
          <button
            type="button"
            disabled={!rascunhoIntervalo.de || !rascunhoIntervalo.ate || rascunhoIntervalo.ate < rascunhoIntervalo.de}
            onClick={() => {
              setEditandoMetas(false)
              setIntervalo({ ...rascunhoIntervalo })
            }}
            className="rounded-md bg-accent-primary px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            Aplicar
          </button>
          {personalizado && (
            <button
              type="button"
              onClick={() => setIntervalo(null)}
              className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-primary/80 hover:bg-white/10"
            >
              Voltar ao mês
            </button>
          )}
          {personalizado && (
            <span className="text-xs text-muted">Mostrando {rotuloPeriodo}. Metas e dias úteis são mensais e ficam ocultos.</span>
          )}
        </div>
      )}

      {erro && (
        <p className="mt-4 rounded-md border border-accent-danger/40 bg-accent-danger/10 px-3 py-2 text-sm text-accent-danger">
          {erro}
        </p>
      )}
      {erroOportunidades && (
        <p className="mt-4 rounded-md border border-accent-danger/40 bg-accent-danger/10 px-3 py-2 text-sm text-accent-danger">
          {erroOportunidades}
        </p>
      )}
      {erroMetas && (
        <p className="mt-4 rounded-md border border-accent-danger/40 bg-accent-danger/10 px-3 py-2 text-sm text-accent-danger">
          {erroMetas}
        </p>
      )}

      {ehGestor && editandoMetas && empresaAtiva && profile && (
        <div className="mt-6">
          <MetasEditor
            empresaId={empresaAtiva.id}
            ano={ano}
            mes={mes}
            rotuloMes={`${MESES[mes - 1]}/${ano}`}
            usuarioId={profile.id}
            vendedoras={vendedoras.map((v) => ({ id: v.id, nome: v.nome }))}
            metas={metas}
            diasUteisCalendario={calcularDiasUteisMes(ano, mes, null).total}
            onSalvo={() => setVersaoMetas((v) => v + 1)}
          />
        </div>
      )}

      {carregando && <p className="mt-4 text-sm text-muted">Carregando dados do período…</p>}

      <section className="mt-6 rounded-lg border border-white/10 bg-surface p-5">
        <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">Resultado da empresa no período</h2>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs text-muted">Meta da empresa</p>
            <p className="font-mono text-xl font-semibold text-primary">
              {metaGlobal > 0 ? formatarMoeda(metaGlobal) : '—'}
            </p>
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <span aria-hidden className="h-2 w-2 rounded-full bg-accent-success" />
              Faturado (equipe)
            </p>
            <p className="font-mono text-xl font-semibold text-primary">{formatarMoeda(equipe.faturadoValor)}</p>
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <span aria-hidden className="h-2 w-2 rounded-full bg-accent-alert/70" />
              Não faturado
            </p>
            <p className="font-mono text-xl font-semibold text-primary">{formatarMoeda(equipe.naoFaturadoValor)}</p>
          </div>
          <div>
            <p className="text-xs text-muted">% da meta global batida</p>
            <p className="font-mono text-xl font-semibold text-primary">
              {formatarPct(pct(equipe.faturadoValor, metaGlobal))}
            </p>
          </div>
        </div>
        <BarraProgresso faturado={equipe.faturadoValor} naoFaturado={equipe.naoFaturadoValor} meta={metaGlobal} />
      </section>

      {ehGestor && (
        <>
          <section className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Indicador rotulo="Faturamento da equipe" valor={formatarMoeda(equipe.faturadoValor)} />
            <Indicador rotulo="% da meta da empresa" valor={formatarPct(pct(equipe.faturadoValor, metaGlobal))} />
            <Indicador
              rotulo="Taxa de conversão"
              valor={formatarPct(taxaConversao(equipe))}
              detalhe={`${equipe.propostasConvertidas} de ${equipe.propostas} propostas do mês já efetuadas`}
            />
            <Indicador
              rotulo="Dias úteis"
              valor={`${dias.decorridos} / ${dias.total}`}
              detalhe={dias.ajustado ? 'Decorridos / total (ajustado pelo gestor)' : 'Decorridos / total (seg–sex, sem feriados nacionais)'}
            />
            <Indicador
              rotulo="Média diária"
              valor={mediaEquipe === null ? '—' : formatarMoeda(mediaEquipe)}
              detalhe={
                necessarioEquipe === null
                  ? 'Sobre os dias úteis já decorridos'
                  : `Necessário por dia útil restante: ${formatarMoeda(necessarioEquipe)}`
              }
            />
          </section>

          <section className="mt-6 rounded-lg border border-white/10 bg-surface p-5">
            <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">Somatória da equipe</h2>
            <div className="mt-3">
              <Somatoria m={equipe} nome="Equipe" />
            </div>
          </section>

          <section className="mt-6 rounded-lg border border-white/10 bg-surface p-5">
            <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">
              Tarefas e Oportunidades da equipe
            </h2>
            <p className="mt-1 text-xs text-muted">Inclui tarefas e oportunidades sem responsável.</p>
            <div className="mt-3">
              <GrupoTarefas t={tarefas.equipe} nome="Equipe" />
            </div>
          </section>

          <section className="mt-6 rounded-lg border border-white/10 bg-surface p-5">
            <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">
              Orçamentos e Pedidos da equipe
            </h2>
            {!marcosCompletos && (
              <p className="mt-1 text-xs text-muted">
                Cotados, Aprovados e Entregues aparecem depois que a migração 0033 for rodada no Supabase.
              </p>
            )}
            <div className="mt-3">
              <GrupoPedidos m={equipe} marcosCompletos={marcosCompletos} nome="Equipe" />
            </div>
          </section>

          {empresaAtiva && <CampanhasProdutividade
              empresaId={empresaAtiva.id}
              ano={ano}
              mes={mes}
              inicioCustom={personalizado ? new Date(limInicioMs) : undefined}
              fimCustom={personalizado ? new Date(limFimMs) : undefined}
            />}

          <section className="mt-6 rounded-lg border border-white/10 bg-surface p-5">
            <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">
              Comparativo de faturamento
            </h2>
            <div className="mt-4">
              <GraficoBarras
                dados={comparativo}
                corPadrao="var(--accent-primary)"
                vazioTexto="Nenhuma vendedora com movimento neste mês."
              />
            </div>
          </section>
        </>
      )}

      <section className="mt-6">
        <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">
          {ehGestor ? 'Por vendedora' : 'Meu resultado'}
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[...visiveis, ...minhaLinha].map((v) => (
            <CardVendedora
              key={v.id}
              nome={v.nome}
              m={v.m}
              metaPessoal={metaPessoalPorId.get(v.id) ?? 0}
              metaGlobal={metaGlobal}
              dias={dias}
              t={v.t}
              marcosCompletos={marcosCompletos}
              perfilId={v.id}
              whatsapp={whatsapp}
              carregandoWhatsapp={carregandoWhatsapp}
            />
          ))}
        </div>
      </section>

      {ehGestor && outrosSetores.length > 0 && (
        <section className="mt-6">
          <h2 className="font-heading text-lg font-semibold tracking-wide text-primary">CS e Compras</h2>
          <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {outrosSetores.map((p) => (
              <CardOutroSetor
                key={p.id}
                nome={p.nome}
                setor={p.setor}
                dados={dadosOutros.get(p.id) ?? novoDadosOutroSetor()}
                t={tarefas.porFuncionario.get(p.id) ?? novasMetricasTarefas()}
                perfilId={p.id}
                whatsapp={whatsapp}
                carregandoWhatsapp={carregandoWhatsapp}
              />
            ))}
          </div>
        </section>
      )}

      <p className="mt-8 text-xs text-muted">
        Faturado = pedidos que passaram por Pedido Efetuado no mês (mesmo que depois arquivados). Propostas, não
        faturados, pendentes e cancelados = pedidos criados no mês, pelo status atual. Valores sem frete; atribuídos a
        quem criou o pedido. Cotados/Aprovados/Efetuados/Entregues = pedidos que chegaram a essa etapa (ou a uma
        posterior) no mês. Tarefas = pelo responsável, no mês da data prevista (sem data, no de criação); Concluídas =
        só Realizada. Oportunidades = atribuídas pela tarefa mais recente (ou pelo criador), com atividade no mês.
      </p>

      {/* Versão de impressão (escondida na tela): mesmos números e o mesmo
          recorte por perfil — gestor imprime a equipe, comercial só o dele. */}
      {empresaAtiva && (
        <ProdutividadeImpressao
          empresaNome={empresaAtiva.nome_fantasia}
          logoPath={empresaAtiva.logo_path}
          mesTexto={rotuloPeriodo}
          metaGlobal={metaGlobal}
          equipe={equipe}
          equipeTarefas={tarefas.equipe}
          vendedoras={[...visiveis, ...minhaLinha].map((v) => ({
            id: v.id,
            nome: v.nome,
            metaPessoal: metaPessoalPorId.get(v.id) ?? 0,
            m: v.m,
            t: v.t,
          }))}
          mostrarEquipe={ehGestor}
          marcosCompletos={marcosCompletos}
        />
      )}
    </main>
  )
}
