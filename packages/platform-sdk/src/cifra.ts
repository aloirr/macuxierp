/**
 * Cifra de campo genérica (ADR 0005, extraída do padrão de `modules/core/api/cifra.ts`): AES-256-GCM, nonce de 12 bytes
 * novo a cada cifra e o `tenant_id` (utf8) como dado associado, para que o cifrado de um tenant não abra em outro.
 * Formato guardado: `nonce(12) + cifrado + tag(16)`, num campo só.
 * A chave mestra vem de um secret do servidor (uma variável por finalidade: `MACUXIERP_CHAVE_A1`,
 * `MACUXIERP_CHAVE_INTEGRACAO`...) e nunca é logada. Os erros têm mensagem fixa: nunca ecoam chave, claro nem cifrado.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const NONCE = 12;
const TAG = 16;
const ALGORITMO = 'aes-256-gcm';

/** 32 bytes em hex (64 caracteres). */
export const PADRAO_HEX_32 = /^[0-9a-fA-F]{64}$/;

/** Erro da cifra. A mensagem é fixa (ou cita só o nome da variável de ambiente). */
export class ErroCifra extends Error {
  override readonly name = 'ErroCifra';
}

/** Lê a chave mestra (32 bytes em hex de 64 caracteres ou base64). O erro cita só `nomeVar`, nunca o valor. */
export function lerChaveMestra(nomeVar: string, valor: string | undefined): Buffer {
  const v = (valor ?? '').trim();
  const bytes = PADRAO_HEX_32.test(v) ? Buffer.from(v, 'hex') : /^[A-Za-z0-9+/]+={0,2}$/.test(v) ? Buffer.from(v, 'base64') : Buffer.alloc(0);
  if (bytes.length !== 32) throw new ErroCifra(`${nomeVar} ausente ou inválida: precisa de 32 bytes (hex ou base64)`);
  return bytes;
}

/** Variável da chave mestra das credenciais do conector do Hub (T-0009 §6): versão 1. */
export const VAR_CHAVE_INTEGRACAO = 'MACUXIERP_CHAVE_INTEGRACAO';

/**
 * `MACUXIERP_CHAVE_INTEGRACAO` do ambiente, a mesma regra no `apps/api` e no `apps/worker` (T-0011): ausente ou em branco =
 * `null` (a API sobe e o `PUT /credencial` responde 503; o worker não liga o laço do conector); presente e inválida =
 * `ErroCifra` que derruba a partida citando só o nome da variável.
 */
export function chaveIntegracaoDoAmbiente(env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const bruto = env[VAR_CHAVE_INTEGRACAO];
  return bruto?.trim() ? lerChaveMestra(VAR_CHAVE_INTEGRACAO, bruto) : null;
}

/** Variável da chave mestra do cofre do Macuxi Mail (ADR 0029): 32 bytes (hex ou base64). */
export const VAR_CHAVE_MAIL = 'MACUXIERP_CHAVE_MAIL';

/**
 * `MACUXIERP_CHAVE_MAIL` do ambiente (ADR 0029): ausente ou em branco = `null` (API sobe; rotas de credenciais Resend
 * respondem 503); presente e inválida = `ErroCifra` citando apenas o nome da variável.
 */
export function chaveMailDoAmbiente(env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const bruto = env[VAR_CHAVE_MAIL];
  return bruto?.trim() ? lerChaveMestra(VAR_CHAVE_MAIL, bruto) : null;
}

/** Variável da chave mestra do cofre de provedores de IA (paridade ADR 0090): 32 bytes (hex ou base64). */
export const VAR_CHAVE_IA = 'MACUXIERP_CHAVE_IA';

/**
 * `MACUXIERP_CHAVE_IA` do ambiente (paridade ADR 0090): ausente ou em branco = `null` (API sobe; rotas de chaves de IA
 * respondem 503); presente e inválida = `ErroCifra` citando apenas o nome da variável.
 */
