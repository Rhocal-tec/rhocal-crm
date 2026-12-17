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
// - As metas dos funcionários são DIÁRIAS (exceto conversao e cotacoes_prazo, que
//   são mensais). Os cards usam a meta diária como está; o fechamento da semana
//   e do mês deriva: semana = diária x 5, mês = diária x dias úteis do mês
//   (contarDiasUteis, nunca dias corridos). equipe.percentual_mes continua
//   considerando só os indicadores cadastrados como mensais.
// - Conversão só aparece com base mínima (CONVERSAO_BASE_MINIMA orçamentos no
//   mês): com poucos orçamentos cada conversão move o percentual vários pontos
//   e o número vira ruído.
// - A resposta é pública na prática (fica na parede): só nomes e contadores.
//   O detalhe de um erro vai para o log, nunca para o corpo.

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { contarDiasUteis } from "@/lib/produtividade/dias-uteis";

export const dynamic = "force-dynamic";

const FUSO = "America/Sao_Paulo";
const INICIO_EXPEDIENTE_MIN = 8 * 60;
const FIM_EXPEDIENTE_MIN = 18 * 60;
const CONVERSAO_BASE_MINIMA = 15;
// Recesso 2026: a empresa fecha em 18/12 e volta em 04/01/2027.
// Vazio = sem override. Só vale para o mês da própria data.
const ULTIMO_DIA_UTIL_DO_MES: string = "2026-12-18";
const BOAS_FESTAS_EM: string = "2026-12-18";
const DIAS_UTEIS_SEMANA = 5;
// Indicadores cuja meta é mensal por natureza: não derivam fechamento.
const METAS_MENSAIS: Chave[] = ["conversao", "cotacoes_prazo"];

type Periodo = "dia" | "semana" | "mes";
type Unidade = "quantidade" | "percentual" | "moeda";
type Chave =
  | "orcamentos"
  | "pedidos"
  | "conversao"
  | "pesquisas_cs"
  | "cotacoes_prazo"
  | "cotacoes_feitas"
  | "oportunidades"
  | "atendimentos_cs"
  | "ligacoes"
  | "outras_tarefas"
  | "faturamento";

interface LinhaPlacar {
  funcionario_id: string;
  nome: string;
  setor: string;
  orcamentos_dia: number;
  pedidos_dia: number;
  pesquisas_dia: number;
  atendimentos_dia: number;
  oportunidades_dia: number;
  ligacoes_dia: number;
  ligacoes_semana: number;
  outras_tarefas_dia: number;
  outras_tarefas_semana: number;
  // Colunas de mês acrescentadas depois: se o banco ainda não as devolve, o
  // indicador volta a ser "não medido" (undefined) em vez de virar 0.
  pesquisas_mes?: number;
  atendimentos_mes?: number;
  ligacoes_mes?: number;
  outras_tarefas_mes?: number;
  orcamentos_semana: number;
  pedidos_semana: number;
  pesquisas_semana: number;
  atendimentos_semana: number;
  oportunidades_semana: number;
  oportunidades_mes: number;
  orcamentos_mes: number;
  pedidos_mes: number;
  convertidos_mes: number;
}

interface LinhaCotacoes {
  funcionario_id: string;
  total: number;
  percentual: number | null;
}

interface LinhaCotacoesFeitas {
  funcionario_id: string;
  dia: number;
  semana?: number;
  mes: number;
}

interface ItemFechamento {
  chave: Chave;
  rotulo: string;
  unidade: Unidade | null;
  realizado: number;
  meta: number;
}

interface Meta {
  funcionario_id: string | null; // null = meta da equipe
  indicador: Chave;
  periodo: Periodo;
  valor_meta: number;
  valor_base: number | null;
  unidade: Unidade | null;
}

