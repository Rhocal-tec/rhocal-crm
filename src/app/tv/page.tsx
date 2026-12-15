'use client'

// Painel da TV (1920x1080, visto a ~5 m, sem ninguém operando).
// Visual portado de docs/talenttrack-preview.html (só referência, não é servido).
//
// - Lê ?token= da URL e consulta /api/tv/placar a cada 45 s.
// - Watchdog: 3 min sem um fetch bem-sucedido => location.reload().
// - Cenas de 25 s em loop: Equipe -> [Fechamento da semana (último dia útil)] -> [Fechamento
//   do mês (último dia útil)] -> uma pessoa por cena -> Destaque. Não há
//   avanço manual: ninguém opera a TV.
// - Erro de rede nunca limpa a tela: mantém o último dado bom e acende um
//   ponto discreto de "reconectando".
// - O realizado é sempre branco; a cor da faixa fica na barra e no percentual.
// - Cor nunca é vermelha. Ela mede o ritmo (realizado contra o esperado até
//   agora) quando existe esperado, senão o percentual contra a meta.
// - A tela nunca diz o quanto "falta": cada card aponta o próximo passo.
//
// O palco é desenhado em 1920x1080 fixos e apenas escalado para caber na
// janela — não há layout responsivo de propósito.

import { useEffect, useRef, useState } from 'react'

type Unidade = 'quantidade' | 'percentual' | 'moeda'

interface Indicador {
  chave: string
  rotulo: string
  periodo: 'dia' | 'semana' | 'mes'
  unidade?: Unidade | null
  realizado: number | null
  meta: number
  base?: number | null
  percentual: number | null
  falta: number | null
  ritmo: string | null
  esperado_agora: number | null
  percentual_ritmo: number | null
}

// Acumulado do período contra a meta derivada (diária x 5, ou x dias úteis do mês).
interface ItemFechamento {
  chave: string
  rotulo: string
  unidade?: Unidade | null
  realizado: number
  meta: number
}

interface Pessoa {
  id: string
  nome: string
  setor: string
  percentual_geral: number | null
  indicadores: Indicador[]
  fechamento?: { semana: ItemFechamento[]; mes: ItemFechamento[] }
}

interface Faturamento {
  realizado: number
  base: number | null
  meta: number
  percentual: number
  esperado_agora: number | null
  percentual_ritmo: number | null
  periodo_label: string
}

interface Placar {
  gerado_em: string
  data: string
  alertas?: { cotacoes_urgentes: number; urgente_mais_antiga: string | null } | null
  // Último dia útil da semana (semana) e do mês (mes): liga as cenas de fechamento.
  fechamento?: { semana: boolean; mes: boolean; semana_label: string; dias_uteis_mes: number } | null
  equipe: {
    percentual_dia: number
    percentual_mes: number
    percentual_dia_ritmo: number | null
    faturamento?: Faturamento | null
  }
  pessoas: Pessoa[]
}

type CenaTv =
  | { tipo: 'equipe' }
  | { tipo: 'fech'; periodo: 'semana' | 'mes' }
  | { tipo: 'pessoa'; pessoa: Pessoa }
  | { tipo: 'destaque' }

const INTERVALO_FETCH_MS = 45_000
const TIMEOUT_FETCH_MS = 20_000
const WATCHDOG_MS = 3 * 60_000
const CENA_MS = 25_000
const FUSO = 'America/Sao_Paulo'

const COR_DIM = '#6B7684'

type Nivel = 'bateu' | 'quase' | 'caminho' | 'comecou' | 'zero'

const CORES: Record<Nivel, string> = {
  bateu: '#22C55E',
  quase: '#A3E635',
  caminho: '#FACC15',
  comecou: '#38BDF8',
  zero: '#64748B',
}

function nivelDe(p: number): Nivel {
  if (p >= 100) return 'bateu'
  if (p >= 70) return 'quase'
  if (p >= 40) return 'caminho'
  if (p > 0) return 'comecou'
  return 'zero'
}

// Sem dado = cinza.
function corDe(p: number | null | undefined): string {
  return p === null || p === undefined ? COR_DIM : CORES[nivelDe(p)]
}

// Percentual que decide a cor: contra o esperado até agora quando ele existe
// (e já é maior que zero), senão contra a meta.
function percentualDaCor(realizado: number, meta: number, esperado: number | null): number {
  if (esperado !== null && esperado > 0) return (realizado / esperado) * 100
  return meta > 0 ? (realizado / meta) * 100 : 0
}

const FRASES: Record<Nivel, string[]> = {
  bateu: ['Meta batida. Agora é lucro.', 'Fechou. Isso é consistência.', 'Bateu antes do fim. Respeito.'],
  quase: [
    'Tá quase. Dá pra fechar hoje.',
    'No ritmo certo, segue assim.',
    'Quase lá. Mais um empurrão.',
    'Dá tempo de fechar.',
  ],
  caminho: ['Metade do caminho andado.', 'Tá rolando. Mantém o foco.', 'Cada um conta. Segue.'],
  comecou: ['Começou. O resto é consequência.', 'Primeiro passo dado.', 'Tá em movimento.'],
  zero: ['Dia novo, placar zerado.', 'Bora começar.', 'A primeira é a mais importante.'],
}

// TODO: vir do banco
const FORCAS: [string, string][] = [
  ['Ana Nascimento', 'Recorde: 16 orçamentos num dia'],
  ['Joyce da Hora', 'Melhor conversão da casa'],
  ['Laís Cristina', '241 atendimentos em 30 dias'],
  ['Alexsandro da Hora', 'Metade das cotações em 18 min'],
]