export function chaveIaDoAmbiente(env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const bruto = env[VAR_CHAVE_IA];
  return bruto?.trim() ? lerChaveMestra(VAR_CHAVE_IA, bruto) : null;
}

/**
 * Finalidades da subchave (ADR 0024 §2, decisão K2 a de 30/11/2026): todo cifrado novo feito com a
 * `MACUXIERP_CHAVE_INTEGRACAO`, `MACUXIERP_CHAVE_MAIL` ou `MACUXIERP_CHAVE_IA` usa a subchave da própria finalidade, nunca a chave mestra crua, para que o cifrado de uma
 * finalidade não abra em outra. Lista fechada: finalidade nova = linha aqui + ADR. O texto entra no `info` do HKDF e nunca
 * muda depois de haver dado cifrado com ele (mudar = `@v2` e recifrar). A credencial do FDV (0007,
 * `integracao_fdv.credencial.chave_cifrada`) é anterior à regra e segue na chave mestra crua (versão 1), como o worker a abre.
 */
/** Finalidade do cifrado da chave da `/entrada` para o "Copiar chave" (ADR 0024 §2.3). */
export const FINALIDADE_COPIA_ENTRADA = 'entrada.credencial.copia@v1';
/** Finalidade do HMAC do e-mail na auditoria (T-0165, ADR 0012 §1-C §4, D4 A): só para `hmacEmailAuditoria`. */
export const FINALIDADE_AUDITORIA_EMAIL = 'auditoria-email';
/** Finalidade do cifrado da chave da API REST Central para o "Copiar chave" (T-0168, ADR 0027 §9.1, RN-INF-21, RN-CORE-42). */
export const FINALIDADE_COPIA_API_REST = 'api.credencial.copia@v1';
/** Finalidade do cifrado do segredo de assinatura de webhooks da API REST Central (T-0168, ADR 0027 §7.2, RN-INF-23). */
export const FINALIDADE_SEGREDO_WEBHOOK = 'webhook.segredo@v1';
/** Finalidade do cifrado da API Key do Resend no Macuxi Mail (ADR 0029). */
export const FINALIDADE_MAIL_RESEND_API_KEY = 'mail.resend.api_key@v1';
/** Finalidade do cifrado do Webhook Signing Secret (Svix) do Resend no Macuxi Mail (ADR 0029). */
export const FINALIDADE_MAIL_RESEND_WEBHOOK = 'mail.resend.webhook_secret@v1';
/** Finalidade do cifrado do segredo TOTP 2FA de conta de funcionário no Macuxi Mail (ADR 0029). */
export const FINALIDADE_MAIL_CONTA_TOTP = 'mail.conta.totp@v1';
/** Finalidade do cifrado da chave de API dos provedores de IA em `plataforma.ia_provedor` (paridade ADR 0090). */
export const FINALIDADE_IA_PROVEDOR_CHAVE_API = 'plataforma.ia_provedor.chave_api@v1';
/** Finalidade do cifrado do Token de API DNS (Zone:DNS:Edit) no Macuxi Mail (T-0238). */
export const FINALIDADE_MAIL_DNS_API_TOKEN = 'mail.dns.api_token@v1';
export const FINALIDADES_SUBCHAVE = Object.freeze([
  FINALIDADE_COPIA_ENTRADA,
  FINALIDADE_AUDITORIA_EMAIL,
  FINALIDADE_COPIA_API_REST,
  FINALIDADE_SEGREDO_WEBHOOK,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
  FINALIDADE_MAIL_CONTA_TOTP,
  FINALIDADE_IA_PROVEDOR_CHAVE_API,
  FINALIDADE_MAIL_DNS_API_TOKEN,
] as const);
export type FinalidadeSubchave = (typeof FINALIDADES_SUBCHAVE)[number];

/** Sal fixo e público do HKDF: separa as subchaves do Macuxi ERP de qualquer outro uso da mesma chave. */
const SAL_SUBCHAVE = Buffer.from('macuxierp/subchave', 'utf8');

