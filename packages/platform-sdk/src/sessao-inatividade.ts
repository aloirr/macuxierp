/**
 * Sessão que expira por inatividade (RN-CORE-41, ADR 0023, T-0141, v0.3.35). Decisão do Alexandre (30/11/2026, literal):
 * "L1 sim / L2 sim / coloque 1 hora sem uso para eles, e ai desloga"; S2 sim (texto do limite) e S3 A (sessões com mais
 * de 12 h caem no primeiro refresh depois da publicação).
 *
 * Fonte única dos tempos, dos textos, do código de erro, das rotas e da regra pura: a API, o worker e a apps/web importam
 * daqui; nenhum outro lugar escreve o número ou o texto. O mesmo trio do FDV (T-0211): constante no SDK, hook de cliente
 * único e recusa no servidor. A regra vale no servidor, com o relógio do banco (UTC); a web só corrige o relógio do
 * navegador com o `agora` da situação.
 */
import { z } from 'zod';
import { ErroApi } from './erros';
import { VALIDADE_SESSAO_CONFIG_MS } from './portal-config';

// ---- Tempos ----

/** Tempo máximo sem uso, no BKO e no /config (o /config passa de 30 para 60 min). */
export const SESSAO_OCIOSA_MAX_MS = 60 * 60 * 1000;
/** Máximo absoluto da sessão do BKO, contado do login (o refresh não reinicia). */
export const SESSAO_MAXIMA_BKO_MS = 12 * 60 * 60 * 1000;
/** Máximo absoluto da sessão do /config: o mesmo teto de 8 h do portal (`VALIDADE_SESSAO_CONFIG_MS`). */
export const SESSAO_MAXIMA_CONFIG_MS = VALIDADE_SESSAO_CONFIG_MS;
/** O aviso "Sua sessão vai expirar" aparece 2 min antes do fim. */
export const SESSAO_AVISO_ANTES_MS = 2 * 60 * 1000;
/** Intervalo mínimo entre duas gravações do último uso (e validade do cache da API): no máximo 2 escritas por minuto. */
export const SESSAO_TOQUE_MS = 30 * 1000;
/** Máximo de sessões simultâneas ativas por usuário no BKO (FIFO: o novo login revoga as excedentes mais antigas, 2A-07). */
export const MAX_SESSOES_SIMULTANEAS_BKO = 3;

/** Os dois apps com sessão: o BKO (tenant) e o /config (superadmin). */
export const APPS_SESSAO = ['bko', 'config'] as const;
export type AppSessao = (typeof APPS_SESSAO)[number];
export const SESSAO_MAXIMA_MS: Readonly<Record<AppSessao, number>> = { bko: SESSAO_MAXIMA_BKO_MS, config: SESSAO_MAXIMA_CONFIG_MS };

// ---- Textos (decisão do Alexandre, exatamente assim) ----

export const TITULO_AVISO_SESSAO = 'Sua sessão vai expirar';
export const ROTULO_CONTINUAR_SESSAO = 'Continuar';
export const MENSAGEM_SESSAO_INATIVIDADE = 'Sua sessão expirou por inatividade.';
export const MENSAGEM_SESSAO_LIMITE = 'Sua sessão chegou ao limite de tempo. Entre novamente.';

// ---- Erro e motivo ----

export const MOTIVOS_EXPIRACAO_SESSAO = ['inatividade', 'limite'] as const;
export const MotivoExpiracaoSessao = z.enum(MOTIVOS_EXPIRACAO_SESSAO);
export type MotivoExpiracaoSessao = z.infer<typeof MotivoExpiracaoSessao>;

export const MENSAGENS_SESSAO_EXPIRADA: Readonly<Record<MotivoExpiracaoSessao, string>> = {
  inatividade: MENSAGEM_SESSAO_INATIVIDADE,
  limite: MENSAGEM_SESSAO_LIMITE,
};

/** 401 da sessão que expirou (a revogada ou ausente continua `NAO_AUTENTICADO`). Aditivo: quem só olha o status segue igual. */
export const CODIGO_SESSAO_EXPIRADA = 'SESSAO_EXPIRADA';

export const erroSessaoExpirada = (motivo: MotivoExpiracaoSessao): ErroApi =>
  new ErroApi(401, CODIGO_SESSAO_EXPIRADA, MENSAGENS_SESSAO_EXPIRADA[motivo], undefined, { motivo });

export const SessaoExpiradaResposta = z.object({
  codigo: z.literal(CODIGO_SESSAO_EXPIRADA),
  mensagem: z.string(),
  detalhes: z.object({ motivo: MotivoExpiracaoSessao }),
});
export type SessaoExpiradaResposta = z.infer<typeof SessaoExpiradaResposta>;

// ---- Rotas da situação e do "Continuar" ----

