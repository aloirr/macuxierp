/**
 * Guardiões de autorização e idempotência HTTP da API REST Central (T-0168 Fase 1D, ADR 0027 §§3–6, RN-INF-16, RN-INF-17, RN-INF-19).
 *
 * Ordem estrita na transação do tenant (`app.tenant_id` / RLS):
 * 1. Empresa ativa (`situacao === 'ativo'`) → senão `403 EMPRESA_INATIVA`;
 * 2. Licença ativa do módulo dono (`RN-CORE-02`) → senão `403 MODULO_INATIVO`;
 * 3. Ação permitida no recurso (`RN-INF-19`, ex.: escrita em `notas-fiscais`) → senão `405 METODO_NAO_PERMITIDO` (+ `Allow`);
 * 4. Escopo `<recurso>:<acao>` presente na chave → senão `403 ESCOPO_INSUFICIENTE` com `detalhes.recurso` e `detalhes.escopo_requerido`
 *    (sem jamais expor os demais escopos da chave).
 */
import {
  allowParaRecursoRest,
  autorizarAcessoApiRest,
  chaveDoPedido,
  erroApiRest,
  executarIdempotente,
  hashDoPedido,
  modulosLicenciados,
  moduloLicenciado,
  montarEscopoRest,
  type AcaoEscopoRest,
  type CredencialApiRestAutenticada,
  type EntradaRota,
  type Licenca,
  type ModuloId,
  type RecursoApiRest,
  type RepositorioIdempotencia,
  type RespostaRota,
  type ResultadoAutorizacaoRest,
  type Transacao,
} from '@macuxierp/platform-sdk';

type FalhaAutorizacaoRest = Extract<ResultadoAutorizacaoRest, { readonly ok: false }>;

function lancarFalhaAutorizacaoRest(
  falha: FalhaAutorizacaoRest,
  opcoes?: { readonly recurso?: RecursoApiRest; readonly rotaDeItem?: boolean },
): never {
  if (falha.codigo === 'EMPRESA_INATIVA') {
    throw erroApiRest(403, 'EMPRESA_INATIVA', 'A empresa não está ativa; o acesso à API REST está suspenso.');
  }
  if (falha.codigo === 'MODULO_INATIVO') {
    throw erroApiRest(403, 'MODULO_INATIVO', `O módulo ${falha.modulo} não está licenciado para a empresa.`, {
      detalhes: { modulo: falha.modulo },
    });
  }
  if (falha.codigo === 'METODO_NAO_PERMITIDO') {
    throw erroApiRest(405, 'METODO_NAO_PERMITIDO', 'Método não permitido para este recurso.', {
      detalhes: {
        recurso: falha.recurso,
        acao: falha.acao,
        allow: allowParaRecursoRest(falha.recurso, opcoes?.rotaDeItem),
      },
    });
  }
  throw erroApiRest(403, 'ESCOPO_INSUFICIENTE', 'Chave de API sem permissão para esta operação.', {
    detalhes: {
      ...(opcoes?.recurso ? { recurso: opcoes.recurso } : {}),
      escopo_requerido: falha.escopoRequerido,
    },
  });
}

/** 1º passo da RN-INF-16: empresa fora de `ativo` (suspensa ou encerrada) recebe `403 EMPRESA_INATIVA`. */
export function exigirEmpresaAtiva(situacao: string | null | undefined): void {
  if (situacao !== 'ativo') {
    lancarFalhaAutorizacaoRest({ ok: false, status: 403, codigo: 'EMPRESA_INATIVA' });
  }
}

/** 2º passo da RN-INF-16: módulo sem licença ativa recebe `403 MODULO_INATIVO` (com `detalhes.modulo`). */
export function exigirLicencaModulo(licencas: readonly Licenca[], modulo: ModuloId, agora: Date): void {
  if (!moduloLicenciado(licencas, modulo, agora)) {
    lancarFalhaAutorizacaoRest({ ok: false, status: 403, codigo: 'MODULO_INATIVO', modulo });
  }
}

/**
 * 3º/4º passos da RN-INF-16 e RN-INF-19:
 * - Ação proibida no recurso (ex.: `notas-fiscais:escrever` ou `pedidos:lote`) → `405 METODO_NAO_PERMITIDO` + `Allow`;
 * - Chave sem o escopo `<recurso>:<acao>` → `403 ESCOPO_INSUFICIENTE` com `detalhes.recurso` e `detalhes.escopo_requerido`.
 */
