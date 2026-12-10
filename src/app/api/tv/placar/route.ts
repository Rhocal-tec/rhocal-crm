// app/api/tv/placar/route.ts
//
// Placar do TalentTrack: contadores de produtividade da equipe contra as metas
// do mês (tt_metas), exibidos numa TV. A TV não tem login, então a rota usa a
// service role e se protege por token na query string (?token=TV_TOKEN).
//
// Decisões não óbvias:
// - Token errado responde 404, não 401, para não revelar que a rota existe.
// - São DUAS funções no banco: fn_tt_placar_dia (contadores) e
//   fn_tt_cotacoes_prazo (única fonte do indicador de Compras). Sem a segunda,
//   o card de quem é de Compras iria zerado para a parede.
// - A lista de pessoas parte do placar (que já exclui gestores) e só entra quem
//   tem meta no mês. Quem aparece só em fn_tt_cotacoes_prazo é ignorado.
// - Indicador sem base de cálculo (nenhum orçamento ou nenhuma cotação no mês)
//   sai com realizado/percentual/falta = null e fica fora das médias: "sem dado"
//   não é a mesma coisa que 0%.
// - Meta num período que o banco não mede (ex.: pesquisas_cs mensal) é omitida
//   e avisada no log, em vez de aparecer zerada.
// - Meta diária não é convertida em meta do mês: equipe.percentual_mes considera
//   só os indicadores cadastrados como mensais.
// - A resposta é pública na prática (fica na parede): só nomes e contadores.
//   O detalhe de um erro vai para o log, nunca para o corpo.

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { contarDiasUteis } from "@/lib/produtividade/dias-uteis";

export const dynamic = "force-dynamic";

const FUSO = "America/Sao_Paulo";
const INICIO_EXPEDIENTE_MIN = 8 * 60;
const FIM_EXPEDIENTE_MIN = 18 * 60;

type Periodo = "dia" | "mes";
type Chave = "orcamentos" | "pedidos" | "conversao" | "pesquisas_cs" | "cotacoes_prazo";

interface LinhaPlacar {
  funcionario_id: string;
  nome: string;
  setor: string;
  orcamentos_dia: number;
  pedidos_dia: number;
  pesquisas_dia: number;
  orcamentos_mes: number;
  pedidos_mes: number;
  convertidos_mes: number;
}

interface LinhaCotacoes {
  funcionario_id: string;
  total: number;
  percentual: number | null;
}

interface Meta {
  funcionario_id: string;
  indicador: Chave;
  periodo: Periodo;
  valor_meta: number;
}

interface Indicador {
  chave: Chave;
  rotulo: string;
  periodo: Periodo;
  realizado: number | null;
  meta: number;
  percentual: number | null;
  falta: number | null;
  ritmo: string | null;
  esperado_agora: number | null;
  percentual_ritmo: number | null;
}

// A ordem das chaves aqui é a ordem dos indicadores no card.
const ROTULOS: Record<Chave, string> = {
  orcamentos: "Orçamentos",
  pedidos: "Pedidos",
  conversao: "Conversão",
  pesquisas_cs: "Pesquisas",
  cotacoes_prazo: "Cotações no prazo",
};
const ORDEM = Object.keys(ROTULOS) as Chave[];

// Data e hora de parede em São Paulo (a Vercel roda em UTC).
function agoraEmSaoPaulo(agora: Date) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: FUSO,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(agora)
      .map((p) => [p.type, p.value])
  );
  return {
    data: `${partes.year}-${partes.month}-${partes.day}`,
    ano: Number(partes.year),
    mes: Number(partes.month),
    minutos: Number(partes.hour) * 60 + Number(partes.minute),
  };
}

// undefined = o banco não mede esse indicador nesse período.
// null = mede, mas não há base de cálculo ainda.
function realizadoDe(
  chave: Chave,
  periodo: Periodo,
  linha: LinhaPlacar,
  cotacoes: LinhaCotacoes | undefined
): number | null | undefined {
  const dia = periodo === "dia";
  switch (chave) {
    case "orcamentos":
      return Number(dia ? linha.orcamentos_dia : linha.orcamentos_mes);
    case "pedidos":
      return Number(dia ? linha.pedidos_dia : linha.pedidos_mes);
    case "pesquisas_cs":
      return dia ? Number(linha.pesquisas_dia) : undefined;
    case "conversao":
      if (dia) return undefined;
      return Number(linha.orcamentos_mes) > 0
        ? umaCasa((Number(linha.convertidos_mes) / Number(linha.orcamentos_mes)) * 100)
        : null;
    case "cotacoes_prazo":
      if (dia) return undefined;
      return cotacoes && Number(cotacoes.total) > 0 && cotacoes.percentual !== null
        ? umaCasa(Number(cotacoes.percentual))
        : null;
    default:
      return undefined;
  }
}

function umaCasa(n: number): number {
  return Math.round(n * 10) / 10;
}

function calcularRitmo(periodo: Periodo, falta: number | null, minutos: number): string | null {
  if (periodo !== "dia" || falta === null || falta <= 0) return null;
  if (minutos < INICIO_EXPEDIENTE_MIN || minutos >= FIM_EXPEDIENTE_MIN) return null;
  const intervalo = Math.max(1, Math.floor((FIM_EXPEDIENTE_MIN - minutos) / falta));
  return `1 a cada ${intervalo} min`;
}