/**
 * `GET .../sessao`: situação, sem contar uso (serve ao aviso). `POST .../sessao/continuar`: conta como uso e devolve a
 * situação; não reabre sessão expirada nem passa do máximo. No BKO a prova é o cookie de refresh; no /config, o cookie do
 * portal mais o `CABECALHO_CSRF_CONFIG` no POST.
 */
export const CAMINHOS_SESSAO = {
  bko: { situacao: '/v1/auth/sessao', continuar: '/v1/auth/sessao/continuar' },
  config: { situacao: '/v1/plataforma/auth/sessao', continuar: '/v1/plataforma/auth/sessao/continuar' },
} as const satisfies Record<AppSessao, { situacao: string; continuar: string }>;

const Instante = z.string().datetime({ offset: true });

/** 200 da situação e do "Continuar". `agora` é a hora do servidor: a web calcula o desvio do relógio do navegador. */
export const SituacaoSessaoResposta = z.object({
  iniciada_em: Instante,
  ultimo_uso_em: Instante,
  expira_ociosa_em: Instante,
  expira_maxima_em: Instante,
  agora: Instante,
});
export type SituacaoSessaoResposta = z.infer<typeof SituacaoSessaoResposta>;

// ---- Uso em segundo plano ----

/**
 * Cabeçalho que marca a consulta em segundo plano (atualização automática, a situação pedida pelo aviso): não conta como
 * uso. Vale só em GET; numa escrita ele é ignorado, porque a escrita é sempre da pessoa.
 */
export const CABECALHO_SEGUNDO_PLANO = 'x-macuxi-segundo-plano';
export const VALOR_SEGUNDO_PLANO = '1';

/**
 * RN-CORE-41: a requisição conta como uso? `rotaSemUso` = a rota está na lista fechada da API (refresh, situação, sair),
 * que nunca conta. Depois, GET com o cabeçalho de segundo plano não conta. O resto conta.
 */
export function contaComoUso(metodo: string, cabecalhoSegundoPlano: string | readonly string[] | undefined, rotaSemUso = false): boolean {
  if (rotaSemUso) return false;
  const valor = Array.isArray(cabecalhoSegundoPlano) ? cabecalhoSegundoPlano[0] : cabecalhoSegundoPlano;
  return !(metodo.toUpperCase() === 'GET' && valor === VALOR_SEGUNDO_PLANO);
}

// ---- Regra pura ----

export interface MarcosSessao {
  /** O login que abriu a sessão (no BKO, a família do refresh; o giro copia). */
  iniciada_em: Date;
  /** O último uso real (o refresh e a situação não renovam). */
  ultimo_uso_em: Date;
}

export type EstadoSessao = 'ativa' | MotivoExpiracaoSessao;

export interface AvaliacaoSessao {
  estado: EstadoSessao;
  /** O fim, no menor entre a ociosidade e o máximo. */
  fim_em: Date;
  /** Por que termina em `fim_em` (no empate, `limite`). */
  motivo_fim: MotivoExpiracaoSessao;
  /** Milissegundos até o fim (0 quando já expirou). */
  restante_ms: number;
  /** Ativa e a 2 min ou menos do fim: mostrar "Sua sessão vai expirar". */
  avisar: boolean;
  /** "Continuar" adianta: o fim vem da ociosidade, não do máximo. */
  pode_continuar: boolean;
}

/** Fim da sessão: o menor entre `ultimo_uso + 60 min` e `iniciada + máximo`. No empate, o motivo é `limite`. */
export function fimDaSessao(s: MarcosSessao, maximoMs: number): { em: Date; motivo: MotivoExpiracaoSessao } {
  const ociosa = s.ultimo_uso_em.getTime() + SESSAO_OCIOSA_MAX_MS;
  const maxima = s.iniciada_em.getTime() + maximoMs;
  return maxima <= ociosa ? { em: new Date(maxima), motivo: 'limite' } : { em: new Date(ociosa), motivo: 'inatividade' };
}

/**
 * RN-CORE-41, função pura (a API e o banco aplicam a mesma regra; a API sempre revalida). O instante exato do fim já é
 * expirado (`<=`), e `limite` vem antes de `inatividade` quando os dois valem.
 */
export function avaliarSessao(s: MarcosSessao, agora: Date, maximoMs: number): AvaliacaoSessao {
  const t = agora.getTime();
  const fim = fimDaSessao(s, maximoMs);
  let estado: EstadoSessao = 'ativa';
  if (s.iniciada_em.getTime() + maximoMs <= t) estado = 'limite';
  else if (s.ultimo_uso_em.getTime() + SESSAO_OCIOSA_MAX_MS <= t) estado = 'inatividade';
  const restante = estado === 'ativa' ? fim.em.getTime() - t : 0;
  return {
    estado,
    fim_em: fim.em,
    motivo_fim: fim.motivo,
    restante_ms: restante,
    avisar: estado === 'ativa' && restante <= SESSAO_AVISO_ANTES_MS,
    pode_continuar: estado === 'ativa' && fim.motivo === 'inatividade',
  };
}