export function exigirEscopoRest(
  credencial: Pick<CredencialApiRestAutenticada, 'escopos'>,
  recurso: RecursoApiRest,
  acao: AcaoEscopoRest,
  opcoes?: { readonly rotaDeItem?: boolean },
): void {
  const escopo = montarEscopoRest(recurso, acao);
  if (!escopo) {
    lancarFalhaAutorizacaoRest(
      { ok: false, status: 405, codigo: 'METODO_NAO_PERMITIDO', recurso, acao },
      opcoes?.rotaDeItem !== undefined ? { rotaDeItem: opcoes.rotaDeItem } : undefined,
    );
  }
  if (!credencial.escopos.includes(escopo)) {
    lancarFalhaAutorizacaoRest(
      { ok: false, status: 403, codigo: 'ESCOPO_INSUFICIENTE', escopoRequerido: escopo },
      { recurso },
    );
  }
}

/**
 * Aplica toda a ordem estrita de autorização da API REST (`RN-INF-16` e `RN-INF-19`), delegando à função pura
 * `autorizarAcessoApiRest` do `@macuxierp/platform-sdk` quando a rota declara `(recurso, acao)`.
 */
export function autorizarRequisicaoApiRest(entrada: {
  readonly situacaoEmpresa: string | null | undefined;
  readonly licencas: readonly Licenca[];
  readonly agora: Date;
  readonly credencial: Pick<CredencialApiRestAutenticada, 'escopos'>;
  readonly modulo: ModuloId;
  readonly recurso?: RecursoApiRest;
  readonly acao?: AcaoEscopoRest;
  readonly rotaDeItem?: boolean;
}): void {
  if (entrada.recurso && entrada.acao) {
    const ativos = modulosLicenciados(entrada.licencas, entrada.agora);
    const resultado = autorizarAcessoApiRest({
      situacaoEmpresa: entrada.situacaoEmpresa ?? '',
      modulosLicenciados: ativos,
      escopos: entrada.credencial.escopos,
      recurso: entrada.recurso,
      acao: entrada.acao,
    });
    if (!resultado.ok) {
      lancarFalhaAutorizacaoRest(resultado, {
        recurso: entrada.recurso,
        ...(entrada.rotaDeItem !== undefined ? { rotaDeItem: entrada.rotaDeItem } : {}),
      });
    }
    return;
  }

  exigirEmpresaAtiva(entrada.situacaoEmpresa);
  exigirLicencaModulo(entrada.licencas, entrada.modulo, entrada.agora);
}

/**
 * Helper de idempotência HTTP da API REST (`RN-INF-17`): reutiliza `plataforma.idempotencia` por 24 h.
 * - `obrigatoria` sem cabeçalho ou fora do padrão → `400 VALIDACAO`;
 * - reenvio com o mesmo corpo → devolve resposta guardada (`repetida: true`, cabeçalho `Idempotency-Replayed: true`);
 * - reenvio com corpo diferente → `409 CONFLITO` (`detalhes.codigo = 'idempotencia_outro_pedido'`);
 * - execução concorrente em andamento → `409 CONFLITO` (`detalhes.codigo = 'idempotencia_em_andamento'`).
 */
export async function executarComIdempotenciaRest(
  repo: RepositorioIdempotencia,
  tx: Transacao,
  entrada: {
    readonly tenantId: string;
    readonly rota: string;
    readonly modo: 'opcional' | 'obrigatoria';
    readonly chamada: EntradaRota<unknown, unknown>;
    readonly agora: Date;
  },
  executar: () => Promise<RespostaRota>,
): Promise<{ resposta: RespostaRota; repetida: boolean }> {
  const chave = chaveDoPedido(entrada.chamada.cabecalhos, entrada.modo);
  if (!chave) {
    return { resposta: await executar(), repetida: false };
  }
  return executarIdempotente(
    repo,
    tx,
    {
      tenant_id: entrada.tenantId,
      chave,
      rota: entrada.rota,
      hash_corpo: hashDoPedido(entrada.chamada),
      agora: entrada.agora,
    },
    executar,
  );
}
