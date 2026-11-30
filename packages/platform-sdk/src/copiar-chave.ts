/**
 * "Copiar chave" das chaves de integração do `/config` (ADR 0024, T-0143, RN-CORE-42): contratos comuns às duas rotas
 * `POST .../credencial/copiar` (Sistema do cliente → ERP, a `/entrada`; ERP → Macuxi FDV). As duas declaram
 * `confirmarSenha: true` (ver `confirmar-senha.ts`), não têm `Idempotency-Key` e respondem com `no-store`.
 */
import { z } from 'zod';
import { decifrarCampo, derivarSubchave, type FinalidadeSubchave } from './cifra';
import { erros, type ErroApi } from './erros';
import type { LogPlataforma } from './plataforma-rotas';

/** Código da regra (doc 03): só o perfil Administração copia, depois de confirmar a própria senha. */
export const RN_COPIAR_CHAVE = 'RN-CORE-42';

/** Texto do 422 da chave criada antes da regra (o banco não tem o cifrado dela). */
export const MENSAGEM_TROQUE_PARA_COPIAR = 'Troque uma vez para poder copiar depois.';

/** 422 `RN-CORE-42`: a chave ativa foi criada antes da regra e não pode ser copiada; trocar resolve. */
export const erroChaveSemCopia = (): ErroApi => erros.regra(RN_COPIAR_CHAVE, MENSAGEM_TROQUE_PARA_COPIAR);

/** Resposta das rotas de copiar: só a chave em claro (o resto a tela já tem pela leitura). Nunca guardada. */
export const ChaveIntegracaoCopiada = z.object({ chave: z.string().min(1).max(512) }).strict();
export type ChaveIntegracaoCopiada = z.infer<typeof ChaveIntegracaoCopiada>;

/**
 * Finalidade da credencial do FDV (ADR 0024 §2.4): o cifrado da 0007 segue na `MACUXIERP_CHAVE_INTEGRACAO` crua, sem
 * subchave, porque o worker a abre assim.
 */
export const CHAVE_MESTRA_CRUA = 'chave_mestra_crua';

/** O que a função `..._copiar` do banco devolve (`undefined` = sem linha). */
export interface LinhaChaveCopiavel {
  chave_cifrada: Uint8Array | null;
  chave_mestra_versao: number;
}

export interface AbrirChaveCopiada {
  /** A `MACUXIERP_CHAVE_INTEGRACAO` (32 bytes). A subchave, quando há, é derivada aqui pela `finalidade`. */
  chave: Buffer;
  /** `FINALIDADE_COPIA_ENTRADA` (a `/entrada`) ou `CHAVE_MESTRA_CRUA` (o FDV). */
  finalidade: FinalidadeSubchave | typeof CHAVE_MESTRA_CRUA;
  /** O tenant do AAD (o `:id` da rota). Vai em minúsculas, como na cifra (`aadDoTenant`). */
  tenantId: string;
  linha: LinhaChaveCopiavel | undefined;
  /** A versão da chave mestra que o servidor sabe abrir (hoje 1). */
  versao: number;
  /** Do contexto da rota: o `warn` da decifra que falha leva só `tenant_id` e `request_id`. */
  ctx: { request_id: string; log?: LogPlataforma };
}

/**
 * Tenant do AAD da cifra das chaves de integração (ADR 0024 §2.2): o UUID em minúsculas, igual ao cifrar e ao decifrar,
 * para o `:id` da rota em maiúsculas abrir o que foi cifrado em minúsculas (e o contrário).
 */
export const aadDoTenant = (tenantId: string): string => tenantId.toLowerCase();

/**
 * Abre a chave copiada (ADR 0024 §2.6, RN-CORE-42), o mesmo nas duas rotas: sem linha ou cifrado nulo, versão da chave
 * mestra diferente de `versao` ou cifrado que não abre (a chave do servidor mudou) = 422 `RN-CORE-42` (só trocar
 * resolve; a transação da rota desfaz a auditoria). A decifra que falha emite um `warn` só com `tenant_id` e `request_id`:
 * nunca a chave, o cifrado nem a mensagem da cifra. Devolve o corpo da resposta já validado.
 */
export function abrirChaveCopiada(p: AbrirChaveCopiada): ChaveIntegracaoCopiada {
  const { linha } = p;
  if (!linha?.chave_cifrada || linha.chave_mestra_versao !== p.versao) throw erroChaveSemCopia();
  const tenantId = aadDoTenant(p.tenantId);
  let chave: string;
  try {
    const k = p.finalidade === CHAVE_MESTRA_CRUA ? p.chave : derivarSubchave(p.chave, p.finalidade);
    chave = decifrarCampo({ chave: k, tenantId, cifrado: linha.chave_cifrada }).toString('utf8');
  } catch {
    p.ctx.log?.warn({ tenant_id: tenantId, request_id: p.ctx.request_id }, 'copiar chave: o cifrado não abre com a chave mestra do servidor');
    throw erroChaveSemCopia();
  }
  return ChaveIntegracaoCopiada.parse({ chave });
}