function semAcento(t: string): string {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function forcaDe(nome: string): string | null {
  const n = semAcento(nome)
  return FORCAS.find(([quem]) => n.startsWith(semAcento(quem)))?.[1] ?? null
}

function textoUrgentes(n: number): string {
  return n === 1 ? '1 COTAÇÃO URGENTE NÃO EFETUADA' : `${n} COTAÇÕES URGENTES NÃO EFETUADAS`
}

// ---------- formatação ----------

function brl(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
}

// A rota envia 'unidade'; sem ela cai no que já se sabe pela chave.
function unidadeDe(ind: Pick<Indicador, 'chave' | 'unidade'>): Unidade {
  if (ind.unidade) return ind.unidade
  if (ind.chave === 'faturamento') return 'moeda'
  if (ind.chave === 'conversao' || ind.chave === 'cotacoes_prazo') return 'percentual'
  return 'quantidade'
}

function fmt(v: number, u: Unidade): string {
  if (u === 'moeda') return brl(v)
  if (u === 'percentual') return `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
  return Math.round(v).toLocaleString('pt-BR')
}

// As metas de dia, semana e mês dividem a mesma tela: o período vai por extenso.
const PERIODO_DA_META: Record<Indicador['periodo'], string> = {
  dia: 'hoje',
  semana: 'na semana',
  mes: 'no mês',
}

function ProximoPasso({ ind }: { ind: Indicador }) {
  const u = unidadeDe(ind)
  if (ind.realizado === null) return <>Ainda sem dados no período.</>
  const resto = ind.meta - ind.realizado
  if (resto <= 0)
    return (
      <>
        <b>Meta batida.</b> Tudo daqui é bônus.
      </>
    )
  // Percentual vem antes do zero: "a primeira" não faz sentido para uma taxa.
  if (u === 'percentual')
    return (
      <>
        Mais <b>{fmt(resto, u)}</b> para a meta.
      </>
    )
  if (ind.realizado === 0)
    return (
      <>
        Próximo passo: <b>a primeira</b>.
      </>
    )
  return (
    <>
      Próximo passo: <b>mais {u === 'moeda' ? brl(resto) : Math.ceil(resto)}</b>.
    </>
  )
}

// ---------- destaque ----------

interface Destaque {
  nome: string
  titulo: string
  detalhe: string
}

const bateuMeta = (i: Indicador) => i.realizado !== null && i.realizado >= i.meta

const doDia = (p: Pessoa) => p.indicadores.filter((i) => i.periodo === 'dia')

// Média só dos indicadores diários; null se a pessoa não tem nenhum com dado.
function percentualDoDia(p: Pessoa): number | null {
  const valores = doDia(p).flatMap((i) =>
    i.realizado !== null && i.meta > 0 ? [Math.min(100, (i.realizado / i.meta) * 100)] : []
  )
  if (valores.length === 0) return null
  return Math.round(valores.reduce((a, b) => a + b, 0) / valores.length)
}

// Só o que é do dia elege destaque (preferindo meta diária batida): meta de
// semana ou de mês vem acumulada e elegeria alguém logo de manhã.
function destaqueDe(pessoas: Pessoa[]): Destaque | null {
  const pontuando = pessoas.flatMap((p) => {
    const pct = percentualDoDia(p)
    return pct !== null && pct > 0 ? [{ p, pct, batido: doDia(p).find(bateuMeta) }] : []
  })
  if (pontuando.length === 0) return null
  const comMeta = pontuando.filter((c) => c.batido)
  const { p, pct, batido } = [...(comMeta.length > 0 ? comMeta : pontuando)].sort((a, b) => b.pct - a.pct)[0]
  if (!batido || batido.realizado === null) {
    return { nome: p.nome, titulo: `${pct}% da meta do dia`, detalhe: 'Maior percentual da equipe hoje' }
  }
  const u = unidadeDe(batido)
  return {
    nome: p.nome,
    titulo: `Meta batida em ${batido.rotulo}`,
    detalhe: `${fmt(batido.realizado, u)} de ${fmt(batido.meta, u)} hoje`,
  }
}

// As frases de horário se sobrepõem à da faixa e só valem para quem tem meta
// diária: "última hora" não faz sentido para um indicador de semana ou de mês.
function frasePessoa(p: Pessoa, hora: number, volta: number): string | null {
  const geral = p.percentual_geral
  if (geral === null) return null
  const hoje = percentualDoDia(p)
  if (hora >= 17 && hoje !== null && hoje < 100) return 'Última hora. Ainda dá.'
  if (hora < 10 && hoje === 0) return 'Dia novo, placar zerado.'
  const lista = FRASES[nivelDe(geral)]
  return lista[volta % lista.length]
}

function rotuloSetor(p: Pessoa): string {
  const cs = p.indicadores.some((i) => i.chave === 'atendimentos_cs' || i.chave === 'pesquisas_cs')
  const comercial = p.indicadores.some((i) =>
    ['orcamentos', 'pedidos', 'conversao', 'oportunidades'].includes(i.chave)
  )
  if (cs && comercial) return 'CS + COMERCIAL'
  return p.setor.toUpperCase()
}

// ---------- animações ----------

// Número contando de 0 até o alvo sempre que a cena entra.
function Contar({ alvo, unidade, ativa }: { alvo: number; unidade: Unidade; ativa: boolean }) {
  const [txt, setTxt] = useState('0')
  useEffect(() => {
    if (!ativa) return
    let raf = 0
    const t0 = performance.now()
    const dur = 900
    const passo = (t: number) => {
      const k = Math.min((t - t0) / dur, 1)
      const v = alvo * (1 - Math.pow(1 - k, 3))
      if (unidade === 'moeda') setTxt(brl(v))
      else if (unidade === 'percentual')
        setTxt(`${v.toLocaleString('pt-BR', { maximumFractionDigits: k < 1 ? 0 : 1 })}%`)
      else setTxt(Math.round(v).toLocaleString('pt-BR'))
      if (k < 1) raf = requestAnimationFrame(passo)
    }
    raf = requestAnimationFrame(passo)
    return () => cancelAnimationFrame(raf)
  }, [alvo, unidade, ativa])
  return <>{txt}</>
}

// Barras começam vazias e enchem 90 ms depois de a cena entrar.
function useEntrou(ativa: boolean): boolean {
  const [entrou, setEntrou] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setEntrou(ativa), ativa ? 90 : 700)
    return () => clearTimeout(id)
  }, [ativa])
  return entrou
}

interface Peca {
  left: number
  cor: string
  dur: number
  atraso: number
}

function Confete({ ligado }: { ligado: boolean }) {
  const [pecas, setPecas] = useState<Peca[]>([])
  useEffect(() => {
    if (!ligado) return
    const cores = ['#F05A28', '#22C55E', '#F5F7FA', '#FACC15']
    let limpar: ReturnType<typeof setTimeout> | undefined
    const inicio = setTimeout(() => {
      setPecas(
        Array.from({ length: 70 }, (_, i) => ({
          left: Math.random() * 100,
          cor: cores[i % 4],
          dur: 2.2 + Math.random() * 1.6,
          atraso: Math.random() * 0.5,
        }))
      )
      limpar = setTimeout(() => setPecas([]), 4200)
    }, 500)
    return () => {
      clearTimeout(inicio)
      if (limpar) clearTimeout(limpar)
    }
  }, [ligado])
  return (
    <>
      {pecas.map((p, i) => (
        <div
          key={i}
          className="tt-conf"
          style={{ left: `${p.left}%`, background: p.cor, animationDuration: `${p.dur}s`, animationDelay: `${p.atraso}s` }}
        />
      ))}
    </>
  )
}

// ---------- peças de tela ----------

const MARCOS = [25, 50, 75]

function CardIndicador({ ind, ativa, entrou }: { ind: Indicador; ativa: boolean; entrou: boolean }) {
  const u = unidadeDe(ind)
  const cor =
    ind.realizado === null ? COR_DIM : corDe(percentualDaCor(ind.realizado, ind.meta, ind.esperado_agora))
  const pct = ind.realizado !== null && ind.meta > 0 ? (ind.realizado / ind.meta) * 100 : 0
  const ritmo = ind.esperado_agora !== null && ind.meta > 0 ? (ind.esperado_agora / ind.meta) * 100 : null
  const bateu = ind.realizado !== null && ind.realizado >= ind.meta
  return (
    <div className="tt-card">
      <div className="tt-linha1">
        <div className="tt-rot">{ind.rotulo}</div>
        {bateu && <div className="tt-selo">META BATIDA</div>}
        <div className="tt-numeros">
          <div className="tt-valor">
            {ind.realizado === null ? '—' : <Contar alvo={ind.realizado} unidade={u} ativa={ativa} />}
          </div>
          <div className="tt-meta">
            meta {fmt(ind.meta, u)} {PERIODO_DA_META[ind.periodo]}
          </div>
        </div>
      </div>
      <div className="tt-barra">
        <div
          className="tt-fill"
          style={{ width: entrou ? `${Math.min(100, Math.max(0, pct))}%` : 0, background: `linear-gradient(90deg,${cor},${cor}BB)` }}
        />
        {MARCOS.map((m, k) => (
          <i
            key={m}
            className={`tt-pip${entrou && pct >= m ? ' ok' : ''}`}
            style={{ left: `${m}%`, animationDelay: `${400 + k * 220}ms` }}
          />
        ))}
        {/* abaixo de 5% a marca cola na ponta e não informa nada */}
        {ritmo !== null && ritmo >= 5 && ritmo < 100 && (
          <i className="tt-tick" style={{ left: `${ritmo}%` }}>
            <b>ritmo</b>
          </i>
        )}
      </div>
      <div className="tt-passo">
        <ProximoPasso ind={ind} />
      </div>
    </div>
  )
}

function CenaPessoa({
  pessoa,
  ativa,
  volta,
  hora,
  urgentes,
  topo,
}: {
  pessoa: Pessoa
  ativa: boolean
  volta: number
  hora: number
  urgentes: number
  topo: number
}) {
  const entrou = useEntrou(ativa)
  const geral = pessoa.percentual_geral
  const forca = forcaDe(pessoa.nome)
  const frase = frasePessoa(pessoa, hora, volta)
  const alerta = urgentes > 0 && semAcento(pessoa.nome).startsWith('alexsandro')
  return (
    <div className={`tt-cena${ativa ? ' on' : ''}`} style={{ top: topo }}>
      <div style={{ position: 'relative' }}>
        <div className="tt-nome">{pessoa.nome}</div>
        <div className="tt-papel">{rotuloSetor(pessoa)}</div>
        {forca && <div className="tt-forca">★ {forca}</div>}
        {alerta && (
          <div className="tt-alerta">
            <div className="tt-alerta-n">{urgentes}</div>
            <div className="tt-alerta-l">
              ⚠ {urgentes === 1 ? 'cotação urgente não efetuada' : 'cotações urgentes não efetuadas'}
            </div>
          </div>
        )}
        <div className="tt-geral">
          <div className="tt-geral-n" style={{ color: corDe(geral) }}>
            {geral === null ? '—' : <Contar alvo={geral} unidade="percentual" ativa={ativa} />}
          </div>
          <div className="tt-geral-l">da meta</div>
        </div>
      </div>
      <div className={`tt-cards${pessoa.indicadores.length >= 4 ? ' duas' : ''}`}>
        {pessoa.indicadores.map((ind) => (
          <CardIndicador key={`${ind.chave}-${ind.periodo}`} ind={ind} ativa={ativa} entrou={entrou} />
        ))}
      </div>
      {frase && <div className="tt-frase">{frase}</div>}
    </div>
  )
}

// Termômetro vertical do faturamento da semana (porte de cenaEquipe() no protótipo):
// termômetro à esquerda, bloco de texto à direita.
function CenaEquipe({ placar, ativa, topo }: { placar: Placar; ativa: boolean; topo: number }) {
  const entrou = useEntrou(ativa)
  const { faturamento: f, percentual_mes } = placar.equipe
  const pct = f && f.meta > 0 ? (f.realizado / f.meta) * 100 : 0
  const bateu = f ? pct >= 100 : percentual_mes >= 100
  const cor = f ? corDe(percentualDaCor(f.realizado, f.meta, f.esperado_agora)) : '#8A94A1'
  const altura = Math.min(100, Math.max(0, pct)) / 100
  const ritmo = f && f.esperado_agora !== null && f.meta > 0 ? (f.esperado_agora / f.meta) * 100 : null
  return (
    <div className={`tt-cena${ativa ? ' on' : ''}`} style={{ top: topo }}>
      {f ? (
        <div className="tt-eqwrap">
          <div className="tt-tm">
            <div className="tt-tubo">
              {MARCOS.map((m) => (
                <i key={m} className="tt-risco" style={{ bottom: `${m}%` }}>
                  <b>{brl((f.meta * m) / 100)}</b>
                </i>
              ))}
              <div
                className="tt-merc"
                style={{
                  height: entrou ? `calc((100% - 22px) * ${altura})` : 0,
                  background: `linear-gradient(180deg,${cor},${cor}AA)`,
                }}
              />
              {/* mesma regra dos cards: abaixo de 5% a marca não informa nada */}
              {ritmo !== null && ritmo >= 5 && ritmo < 100 && (
                <i className="tt-alvo" style={{ bottom: `${ritmo}%` }}>
                  <b>ritmo</b>
                </i>
              )}
            </div>
            <div className="tt-bulbo">
              <i style={{ background: cor, boxShadow: `0 0 50px ${cor}` }} />
            </div>
          </div>
          <div className="tt-eqinfo">
            <div className="tt-eqcap">Faturamento da semana</div>
            <div className="tt-eqval" style={{ color: cor }}>
              <Contar alvo={f.realizado} unidade="moeda" ativa={ativa} />
            </div>
            <div className="tt-eqmeta">de {brl(f.meta)}</div>
            <div className="tt-eqper">{f.periodo_label}</div>
            <div className="tt-eqpc" style={{ color: cor }}>
              {Math.round(pct)}%
            </div>
          </div>
        </div>
      ) : (
        <div className="tt-eq-tit">Equipe</div>
      )}
      <div className="tt-frase">{bateu ? 'A equipe bateu. Isso é time.' : 'Juntos a gente chega.'}</div>
    </div>
  )
}

// Fechamento da semana/mês: uma linha por pessoa, uma barra por indicador, com o
// acumulado contra a meta derivada. Mesma escala de cores (sem vermelho).
function CenaFechamento({
  titulo,
  subtitulo,
  pessoas,
  periodo,
  ativa,
  topo,
}: {
  titulo: string
  subtitulo: string
  pessoas: Pessoa[]
  periodo: 'semana' | 'mes'
  ativa: boolean
  topo: number
}) {
  const entrou = useEntrou(ativa)
  const linhas = pessoas.flatMap((p) => {
    const itens = p.fechamento?.[periodo] ?? []
    return itens.length > 0 ? [{ p, itens }] : []
  })
  return (
    <div className={`tt-cena${ativa ? ' on' : ''}`} style={{ top: topo }}>
      <div className="tt-fech">
        <div className="tt-eq-tit">{titulo}</div>
        <div className="tt-fech-sub">{subtitulo}</div>
        <div className="tt-fech-linhas">
          {linhas.map(({ p, itens }) => (
            <div key={p.id} className="tt-fech-linha">
              <div className="tt-fech-nome">{p.nome}</div>
              <div className="tt-fech-itens">
                {itens.map((it) => {
                  const u = unidadeDe(it)
                  const pct = it.meta > 0 ? Math.min(100, (it.realizado / it.meta) * 100) : 0
                  const cor = corDe(pct)
                  return (
                    <div key={it.chave} className="tt-fech-item">
                      <div className="tt-fech-rot">{it.rotulo}</div>
                      <div className="tt-fech-num" style={{ color: cor }}>
                        {fmt(it.realizado, u)} <span>/ {fmt(it.meta, u)}</span>
                      </div>
                      <div className="tt-fech-barra">
                        <div
                          className="tt-fech-fill"
                          style={{ width: entrou ? `${pct}%` : 0, background: `linear-gradient(90deg,${cor},${cor}BB)` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function CenaDestaque({ destaque, ativa, topo }: { destaque: Destaque; ativa: boolean; topo: number }) {
  return (
    <div className={`tt-cena${ativa ? ' on' : ''}`} style={{ top: topo }}>
      <div className="tt-dest">
        <div className="tt-trofeu">🏆</div>
        <div className="tt-dest-k">Destaque</div>
        <div className="tt-dest-q">{destaque.nome}</div>
        <div className="tt-dest-o">{destaque.titulo}</div>
        <div className="tt-dest-p">{destaque.detalhe}</div>
      </div>
    </div>
  )
}

function relogioEmSaoPaulo(agora: Date): { hora: string; data: string } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: FUSO,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
      .formatToParts(agora)
      .map((p) => [p.type, p.value])
  )
  return {
    hora: `${partes.hour}:${partes.minute}`,
    data: `${String(partes.weekday).split('-')[0]}, ${partes.day} de ${partes.month}`.toUpperCase(),
  }
}

export default function TvPage() {
  const [placar, setPlacar] = useState<Placar | null>(null)
  const [reconectando, setReconectando] = useState(false)
  // n só cresce (serve de key para reiniciar animações); volta conta os ciclos.
  const [{ cena, volta, n }, setRotacao] = useState({ cena: 0, volta: 0, n: 0 })
  const totalCenas = useRef(1)
  const [escala, setEscala] = useState(1)
  const [logoOk, setLogoOk] = useState(true)
  const [relogio, setRelogio] = useState(() => relogioEmSaoPaulo(new Date()))
  const ultimoSucesso = useRef(Date.now())

  // Palco 1920x1080 escalado para caber na janela.
  useEffect(() => {
    const ajustar = () => setEscala(Math.min(window.innerWidth / 1920, window.innerHeight / 1080))
    ajustar()
    window.addEventListener('resize', ajustar)
    return () => window.removeEventListener('resize', ajustar)
  }, [])

  // Relógio.
  useEffect(() => {
    const id = setInterval(() => setRelogio(relogioEmSaoPaulo(new Date())), 20_000)
    return () => clearInterval(id)
  }, [])

  // Busca periódica + watchdog.
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token') ?? ''
    let ativo = true
    ultimoSucesso.current = Date.now()

    async function buscar() {
      const controle = new AbortController()
      const timer = setTimeout(() => controle.abort(), TIMEOUT_FETCH_MS)
      try {
        const res = await fetch(`/api/tv/placar?token=${encodeURIComponent(token)}`, {
          cache: 'no-store',
          signal: controle.signal,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = (await res.json()) as Placar
        if (!ativo) return
        ultimoSucesso.current = Date.now()
        setPlacar(json)
        setReconectando(false)
      } catch {
        // Mantém o último dado bom; só sinaliza.
        if (ativo) setReconectando(true)
      } finally {
        clearTimeout(timer)
      }
    }

    buscar()
    const idBusca = setInterval(buscar, INTERVALO_FETCH_MS)
    const idWatchdog = setInterval(() => {
      if (Date.now() - ultimoSucesso.current > WATCHDOG_MS) window.location.reload()
    }, 10_000)
    return () => {
      ativo = false
      clearInterval(idBusca)
      clearInterval(idWatchdog)
    }
  }, [])

  const pessoas = placar?.pessoas ?? []
  const destaque = destaqueDe(pessoas)
  // Ordem do ciclo: Equipe, fechamento da semana, fechamento do mês (por último
  // se coincidirem), uma cena por pessoa, Destaque.
  const temFech = (p: 'semana' | 'mes') => pessoas.some((x) => (x.fechamento?.[p].length ?? 0) > 0)
  const cenas: CenaTv[] = [
    { tipo: 'equipe' },
    ...(placar?.fechamento?.semana && temFech('semana') ? [{ tipo: 'fech', periodo: 'semana' } as CenaTv] : []),
    ...(placar?.fechamento?.mes && temFech('mes') ? [{ tipo: 'fech', periodo: 'mes' } as CenaTv] : []),
    ...pessoas.map((p): CenaTv => ({ tipo: 'pessoa', pessoa: p })),
    ...(destaque ? [{ tipo: 'destaque' } as CenaTv] : []),
  ]
  const total = cenas.length
  const indice = cena < total ? cena : 0
  const urgentes = placar?.alertas?.cotacoes_urgentes ?? 0
  const topoCena = urgentes > 0 ? 170 : 112
  const carregado = placar !== null

  useEffect(() => {
    totalCenas.current = total
  }, [total])

  // Rotação de cenas: só começa a contar quando há o que mostrar.
  useEffect(() => {
    if (!carregado) return
    const id = setInterval(() => {
      setRotacao((r) => {
        const proxima = r.cena + 1
        const reiniciou = proxima >= totalCenas.current
        return { cena: reiniciou ? 0 : proxima, volta: r.volta + (reiniciou ? 1 : 0), n: r.n + 1 }
      })
    }, CENA_MS)
    return () => clearInterval(id)
  }, [carregado])

  const cenaAtual = cenas[indice]
  const pessoaAtual = cenaAtual?.tipo === 'pessoa' ? cenaAtual.pessoa : undefined
  const bateuAtual = pessoaAtual ? pessoaAtual.indicadores.some(bateuMeta) : false

  return (
    <div className="tt-root">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="tt-stage" style={{ transform: `translate(-50%, -50%) scale(${escala})` }}>
        {!placar ? (
          <div className="tt-carregando">TALENTTRACK</div>
        ) : (
          <>
            <div className="tt-topo">
              <div className="tt-logo">
                {logoOk && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="tt-marca" src="/rhocal-logo.png" alt="RHOCAL" onError={() => setLogoOk(false)} />
                )}
                <div>
                  <div className="tt-marca-txt">RHOCAL</div>
                  <div className="tt-marca-sub">TALENTTRACK</div>
                </div>
              </div>
              <div className="tt-relogio">
                <div className="tt-hora">{relogio.hora}</div>
                <div className="tt-data">{relogio.data}</div>
              </div>
            </div>

            {urgentes > 0 && (
              <div className="tt-urgente">
                <div className="tt-urgente-ponto" />
                <span>{textoUrgentes(urgentes)}</span>
              </div>
            )}

            <div className={urgentes > 0 ? 'tt-apertada' : undefined}>
              {cenas.map((c, k) => {
                const ativa = indice === k
                if (c.tipo === 'equipe') return <CenaEquipe key="equipe" placar={placar} ativa={ativa} topo={topoCena} />
                if (c.tipo === 'fech') {
                  const semana = c.periodo === 'semana'
                  const [ano, mesNum] = placar.data.split('-').map(Number)
                  const nomeMes = new Date(Date.UTC(ano, mesNum - 1, 1)).toLocaleDateString('pt-BR', {
                    month: 'long',
                    timeZone: 'UTC',
                  })
                  return (
                    <CenaFechamento
                      key={`fech-${c.periodo}`}
                      titulo={semana ? 'Fechamento da semana' : 'Fechamento do mês'}
                      subtitulo={
                        semana
                          ? `${placar.fechamento?.semana_label ?? ''} · meta diária × 5`
                          : `${nomeMes} · meta diária × ${placar.fechamento?.dias_uteis_mes ?? ''} dias úteis`
                      }
                      pessoas={pessoas}
                      periodo={c.periodo}
                      ativa={ativa}
                      topo={topoCena}
                    />
                  )
                }
                if (c.tipo === 'pessoa')
                  return (
                    <CenaPessoa
                      key={c.pessoa.id}
                      pessoa={c.pessoa}
                      ativa={ativa}
                      volta={volta}
                      hora={Number(relogio.hora.slice(0, 2))}
                      urgentes={urgentes}
                      topo={topoCena}
                    />
                  )
                return destaque ? <CenaDestaque key="destaque" destaque={destaque} ativa={ativa} topo={topoCena} /> : null
              })}
            </div>

            <Confete key={n} ligado={bateuAtual} />

            <div className="tt-pontos">
              {Array.from({ length: total }, (_, i) => (
                <s key={i} className={i === indice ? 'on' : ''} />
              ))}
            </div>
            <div className="tt-prog">
              <i key={n} style={{ animation: `tt-prog ${CENA_MS}ms linear forwards` }} />
            </div>
          </>
        )}

        {reconectando && <div className="tt-reconectando" title="Reconectando" />}
      </div>
    </div>
  )
}

const CSS = `
.tt-root{position:fixed;inset:0;z-index:99999;background:#000;overflow:hidden;cursor:none;
  font-family:"Segoe UI",system-ui,-apple-system,sans-serif;color:#F5F7FA}
.tt-root *{box-sizing:border-box}
.tt-stage{position:absolute;left:50%;top:50%;width:1920px;height:1080px;overflow:hidden;
  transform-origin:center center;
  background:radial-gradient(1200px 800px at 70% 15%,#121A24 0%,#07090C 60%)}
.tt-stage::before{content:"";position:absolute;inset:-30%;
  background:conic-gradient(from 0deg,transparent 0deg,rgba(240,90,40,.09) 70deg,transparent 140deg);
  animation:tt-girar 26s linear infinite;pointer-events:none}
@keyframes tt-girar{to{transform:rotate(360deg)}}
.tt-carregando{position:absolute;inset:0;display:grid;place-items:center;font-size:140px;
  font-weight:900;letter-spacing:12px}

.tt-topo{position:absolute;top:0;left:0;right:0;height:112px;display:flex;align-items:center;
  gap:28px;padding:0 64px;z-index:5}
.tt-logo{display:flex;align-items:center;gap:16px}
.tt-marca{width:72px;height:72px;border-radius:14px;display:block;box-shadow:0 0 48px rgba(240,90,40,.42)}
.tt-marca-txt{font-size:26px;font-weight:800;letter-spacing:5px}
.tt-marca-sub{font-size:13px;letter-spacing:4px;color:#6B7684;margin-top:3px}
.tt-relogio{margin-left:auto;text-align:right}
.tt-hora{font-size:40px;font-weight:800;font-variant-numeric:tabular-nums}
.tt-data{font-size:15px;letter-spacing:3px;color:#6B7684;text-transform:uppercase}

.tt-urgente{position:absolute;top:112px;left:0;right:0;height:58px;z-index:6;
  background:linear-gradient(90deg,rgba(240,90,40,.20),rgba(240,90,40,.06));
  border-top:1px solid rgba(240,90,40,.45);border-bottom:1px solid rgba(240,90,40,.45);
  display:flex;align-items:center;gap:18px;padding:0 64px;animation:tt-pulsa 2.4s ease-in-out infinite}
@keyframes tt-pulsa{0%,100%{opacity:.75}50%{opacity:1}}
.tt-urgente-ponto{width:12px;height:12px;border-radius:50%;background:#F05A28;box-shadow:0 0 18px #F05A28}
.tt-urgente span{font-size:21px;font-weight:800;letter-spacing:3px;color:#F05A28}

.tt-cena{position:absolute;left:64px;right:64px;bottom:96px;top:112px;opacity:0;pointer-events:none;
  transform:translateY(26px) scale(.995);
  transition:opacity .55s ease,transform .55s cubic-bezier(.2,.7,.3,1)}
.tt-cena.on{opacity:1;transform:none}

.tt-nome{font-size:84px;font-weight:900;letter-spacing:-2.5px;line-height:1;white-space:nowrap}
.tt-papel{font-size:16px;letter-spacing:6px;color:#6B7684;text-transform:uppercase;margin-top:10px}
.tt-forca{display:inline-flex;align-items:center;gap:10px;margin-top:16px;background:rgba(34,197,94,.14);
  border:1px solid rgba(34,197,94,.4);border-radius:999px;padding:8px 20px;font-size:19px;font-weight:700;color:#86EFAC}
.tt-alerta{position:absolute;top:0;left:930px;width:480px;display:flex;align-items:center;gap:24px;
  padding:18px 28px;border-radius:18px;background:#F05A28;color:#160803;box-shadow:0 0 56px rgba(240,90,40,.55)}
.tt-alerta-n{font-size:104px;font-weight:900;line-height:.9;font-variant-numeric:tabular-nums}
.tt-alerta-l{font-size:26px;font-weight:900;letter-spacing:2px;line-height:1.25;text-transform:uppercase}
.tt-geral{position:absolute;top:0;right:0;text-align:right}
.tt-geral-n{font-size:142px;font-weight:900;line-height:.86;letter-spacing:-6px;font-variant-numeric:tabular-nums}
.tt-geral-l{font-size:14px;letter-spacing:5px;color:#6B7684;text-transform:uppercase}

.tt-cards{margin-top:28px;display:flex;flex-direction:column;gap:16px}
.tt-cards.duas{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.tt-card{background:linear-gradient(180deg,rgba(255,255,255,.045),rgba(255,255,255,.015));
  border:1px solid rgba(255,255,255,.07);border-radius:18px;padding:18px 30px 20px;position:relative}
.tt-linha1{display:flex;align-items:center;gap:20px}
.tt-rot{font-size:23px;font-weight:700;letter-spacing:2px;color:#AEB7C2;text-transform:uppercase}
.tt-numeros{margin-left:auto;text-align:right;white-space:nowrap}
.tt-valor{font-size:54px;font-weight:900;line-height:1;color:#F5F7FA;font-variant-numeric:tabular-nums;
  letter-spacing:-1px}
.tt-meta{font-size:22px;font-weight:600;line-height:1.2;color:#9AA4B0;font-variant-numeric:tabular-nums}

.tt-barra{margin-top:16px;height:24px;border-radius:12px;background:rgba(255,255,255,.07);position:relative}
.tt-fill{height:100%;border-radius:12px;width:0;transition:width 1.2s cubic-bezier(.2,.8,.2,1);
  position:relative;overflow:hidden}
.tt-fill::after{content:"";position:absolute;inset:0;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.5),transparent);
  transform:translateX(-100%);animation:tt-brilho 2.6s ease-in-out infinite}
@keyframes tt-brilho{0%{transform:translateX(-100%)}60%,100%{transform:translateX(240%)}}
.tt-pip{position:absolute;top:50%;width:14px;height:14px;margin-top:-7px;margin-left:-7px;border-radius:50%;
  background:#0B1016;border:2px solid rgba(255,255,255,.22)}
.tt-pip.ok{background:#22C55E;border:2px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.25),0 2px 8px rgba(0,0,0,.6);
  animation:tt-pop .5s cubic-bezier(.3,1.6,.5,1) both}
@keyframes tt-pop{from{transform:scale(.3)}to{transform:scale(1.25)}}
.tt-tick{position:absolute;top:-10px;bottom:-10px;width:3px;background:#fff;opacity:.8;border-radius:2px}
.tt-tick b{position:absolute;top:-22px;left:50%;transform:translateX(-50%);font-size:12px;
  letter-spacing:2px;color:#9AA4B0;font-weight:700;white-space:nowrap}
.tt-passo{margin-top:14px;font-size:20px;font-weight:600;color:#9AA4B0}
.tt-passo b{color:#F5F7FA}

.tt-selo{background:#22C55E;color:#04230F;font-size:15px;font-weight:900;letter-spacing:3px;
  padding:7px 16px;border-radius:9px;white-space:nowrap}
.tt-cena.on .tt-selo{animation:tt-bate .9s ease-out}
@keyframes tt-bate{0%{transform:scale(.4);opacity:0}60%{transform:scale(1.14)}100%{transform:scale(1);opacity:1}}

/* com a faixa de urgente a cena perde 58px: cards mais justos */
.tt-apertada .tt-cards{margin-top:24px;gap:14px}
.tt-apertada .tt-card{padding:14px 30px 16px}
.tt-apertada .tt-barra{margin-top:12px}
.tt-apertada .tt-passo{margin-top:10px}

/* abaixo da cena, rente ao rodapé, para não encostar no terceiro card */
.tt-frase{position:absolute;left:64px;right:64px;bottom:-48px;font-size:38px;font-weight:700;
  opacity:.94;letter-spacing:-.5px}
.tt-frase::before{content:"";display:inline-block;width:46px;height:5px;border-radius:3px;
  background:#F05A28;vertical-align:middle;margin-right:22px;margin-bottom:6px}

.tt-eq-tit{font-size:21px;letter-spacing:8px;color:#6B7684;text-transform:uppercase;text-align:center}
.tt-eqwrap{display:flex;align-items:center;justify-content:center;gap:150px;height:100%;padding-bottom:60px}
.tt-tm{display:flex;flex-direction:column;align-items:center}
.tt-tubo{width:148px;height:620px;border-radius:74px;position:relative;background:rgba(255,255,255,.06);
  border:4px solid rgba(255,255,255,.18);box-shadow:inset 0 0 44px rgba(0,0,0,.6)}
.tt-merc{position:absolute;left:11px;right:11px;bottom:11px;height:0;border-radius:63px;
  transition:height 1.6s cubic-bezier(.2,.8,.2,1)}
.tt-merc::after{content:"";position:absolute;inset:0;border-radius:63px;
  background:linear-gradient(180deg,rgba(255,255,255,.35),transparent 40%)}
.tt-bulbo{width:208px;height:208px;border-radius:50%;margin-top:-44px;position:relative;
  border:4px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);
  display:grid;place-items:center;box-shadow:inset 0 0 44px rgba(0,0,0,.6)}
.tt-bulbo i{width:166px;height:166px;border-radius:50%;display:block;animation:tt-bater 2.2s ease-in-out infinite}
@keyframes tt-bater{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}
.tt-risco{position:absolute;left:-22px;width:22px;height:3px;background:rgba(255,255,255,.3)}
.tt-risco b{position:absolute;right:30px;top:-14px;font-size:19px;color:#8A94A1;font-weight:700;white-space:nowrap}
.tt-alvo{position:absolute;left:-14px;right:-14px;height:5px;background:#F05A28;border-radius:3px;
  box-shadow:0 0 20px #F05A28}
.tt-alvo b{position:absolute;left:calc(100% + 20px);top:-15px;font-size:20px;
  font-weight:900;color:#F05A28;white-space:nowrap}
.tt-eqinfo{max-width:760px}
.tt-eqcap{font-size:24px;letter-spacing:9px;color:#6B7684;text-transform:uppercase}
.tt-eqval{font-size:168px;font-weight:900;line-height:.9;letter-spacing:-7px;margin-top:14px;
  font-variant-numeric:tabular-nums}
.tt-eqmeta{font-size:38px;color:#AEB7C2;margin-top:18px;font-weight:600}
.tt-eqper{font-size:24px;color:#6B7684;margin-top:10px;letter-spacing:3px}
.tt-eqpc{font-size:64px;font-weight:900;margin-top:28px}

.tt-fech{height:100%;display:flex;flex-direction:column;padding-bottom:24px}
.tt-fech-sub{font-size:24px;color:#9AA4B0;text-align:center;margin-top:10px;letter-spacing:2px}
.tt-fech-linhas{flex:1;min-height:0;display:flex;flex-direction:column;gap:14px;margin-top:24px}
.tt-fech-linha{flex:1;min-height:0;display:flex;align-items:center;gap:32px;padding:0 36px;
  background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:18px}
.tt-fech-nome{width:320px;flex:none;font-size:32px;font-weight:800;line-height:1.1}
.tt-fech-itens{flex:1;min-width:0;display:flex;gap:28px}
.tt-fech-item{flex:1;min-width:0}
.tt-fech-rot{font-size:18px;color:#9AA4B0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tt-fech-num{font-size:30px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}
.tt-fech-num span{font-size:20px;color:#6B7684;font-weight:600}
.tt-fech-barra{height:14px;border-radius:7px;background:rgba(255,255,255,.07);margin-top:8px;overflow:hidden}
.tt-fech-fill{height:100%;border-radius:7px;width:0;transition:width 1.3s cubic-bezier(.2,.8,.2,1)}

.tt-dest{text-align:center;padding-top:40px}
.tt-trofeu{font-size:90px;animation:tt-flutua 2.6s ease-in-out infinite}
@keyframes tt-flutua{0%,100%{transform:translateY(0)}50%{transform:translateY(-14px)}}
.tt-dest-k{font-size:22px;letter-spacing:10px;color:#F05A28;text-transform:uppercase}
.tt-dest-q{font-size:104px;font-weight:900;letter-spacing:-4px;margin-top:18px}
.tt-dest-o{font-size:46px;font-weight:700;color:#A3E635;margin-top:14px}
.tt-dest-p{font-size:26px;color:#6B7684;margin-top:24px}

.tt-prog{position:absolute;left:0;right:0;bottom:0;height:5px;background:rgba(255,255,255,.06)}
.tt-prog i{display:block;height:100%;background:#F05A28;width:0}
@keyframes tt-prog{from{width:0}to{width:100%}}
.tt-pontos{position:absolute;bottom:26px;left:50%;transform:translateX(-50%);display:flex;gap:10px}
.tt-pontos s{width:9px;height:9px;border-radius:50%;background:rgba(255,255,255,.18);text-decoration:none}
.tt-pontos s.on{background:#F05A28;box-shadow:0 0 14px #F05A28}

.tt-conf{position:absolute;width:11px;height:16px;border-radius:2px;top:-30px;
  animation:tt-cai linear forwards;pointer-events:none;z-index:9}
@keyframes tt-cai{to{transform:translateY(1150px) rotate(760deg);opacity:0}}

.tt-reconectando{position:absolute;top:10px;right:10px;width:16px;height:16px;border-radius:999px;
  background:#F59E0B;opacity:.8;z-index:20}
`
