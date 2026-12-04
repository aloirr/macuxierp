/**
 * Contratos de Plataforma › Repositórios de programas (REP aprovado, 03/12/2026; migração 0119).
 * Lista e CRUD de ferramentas/programas paralelos (ex.: Simulador Macuxi em Python, sem .exe).
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';
import { Instante } from './portal-config';

const Id = z.string().regex(PADRAO_UUID);

export const PLATAFORMAS_PROGRAMA = ['Windows', 'Web', 'Android', 'Linux'] as const;
export type PlataformaPrograma = (typeof PLATAFORMAS_PROGRAMA)[number];
export const PlataformaProgramaSchema = z.enum(PLATAFORMAS_PROGRAMA);

const DOMINIO_PUBLICO = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const HOST_LOCAL = /^(?:localhost(?:\.|$)|.*\.local(?:domain)?$)/;
const IPV4 = /^\d+(?:\.\d+){3}$/;

/** URL HTTPS pública com domínio válido (recusa `http:`, `javascript:`, IPs/hosts locais e credenciais embutidas). */
export const UrlHttpsPrograma = z
  .string()
  .trim()
  .min(10, 'Informe o link HTTPS de download ou acesso.')
  .max(500, 'O link pode ter no máximo 500 caracteres.')
  .refine((v) => {
    try {
      const u = new URL(v);
      const host = u.hostname.toLowerCase();
      if (u.protocol !== 'https:' || u.username || u.password) return false;
      return DOMINIO_PUBLICO.test(host) && !HOST_LOCAL.test(host) && !IPV4.test(host);
    } catch {
      return false;
    }
  }, 'Informe uma URL HTTPS válida (ex.: https://github.com/...).');

export const ProgramaRepositorio = z
  .object({
    id: Id,
    slug: z.string().nullable(),
    nome: z.string().min(1).max(120),
    descricao: z.string().max(300),
    plataforma: PlataformaProgramaSchema,
    versao: z.string().max(40),
    url_download: UrlHttpsPrograma,
    ordem: z.number().int().min(0).max(99999),
    created_at: Instante,
    updated_at: Instante,
  })
  .strict();
export type ProgramaRepositorio = z.infer<typeof ProgramaRepositorio>;

export const ProgramasRepositorioResposta = z
  .object({
    itens: z.array(ProgramaRepositorio),
  })
  .strict();
export type ProgramasRepositorioResposta = z.infer<typeof ProgramasRepositorioResposta>;

export const CriarProgramaRepositorioEntrada = z
  .object({
    nome: z.string().trim().min(1, 'Informe o nome do programa.').max(120),
    descricao: z.string().trim().max(300).optional().default(''),
    plataforma: PlataformaProgramaSchema,
    versao: z.string().trim().max(40).optional().default(''),
    url_download: UrlHttpsPrograma,
    ordem: z.number().int().min(0).max(99999).optional(),
  })
  .strict();
export type CriarProgramaRepositorioEntrada = z.infer<typeof CriarProgramaRepositorioEntrada>;

export const EditarProgramaRepositorioEntrada = CriarProgramaRepositorioEntrada;
export type EditarProgramaRepositorioEntrada = z.infer<typeof EditarProgramaRepositorioEntrada>;

export const CAMINHOS_PROGRAMAS_PLATAFORMA = Object.freeze({
  listar: '/programas',
  criar: '/programas',
  item: '/programas/:id',
});

/** Caminho de um programa específico com `:id` preenchido (apps/web e testes). */
export function caminhoProgramaComId(id: string): string {
  return CAMINHOS_PROGRAMAS_PLATAFORMA.item.replace(':id', encodeURIComponent(id));
}
