/**
 * Regras puras e contratos Zod de Subdomínio da Empresa, Identidade Única ERP ↔ FDV e Painel Unificado
 * `Plataforma › Contas` (T-0238 / T-0250 — Paridade 1:1).
 *
 * Sem Node: seguro para importação em Client Components (`'use client'`), API, worker e módulos.
 */
import { z } from 'zod';

/** Domínio raiz de e-mail e login corporativo do ecossistema Macuxi. */
export const DOMINIO_BASE_MACUXI = 'macuxifdv.com.br';

/** Formato obrigatório do subdomínio da empresa (2..32 chars, letras minúsculas, dígitos e hífen interno). */
export const PADRAO_SLUG_SUBDOMINIO = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/;

/** Subdomínios de infraestrutura reservados: nenhuma empresa pode assumir nenhum deles. */
export const SUBDOMINIOS_RESERVADOS = Object.freeze([
  'erp',
  'fdv',
  'api',
  'bko',
  'config',
  'mail',
  'biblioteca',
  'www',
  'send',
  'links',
  'macuxi',
  'referencia',
  'plataforma',
] as const);

export const PADRAO_IDENTIFICADOR_USUARIO = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;

/** Normaliza nome fantasia ou texto livre em um `slug_subdominio` válido (ou `null` se vazio/curto). */
export function normalizarSlugSubdominio(texto: string): string | null {
  const limpo = texto
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');
  if (limpo.length < 2 || !PADRAO_SLUG_SUBDOMINIO.test(limpo)) return null;
  return limpo;
}

export function subdominioReservado(slug: string): boolean {
  return (SUBDOMINIOS_RESERVADOS as readonly string[]).includes(slug.trim().toLowerCase());
}

export const SlugSubdominioEmpresa = z
  .string()
  .trim()
  .toLowerCase()
  .regex(PADRAO_SLUG_SUBDOMINIO, 'Use de 2 a 32 caracteres: letras minúsculas, números e hífen no meio.')
  .refine((s) => !subdominioReservado(s), 'Este subdomínio é reservado da plataforma.');
export type SlugSubdominioEmpresa = z.infer<typeof SlugSubdominioEmpresa>;

/** Compõe `<identificador>@<slug>.macuxifdv.com.br` a partir da parte local (ou valida se já vier completo). */
export function comporEmailCorporativoEmpresa(identificadorOuEmail: string, slugSubdominio: string): string {
  const slug = SlugSubdominioEmpresa.parse(slugSubdominio);
  const bruto = identificadorOuEmail.trim().toLowerCase();
  const sufixo = `@${slug}.${DOMINIO_BASE_MACUXI}`;
  const local = bruto.endsWith(sufixo) ? bruto.slice(0, -sufixo.length) : bruto;
  if (!PADRAO_IDENTIFICADOR_USUARIO.test(local)) {
    throw new Error('Identificador de login inválido: use letras minúsculas, números, ponto, hífen ou sublinhado.');
  }
  return `${local}${sufixo}`;
}

/** Valida que o e-mail pertence ao subdomínio `<slug>.macuxifdv.com.br` da empresa. */
export function emailPertenceAoSubdominio(email: string, slugSubdominio: string): boolean {
  const e = email.trim().toLowerCase();
  const slug = slugSubdominio.trim().toLowerCase();
  if (!slug || !PADRAO_SLUG_SUBDOMINIO.test(slug)) return false;
  const partes = e.split('@');
  if (partes.length !== 2) return false;
  return PADRAO_IDENTIFICADOR_USUARIO.test(partes[0]!) && partes[1] === `${slug}.${DOMINIO_BASE_MACUXI}`;
}

/** Extrai o domínio de um endereço de e-mail para `Message-ID` ou roteamento. */
export function dominioDoEmail(email: string, fallback = DOMINIO_BASE_MACUXI): string {
  const limpo = email.trim().toLowerCase();
  const i = limpo.lastIndexOf('@');
  if (i <= 0 || i === limpo.length - 1) return fallback;
  return limpo.slice(i + 1);
}

/**
 * Regra pura anti-duplicidade ERP ↔ FDV:
 * Usuário já existente no outro sistema para a mesma empresa NÃO pode ser recriado do zero;
 * o operador deve usar o fluxo `Liberar acesso` reaproveitando `email` e `senha_hash` Argon2id.
 */