// Quanto da meta do dia já deveria estar cumprido neste horário (expediente linear).
function calcularEsperado(
  periodo: Periodo,
  meta: number,
  realizado: number | null,
  minutos: number,
  diaUtil: boolean
): { esperado_agora: number | null; percentual_ritmo: number | null } {
  if (periodo !== "dia" || !diaUtil) return { esperado_agora: null, percentual_ritmo: null };
  const fracao = Math.min(
    1,
    Math.max(0, (minutos - INICIO_EXPEDIENTE_MIN) / (FIM_EXPEDIENTE_MIN - INICIO_EXPEDIENTE_MIN))
  );
  const esperado = umaCasa(meta * fracao);
  return {
    esperado_agora: esperado,
    percentual_ritmo:
      realizado === null || esperado === 0
        ? null
        : Math.min(100, Math.round((realizado / esperado) * 100)),
  };
}

// Média arredondada ignorando os nulos; null se não sobrar nada.
function media(valores: (number | null)[]): number | null {
  const validos = valores.filter((v): v is number => v !== null);
  if (validos.length === 0) return null;
  return Math.round(validos.reduce((soma, v) => soma + v, 0) / validos.length);
}

export async function GET(req: NextRequest) {
  const token = process.env.TV_TOKEN;
  if (!token || req.nextUrl.searchParams.get("token") !== token) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const empresaId = process.env.TV_EMPRESA_ID;
    if (!empresaId) throw new Error("TV_EMPRESA_ID não configurado");

    // Criado aqui dentro para que variável de ambiente faltando caia no catch.
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      // O Next cacheia o fetch do supabase-js (GET de tt_metas) e a TV ficava
      // com metas antigas: meta nova só aparecia depois de o cache expirar.
      { global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) } }
    );

    const agora = new Date();
    const { data, ano, mes, minutos } = agoraEmSaoPaulo(agora);
    // Dia útil = contagem acumulada até hoje cresce em relação à de ontem.
    const diaHoje = Number(data.slice(8, 10));
    const diaUtil = contarDiasUteis(ano, mes, diaHoje) > contarDiasUteis(ano, mes, diaHoje - 1);

    const [placar, cotacoes, metas] = await Promise.all([
      supabase.rpc("fn_tt_placar_dia", { p_empresa_id: empresaId, p_data: data }),
      supabase.rpc("fn_tt_cotacoes_prazo", { p_empresa_id: empresaId, p_ano: ano, p_mes: mes }),
      supabase
        .from("tt_metas")
        .select("funcionario_id, indicador, periodo, valor_meta")
        .eq("empresa_id", empresaId)
        .eq("ano", ano)
        .eq("mes", mes),
    ]);

    // supabase-js não lança em erro de consulta: sem isso a TV mostraria zeros.
    const erro = placar.error ?? cotacoes.error ?? metas.error;
    if (erro) throw new Error(erro.message);

    const cotacoesPorId = new Map(
      ((cotacoes.data ?? []) as LinhaCotacoes[]).map((c) => [c.funcionario_id, c])
    );
    const listaMetas = (metas.data ?? []) as Meta[];

    const pessoas = ((placar.data ?? []) as LinhaPlacar[]).flatMap((linha) => {
      const indicadores = listaMetas
        .filter((m) => m.funcionario_id === linha.funcionario_id)
        .sort((a, b) => ORDEM.indexOf(a.indicador) - ORDEM.indexOf(b.indicador))
        .flatMap((m): Indicador[] => {
          const meta = Number(m.valor_meta);
          if (!(meta > 0)) return []; // meta zerada = meta retirada
          const realizado = realizadoDe(
            m.indicador,
            m.periodo,
            linha,
            cotacoesPorId.get(linha.funcionario_id)
          );
          if (realizado === undefined) {
            console.warn(`[tv/placar] sem fonte para ${m.indicador} por ${m.periodo}`);
            return [];
          }
          const falta = realizado === null ? null : umaCasa(Math.max(0, meta - realizado));
          return [
            {
              chave: m.indicador,
              rotulo: ROTULOS[m.indicador],
              periodo: m.periodo,
              realizado,
              meta,
              percentual:
                realizado === null ? null : Math.min(100, Math.round((realizado / meta) * 100)),
              falta,
              ritmo: diaUtil ? calcularRitmo(m.periodo, falta, minutos) : null,
              ...calcularEsperado(m.periodo, meta, realizado, minutos, diaUtil),
            },
          ];
        });

      if (indicadores.length === 0) return [];
      return [
        {
          id: linha.funcionario_id,
          nome: linha.nome,
          setor: linha.setor,
          percentual_geral: media(indicadores.map((i) => i.percentual)),
          indicadores,
        },
      ];
    });

    const percentuaisDe = (periodo: Periodo) =>
      pessoas.flatMap((p) =>
        p.indicadores.filter((i) => i.periodo === periodo).map((i) => i.percentual)
      );
    const equipe = {
      percentual_dia: media(percentuaisDe("dia")) ?? 0,
      percentual_mes: media(percentuaisDe("mes")) ?? 0,
      percentual_dia_ritmo: media(
        pessoas.flatMap((p) =>
          p.indicadores.filter((i) => i.periodo === "dia").map((i) => i.percentual_ritmo)
        )
      ),
    };

    return NextResponse.json(
      { gerado_em: agora.toISOString(), data, equipe, pessoas },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tv/placar]", err instanceof Error ? err.message : err);
    return NextResponse.json({ erro: "Não foi possível montar o placar" }, { status: 500 });
  }
}
