/**
 * Regras puras do recurso REST `/v1/pre-cadastros` (T-0168 Fase 3D, ADR 0027 §§2–7;
 * RF-INF-08, RN-INF-06, RN-INF-18, RN-INF-20, RN-INF-21, RN-INF-23, RN-INF-24, RN-CAD-01, RN-CAD-02).
 *
 * 100% puro: sem banco, sem rede, sem módulos do Node e sem dado pessoal em mensagens de erro.
 */
import {
  cnpjValido,
  cpfValido,
  ERROS_RECUSA_CLIENTE_MAX_FDV,
  ieComDvValido,
  mascararDocumentoFdv,
  MAX_MOTIVO_RETORNO_CLIENTE_FDV,
  normalizarDocumento,
  PADRAO_UUID,
  UFS,
  type CodigoErroApiRest,
  type ErroCampoClienteFdv,
  type SituacaoClienteRecebidoFdv,
} from '@macuxierp/platform-sdk';
import {
  ehStatusAprovacaoPreCadastroRest,
  ehStatusRecusaPreCadastroRest,
  type CorpoAtualizarPreCadastroRest,
  type CorpoCriarPreCadastroRest,
  type FiltroStatusPreCadastroRest,
  type PreCadastroRest,
  type StatusPreCadastroRest,
} from '../contracts';
import { jsonCanonico, sha256HexTexto, uuidV5 } from './canonico';
import { sanitizarCamposLgpdPreCadastro, sanitizarErrosPreCadastro } from './pre-cadastro-cliente';

const UFS_SET = new Set<string>(UFS);
const PADRAO_EMAIL_SIMPLES = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Linha lida de `integracao_fdv.cliente_recebido` para o recurso REST (sem `payload`, LGPD). */
export interface LinhaPreCadastroRest {
  readonly id: string;
  readonly external_id: string | null;
  readonly cliente_uuid: string;
  readonly revisao: number;
  readonly hash: string;
  readonly codigo_fdv: string | null;
  readonly razao_social: string | null;
  readonly documento_mascarado: string | null;
  readonly vendedor_external_id: string | null;
  readonly situacao: SituacaoClienteRecebidoFdv;
  readonly motivo: string | null;
  readonly erros: unknown;
  readonly cliente_id: string | null;
  readonly cliente_external_id?: string | null;
  readonly recebido_em: Date | string;
  readonly decidido_em: Date | string | null;
  readonly payload_expurgado_em: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly deleted_at: Date | string | null;
}

/** Mapeia a `situacao` interna da tabela para o `status` canônico da API REST (ADR 0027 §2.2). */
export function statusRestDaSituacao(situacao: SituacaoClienteRecebidoFdv): StatusPreCadastroRest {
  if (situacao === 'aceito') return 'vinculado';
  if (situacao === 'recusado') return 'recusado';
  return 'pendente';
}

/** Converte o filtro `?status=` da query REST para os valores de `situacao` da tabela `cliente_recebido`. */
export function situacoesDoFiltroStatus(filtro: FiltroStatusPreCadastroRest): readonly SituacaoClienteRecebidoFdv[] {
  if (ehStatusAprovacaoPreCadastroRest(filtro)) return ['aceito'];
  if (ehStatusRecusaPreCadastroRest(filtro)) return ['recusado'];
  if (filtro === 'pendente') return ['recebido', 'reenviado'];
  return [filtro];
}

function textoLimpo(v: string | null | undefined): string | null {
  if (typeof v !== 'string') return null;
  const limpo = v.trim();
  return limpo.length > 0 ? limpo : null;
}

