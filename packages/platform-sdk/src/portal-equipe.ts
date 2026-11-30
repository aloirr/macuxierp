/**
 * Contrato do menu "Acesso" do portal `/config` (T-0140-B, ADR 0012). A gestão da equipe é de plataforma.
 * A apps/api e a apps/web usam os mesmos contratos Zod.
 *
 * LGPD: nome e e-mail da equipe são dado pessoal. Saem só nesta resposta, para quem tem sessão de superadmin, e nunca vão
 * para log, recado nem auditoria.
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';
import { EmailUsuario, Instante, PerfilPlataforma, PrimeiroAdminResposta } from './portal-config';

const IdEquipe = z.string().regex(PADRAO_UUID);
const NomeEquipe = z.string().trim().min(2).max(80);

/** Caminhos relativos a `/v1/plataforma` (fonte única para a apps/api, a apps/web e os testes). */
export const CAMINHOS_EQUIPE_PLATAFORMA = Object.freeze({
  /** `GET`: `EquipeMacuxi`, com `cache-control: no-store` (os dois perfis; o `perfil` de cada membro só para o superadmin). */
  listar: '/equipe',
  /**
   * `POST` (T-0140-B): `CriarUsuarioEquipeEntrada` → 201 `CriarUsuarioEquipeResposta`, `Idempotency-Key` obrigatória e
   * `CABECALHOS_SENHA_PROVISORIA`; o reenvio com a mesma chave é 409 `CONFLITO` com `detalhes.codigo` = `CODIGOS_IDEMPOTENCIA.jaAtendido` (não cria outra conta nem reexibe a senha).
   */
  criar: '/equipe',
  /** `PATCH` (T-0140-B): `EditarUsuarioEquipeEntrada` → `UsuarioEquipe` com o perfil, no-store. O e-mail é fixo. */
  editar: '/equipe/:id',
  /** `POST` (T-0140-B): `SituacaoUsuarioEquipeEntrada` → `UsuarioEquipe` com o perfil, no-store. */
  situacao: '/equipe/:id/situacao',
  /** `GET` (T-0140-B, só superadmin): `AuditoriaEquipe`, os `LIMITE_AUDITORIA_EQUIPE` eventos mais recentes, no-store. */
  auditoria: '/equipe/auditoria',
});

/** Caminho com o `:id` preenchido (apps/web e testes). */
export function caminhoEquipeComId(caminho: '/equipe/:id' | '/equipe/:id/situacao', id: string): string {
  return caminho.replace(':id', encodeURIComponent(id));
}

export const ACOES_MUTACAO_EQUIPE = ['plataforma.equipe.criar', 'plataforma.equipe.editar', 'plataforma.equipe.situacao'] as const;
export const CODIGO_ULTIMO_ADMIN_EQUIPE = 'ULTIMO_ADMIN_EQUIPE';
export const MENSAGEM_ULTIMO_ADMIN_EQUIPE = 'Mantenha pelo menos um administrador ativo na equipe.';
/**
 * 409 `CONFLITO` do e-mail (normalizado: trim + minúsculas) já usado por outra conta de plataforma, com `campos.email` e
 * `detalhes.codigo` = `CODIGO_EMAIL_EQUIPE_EM_USO` (T-0140-B, W2: separado do `email_em_uso` de tenant e do reenvio da
 * Idempotency-Key, `CODIGOS_IDEMPOTENCIA`).
 */
export const CODIGO_EMAIL_EQUIPE_EM_USO = 'email_equipe_em_uso';
export const MENSAGEM_EMAIL_EQUIPE_EM_USO = 'Este e-mail já está em uso na equipe. Use outro e-mail.';

/** O erro é o e-mail em uso na equipe? Para a apps/web pôr o texto do SDK no campo e-mail, sem literal. */
export function ehEmailEquipeEmUso(status: number, detalhes: { codigo?: unknown } | undefined): boolean {
  return status === 409 && detalhes?.codigo === CODIGO_EMAIL_EQUIPE_EM_USO;
}

/**
 * Situação na lista, calculada pela `plataforma.equipe_listar()` (0092) no vocabulário da `usuario_situacao` (0078), com
 * a troca de senha pendente a mais: `inativo` (desativado pelo operador) vence `bloqueado` (trava de senha errada
 * vigente), que vence `troca_de_senha` (senha provisória ou temporária ainda não trocada); senão `ativo`.
 */
export const SITUACOES_EQUIPE = ['ativo', 'troca_de_senha', 'bloqueado', 'inativo'] as const;
export type SituacaoEquipe = (typeof SITUACOES_EQUIPE)[number];

/** Texto da situação na tela (fonte única da apps/web). */
export const ROTULO_SITUACAO_EQUIPE: Readonly<Record<SituacaoEquipe, string>> = Object.freeze({
  ativo: 'Ativo',
  troca_de_senha: 'Troca de senha pendente',
  bloqueado: 'Bloqueado',
  inativo: 'Inativo',
});

/**
 * Um usuário da equipe na lista. Só estes campos: nunca senha, hash, temporária, segredo nem MFA (o `z.object` descarta
 * o que vier a mais do banco). Os dois perfis aprovados podem ler o e-mail da equipe.
 */
