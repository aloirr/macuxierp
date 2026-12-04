/**
 * Contratos de Perfis de acesso editáveis por empresa (P2, P1P2-SIM aprovado 03/12/2026; prints 04..06, 08; RN-CORE-60).
 * Matriz de 7 módulos × 4 verbos (ver, criar, editar, inativar) em snake_case, alinhada à tabela `core.perfil_acesso` (0120).
 */
import { z } from 'zod';

const IdPerfil = z.string().uuid();
const InstantePerfil = z.string().datetime();

export const MODULOS_MATRIZ_PERFIL = [
  'empresa',
  'cadastros',
  'precos_credito',
  'pedidos',
  'faturamento',
  'fiscal',
  'integracao_fdv',
] as const;
export type ModuloMatrizPerfil = (typeof MODULOS_MATRIZ_PERFIL)[number];

export const VERBOS_MATRIZ_PERFIL = ['ver', 'criar', 'editar', 'inativar'] as const;
export type VerboMatrizPerfil = (typeof VERBOS_MATRIZ_PERFIL)[number];

export const BASES_PERFIL_ACESSO = [
  'administrador',
  'administrativo',
  'faturista',
  'fiscal',
  'gerente',
  'leitura',
  'supervisor',
  'vendedor',
] as const;
export type BasePerfilAcesso = (typeof BASES_PERFIL_ACESSO)[number];

export const ORIGENS_PERFIL_ACESSO = ['padrao', 'personalizado'] as const;
export type OrigemPerfilAcesso = (typeof ORIGENS_PERFIL_ACESSO)[number];

export const ROTULO_MODULO_MATRIZ: Readonly<Record<ModuloMatrizPerfil, string>> = {
  empresa: 'Empresa e Acesso',
  cadastros: 'Cadastros (Clientes e Produtos)',
  precos_credito: 'Preços e Crédito',
  pedidos: 'Pedidos',
  faturamento: 'Faturamento (NF-e)',
  fiscal: 'Fiscal (Regras e Certificado A1)',
  integracao_fdv: 'Integração FDV',
};

export const ROTULO_VERBO_MATRIZ: Readonly<Record<VerboMatrizPerfil, string>> = {
  ver: 'Ver',
  criar: 'Criar',
  editar: 'Editar',
  inativar: 'Inativar / Cancelar',
};

export const ROTULO_BASE_PERFIL: Readonly<Record<BasePerfilAcesso, string>> = {
  administrador: 'Administrador',
  administrativo: 'Administrativo',
  faturista: 'Faturista',
  fiscal: 'Fiscal',
  gerente: 'Gerente',
  leitura: 'Leitura',
  supervisor: 'Supervisor',
  vendedor: 'Vendedor',
};

/** Verbos que não se aplicam a certos módulos (exibidos como "—" na matriz, print 05). */
export const VERBOS_NAO_APLICAVEIS_MATRIZ: Readonly<Partial<Record<ModuloMatrizPerfil, readonly VerboMatrizPerfil[]>>> = {
  precos_credito: ['criar', 'inativar'],
  integracao_fdv: ['criar', 'inativar'],
};

export const PermissoesModuloPerfil = z
  .object({
    ver: z.boolean(),
    criar: z.boolean(),
    editar: z.boolean(),
    inativar: z.boolean(),
  })
  .strict();
export type PermissoesModuloPerfil = z.infer<typeof PermissoesModuloPerfil>;

export const MatrizPerfisAcesso = z
  .object({
    empresa: PermissoesModuloPerfil,
    cadastros: PermissoesModuloPerfil,
    precos_credito: PermissoesModuloPerfil,
    pedidos: PermissoesModuloPerfil,
    faturamento: PermissoesModuloPerfil,
    fiscal: PermissoesModuloPerfil,
    integracao_fdv: PermissoesModuloPerfil,
  })
  .strict();
export type MatrizPerfisAcesso = z.infer<typeof MatrizPerfisAcesso>;

export const PerfilAcessoItem = z.object({
  id: IdPerfil,
  codigo: z.string().min(2).max(60),
  nome: z.string().min(2).max(60),
  origem: z.enum(ORIGENS_PERFIL_ACESSO),
  base_perfil: z.enum(BASES_PERFIL_ACESSO),
  escopo: z.string().max(160),
  permissoes: MatrizPerfisAcesso,
  ativo: z.boolean(),
  usuarios: z.number().int().nonnegative(),
  updated_at: InstantePerfil,
});
export type PerfilAcessoItem = z.infer<typeof PerfilAcessoItem>;

export const ListaPerfisAcesso = z.object({
  itens: z.array(PerfilAcessoItem),
});
export type ListaPerfisAcesso = z.infer<typeof ListaPerfisAcesso>;

export const PerfisAcessoConsulta = z.object({
  busca: z.string().trim().max(80).optional(),
  situacao: z.enum(['ativos', 'inativos', 'todos']).default('ativos'),
});
export type PerfisAcessoConsulta = z.infer<typeof PerfisAcessoConsulta>;

export const PerfilAcessoCriar = z.object({
  nome: z.string().trim().min(2, 'Informe o nome do perfil (2 a 60 caracteres).').max(60, 'Máximo de 60 caracteres.'),
  base_perfil: z.enum(BASES_PERFIL_ACESSO),
  escopo: z.string().trim().max(160).optional(),
  permissoes: MatrizPerfisAcesso,
});
export type PerfilAcessoCriar = z.infer<typeof PerfilAcessoCriar>;

export const PerfilAcessoEditar = z.object({
  nome: z.string().trim().min(2, 'Informe o nome do perfil (2 a 60 caracteres).').max(60, 'Máximo de 60 caracteres.'),
  base_perfil: z.enum(BASES_PERFIL_ACESSO),
  escopo: z.string().trim().max(160).optional(),
  permissoes: MatrizPerfisAcesso,
});
export type PerfilAcessoEditar = z.infer<typeof PerfilAcessoEditar>;

export const PerfilAcessoSituacao = z.object({
  ativo: z.boolean(),
});
export type PerfilAcessoSituacao = z.infer<typeof PerfilAcessoSituacao>;