interface Indicador {
  chave: Chave;
  rotulo: string;
  periodo: Periodo;
  unidade: Unidade | null;
  realizado: number | null;
  meta: number;
  base: number | null;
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
  cotacoes_feitas: "Cotações feitas",
  oportunidades: "Oportunidades",
  atendimentos_cs: "Contatos",
  ligacoes: "Ligações",
  outras_tarefas: "Outras tarefas",
  faturamento: "Faturamento",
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

// Coluna ausente (banco desatualizado) = undefined = "não medido".
function numOuUndefined(v: number | null | undefined): number | undefined {
  return v === undefined || v === null ? undefined : Number(v);
}

// undefined = o banco não mede esse indicador nesse período.
// null = mede, mas não há base de cálculo ainda.
function realizadoDe(
  chave: Chave,
  periodo: Periodo,
  linha: LinhaPlacar,
  cotacoes: LinhaCotacoes | undefined,
  feitas: LinhaCotacoesFeitas | undefined
): number | null | undefined {
  const dia = periodo === "dia";
  const semana = periodo === "semana";
  const mes = periodo === "mes";
  switch (chave) {
    case "orcamentos":
      return Number(dia ? linha.orcamentos_dia : semana ? linha.orcamentos_semana : linha.orcamentos_mes);
    case "pedidos":
      return Number(dia ? linha.pedidos_dia : semana ? linha.pedidos_semana : linha.pedidos_mes);
    case "pesquisas_cs":
      return dia
        ? Number(linha.pesquisas_dia)
        : semana
          ? Number(linha.pesquisas_semana)
          : numOuUndefined(linha.pesquisas_mes);
    case "oportunidades":
      return Number(
        dia ? linha.oportunidades_dia : semana ? linha.oportunidades_semana : linha.oportunidades_mes
      );
    case "atendimentos_cs":
      return dia
        ? Number(linha.atendimentos_dia)
        : semana
          ? Number(linha.atendimentos_semana)
          : numOuUndefined(linha.atendimentos_mes);
    case "ligacoes":
      return dia
        ? Number(linha.ligacoes_dia)
        : semana
          ? Number(linha.ligacoes_semana)
          : numOuUndefined(linha.ligacoes_mes);
    case "outras_tarefas":
      return dia
        ? Number(linha.outras_tarefas_dia)
        : semana
          ? Number(linha.outras_tarefas_semana)
          : numOuUndefined(linha.outras_tarefas_mes);
    case "cotacoes_feitas":
      // fn_tt_cotacoes_contagem mede dia, semana e mês. Sem a coluna semana
      // (função antiga), a semana volta a ser "não medida".
      return dia
        ? Number(feitas?.dia ?? 0)
        : mes
          ? Number(feitas?.mes ?? 0)
          : semana
            ? feitas && feitas.semana === undefined
              ? undefined
              : Number(feitas?.semana ?? 0)
            : undefined;
    case "conversao":
      if (!mes) return undefined;
      return Number(linha.orcamentos_mes) > 0
        ? umaCasa((Number(linha.convertidos_mes) / Number(linha.orcamentos_mes)) * 100)
        : null;
    case "cotacoes_prazo":
      if (!mes) return undefined;
      return cotacoes && Number(cotacoes.total) > 0 && cotacoes.percentual !== null
        ? umaCasa(Number(cotacoes.percentual))
        : null;
    default:
      return undefined;
  }
}

// Fechamento (semana ou mês) de uma pessoa: acumulado do período contra a meta
// diária x fator (5, ou os dias úteis do mês). Indicador que o banco não mede
// no período (undefined/null) fica de fora.
function montarFechamento(
  metas: Meta[],
  periodo: "semana" | "mes",
  fator: number,
  linha: LinhaPlacar,
  cotacoes: LinhaCotacoes | undefined,
  feitas: LinhaCotacoesFeitas | undefined
): ItemFechamento[] {
  const vistos = new Set<Chave>();
  return metas
    .filter((m) => m.periodo === "dia" && !METAS_MENSAIS.includes(m.indicador))
    .sort((a, b) => ORDEM.indexOf(a.indicador) - ORDEM.indexOf(b.indicador))
    .flatMap((m): ItemFechamento[] => {
      const metaDiaria = Number(m.valor_meta);
      if (!(metaDiaria > 0) || vistos.has(m.indicador)) return [];
      const realizado = realizadoDe(m.indicador, periodo, linha, cotacoes, feitas);
      if (realizado === undefined || realizado === null) return [];
      vistos.add(m.indicador);
      return [
        {
          chave: m.indicador,
          rotulo: ROTULOS[m.indicador],
          unidade: m.unidade ?? null,
          realizado,
          meta: umaCasa(metaDiaria * fator),
        },
      ];
    });
}

// Dia útil de uma data YYYY-MM-DD: a contagem acumulada do mês cresce em relação
// à do dia anterior (mesma regra usada para "hoje" na rota).
function ehDiaUtil(iso: string): boolean {
  const [a, m, d] = iso.split("-").map(Number);
  return contarDiasUteis(a, m, d) > contarDiasUteis(a, m, d - 1);
}

// Hoje é o último dia útil da semana: dia útil, e nenhum dia útil de amanhã até a
// sexta. Sexta em feriado => o fechamento cai na quinta.
function ultimoDiaUtilDaSemana(hoje: string, sextaISO: string): boolean {
  if (!ehDiaUtil(hoje)) return false;
  const fim = Date.parse(sextaISO + "T00:00:00Z");
  for (let t = Date.parse(hoje + "T00:00:00Z") + 86400000; t <= fim; t += 86400000) {
    if (ehDiaUtil(new Date(t).toISOString().slice(0, 10))) return false;
  }
  return true;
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

// Fração do expediente de hoje já transcorrida (0 a 1).
function fracaoDoDia(minutos: number): number {
  return Math.min(
    1,
    Math.max(0, (minutos - INICIO_EXPEDIENTE_MIN) / (FIM_EXPEDIENTE_MIN - INICIO_EXPEDIENTE_MIN))
  );
}

// Semana útil seg–sex que contém a data (YYYY-MM-DD, já em São Paulo).
function semanaDe(data: string, minutos: number, diaUtil: boolean) {
  const [a, m, d] = data.split("-").map(Number);
  const hoje = new Date(Date.UTC(a, m - 1, d));
  const dow = hoje.getUTCDay(); // 0 = domingo
  const desdeSegunda = (dow + 6) % 7;
  const segunda = new Date(hoje.getTime() - desdeSegunda * 86400000);
  const sexta = new Date(segunda.getTime() + 4 * 86400000);
  const fmt = (x: Date) =>
    `${String(x.getUTCDate()).padStart(2, "0")}/${String(x.getUTCMonth() + 1).padStart(2, "0")}`;
  const fimDeSemana = dow === 0 || dow === 6;
  // Dias úteis já encerrados (seg..ontem) + fração de hoje, sobre 5.
  const encerrados = fimDeSemana ? 5 : desdeSegunda;
  const hojeFracao = fimDeSemana || !diaUtil ? 0 : fracaoDoDia(minutos);
  return {
    fracao: Math.min(1, Math.max(0, (encerrados + hojeFracao) / 5)),
    inicioISO: segunda.toISOString().slice(0, 10),
    fimISO: sexta.toISOString().slice(0, 10),
    label: `${fmt(segunda)} a ${fmt(sexta)}`,
  };
}

// Quanto da meta já deveria estar cumprido agora (dia: expediente linear; semana: fração da semana).
function calcularEsperado(
  periodo: Periodo,
  meta: number,
  realizado: number | null,
  minutos: number,
  diaUtil: boolean,
  fracaoSemana: number
): { esperado_agora: number | null; percentual_ritmo: number | null } {
  let fracao: number;
  if (periodo === "dia") {
    if (!diaUtil) return { esperado_agora: null, percentual_ritmo: null };
    fracao = fracaoDoDia(minutos);
  } else if (periodo === "semana") {
    fracao = fracaoSemana;
  } else {
    return { esperado_agora: null, percentual_ritmo: null };
  }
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

    const semana = semanaDe(data, minutos, diaUtil);

    // Cenas de fechamento: último dia útil da semana e último dia útil do mês.
    const mesAtual = `${ano}-${String(mes).padStart(2, "0")}`;
    const overrideEsteMes = ULTIMO_DIA_UTIL_DO_MES !== "" && ULTIMO_DIA_UTIL_DO_MES.startsWith(mesAtual);
    const fechamentoSemana = ultimoDiaUtilDaSemana(data, semana.fimISO);
    // Com override, o mês "termina" na data configurada: tanto a flag de
    // fechamento quanto a contagem de dias úteis (base da meta mensal derivada)
    // param nela. Sem override, vale a regra normal do calendário.
    const diasUteisMes = overrideEsteMes
      ? contarDiasUteis(ano, mes, Number(ULTIMO_DIA_UTIL_DO_MES.slice(8, 10)))
      : contarDiasUteis(ano, mes);
    const fechamentoMes = overrideEsteMes
      ? data === ULTIMO_DIA_UTIL_DO_MES
      : diaUtil && contarDiasUteis(ano, mes, diaHoje) === diasUteisMes;

    // Chamada nova: erro aqui nunca derruba a rota (devolve null naquela parte).
    const urgentesPromessa = Promise.resolve(
      supabase.rpc("fn_tt_urgentes_pendentes", { p_empresa_id: empresaId })
    ).catch((e: unknown) => ({ data: null, error: e as { message?: string } }));

    // Idem: se a função nova não existir ainda, cotações feitas ficam em 0.
    const feitasPromessa = Promise.resolve(
      supabase.rpc("fn_tt_cotacoes_contagem", { p_empresa_id: empresaId, p_data: data })
    ).catch((e: unknown) => ({ data: null, error: e as { message?: string } }));

    // Idem: fila de cotações pendentes (pedidos em ORÇAMENTO/EM COTAÇÃO). Se a função
    // não existir, a fila some do painel, sem derrubar a rota.
    const pendentesPromessa = Promise.resolve(
      supabase.rpc("fn_tt_cotacoes_pendentes", { p_empresa_id: empresaId })
    ).catch((e: unknown) => ({ data: null, error: e as { message?: string } }));

    // Idem: até quando vale o faturamento (importação do Omie no mês). Parte de
    // empresas para enxergar também a que ainda não tem importação nenhuma.
    const omiePromessa = Promise.resolve(
      supabase
        .from("empresas")
        .select("vendas_sync(sincronizado_em, erro)")
        .eq("vendas_sync.referencia", mesAtual)
    ).catch((e: unknown) => ({ data: null, error: e as { message?: string } }));

    // Idem: pedidos do Omie (efetuados hoje + fila aguardando faturamento, sem filtro
    // de data). Erro ou função ausente: o bloco some da tela.
    const pedidosPromessa = Promise.resolve(
      supabase.rpc("fn_tt_pedidos_omie" as never, { p_inicio: data, p_fim: data } as never)
    ).catch((e: unknown) => ({ data: null, error: e as { message?: string } }));

    const [placar, cotacoes, metas, urgentes, feitas, pendentes, omieSync, pedidosOmie] = await Promise.all([
      supabase.rpc("fn_tt_placar_dia", { p_empresa_id: empresaId, p_data: data }),
      supabase.rpc("fn_tt_cotacoes_prazo", { p_empresa_id: empresaId, p_ano: ano, p_mes: mes }),
      supabase
        .from("tt_metas")
        .select("funcionario_id, indicador, periodo, valor_meta, valor_base, unidade")
        .eq("empresa_id", empresaId)
        .eq("ano", ano)
        .eq("mes", mes),
      urgentesPromessa,
      feitasPromessa,
      pendentesPromessa,
      omiePromessa,
      pedidosPromessa,
    ]);

    // supabase-js não lança em erro de consulta: sem isso a TV mostraria zeros.
    const erro = placar.error ?? cotacoes.error ?? metas.error;
    if (erro) throw new Error(erro.message);

    const cotacoesPorId = new Map(
      ((cotacoes.data ?? []) as LinhaCotacoes[]).map((c) => [c.funcionario_id, c])
    );
    if (feitas.error) {
      console.warn("[tv/placar] fn_tt_cotacoes_contagem:", feitas.error.message ?? feitas.error);
    }
    const feitasPorId = new Map(
      ((feitas.data ?? []) as LinhaCotacoesFeitas[]).map((c) => [c.funcionario_id, c])
    );
    const listaMetas = (metas.data ?? []) as Meta[];
    if (pendentes.error) {
      console.warn("[tv/placar] fn_tt_cotacoes_pendentes:", pendentes.error.message ?? pendentes.error);
    }

    // Alertas: cotações urgentes pendentes.
    let alertas: { cotacoes_urgentes: number; urgente_mais_antiga: string | null } | null = null;
    if (urgentes.error) {
      console.warn("[tv/placar] fn_tt_urgentes_pendentes:", urgentes.error.message ?? urgentes.error);
    } else {
      const bruto = Array.isArray(urgentes.data) ? urgentes.data[0] : urgentes.data;
      const total = Number(bruto?.total ?? 0);
      alertas = {
        cotacoes_urgentes: total > 0 ? total : 0,
        urgente_mais_antiga: total > 0 && bruto?.mais_antigo ? String(bruto.mais_antigo) : null,
      };
    }

    // Faturamento da equipe (meta sem dono), seg–sex da semana atual.
    let faturamento: {
      realizado: number; // faturado + aguardando
      faturado: number; // só nota fiscal
      aguardando: number; // pedidos da semana sem nota
      aguardando_pedidos: number;
      base: number | null;
      meta: number;
      percentual: number;
      esperado_agora: number;
      percentual_ritmo: number | null;
      periodo_label: string;
    } | null = null;
    const metasFat = listaMetas.filter(
      (m) => m.funcionario_id === null && m.indicador === "faturamento" && Number(m.valor_meta) > 0
    );
    const metaFat = metasFat.find((m) => m.periodo === "semana") ?? metasFat[0];
    if (metaFat) {
      try {
        // Faturamento do grupo (MATSEG + RHOCAL), como a tela Vendas em "Todas".
        const fat = await supabase.rpc("fn_tt_faturamento_nf_grupo", {
          p_inicio: semana.inicioISO,
          p_fim: semana.fimISO,
        });
        if (fat.error) throw new Error(fat.error.message);
        const faturado = Math.round(Number(fat.data ?? 0) * 100) / 100;

        // Pedido fechado na semana que ainda não virou nota. Erro aqui nunca derruba
        // a rota: cai para zero e o termômetro volta a ser só nota fiscal.
        let aguardando = 0;
        let aguardandoPedidos = 0;
        try {
          const ag = await supabase.rpc(
            "fn_tt_aguardando_periodo" as never,
            { p_inicio: semana.inicioISO, p_fim: semana.fimISO } as never
          );
          if (ag.error) throw new Error(ag.error.message);
          const linhaAg = (Array.isArray(ag.data) ? ag.data[0] : ag.data) as Record<string, unknown> | null | undefined;
          aguardando = Math.round(Number(linhaAg?.valor ?? 0) * 100) / 100 || 0;
          aguardandoPedidos = Number(linhaAg?.pedidos ?? 0) || 0;
        } catch (e) {
          console.warn("[tv/placar] fn_tt_aguardando_periodo:", e instanceof Error ? e.message : e);
        }

        // realizado = venda fechada (nota + aguardando nota); alimenta tudo que deriva dele.
        const realizado = Math.round((faturado + aguardando) * 100) / 100;
        const meta = Number(metaFat.valor_meta);
        const esperado = umaCasa(meta * semana.fracao);
        faturamento = {
          realizado,
          faturado,
          aguardando,
          aguardando_pedidos: aguardandoPedidos,
          base: metaFat.valor_base === null ? null : Number(metaFat.valor_base),
          meta,
          percentual: Math.min(100, Math.round((realizado / meta) * 100)),
          esperado_agora: esperado,
          percentual_ritmo:
            esperado === 0 ? null : Math.min(100, Math.round((realizado / esperado) * 100)),
          periodo_label: semana.label,
        };
      } catch (e) {
        console.warn("[tv/placar] fn_tt_faturamento_nf_grupo:", e instanceof Error ? e.message : e);
      }
    }

    const pessoas = ((placar.data ?? []) as LinhaPlacar[]).flatMap((linha) => {
      const indicadores = listaMetas
        .filter((m) => m.funcionario_id === linha.funcionario_id)
        .sort((a, b) => ORDEM.indexOf(a.indicador) - ORDEM.indexOf(b.indicador))
        .flatMap((m): Indicador[] => {
          const meta = Number(m.valor_meta);
          if (!(meta > 0)) return []; // meta zerada = meta retirada
          if (m.indicador === "conversao" && Number(linha.orcamentos_mes) < CONVERSAO_BASE_MINIMA) {
            console.warn(
              `[tv/placar] conversao omitida para ${linha.nome}: ${Number(linha.orcamentos_mes)} orçamentos no mês (mínimo ${CONVERSAO_BASE_MINIMA})`
            );
            return [];
          }
          const realizado = realizadoDe(
            m.indicador,
            m.periodo,
            linha,
            cotacoesPorId.get(linha.funcionario_id),
            feitasPorId.get(linha.funcionario_id)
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
              unidade: m.unidade ?? null,
              realizado,
              meta,
              base: m.valor_base === null || m.valor_base === undefined ? null : Number(m.valor_base),
              percentual:
                realizado === null ? null : Math.min(100, Math.round((realizado / meta) * 100)),
              falta,
              ritmo: diaUtil ? calcularRitmo(m.periodo, falta, minutos) : null,
              ...calcularEsperado(m.periodo, meta, realizado, minutos, diaUtil, semana.fracao),
            },
          ];
        });

      if (indicadores.length === 0) return [];
      const metasDaPessoa = listaMetas.filter((m) => m.funcionario_id === linha.funcionario_id);
      const cotacoesDaPessoa = cotacoesPorId.get(linha.funcionario_id);
      const feitasDaPessoa = feitasPorId.get(linha.funcionario_id);
      // A pessoa das cotações é a que tem meta de cotacoes_prazo (não pelo nome).
      // O bloco é de números puros e independe de meta de quantidade.
      const temCotacoesPrazo = metasDaPessoa.some(
        (m) => m.indicador === "cotacoes_prazo" && Number(m.valor_meta) > 0
      );
      return [
        {
          id: linha.funcionario_id,
          nome: linha.nome,
          setor: linha.setor,
          percentual_geral: media(indicadores.map((i) => i.percentual)),
          indicadores,
          cotacoes_painel: temCotacoesPrazo
            ? {
                feitas_dia: Number(feitasDaPessoa?.dia ?? 0),
                feitas_semana: feitasDaPessoa?.semana === undefined ? null : Number(feitasDaPessoa.semana),
                feitas_mes: Number(feitasDaPessoa?.mes ?? 0),
                pendentes: pendentes.error ? null : Number(pendentes.data ?? 0),
              }
            : null,
          fechamento: {
            semana: fechamentoSemana
              ? montarFechamento(metasDaPessoa, "semana", DIAS_UTEIS_SEMANA, linha, cotacoesDaPessoa, feitasDaPessoa)
              : [],
            mes: fechamentoMes
              ? montarFechamento(metasDaPessoa, "mes", diasUteisMes, linha, cotacoesDaPessoa, feitasDaPessoa)
              : [],
          },
        },
      ];
    });

    const percentuaisDe = (periodo: Periodo) =>
      pessoas.flatMap((p) =>
        p.indicadores.filter((i) => i.periodo === periodo).map((i) => i.percentual)
      );
    // null = a consulta falhou (diferente de "sem linha", que é ate = null).
    if (omieSync.error) {
      console.warn("[tv/placar] vendas_sync:", omieSync.error.message ?? omieSync.error);
    }
    // O faturamento soma as duas empresas: vale a importação MAIS ANTIGA, e
    // empresa sem importação = sem data. O texto do erro fica no banco (a
    // resposta vai para a parede).
    const syncs = (omieSync.data ?? []) as { vendas_sync: { sincronizado_em: string; erro: string | null }[] }[];
    const datas = syncs.flatMap((e) => e.vendas_sync.map((s) => s.sincronizado_em));
    const omie = omieSync.error
      ? null
      : {
          ate:
            datas.length > 0 && syncs.every((e) => e.vendas_sync.length > 0)
              ? datas.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a))
              : null,
          erro: syncs.some((e) => e.vendas_sync.some((s) => s.erro)) ? "falha na importação" : null,
        };

    // A função devolve uma linha; sem dados ou com erro, null (a tela omite o bloco).
    const linhaPedidos = (Array.isArray(pedidosOmie.data) ? pedidosOmie.data[0] : pedidosOmie.data) as
      | Record<string, unknown>
      | null
      | undefined;
    const pedidos =
      pedidosOmie.error || !linhaPedidos
        ? null
        : {
            efetuados: Number(linhaPedidos.efetuados) || 0,
            efetuado_valor: Number(linhaPedidos.efetuado_valor) || 0,
            nao_faturados: Number(linhaPedidos.nao_faturados) || 0,
            nao_faturado_valor: Number(linhaPedidos.nao_faturado_valor) || 0,
          };

    const equipe = {
      pedidos,
      percentual_dia: media(percentuaisDe("dia")) ?? 0,
      percentual_mes: media(percentuaisDe("mes")) ?? 0,
      percentual_dia_ritmo: media(
        pessoas.flatMap((p) =>
          p.indicadores.filter((i) => i.periodo === "dia").map((i) => i.percentual_ritmo)
        )
      ),
      faturamento,
      omie,
    };

    return NextResponse.json(
      {
        gerado_em: agora.toISOString(),
        data,
        alertas,
        fechamento: {
          semana: fechamentoSemana,
          mes: fechamentoMes,
          semana_label: semana.label,
          dias_uteis_mes: diasUteisMes,
        },
        boas_festas: BOAS_FESTAS_EM !== "" && data === BOAS_FESTAS_EM,
        equipe,
        pessoas,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tv/placar]", err instanceof Error ? err.message : err);
    return NextResponse.json({ erro: "Não foi possível montar o placar" }, { status: 500 });
  }
}
