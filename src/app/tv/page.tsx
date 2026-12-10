'use client'

// Painel da TV (1920x1080, visto a ~5 m, sem ninguém operando).
//
// - Lê ?token= da URL e consulta /api/tv/placar a cada 45 s.
// - Watchdog: 3 min sem um fetch bem-sucedido => location.reload().
// - Cenas de 25 s em loop: Equipe -> pessoa 1 -> pessoa 2 -> ... -> Equipe.
//   Sempre UMA pessoa por cena.
// - Erro de rede nunca limpa a tela: mantém o último dado bom e acende um
//   ponto discreto de "reconectando".
// - Sem vermelho em nenhuma situação (painel de incentivo).
//
// O palco é desenhado em 1920x1080 fixos e apenas escalado para caber na
// janela — não há layout responsivo de propósito.

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'

interface Indicador {
  chave: string
  rotulo: string
  periodo: 'dia' | 'mes'
  realizado: number | null
  meta: number
  percentual: number | null
  falta: number | null
  ritmo: string | null
  esperado_agora: number | null
  percentual_ritmo: number | null
}

interface Pessoa {
  id: string
  nome: string
  setor: string
  percentual_geral: number | null
  indicadores: Indicador[]
}

interface Placar {
  gerado_em: string
  data: string
  equipe: {
    percentual_dia: number
    percentual_mes: number
    percentual_dia_ritmo: number | null
  }
  pessoas: Pessoa[]
}

const INTERVALO_FETCH_MS = 45_000
const TIMEOUT_FETCH_MS = 20_000
const WATCHDOG_MS = 3 * 60_000
const CENA_MS = 25_000

const COR_VERDE = '#22C55E'
const COR_AMBAR = '#F59E0B'
const COR_CINZA = '#64748B'
const FUNDO = '#0B0E14'
const TEXTO = '#F5F7FA'

const FONTE_NUMEROS = 'var(--font-barlow-condensed), "Arial Narrow", sans-serif'
const FONTE_TEXTO = 'var(--font-inter), system-ui, sans-serif'

// Nunca vermelho: abaixo de 70 fica cinza.
function corDe(percentual: number | null): string {
  if (percentual === null) return COR_CINZA
  if (percentual >= 100) return COR_VERDE
  if (percentual >= 70) return COR_AMBAR
  return COR_CINZA
}

function formatarNumero(n: number): string {
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
}

function formatarData(iso: string): string {
  const [a, m, d] = iso.split('-').map(Number)
  if (!a || !m || !d) return ''
  const texto = new Date(a, m - 1, d).toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}

// Indicadores em % (conversão, cotações no prazo) levam o sinal.
function sufixoDe(chave: string): string {
  return chave === 'conversao' || chave === 'cotacoes_prazo' ? '%' : ''
}

function Anel({ percentual, cor, tamanho }: { percentual: number | null; cor: string; tamanho: number }) {
  const traco = 16
  const raio = (tamanho - traco) / 2
  const circ = 2 * Math.PI * raio
  const cheio = Math.min(100, Math.max(0, percentual ?? 0))
  return (
    <svg width={tamanho} height={tamanho} viewBox={`0 0 ${tamanho} ${tamanho}`} style={{ flexShrink: 0 }}>
      <circle cx={tamanho / 2} cy={tamanho / 2} r={raio} fill="none" stroke="#1E2633" strokeWidth={traco} />
      <circle
        cx={tamanho / 2}
        cy={tamanho / 2}
        r={raio}
        fill="none"
        stroke={cor}
        strokeWidth={traco}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={circ * (1 - cheio / 100)}
        transform={`rotate(-90 ${tamanho / 2} ${tamanho / 2})`}
        style={{ transition: 'stroke-dashoffset 0.8s ease' }}
      />
      <text
        x="50%"
        y="50%"
        textAnchor="middle"
        dominantBaseline="central"
        fill={TEXTO}
        style={{ fontFamily: FONTE_NUMEROS, fontSize: tamanho * 0.3, fontWeight: 700 }}
      >
        {percentual === null ? '—' : `${percentual}%`}
      </text>
    </svg>
  )
}

function CardIndicador({ ind, compacto }: { ind: Indicador; compacto: boolean }) {
  const cor = corDe(ind.percentual_ritmo ?? ind.percentual)
  const sufixo = sufixoDe(ind.chave)
  const bateu = ind.percentual !== null && ind.percentual >= 100
  return (
    <div
      style={{
        background: '#141A24',
        border: `3px solid ${cor}`,
        borderRadius: 28,
        padding: compacto ? '24px 32px' : '36px 40px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          <div style={{ fontSize: 44, fontWeight: 600, lineHeight: 1.1, fontFamily: FONTE_TEXTO }}>{ind.rotulo}</div>
          {bateu && (
            <div
              style={{
                alignSelf: 'flex-start',
                background: COR_VERDE,
                color: FUNDO,
                fontFamily: FONTE_NUMEROS,
                fontWeight: 800,
                fontSize: 40,
                letterSpacing: 2,
                padding: '4px 22px',
                borderRadius: 999,
              }}
            >
              META BATIDA
            </div>
          )}
        </div>
        <Anel percentual={ind.percentual} cor={cor} tamanho={compacto ? 132 : 180} />
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, whiteSpace: 'nowrap' }}>
        <span style={{ fontFamily: FONTE_NUMEROS, fontWeight: 700, fontSize: compacto ? 112 : 150, lineHeight: 1, color: cor }}>
          {ind.realizado === null ? '—' : `${formatarNumero(ind.realizado)}${sufixo}`}
        </span>
        <span style={{ fontFamily: FONTE_NUMEROS, fontWeight: 500, fontSize: compacto ? 56 : 72, color: '#B6BECA' }}>
          de {formatarNumero(ind.meta)}
          {sufixo}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minHeight: compacto ? 70 : 90 }}>
        {ind.esperado_agora !== null && (
          <div style={{ fontSize: compacto ? 30 : 38, color: '#B6BECA', fontFamily: FONTE_TEXTO }}>
            esperado agora: <strong style={{ color: TEXTO }}>{formatarNumero(ind.esperado_agora)}</strong>
          </div>
        )}
        {ind.ritmo && (
          <div style={{ fontSize: compacto ? 30 : 38, color: '#B6BECA', fontFamily: FONTE_TEXTO }}>{ind.ritmo}</div>
        )}
      </div>
    </div>
  )
}

