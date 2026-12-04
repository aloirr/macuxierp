import {
  CODIGOS_ERRO_PLANOS,
  ErroApi,
  MENSAGEM_ADICIONAL_FDV_NAO_CONTRATADO,
  MENSAGEM_ADICIONAL_NAO_VENDIDO,
  MENSAGEM_PLANO_ABAIXO_DO_USO,
  MENSAGEM_PLANO_INATIVO,
  MENSAGEM_TESTE_VENCIDO,
  mensagemLicencasEsgotadas,
} from '@macuxierp/platform-sdk';

/** SQLSTATE do erro do driver `pg` (campo `code`), ou `undefined` se não for erro de banco. */
export const sqlstate = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;

/** Índice único global do e-mail do usuário (0079, RN-CORE-18). */
const INDICE_EMAIL_GLOBAL = 'usuario_email_global_uq';

/**
 * 23505 do e-mail em uso: o índice `usuario_email_global_uq` ou o `email_em_uso` que `empresa_usuario_criar` e
 * `empresa_primeiro_admin_criar` levantam (0079). Outro 23505 (slug, CNPJ) não entra.
 */
export function ehEmailEmUso(e: unknown): boolean {
  if (sqlstate(e) !== '23505') return false;
  const { constraint, message } = e as { constraint?: unknown; message?: unknown };
  return constraint === INDICE_EMAIL_GLOBAL || (typeof message === 'string' && (message.includes(INDICE_EMAIL_GLOBAL) || message.includes('email_em_uso')));
}

/** Índice único do `external_id` do usuário (0001: `preparar_tabela` cria `<tabela>_external_id_uq`, com as linhas excluídas). */
const INDICE_EXTERNAL_ID_USUARIO = 'usuario_external_id_uq';

/** 23505 do `external_id` de usuário já usado (inclusive por usuário excluído, que `usuarioPorExternalId` não enxerga). */
export function ehExternalIdEmUso(e: unknown): boolean {
  if (sqlstate(e) !== '23505') return false;
  const { constraint, message } = e as { constraint?: unknown; message?: unknown };
  return constraint === INDICE_EXTERNAL_ID_USUARIO || (typeof message === 'string' && message.includes(INDICE_EXTERNAL_ID_USUARIO));
}

const INDICE_PERFIL_NOME = 'perfil_acesso_tenant_nome_uq';
const INDICE_PERFIL_CODIGO = 'perfil_acesso_tenant_codigo_uq';

/** 23505 do índice único de nome (case-insensitive) em `core.perfil_acesso` (0120). */
export function ehNomePerfilEmUso(e: unknown): boolean {
  if (sqlstate(e) !== '23505') return false;
  const { constraint, message } = e as { constraint?: unknown; message?: unknown };
  return constraint === INDICE_PERFIL_NOME || (typeof message === 'string' && message.includes(INDICE_PERFIL_NOME));
}

/** 23505 do índice único de código em `core.perfil_acesso` (0120). */
export function ehCodigoPerfilEmUso(e: unknown): boolean {
  if (sqlstate(e) !== '23505') return false;
  const { constraint, message } = e as { constraint?: unknown; message?: unknown };
  return constraint === INDICE_PERFIL_CODIGO || (typeof message === 'string' && message.includes(INDICE_PERFIL_CODIGO));
}

/** SQLSTATE 22023 da ADR 0022 (T-0054) -> ErroApi 422 com código e detalhes limpos, sem ecoar texto do banco. */
export function erroPgPlano(e: unknown): ErroApi | null {
  if (sqlstate(e) !== '22023') return null;
  const hint = (e as { hint?: unknown }).hint;
  const raw = (e as { detail?: unknown }).detail;
  let parsed: unknown;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
  }
  switch (hint) {
    case CODIGOS_ERRO_PLANOS.licencasEsgotadas: {
      const d = (parsed ?? {}) as { item?: 'usuarios' | 'filiais_emissoras'; contratado?: number; em_uso?: number };
      const item = d.item === 'filiais_emissoras' ? 'filiais_emissoras' : 'usuarios';
      return new ErroApi(
        422,
        CODIGOS_ERRO_PLANOS.licencasEsgotadas,
        mensagemLicencasEsgotadas(item),
        undefined,
        typeof d.contratado === 'number' && typeof d.em_uso === 'number'
          ? { item, contratado: d.contratado, em_uso: d.em_uso }
          : undefined,
      );
    }
    case CODIGOS_ERRO_PLANOS.testeVencido:
      return new ErroApi(422, CODIGOS_ERRO_PLANOS.testeVencido, MENSAGEM_TESTE_VENCIDO);
    case CODIGOS_ERRO_PLANOS.planoAbaixoDoUso:
      return new ErroApi(
        422,
        CODIGOS_ERRO_PLANOS.planoAbaixoDoUso,
        MENSAGEM_PLANO_ABAIXO_DO_USO,
        undefined,
        Array.isArray(parsed) ? { itens: parsed } : undefined,
      );
    case CODIGOS_ERRO_PLANOS.planoInativo:
      return new ErroApi(422, CODIGOS_ERRO_PLANOS.planoInativo, MENSAGEM_PLANO_INATIVO);
    case CODIGOS_ERRO_PLANOS.adicionalNaoVendido:
      return new ErroApi(422, CODIGOS_ERRO_PLANOS.adicionalNaoVendido, MENSAGEM_ADICIONAL_NAO_VENDIDO);
    case CODIGOS_ERRO_PLANOS.adicionalNaoContratado:
      return new ErroApi(422, CODIGOS_ERRO_PLANOS.adicionalNaoContratado, MENSAGEM_ADICIONAL_FDV_NAO_CONTRATADO);
    default:
      return null;
  }
}
