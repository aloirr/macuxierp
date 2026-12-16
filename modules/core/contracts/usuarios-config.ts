/**
 * Usuários da empresa (v0.3.28): a tabela Usuários na Config do superadmin (/config, aba Empresa) e as ações Inativar,
 * Reativar e Excluir dos dois lados (Config e BKO do tenant). RN-CORE-01 (último administrador ativo) e RN-CORE-17
 * (Inativar é reversível; Excluir é deleted_at, some da lista e libera o e-mail). Funções do banco: migração 0078.
 * O e-mail vem só mascarado (`plataforma.mascarar_email`, LGPD); a tela não recalcula regra: usa `acoes` e
 * `ultimo_admin_ativo` de cada linha.
 */
import { DataNascimentoIso, EmailUsuario, IsencaoLicenca, PERFIS } from '@macuxierp/platform-sdk';
import { z } from 'zod';

const Uuid = z.string().uuid();
const PerfilUsuario = z.enum(PERFIS);

/** RN-CORE-17: situações exibidas. `excluido` só aparece na resposta do Excluir (a linha some da lista). */
export const SITUACOES_USUARIO = ['ativo', 'bloqueado', 'inativo'] as const;
export const SituacaoUsuario = z.enum(SITUACOES_USUARIO);
export type SituacaoUsuario = z.infer<typeof SituacaoUsuario>;

export const ROTULOS_SITUACAO_USUARIO: Readonly<Record<SituacaoUsuario, string>> = {
  ativo: 'Ativo',
  bloqueado: 'Bloqueado',
  inativo: 'Inativo',
};

/** Itens do menu "Ações ▾" de cada linha (52 A), na ordem do menu. */
export const ACOES_USUARIO = ['editar', 'redefinir_senha', 'inativar', 'reativar', 'excluir'] as const;
export const AcaoUsuario = z.enum(ACOES_USUARIO);
export type AcaoUsuario = z.infer<typeof AcaoUsuario>;

export const ROTULOS_ACAO_USUARIO: Readonly<Record<AcaoUsuario, string>> = {
  editar: 'Editar',
  redefinir_senha: 'Redefinir senha',
  inativar: 'Inativar',
  reativar: 'Reativar',
  excluir: 'Excluir',
};

/** Etiqueta ao lado do perfil (46 A). */
export const ROTULO_ULTIMO_ADMIN = 'último administrador';
/** RN-CORE-01: mensagem da recusa (MXU01 no banco, 422 na API), igual nos dois lados. */
export const MENSAGEM_ULTIMO_ADMIN = 'A empresa precisa de ao menos um administrador ativo';
/** RN-CORE-40: o usuário fica com pelo menos uma filial (422 na API; a tela recusa com o mesmo texto). */
export const MENSAGEM_FILIAL_DO_USUARIO = 'Escolha ao menos uma filial.';
/** RN-CORE-40: filial de outra empresa ou excluída. */
export const MENSAGEM_FILIAL_FORA_DA_EMPRESA = 'Escolha só filiais desta empresa.';
/** RN-CORE-17: e-mail de usuário não excluído (ativo, bloqueado ou inativo) do mesmo tenant. */
export const MENSAGEM_EMAIL_EM_USO_NA_EMPRESA = 'Já existe usuário com este e-mail';

const DataNascimentoConfig = DataNascimentoIso;

const EmailRecuperacaoConfig = z
  .union([EmailUsuario, z.literal('')])
  .transform((v) => (v === '' ? null : v))
  .nullable();

/** Linha da tabela Usuários da Config. `email_mascarado`: 2 primeiros caracteres + '****@' + domínio, ou `null` para usuário sem acesso ao sistema (RN-CORE-46). */
export const UsuarioConfig = z.object({
  id: Uuid,
  nome: z.string(),
  email_mascarado: z.string().nullable(),
  perfil: PerfilUsuario,
  filial_ids: z.array(Uuid),
  situacao: SituacaoUsuario,
  ultimo_acesso_em: z.string().datetime().nullable(),
  deve_trocar_senha: z.boolean(),
  isencao_licenca: IsencaoLicenca.nullable().optional(),
  data_nascimento: DataNascimentoConfig.nullable().optional(),
  email_recuperacao: EmailUsuario.nullable().optional(),
  ultimo_admin_ativo: z.boolean(),
  acoes: z.array(AcaoUsuario),
});
export type UsuarioConfig = z.infer<typeof UsuarioConfig>;

export const ListaUsuariosConfig = z.object({ itens: z.array(UsuarioConfig) });
export type ListaUsuariosConfig = z.infer<typeof ListaUsuariosConfig>;