export function mensagemContaExistenteOutroSistema(sistemaOrigem: 'erp' | 'fdv', nome: string): string {
  const nomeSistema = sistemaOrigem === 'erp' ? 'Macuxi ERP' : 'Macuxi FDV';
  return `Conta já cadastrada no ${nomeSistema} (${nome}). Selecione perfil e módulos para liberar o acesso.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Contratos do Hub de Identidades (`/integracao/v1/identidades/*` e `/v1/identidades/*`, assinado por HMAC)
// ---------------------------------------------------------------------------------------------------------------
export const CABECALHOS_IDENTIDADE_HMAC = Object.freeze({
  timestamp: 'x-macuxi-identidade-timestamp',
  assinatura: 'x-macuxi-identidade-assinatura',
} as const);

export const ConsultarIdentidadeEntrada = z
  .object({
    email: z.string().trim().toLowerCase().email().max(180),
  })
  .strict();
export type ConsultarIdentidadeEntrada = z.infer<typeof ConsultarIdentidadeEntrada>;

export const IdentidadeHubResposta = z.object({
  encontrada: z.boolean(),
  sistema: z.enum(['erp', 'fdv']).optional(),
  usuario_id: z.string().uuid().optional(),
  tenant_id: z.string().uuid().optional(),
  slug_subdominio: z.string().nullable().optional(),
  empresa_nome: z.string().optional(),
  email: z.string().optional(),
  nome: z.string().optional(),
  cargo: z.string().optional(),
  perfil: z.string().optional(),
  senha_hash_argon2id: z.string().optional(),
  sistemas_ativos: z.array(z.enum(['erp', 'fdv', 'email'])).optional(),
  modulos_erp: z.array(z.string()).optional(),
  modulos_fdv: z.array(z.string()).optional(),
  ativa: z.boolean().optional(),
  email_corporativo_ativo: z.boolean().optional(),
});
export type IdentidadeHubResposta = z.infer<typeof IdentidadeHubResposta>;

export const SincronizarIdentidadeEntrada = z
  .object({
    acao: z.enum(['liberar_acesso', 'sincronizar', 'atualizar_acesso', 'listar_contas']),
    email: z.string().trim().toLowerCase().email().max(180).optional(),
    slug_subdominio: z.string().trim().toLowerCase().optional(),
    nome: z.string().trim().min(2).max(160).optional(),
    cargo: z.string().trim().max(120).optional(),
    perfil: z.string().trim().max(60).optional(),
    senha_hash_argon2id: z.string().min(20).max(512).optional(),
    sistemas_ativos: z.array(z.enum(['erp', 'fdv', 'email'])).optional(),
    modulos_tenant: z.array(z.string()).optional(),
    ativa: z.boolean().optional(),
  })
  .strict();
export type SincronizarIdentidadeEntrada = z.infer<typeof SincronizarIdentidadeEntrada>;

// ---------------------------------------------------------------------------------------------------------------
// Contratos do Painel Unificado `Plataforma › Contas` (`/v1/plataforma/contas`)
// ---------------------------------------------------------------------------------------------------------------
export const ContaUnificadaItem = z.object({
  email: z.string().email(),
  nome: z.string(),
  empresa_nome: z.string(),
  slug_subdominio: z.string().nullable(),
  erp_ativo: z.boolean(),
  erp_perfil: z.string().nullable(),
  erp_modulos: z.array(z.string()),
  fdv_ativo: z.boolean(),
  fdv_perfil: z.string().nullable(),
  fdv_modulos: z.array(z.string()),
  email_corporativo_ativo: z.boolean(),
  mail_conta_id: z.string().uuid().nullable(),
  mail_totp_status: z.enum(['ativo', 'pendente', 'desligado']).default('desligado'),
  mail_cargo: z.string().default(''),
  mail_email_secundario: z.string().nullable().default(null),
  ativa: z.boolean(),
});
export type ContaUnificadaItem = z.infer<typeof ContaUnificadaItem>;

export const EmpresaUnificadaResumo = z.object({
  nome: z.string(),
  slug_subdominio: z.string().nullable(),
  modulos_erp: z.array(z.string()),
  modulos_fdv: z.array(z.string()),
});
export type EmpresaUnificadaResumo = z.infer<typeof EmpresaUnificadaResumo>;

export const PainelContasUnificadasResposta = z.object({
  contas: z.array(ContaUnificadaItem),
  empresas: z.array(EmpresaUnificadaResumo),
});
export type PainelContasUnificadasResposta = z.infer<typeof PainelContasUnificadasResposta>;

export const AtualizarContaUnificadaEntrada = z
  .object({
    erp_ativo: z.boolean().optional(),
    erp_perfil: z.string().trim().max(60).optional(),
    erp_modulos: z.array(z.string()).optional(),
    fdv_ativo: z.boolean().optional(),
    fdv_perfil: z.enum(['admin_cliente', 'gestor', 'supervisor', 'vendedor', 'promotor', 'consulta', 'integracao']).optional(),
    fdv_modulos: z.array(z.string()).optional(),
    email_corporativo_ativo: z.boolean().optional(),
    mail_cargo: z.string().trim().max(120).optional(),
    mail_email_secundario: z.union([z.string().trim().toLowerCase().email().max(180), z.literal('')]).nullable().optional(),
  })
  .strict();
export type AtualizarContaUnificadaEntrada = z.infer<typeof AtualizarContaUnificadaEntrada>;

export const DefinirSubdominioEmpresaEntrada = z
  .object({
    slug_subdominio: SlugSubdominioEmpresa,
  })
  .strict();
export type DefinirSubdominioEmpresaEntrada = z.infer<typeof DefinirSubdominioEmpresaEntrada>;
