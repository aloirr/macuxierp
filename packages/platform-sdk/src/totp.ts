/**
 * TOTP (RFC 6238, HMAC-SHA1, passo de 30 s, janela de ±1 passo) e códigos de recuperação de 18 caracteres
 * para o MFA obrigatório do superadmin (T-0090, ADR 0012 Emenda §7-A).
 * - Função pura, sem dependência externa (o HMAC-SHA1 vem injetado da API via `node:crypto`).
 * - A URI `otpauth://` nunca leva o e-mail (LGPD, regra 8).
 */
import { z } from 'zod';
import {
  ALFABETO_SENHA_TEMPORARIA,
  gerarSenhaTemporaria,
  TAMANHO_SENHA_TEMPORARIA,
  type Sortear,
} from './senha-temporaria';

export const PASSO_TOTP_SEGUNDOS = 30;
export const DIGITOS_TOTP = 6;
export const JANELA_TOTP_PASSOS = 1;
export const TOTAL_CODIGOS_RECUPERACAO = 10;
export const EMISSOR_TOTP_PADRAO = 'Macuxi ERP';

export const CODIGO_SEGUNDO_FATOR_PENDENTE = 'SEGUNDO_FATOR_PENDENTE';
export const MENSAGEM_CODIGO_TOTP_INVALIDO = 'Código inválido.';

export const CAMINHOS_TOTP_PLATAFORMA = Object.freeze({
  segundoFator: '/auth/segundo-fator',
  cadastrar: '/auth/totp/cadastro',
  ativar: '/auth/totp/ativar',
} as const);

export const PROXIMOS_PASSOS_PLATAFORMA = ['trocar_senha', 'cadastrar_totp', 'segundo_fator'] as const;
export const ProximoPassoPlataforma = z.enum(PROXIMOS_PASSOS_PLATAFORMA);
export type ProximoPassoPlataforma = z.infer<typeof ProximoPassoPlataforma>;

export const SegundoFatorEntrada = z
  .object({
    codigo: z.string().trim().min(6).max(32),
  })
  .strict();
export type SegundoFatorEntrada = z.infer<typeof SegundoFatorEntrada>;

export const TotpAtivarEntrada = z
  .object({
    codigo: z.string().trim().regex(/^\d{6}$/, 'Informe o código de 6 dígitos.'),
  })
  .strict();
export type TotpAtivarEntrada = z.infer<typeof TotpAtivarEntrada>;

export const TotpCadastroResposta = z.object({
  chave_base32: z.string().min(16),
  otpauth_uri: z.string().startsWith('otpauth://totp/'),
});
export type TotpCadastroResposta = z.infer<typeof TotpCadastroResposta>;

export const TotpAtivarResposta = z.object({
  codigos_recuperacao: z.array(z.string().length(TAMANHO_SENHA_TEMPORARIA)).length(TOTAL_CODIGOS_RECUPERACAO),
});
export type TotpAtivarResposta = z.infer<typeof TotpAtivarResposta>;

export const SegundoFatorResposta = z.object({
  ok: z.literal(true),
  meio: z.enum(['totp', 'recuperacao']),
  recuperacao_restantes: z.number().int().min(0).optional(),
});
export type SegundoFatorResposta = z.infer<typeof SegundoFatorResposta>;

/** Função pura de HMAC-SHA1 injetada pelo chamador (na API: `createHmac('sha1', chave).update(dado).digest()`). */
export type FuncaoHmacSha1 = (chave: Uint8Array, dado: Uint8Array) => Uint8Array;

const ALFABETO_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Codifica bytes em Base32 RFC 4648 (sem padding `=`, padrão de apps autenticadores). */
export function codificarBase32(bytes: Uint8Array): string {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const b of bytes) {
    valor = (valor << 8) | b;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    saida += ALFABETO_BASE32[(valor << (5 - bits)) & 31]!;
  }
  return saida;
}