export const UsuarioEquipe = z.object({
  id: IdEquipe,
  nome: z.string().min(1),
  email: EmailUsuario.optional(),
  situacao: z.enum(SITUACOES_EQUIPE),
  /** Opcional na leitura de respostas da API anterior à T-0140-B. */
  perfil: PerfilPlataforma.optional(),
  /** Último login no `/config` (ISO 8601 UTC; a entrada pelo BKO não conta, 0092); `null` = nunca entrou. */
  ultimo_acesso_em: Instante.nullable(),
});
export type UsuarioEquipe = z.infer<typeof UsuarioEquipe>;

/** Matriz aprovada (R-20261128-205823): os dois perfis de plataforma leem o e-mail da equipe; perfil desconhecido, não. */
export function veEmailDaEquipe(perfil: string): boolean {
  return PerfilPlataforma.safeParse(perfil).success;
}

/**
 * Linha da `plataforma.equipe_listar()` (0092): `id, nome, email, situacao, ultimo_acesso`. O que vier a mais (hash,
 * MFA) não é lido; `situacao` fora de `SITUACOES_EQUIPE` falha no contrato (500, erro nosso).
 */
export interface LinhaEquipeBanco {
  id: string;
  nome: string;
  email: string;
  situacao: string;
  ultimo_acesso: Date | string | null;
  /** 0093: preenchido só quando o ator é superadmin (nulo para `consulta_equipe`). */
  perfil?: PerfilPlataforma | null;
}

/** E-mail gravado fora do `EmailUsuario` (cadastro antigo) sai omitido só naquela linha, sem derrubar a lista (como o /eu). */
function emailDaLinha(email: string): { email?: string } {
  const r = EmailUsuario.safeParse(email);
  return r.success ? { email: r.data } : {};
}

/**
 * Projeta a linha do banco. Os dois perfis podem ler o e-mail válido, e a gestão do Administrador também vê o perfil
 * dos membros. A situação ainda é texto do banco e quem chama valida pelo contrato da resposta.
 */
export function usuarioEquipeDaLinha(
  l: LinhaEquipeBanco,
  o: { verEmail: boolean; verPerfil?: boolean },
): { id: string; nome: string; email?: string; situacao: string; perfil?: PerfilPlataforma; ultimo_acesso_em: string | null } {
  return {
    id: l.id,
    nome: l.nome,
    ...(o.verEmail ? emailDaLinha(l.email) : {}),
    situacao: l.situacao,
    ...(o.verPerfil && l.perfil !== undefined && l.perfil !== null ? { perfil: l.perfil } : {}),
    ultimo_acesso_em: l.ultimo_acesso === null ? null : new Date(l.ultimo_acesso).toISOString(),
  };
}

/** Resposta do `GET /v1/plataforma/equipe`, na ordem do banco (por nome). */
export const EquipeMacuxi = z.object({ usuarios: z.array(UsuarioEquipe) });
export type EquipeMacuxi = z.infer<typeof EquipeMacuxi>;

export const CriarUsuarioEquipeEntrada = z.object({ nome: NomeEquipe, email: EmailUsuario, perfil: PerfilPlataforma }).strict();
export type CriarUsuarioEquipeEntrada = z.infer<typeof CriarUsuarioEquipeEntrada>;

export const CriarUsuarioEquipeResposta = z.object({
  usuario: UsuarioEquipe.extend({ perfil: PerfilPlataforma }),
  senha_provisoria: PrimeiroAdminResposta.shape.senha_provisoria,
});
export type CriarUsuarioEquipeResposta = z.infer<typeof CriarUsuarioEquipeResposta>;

export const EditarUsuarioEquipeEntrada = z
  .object({ nome: NomeEquipe.optional(), perfil: PerfilPlataforma.optional() })
  .strict()
  .refine(({ nome, perfil }) => nome !== undefined || perfil !== undefined, 'Informe o nome ou o perfil');
export type EditarUsuarioEquipeEntrada = z.infer<typeof EditarUsuarioEquipeEntrada>;

export const SituacaoUsuarioEquipeEntrada = z.object({ ativo: z.boolean() }).strict();
export type SituacaoUsuarioEquipeEntrada = z.infer<typeof SituacaoUsuarioEquipeEntrada>;

/** A auditoria de equipe expõe identificadores, perfil e situação, conforme a ADR 0012. */
const EstadoAuditoriaEquipe = z.object({ perfil: PerfilPlataforma, ativo: z.boolean() });
const EventoAuditoriaEquipe = z.object({
  id: IdEquipe,
  acao: z.enum(ACOES_MUTACAO_EQUIPE),
  ator_id: IdEquipe.nullable(),
  alvo_id: IdEquipe,
  request_id: z.string().min(1),
  ocorrido_em: Instante,
  antes: EstadoAuditoriaEquipe.nullable(),
  depois: EstadoAuditoriaEquipe,
});
export const LIMITE_AUDITORIA_EQUIPE = 100;
export const AuditoriaEquipe = z.object({ eventos: z.array(EventoAuditoriaEquipe).max(LIMITE_AUDITORIA_EQUIPE) });
export type AuditoriaEquipe = z.infer<typeof AuditoriaEquipe>;