function CenaEquipe({ placar }: { placar: Placar }) {
  const { percentual_dia_ritmo, percentual_mes } = placar.equipe
  const corDia = corDe(percentual_dia_ritmo)
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 24 }}>
      <div style={{ fontSize: 64, letterSpacing: 10, textTransform: 'uppercase', color: '#B6BECA', fontFamily: FONTE_TEXTO }}>
        Equipe · ritmo do dia
      </div>
      <div style={{ fontFamily: FONTE_NUMEROS, fontWeight: 800, fontSize: 480, lineHeight: 0.95, color: corDia }}>
        {percentual_dia_ritmo === null ? '—' : `${percentual_dia_ritmo}%`}
      </div>
      <div style={{ fontFamily: FONTE_NUMEROS, fontWeight: 600, fontSize: 130, color: corDe(percentual_mes) }}>
        {percentual_mes}% <span style={{ fontSize: 60, fontWeight: 500, color: '#B6BECA', fontFamily: FONTE_TEXTO }}>no mês</span>
      </div>
      <div style={{ fontSize: 52, color: '#B6BECA', fontFamily: FONTE_TEXTO, marginTop: 16 }}>{formatarData(placar.data)}</div>
    </div>
  )
}

function CenaPessoa({ pessoa }: { pessoa: Pessoa }) {
  const n = pessoa.indicadores.length
  const colunas = n <= 1 ? 1 : n === 2 ? 2 : n === 4 ? 2 : 3
  const linhas = Math.ceil(n / colunas)
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '56px 80px 64px', gap: 40 }}>
      <div style={{ fontFamily: FONTE_NUMEROS, fontWeight: 800, fontSize: 150, lineHeight: 1, textAlign: 'center' }}>
        {pessoa.nome}
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: `repeat(${colunas}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${linhas}, minmax(0, 1fr))`,
          gap: 36,
        }}
      >
        {pessoa.indicadores.map((ind) => (
          <CardIndicador key={`${ind.chave}-${ind.periodo}`} ind={ind} compacto={linhas > 1} />
        ))}
      </div>
    </div>
  )
}

export default function TvPage() {
  const [placar, setPlacar] = useState<Placar | null>(null)
  const [reconectando, setReconectando] = useState(false)
  const [cena, setCena] = useState(0)
  const [escala, setEscala] = useState(1)
  const ultimoSucesso = useRef(Date.now())

  // Palco 1920x1080 escalado para caber na janela.
  useEffect(() => {
    const ajustar = () => setEscala(Math.min(window.innerWidth / 1920, window.innerHeight / 1080))
    ajustar()
    window.addEventListener('resize', ajustar)
    return () => window.removeEventListener('resize', ajustar)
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

  // Rotação de cenas.
  useEffect(() => {
    const id = setInterval(() => setCena((c) => c + 1), CENA_MS)
    return () => clearInterval(id)
  }, [])

  const pessoas = placar?.pessoas ?? []
  const total = 1 + pessoas.length
  const indice = cena % total
  const pessoaAtual = indice > 0 ? pessoas[indice - 1] : null

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background: FUNDO,
        color: TEXTO,
        overflow: 'hidden',
        cursor: 'none',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: 1920,
          height: 1080,
          transform: `translate(-50%, -50%) scale(${escala})`,
          transformOrigin: 'center center',
          fontFamily: FONTE_TEXTO,
        }}
      >
        {!placar ? (
          <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONTE_NUMEROS, fontWeight: 700, fontSize: 160, letterSpacing: 6 }}>
            TalentTrack
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={pessoaAtual ? pessoaAtual.id : 'equipe'}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.02 }}
              transition={{ duration: 0.6, ease: 'easeInOut' }}
              style={{ position: 'absolute', inset: 0 }}
            >
              {pessoaAtual ? <CenaPessoa pessoa={pessoaAtual} /> : <CenaEquipe placar={placar} />}
            </motion.div>
          </AnimatePresence>
        )}

        {reconectando && (
          <div
            title="Reconectando"
            style={{ position: 'absolute', top: 28, right: 28, width: 18, height: 18, borderRadius: 999, background: COR_AMBAR, opacity: 0.7 }}
          />
        )}
      </div>
    </div>
  )
}