export const UsuarioConfigCriar = z
  .object({
    nome: z.string().trim().min(2).max(80),
    email: EmailUsuario,
    perfil: PerfilUsuario,
    filial_ids: z.array(Uuid).default([]),
    data_nascimento: DataNascimentoConfig.nullable().optional(),
    email_recuperacao: EmailRecuperacaoConfig.optional(),
  })
  .refine(
    (d) => !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
    { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
  );
export type UsuarioConfigCriar = z.infer<typeof UsuarioConfigCriar>;

/** Campos do editar; `email` (T-0165, RN-CORE-56) exige a senha de quem edita em `senha_confirmacao` (a API a separa do corpo). */
const camposUsuarioConfigEditar = {
  nome: z.string().trim().min(2).max(80),
  perfil: PerfilUsuario,
  filial_ids: z.array(Uuid),
  email: EmailUsuario,
  data_nascimento: DataNascimentoConfig.nullable(),
  email_recuperacao: EmailRecuperacaoConfig,
};
export const UsuarioConfigEditar = z
  .object(camposUsuarioConfigEditar)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nada para alterar' })
  .refine(
    (d) => !d.email || !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
    { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
  );
export type UsuarioConfigEditar = z.infer<typeof UsuarioConfigEditar>;

/** O que a tela envia no PATCH: o editar mais a senha de quem edita, obrigatória só com `email` (RN-CORE-56). */
export const UsuarioConfigEditarEnvio = z
  .object({ ...camposUsuarioConfigEditar, senha_confirmacao: z.string().min(1).max(128) })
  .partial();
export type UsuarioConfigEditarEnvio = z.infer<typeof UsuarioConfigEditarEnvio>;

/**
 * RN-CORE-58 (T-0165): Criar, Redefinir senha e Enviar senha temporária não devolvem senha; a temporária (24 h, uso único)
 * vai só por e-mail ao titular. A resposta traz a linha e `email_enviado: true` (o e-mail sai depois do COMMIT).
 */
export const UsuarioConfigEnvioEmail = z.object({ usuario: UsuarioConfig, email_enviado: z.literal(true) });
export type UsuarioConfigEnvioEmail = z.infer<typeof UsuarioConfigEnvioEmail>;

/** @deprecated RN-CORE-58: nenhuma resposta devolve senha de terceiro. Fica só até a apps/web migrar para `UsuarioConfigEnvioEmail`. */
export const UsuarioConfigComSenha = z.object({ usuario: UsuarioConfig, senha_provisoria: z.string() });
export type UsuarioConfigComSenha = z.infer<typeof UsuarioConfigComSenha>;

export const UsuarioExcluido = z.object({ id: Uuid, situacao: z.literal('excluido') });
export type UsuarioExcluido = z.infer<typeof UsuarioExcluido>;

/**
 * T-0130: filiais da empresa para o campo "Filiais" do cadastro de usuário no /config. Só o necessário para escolher
 * (id, nome, se é a padrão): o CNPJ e o endereço da filial não saem do portal. A leitura exige função própria do banco.
 */
export const FilialConfig = z.object({ id: Uuid, nome: z.string(), padrao: z.boolean() });
export type FilialConfig = z.infer<typeof FilialConfig>;
export const ListaFiliaisConfig = z.object({ itens: z.array(FilialConfig) });
export type ListaFiliaisConfig = z.infer<typeof ListaFiliaisConfig>;

/** Rotas do portal (com o prefixo `/v1/plataforma`). Criar e Redefinir senha exigem Idempotency-Key; o Editar com `email` exige `senha_confirmacao`. */
export const ROTAS_USUARIOS_CONFIG = {
  listar: { metodo: 'GET', caminho: '/v1/plataforma/empresas/:id/usuarios' },
  filiais: { metodo: 'GET', caminho: '/v1/plataforma/empresas/:id/filiais' },
  criar: { metodo: 'POST', caminho: '/v1/plataforma/empresas/:id/usuarios' },
  editar: { metodo: 'PATCH', caminho: '/v1/plataforma/empresas/:id/usuarios/:usuario' },
  redefinirSenha: { metodo: 'POST', caminho: '/v1/plataforma/empresas/:id/usuarios/:usuario/senha' },
  enviarSenhaTemporaria: { metodo: 'POST', caminho: '/v1/plataforma/empresas/:id/usuarios/:usuario/senha-temporaria' },
  inativar: { metodo: 'POST', caminho: '/v1/plataforma/empresas/:id/usuarios/:usuario/inativar' },
  reativar: { metodo: 'POST', caminho: '/v1/plataforma/empresas/:id/usuarios/:usuario/reativar' },
  excluir: { metodo: 'POST', caminho: '/v1/plataforma/empresas/:id/usuarios/:usuario/excluir' },
} as const;