/** Decodifica Base32 RFC 4648 (ignora espaços, hífens e padding `=`). */
export function decodificarBase32(texto: string): Uint8Array {
  const limpo = texto.replace(/[\s=-]/g, '').toUpperCase();
  const out: number[] = [];
  let bits = 0;
  let valor = 0;
  for (const ch of limpo) {
    const idx = ALFABETO_BASE32.indexOf(ch);
    if (idx < 0) throw new RangeError('base32 inválido');
    valor = (valor << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((valor >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** Passo inteiro de TOTP (RFC 6238 §4.2): `floor(agoraMs / 1000 / periodoSegundos)`. */
export function passoTotp(agoraMs: number, periodoSegundos = PASSO_TOTP_SEGUNDOS): number {
  return Math.floor(Math.floor(agoraMs / 1000) / periodoSegundos);
}

/** Gera o código HOTP/TOTP de `digitos` (padrão 6) para o contador `passo` (64-bit big-endian, RFC 4226 / RFC 6238). */
export function gerarCodigoTotp(
  segredo: Uint8Array,
  passo: number,
  hmacSha1: FuncaoHmacSha1,
  digitos = DIGITOS_TOTP,
): string {
  const contador = new Uint8Array(8);
  let n = BigInt(passo);
  for (let i = 7; i >= 0; i -= 1) {
    contador[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  const mac = hmacSha1(segredo, contador);
  const offset = mac[mac.length - 1]! & 0x0f;
  const binario =
    ((mac[offset]! & 0x7f) << 24) |
    ((mac[offset + 1]! & 0xff) << 16) |
    ((mac[offset + 2]! & 0xff) << 8) |
    (mac[offset + 3]! & 0xff);
  const mod = 10 ** digitos;
  return String(binario % mod).padStart(digitos, '0');
}

function igualTempoConstante(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export type ResultadoConferenciaTotp =
  | { valido: true; passo: number }
  | { valido: false; motivo: 'formato' | 'invalido' | 'reusado' };

/**
 * Confere o código TOTP de 6 dígitos na janela `[passoAtual - janela, passoAtual + janela]` (padrão ±1 passo = ±30 s).
 * Se bater com um passo `<= ultimoPassoAceito`, recusa com `motivo: 'reusado'`.
 */
export function conferirCodigoTotp(
  segredo: Uint8Array,
  codigo: string,
  agoraMs: number,
  hmacSha1: FuncaoHmacSha1,
  ultimoPassoAceito: number | null = null,
  janela = JANELA_TOTP_PASSOS,
): ResultadoConferenciaTotp {
  const limpo = codigo.trim();
  if (!/^\d{6}$/.test(limpo)) return { valido: false, motivo: 'formato' };
  const atual = passoTotp(agoraMs);
  for (let delta = -janela; delta <= janela; delta += 1) {
    const passo = atual + delta;
    if (passo < 0) continue;
    const esperado = gerarCodigoTotp(segredo, passo, hmacSha1);
    if (igualTempoConstante(esperado, limpo)) {
      if (ultimoPassoAceito !== null && passo <= ultimoPassoAceito) {
        return { valido: false, motivo: 'reusado' };
      }
      return { valido: true, passo };
    }
  }
  return { valido: false, motivo: 'invalido' };
}

/** URI `otpauth://totp/...` sem e-mail (LGPD, ADR 0012 §7-A §3). */
export function gerarUriOtpAuth(segredoBase32: string, emissor = EMISSOR_TOTP_PADRAO): string {
  const label = encodeURIComponent(emissor);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(segredoBase32)}&issuer=${label}`;
}

/** Gera 10 códigos de recuperação de 18 caracteres usando o alfabeto sem caracteres ambíguos da RN-CORE-10. */
export function gerarCodigosRecuperacao(sortear: Sortear, quantidade = TOTAL_CODIGOS_RECUPERACAO): string[] {
  const unicos = new Set<string>();
  while (unicos.size < quantidade) {
    unicos.add(gerarSenhaTemporaria(sortear));
  }
  return [...unicos];
}

export function pareceCodigoTotp(codigo: string): boolean {
  return /^\d{6}$/.test(codigo.trim());
}

export function pareceCodigoRecuperacao(codigo: string): boolean {
  const limpo = codigo.trim();
  if (limpo.length !== TAMANHO_SENHA_TEMPORARIA) return false;
  return [...limpo].every((ch) => ALFABETO_SENHA_TEMPORARIA.includes(ch));
}

/** Decide o próximo passo obrigatório de autenticação no portal `/config` (ADR 0012 §7-A §3). */
export function decidirProximoPassoPlataforma(estado: {
  deve_trocar_senha: boolean;
  segundo_fator_pendente: boolean;
  totp_ativo: boolean;
}): ProximoPassoPlataforma | undefined {
  if (estado.deve_trocar_senha) return 'trocar_senha';
  if (estado.segundo_fator_pendente) {
    return estado.totp_ativo ? 'segundo_fator' : 'cadastrar_totp';
  }
  return undefined;
}