/**
 * Subchave de 32 bytes da `finalidade` (ADR 0024 §2): HKDF-SHA256 (RFC 5869), com a chave mestra como IKM, o sal fixo
 * `macuxierp/subchave` e a finalidade (utf8) como `info`. Determinística e sem segredo novo. Finalidade fora da lista ou
 * chave inválida = `ErroCifra` de mensagem fixa.
 */
export function derivarSubchave(chave: Buffer, finalidade: FinalidadeSubchave): Buffer {
  conferirChave(chave);
  if (!(FINALIDADES_SUBCHAVE as readonly string[]).includes(finalidade)) throw new ErroCifra('cifra: finalidade de subchave desconhecida');
  return Buffer.from(hkdfSync('sha256', chave, SAL_SUBCHAVE, Buffer.from(finalidade, 'utf8'), 32));
}

function conferirChave(chave: Buffer): void {
  if (!Buffer.isBuffer(chave) || chave.length !== 32) throw new ErroCifra('cifra: chave inválida');
}

export function cifrarCampo({ chave, tenantId, claro }: { chave: Buffer; tenantId: string; claro: Buffer | string }): Buffer {
  conferirChave(chave);
  const nonce = randomBytes(NONCE);
  const c = createCipheriv(ALGORITMO, chave, nonce);
  c.setAAD(Buffer.from(tenantId, 'utf8'));
  const dado = typeof claro === 'string' ? Buffer.from(claro, 'utf8') : claro;
  return Buffer.concat([nonce, c.update(dado), c.final(), c.getAuthTag()]);
}

/** Abre o que `cifrarCampo` gerou. Tamanho, tenant, chave ou adulteração errados: `ErroCifra` de mensagem fixa. */
export function decifrarCampo({ chave, tenantId, cifrado }: { chave: Buffer; tenantId: string; cifrado: Uint8Array }): Buffer {
  conferirChave(chave);
  const b = Buffer.from(cifrado.buffer, cifrado.byteOffset, cifrado.byteLength);
  if (b.length < NONCE + TAG) throw new ErroCifra('cifra: cifrado inválido');
  try {
    const d = createDecipheriv(ALGORITMO, chave, b.subarray(0, NONCE));
    d.setAAD(Buffer.from(tenantId, 'utf8'));
    d.setAuthTag(b.subarray(b.length - TAG));
    return Buffer.concat([d.update(b.subarray(NONCE, b.length - TAG)), d.final()]);
  } catch {
    // a mensagem do node:crypto não sai daqui
    throw new ErroCifra('cifra: falha de autenticação');
  }
}

/** Tamanho do HMAC do e-mail na auditoria: hex minúsculo de 32 caracteres (o `exigir_hmac_email` da 0110). */
export const TAMANHO_HMAC_EMAIL_AUDITORIA = 32;

/**
 * HMAC do e-mail para o "de/para" da auditoria (T-0165, RN-CORE-56; ADR 0012 §1-C §4, D4 A): HMAC-SHA256 do e-mail
 * normalizado (trim + minúsculas, como o banco) com a subchave `auditoria-email` da `MACUXIERP_CHAVE_INTEGRACAO` (HKDF,
 * `derivarSubchave`), em hex truncado a 32. O hash puro (SHA-256 sem chave) fica recusado: e-mail se adivinha por
 * dicionário. Com a chave, a Macuxi responde "esta troca foi de/para o e-mail X?" sem guardar o e-mail. Determinística.
 * E-mail vazio ou chave inválida = `ErroCifra` de mensagem fixa (sem o e-mail).
 */
export function hmacEmailAuditoria(chave: Buffer, email: string): string {
  const normalizado = email.trim().toLowerCase();
  if (normalizado === '') throw new ErroCifra('cifra: e-mail vazio no HMAC da auditoria');
  const subchave = derivarSubchave(chave, FINALIDADE_AUDITORIA_EMAIL);
  return createHmac('sha256', subchave).update(normalizado, 'utf8').digest('hex').slice(0, TAMANHO_HMAC_EMAIL_AUDITORIA);
}
