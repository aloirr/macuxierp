/**
 * Contratos canônicos do Assistente IA no Superadmin (`/plataforma/ia`, paridade ADR 0090).
 * Puro TypeScript (zero `node:*`, zero segredo em código): usado pela API, módulo core e BKO Web.
 */
import { z } from 'zod';

export const PROVEDORES_IA = ['claude', 'chatgpt', 'gemini'] as const;
export const ProvedorIaSchema = z.enum(PROVEDORES_IA);
export type ProvedorIa = z.infer<typeof ProvedorIaSchema>;

/** Rotas sob `/v1/plataforma` para gestão dos provedores de IA (exclusivo Master). */
export const CAMINHOS_IA_PLATAFORMA = Object.freeze({
  provedores: '/ia/provedores',
  provedor: '/ia/provedores/:provedor',
  ativo: '/ia/provedores/:provedor/ativo',
  testar: '/ia/provedores/:provedor/testar',
  revogar: '/ia/provedores/:provedor/revogar',
} as const);

/** Allowlist estrita de hosts HTTPS oficiais dos 3 provedores (anti-SSRF). */
export const HOSTS_OFICIAIS_IA: Readonly<Record<ProvedorIa, string>> = Object.freeze({
  claude: 'api.anthropic.com',
  chatgpt: 'api.openai.com',
  gemini: 'generativelanguage.googleapis.com',
});

export interface CatalogoProvedorIa {
  readonly codigo: ProvedorIa;
  readonly nome: string;
  readonly empresa: string;
  readonly placeholderChave: string;
  readonly modelosOficiais: readonly string[];
  readonly modeloPadraoSugerido: string;
  readonly modeloComplexoSugerido: string;
}

export const CATALOGO_PROVEDORES_IA: readonly CatalogoProvedorIa[] = Object.freeze([
  {
    codigo: 'claude',
    nome: 'Claude',
    empresa: 'Anthropic',
    placeholderChave: 'sk-ant-api03-...',
    modelosOficiais: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    modeloPadraoSugerido: 'claude-haiku-5-5',
    modeloComplexoSugerido: 'claude-sonnet-5-5',
  },
  {
    codigo: 'chatgpt',
    nome: 'ChatGPT',
    empresa: 'OpenAI',
    placeholderChave: 'sk-proj-...',
    modelosOficiais: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-5-mini'],
    modeloPadraoSugerido: 'gpt-4.1-mini',
    modeloComplexoSugerido: 'gpt-5-mini',
  },
  {
    codigo: 'gemini',
    nome: 'Gemini',
    empresa: 'Google',
    placeholderChave: 'AIzaSy...',
    modelosOficiais: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-2.5-flash-lite'],
    modeloPadraoSugerido: 'gemini-3.5-flash-lite',
    modeloComplexoSugerido: 'gemini-3.8-flash',
  },
]);

/** Monta o AAD canônico para AES-256-GCM em `plataforma.ia_provedor` (`plataforma.ia_provedor|<provedor>|<id>`). */
export function montarAadProvedorIa(provedor: ProvedorIa, provedorId: string): string {
  return `plataforma.ia_provedor|${provedor.trim().toLowerCase()}|${provedorId.trim().toLowerCase()}`;
}

/** Mascara a chave exibindo apenas prefixo e últimos 4 caracteres (ex.: `sk-ant-...9a8b`), nunca o segredo completo. */
export function mascararChaveIa(chave: string): string {
  const limpa = chave.trim();
  if (limpa.length <= 8) return `${limpa.slice(0, 2)}...${limpa.slice(-2)}`;
  return `${limpa.slice(0, 6)}...${limpa.slice(-4)}`;
}

export const ProvedorIaResumo = z.object({
  id: z.string().uuid(),
  provedor: ProvedorIaSchema,
  modelo_padrao: z.string().min(2).max(120),
  ativo: z.boolean(),
  tem_chave: z.boolean(),
  chave_prefixo: z.string().nullable(),
  testado_em: z.string().datetime().nullable(),
  ultimo_teste_ok: z.boolean().nullable(),
  ultimo_teste_mensagem: z.string().nullable(),
  updated_at: z.string().datetime(),
});
export type ProvedorIaResumo = z.infer<typeof ProvedorIaResumo>;

export const ListarProvedoresIaResposta = z.object({
  cofre_disponivel: z.boolean(),
  provedores: z.array(ProvedorIaResumo),
});
export type ListarProvedoresIaResposta = z.infer<typeof ListarProvedoresIaResposta>;

export const SalvarProvedorIaEntrada = z
  .object({
    modelo_padrao: z.string().trim().min(2, 'Informe o modelo padrão').max(120),
    chave_api: z.string().trim().min(8, 'Chave de API muito curta').max(512).optional(),
    ativo: z.boolean().optional(),
  })
  .strict();
export type SalvarProvedorIaEntrada = z.infer<typeof SalvarProvedorIaEntrada>;

export const DefinirAtivoProvedorIaEntrada = z
  .object({
    ativo: z.boolean(),
  })
  .strict();
export type DefinirAtivoProvedorIaEntrada = z.infer<typeof DefinirAtivoProvedorIaEntrada>;

export const TestarProvedorIaResposta = z.object({
  ok: z.boolean(),
  mensagem: z.string().min(1).max(240),
  provedor: ProvedorIaResumo,
});
export type TestarProvedorIaResposta = z.infer<typeof TestarProvedorIaResposta>;
