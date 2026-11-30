import { avaliarSessao, SESSAO_AVISO_ANTES_MS, type AvaliacaoSessao, type MarcosSessao, type MotivoExpiracaoSessao } from '@macuxierp/platform-sdk';

/** Atividades que adiam a ociosidade e a pausa mínima entre duas (evita reagendar a cada rolagem). */
export const EVENTOS_ATIVIDADE = ['keydown', 'click', 'scroll', 'focus'] as const;
export const PAUSA_ATIVIDADE_MS = 1000;
/**
 * Intervalo máximo entre dois "toques" (POST de `CAMINHOS_SESSAO.continuar`, que conta uso) enquanto houver atividade local.
 * Mantém o relógio do servidor junto com o do navegador (T-0141). Constante local num lugar só; pendente de subir ao SDK
 * (`sessao-inatividade.ts`, do engenheiro-software); deve ficar bem abaixo de `SESSAO_OCIOSA_MAX_MS - SESSAO_AVISO_ANTES_MS`.
 */
/** Espera para conferir de novo quando o servidor não respondeu. */
export const REPETE_CONFERENCIA_MS = 30 * 1000;
export const TOQUE_ATIVIDADE_MS = 5 * 60 * 1000;

/** Resposta da conferência com o servidor (`/sessao/situacao`, em segundo plano, sem contar uso). */
export type ResultadoConferencia =
  | { tipo: 'marcos'; marcos: MarcosSessao }
  | { tipo: 'expirou'; motivo: MotivoExpiracaoSessao }
  | { tipo: 'falha' };

export interface OpcoesControle {
  marcos: MarcosSessao;
  /** Máximo absoluto do app (`SESSAO_MAXIMA_MS[app]`). */
  maximoMs: number;
  /** Relógio injetável (testes). Em hora do navegador: o desvio do servidor já está nos marcos. */
  agora?: () => number;
  /** 2 min antes do fim (ou menos): mostrar o aviso. */
  aoAvisar: (a: AvaliacaoSessao) => void;
  /** O servidor mostrou a sessão renovada (outra aba) com o fim além da janela: fechar o aviso aberto. */
  aoFecharAviso?: () => void;
  /** Atividade local com mais de `TOQUE_ATIVIDADE_MS` desde o último toque: avisar o servidor (POST que conta uso). */
  aoTocar?: () => void;
  /**
   * Conferência com o servidor, chamada antes de avisar e antes de expirar (duas abas: a parada não derruba a em uso).
   * Só o servidor decide: `expirou` sai; `marcos` reagenda por eles; `falha` mostra o aviso mas não expira (tenta de novo).
   */
  conferir?: () => Promise<ResultadoConferencia>;
  /** O fim chegou: sair da sessão. Chamado uma vez. */
  aoExpirar: (motivo: MotivoExpiracaoSessao) => void;
}

export interface ControleSessao {
  /** Tecla, clique, rolagem ou foco. Adia a ociosidade; depois do aviso só o "Continuar" (`renovar`) adia. */
  atividade: () => void;
  /** Marcos novos (o "Continuar" ou a situação do servidor): fecha o aviso e reagenda. */
  renovar: (marcos: MarcosSessao) => void;
  avaliar: () => AvaliacaoSessao;
  parar: () => void;
}

/**
 * Lógica do hook `useSessaoOciosa` sem React (T-0141), pela regra pura `avaliarSessao` do SDK (RN-CORE-41): o aviso sai a
 * `SESSAO_AVISO_ANTES_MS` do fim e, ao vencer, `aoExpirar`. O mesmo contrato do hook do FDV (T-0211).
 */
export function criarControleSessao(o: OpcoesControle): ControleSessao {
  const agora = o.agora ?? (() => Date.now());
  let marcos = o.marcos;
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let avisando = false;
  let expirou = false;
  let ultimaAtividade = Number.NEGATIVE_INFINITY;
  let ultimoToque = Number.NEGATIVE_INFINITY;

  const avaliar = () => avaliarSessao(marcos, new Date(agora()), o.maximoMs);

  let conferindo = false;

  const conferirAntes = (): boolean => {
    if (!o.conferir || conferindo) return conferindo;
    conferindo = true;
    void o.conferir().then((r) => {
      conferindo = false;
      if (expirou) return;
      if (r.tipo === 'expirou') {
        expirou = true;
        o.aoExpirar(r.motivo);
      } else if (r.tipo === 'marcos') {
        marcos = r.marcos;
        if (avisando && !avaliar().avisar) { // outra aba renovou: o fim ficou além da janela, o diálogo fecha
          avisando = false;
          o.aoFecharAviso?.();
        }
        agendar(true);
      } else {
        const a = avaliar();
        if (a.estado === 'ativa') agendar(true); // sem resposta: o aviso sai, mas nunca expira sozinho
        else temporizador = setTimeout(() => agendar(false), REPETE_CONFERENCIA_MS);
      }
    });
    return true;
  };

  const agendar = (conferido = false) => {
    clearTimeout(temporizador);
    if (expirou) return;
    const a = avaliar();
    if (!conferido && (a.estado !== 'ativa' || (a.avisar && !avisando)) && conferirAntes()) return;
    if (a.estado !== 'ativa') {
      expirou = true;
      o.aoExpirar(a.estado);
      return;
    }
    if (a.avisar && !avisando) {
      avisando = true;
      o.aoAvisar(a);
    }
    const espera = a.avisar ? a.restante_ms : a.restante_ms - SESSAO_AVISO_ANTES_MS;
    temporizador = setTimeout(agendar, Math.max(0, espera));
  };

  agendar(true);

  return {
    atividade() {
      if (expirou) return;
      const t = agora();
      if (avaliar().estado !== 'ativa') return agendar(); // venceu enquanto a aba dormia: confere com o servidor
      if (avisando || t - ultimaAtividade < PAUSA_ATIVIDADE_MS) return;
      ultimaAtividade = t;
      // O último uso que vale é o do servidor (volta pelo toque): a atividade local não adianta o marco da tela.
      if (o.aoTocar && t - ultimoToque >= TOQUE_ATIVIDADE_MS) {
        ultimoToque = t;
        o.aoTocar();
      }
    },
    renovar(novos) {
      if (expirou) return;
      marcos = novos;
      avisando = false;
      agendar(true);
    },
    avaliar,
    parar() {
      clearTimeout(temporizador);
      expirou = true;
    },
  };
}