function isoUtc(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

export type ErroDominioPreCadastroRest = {
  readonly ok: false;
  readonly status: 400 | 409 | 422;
  readonly codigo: CodigoErroApiRest;
  readonly mensagem: string;
  readonly campos?: Record<string, string>;
  readonly regra?: string;
};

export interface PreCadastroPreparadoRest {
  readonly ok: true;
  readonly external_id: string | null;
  readonly cliente_uuid: string;
  readonly revisao: number;
  readonly hash: string;
  readonly codigo_fdv: string | null;
  readonly razao_social: string;
  readonly documento_mascarado: string | null;
  readonly vendedor_external_id: string | null;
  readonly recebido_em: Date;
  readonly payload: Record<string, unknown>;
}

/**
 * Valida regras de negócio do `POST /v1/pre-cadastros` (RN-CAD-01 CPF/CNPJ inclusive alfanumérico,
 * RN-CAD-02 IE quando UF tem regra, UF e CEP) e normaliza o registro para gravação idempotente.
 * Nunca ecoa dado pessoal em mensagens de erro (LGPD / RN-INF-21).
 */
export function prepararPreCadastroRest(
  entrada: CorpoCriarPreCadastroRest,
  contexto: { readonly tenantId: string; readonly agora: Date; readonly gerarUuid: () => string },
): PreCadastroPreparadoRest | ErroDominioPreCadastroRest {
  const docNormalizado = normalizarDocumento(entrada.documento);
  if (!cpfValido(docNormalizado) && !cnpjValido(docNormalizado)) {
    return {
      ok: false,
      status: 422,
      codigo: 'RN-CAD-01',
      mensagem: 'CPF ou CNPJ inválido.',
      campos: { documento: 'CPF ou CNPJ inválido (dígito verificador).' },
      regra: 'RN-CAD-01',
    };
  }

  const ufBruta = textoLimpo(entrada.uf);
  const uf = ufBruta ? ufBruta.toUpperCase() : null;
  if (uf !== null && !UFS_SET.has(uf)) {
    return {
      ok: false,
      status: 422,
      codigo: 'RN-CAD-03',
      mensagem: 'UF inválida.',
      campos: { uf: 'Informe uma sigla de UF brasileira válida.' },
      regra: 'RN-CAD-03',
    };
  }

  const cepBruto = textoLimpo(entrada.cep);
  const cep = cepBruto ? cepBruto.replace(/\D/g, '') : null;
  if (cepBruto !== null && !/^\d{8}$/.test(cep ?? '')) {
    return {
      ok: false,
      status: 422,
      codigo: 'RN-CAD-03',
      mensagem: 'CEP inválido.',
      campos: { cep: 'CEP deve ter 8 dígitos.' },
      regra: 'RN-CAD-03',
    };
  }

  const ieBruta = textoLimpo(entrada.inscricao_estadual);
  if (ieBruta !== null && uf !== null) {
    const ieValida = ieComDvValido(uf, ieBruta);
    if (ieValida === false) {
      return {
        ok: false,
        status: 422,
        codigo: 'RN-CAD-02',
        mensagem: 'Inscrição estadual inválida para a UF informada.',
        campos: { inscricao_estadual: 'Inscrição estadual inválida para a UF informada.' },
        regra: 'RN-CAD-02',
      };
    }
  }

  const email = textoLimpo(entrada.email);
  if (email !== null && !PADRAO_EMAIL_SIMPLES.test(email)) {
    return {
      ok: false,
      status: 400,
      codigo: 'VALIDACAO',
      mensagem: 'Dados inválidos.',
      campos: { email: 'Informe um e-mail válido.' },
    };
  }

  const revisao = entrada.revisao ?? 1;
  const externalIdInformado = textoLimpo(entrada.external_id);
  const clienteUuidInformado = entrada.cliente_uuid ? entrada.cliente_uuid.toLowerCase() : null;
  // Em reenvios (`revisao > 1`) sem `external_id` explícito, não reaproveita `cliente_uuid` como
  // `external_id` para evitar colisão na UNIQUE parcial `(tenant_id, external_id)` com a revisão 1.
  const externalId = externalIdInformado ?? (revisao === 1 ? clienteUuidInformado : null);
  const clienteUuid =
    clienteUuidInformado
    ?? (externalIdInformado && PADRAO_UUID.test(externalIdInformado)
      ? externalIdInformado.toLowerCase()
      : externalIdInformado
        ? uuidV5(`${contexto.tenantId}:pre-cadastro:${externalIdInformado}`)
        : contexto.gerarUuid().toLowerCase());

  const razaoSocial = entrada.razao_social.trim();
  const codigoFdv = textoLimpo(entrada.codigo_fdv);
  const vendedorExternalId = textoLimpo(entrada.vendedor_external_id);
  const recebidoEm = entrada.recebido_em ? new Date(entrada.recebido_em) : contexto.agora;

  // Payload canônico para guarda temporária (expurgado pela RN-INF-06 após aceite ou 180 dias).
  const payloadSemData: Record<string, unknown> = {
    cliente_uuid: clienteUuid,
    external_id: externalId,
    revisao,
    razao_social: razaoSocial,
    nome_fantasia: textoLimpo(entrada.nome_fantasia),
    documento: docNormalizado,
    inscricao_estadual: ieBruta,
    telefone: textoLimpo(entrada.telefone),
    contato_nome: textoLimpo(entrada.contato_nome),
    email,
    logradouro: textoLimpo(entrada.logradouro),
    numero: textoLimpo(entrada.numero),
    complemento: textoLimpo(entrada.complemento),
    bairro: textoLimpo(entrada.bairro),
    cidade: textoLimpo(entrada.cidade),
    uf,
    cep,
    latitude: entrada.latitude ?? null,
    longitude: entrada.longitude ?? null,
    filial_external_id: textoLimpo(entrada.filial_external_id),
    vendedor_external_id: vendedorExternalId,
    codigo_fdv: codigoFdv,
  };

  // Hash de conteúdo sem `recebido_em` (mesma ideia do `hashRegistro` sem `alterado_em`): garante idempotência determinística.
  const hash = sha256HexTexto(jsonCanonico(payloadSemData));
  const payload: Record<string, unknown> = {
    ...payloadSemData,
    recebido_em: recebidoEm.toISOString(),
  };

  return {
    ok: true,
    external_id: externalId,
    cliente_uuid: clienteUuid,
    revisao,
    hash,
    codigo_fdv: codigoFdv,
    razao_social: razaoSocial,
    documento_mascarado: mascararDocumentoFdv(docNormalizado),
    vendedor_external_id: vendedorExternalId,
    recebido_em: recebidoEm,
    payload,
  };
}

export interface PlanoAtualizacaoPreCadastroRest {
  readonly ok: true;
  readonly decidiu: boolean;
  readonly limparPayload: boolean;
  readonly situacao?: SituacaoClienteRecebidoFdv;
  readonly cliente_id?: string | null;
  readonly motivo?: string | null;
  readonly erros?: readonly ErroCampoClienteFdv[] | null;
  readonly decidido_em?: Date;
  readonly ultima_recusa_em?: Date | null;
  readonly vendedor_external_id?: string | null;
  readonly codigo_fdv?: string | null;
  readonly external_id?: string | null;
}

/**
 * Avalia a transição de estado e campos no `PATCH /v1/pre-cadastros/:id`:
 * - Bloqueia alteração em registro inativado (`deleted_at IS NOT NULL`) ou expurgado (`RN-INF-06`);
 * - Bloqueia regressão de `aceito` para `recusado` ou troca de `cliente_id` já vinculado (`409 CONFLITO`);
 * - Aprovação (`aprovado` | `vinculado` | `aceito`) zera `payload` (LGPD / CHECK `cliente_recebido_payload`);
 * - Recusa (`recusado` | `rejeitado` | `rejeitado_erp`) exige motivo, preserva `payload` para retenção de 180 dias
 *   e é idempotente (`decidiu: false`) quando repetida com o mesmo motivo e os mesmos erros.
 */
export function planejarAtualizacaoPreCadastroRest(
  atual: Pick<LinhaPreCadastroRest, 'situacao' | 'cliente_id' | 'motivo' | 'erros' | 'deleted_at' | 'payload_expurgado_em'>,
  entrada: CorpoAtualizarPreCadastroRest,
  agora: Date,
): PlanoAtualizacaoPreCadastroRest | ErroDominioPreCadastroRest {
  if (atual.deleted_at !== null) {
    return {
      ok: false,
      status: 409,
      codigo: 'CONFLITO',
      mensagem: 'Pré-cadastro inativado não pode ser atualizado.',
    };
  }
  if (atual.payload_expurgado_em !== null) {
    return {
      ok: false,
      status: 409,
      codigo: 'CONFLITO',
      mensagem: 'Pré-cadastro expurgado pela RN-INF-06 não pode ser alterado.',
    };
  }

  const metadados: {
    vendedor_external_id?: string | null;
    codigo_fdv?: string | null;
    external_id?: string | null;
  } = {};
  if (entrada.vendedor_external_id !== undefined) {
    metadados.vendedor_external_id = textoLimpo(entrada.vendedor_external_id);
  }
  if (entrada.codigo_fdv !== undefined) {
    metadados.codigo_fdv = textoLimpo(entrada.codigo_fdv);
  }
  if (entrada.external_id !== undefined) {
    metadados.external_id = textoLimpo(entrada.external_id);
  }

  if (entrada.status === undefined) {
    return { ok: true, decidiu: false, limparPayload: false, ...metadados };
  }

  if (ehStatusAprovacaoPreCadastroRest(entrada.status)) {
    const clienteId = entrada.cliente_id!.toLowerCase();
    if (atual.situacao === 'aceito') {
      if (atual.cliente_id && atual.cliente_id.toLowerCase() !== clienteId) {
        return {
          ok: false,
          status: 409,
          codigo: 'CONFLITO',
          mensagem: 'Pré-cadastro já vinculado a outro cliente no ERP.',
        };
      }
      return { ok: true, decidiu: false, limparPayload: false, ...metadados };
    }
    return {
      ok: true,
      decidiu: true,
      limparPayload: true,
      situacao: 'aceito',
      cliente_id: clienteId,
      motivo: null,
      erros: null,
      decidido_em: agora,
      ultima_recusa_em: null,
      ...metadados,
    };
  }

  // Recusa (`recusado` | `rejeitado` | `rejeitado_erp`)
  if (atual.situacao === 'aceito') {
    return {
      ok: false,
      status: 409,
      codigo: 'CONFLITO',
      mensagem: 'Pré-cadastro já aceito/vinculado não pode ser alterado para recusado.',
    };
  }

  const motivo = entrada.motivo!.trim().slice(0, MAX_MOTIVO_RETORNO_CLIENTE_FDV);
  let erros: ErroCampoClienteFdv[] | null = null;
  if (entrada.erros && entrada.erros.length > 0) {
    erros = entrada.erros.slice(0, ERROS_RECUSA_CLIENTE_MAX_FDV).map((e) => ({
      campo: e.campo.trim(),
      codigo: e.codigo,
      mensagem: e.mensagem.trim(),
    }));
  } else if (entrada.motivo_codigo) {
    erros = [{ campo: 'geral', codigo: entrada.motivo_codigo, mensagem: motivo }];
  }

  if (atual.situacao === 'recusado' && atual.motivo === motivo) {
    const errosAtuais = sanitizarErrosPreCadastro(atual.erros);
    const errosNovos = erros ?? [];
    const mesmosErros =
      errosAtuais.length === errosNovos.length
      && errosAtuais.every(
        (e, i) =>
          e.campo === errosNovos[i]!.campo
          && e.codigo === errosNovos[i]!.codigo
          && e.mensagem === errosNovos[i]!.mensagem,
      );
    if (mesmosErros) {
      return { ok: true, decidiu: false, limparPayload: false, ...metadados };
    }
  }

  return {
    ok: true,
    decidiu: true,
    limparPayload: false,
    situacao: 'recusado',
    cliente_id: null,
    motivo,
    erros,
    decidido_em: agora,
    ultima_recusa_em: agora,
    ...metadados,
  };
}

/**
 * Converte uma linha de `integracao_fdv.cliente_recebido` no DTO público `PreCadastroRest`.
 * LGPD (`RN-INF-06`, `RN-INF-21`): nunca lê `payload`; documento sempre mascarado; linha expurgada
 * devolve `razao_social = '—'` e `documento_mascarado = null`.
 */
export function paraPreCadastroRest(l: LinhaPreCadastroRest): PreCadastroRest {
  const lgpd = sanitizarCamposLgpdPreCadastro(l);

  return {
    id: l.id,
    external_id: l.external_id ?? null,
    cliente_uuid: l.cliente_uuid,
    ativo: l.deleted_at === null,
    revisao: l.revisao,
    codigo_fdv: l.codigo_fdv ?? null,
    razao_social: lgpd.razao_social,
    documento_mascarado: lgpd.documento_mascarado,
    vendedor_external_id: l.vendedor_external_id ?? null,
    status: statusRestDaSituacao(l.situacao),
    situacao: l.situacao,
    cliente_id: l.cliente_id ?? null,
    cliente_external_id: textoLimpo(l.cliente_external_id) ?? null,
    motivo: l.motivo ?? null,
    motivo_codigo: lgpd.erros[0]?.codigo ?? null,
    erros: lgpd.erros,
    recebido_em: isoUtc(l.recebido_em),
    decidido_em: l.decidido_em ? isoUtc(l.decidido_em) : null,
    expurgado: lgpd.expurgado,
    created_at: isoUtc(l.created_at),
    updated_at: isoUtc(l.updated_at),
    deleted_at: l.deleted_at ? isoUtc(l.deleted_at) : null,
  };
}
