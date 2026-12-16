/**
 * Contrato do menu "Acesso" do portal `/config` (T-0140-B, ADR 0012). A gestão da equipe é de plataforma.
 * A apps/api e a apps/web usam os mesmos contratos Zod.
 *
 * LGPD: nome e e-mail da equipe são dado pessoal. Saem só nesta resposta, para quem tem sessão de superadmin, e nunca vão
 * para log, recado nem auditoria.
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';
import { SenhaConfirmacao } from './confirmar-senha';
import { PerfilPlataforma, PerfilPlataformaDaTela } from './perfis-plataforma';
import { DataNascimentoIso } from './esqueci-senha';
import { EmailUsuario, Instante, EmailEnviadoResposta } from './portal-config';

const IdEquipe = z.string().regex(PADRAO_UUID);
const NomeEquipe = z.string().trim().min(2).max(80);

/** Caminhos relativos a `/v1/plataforma` (fonte única para a apps/api, a apps/web e os testes). */
export const CAMINHOS_EQUIPE_PLATAFORMA = Object.freeze({
  /** `GET`: `EquipeMacuxi`, com `cache-control: no-store` (os dois perfis; o `perfil` de cada membro só para o superadmin). */
  listar: '/equipe',
  /**
   * `POST` (T-0140-B; sem senha na resposta desde a T-0165, RN-CORE-58): `CriarUsuarioEquipeEntrada` → 201
   * `CriarUsuarioEquipeEnviada` (a temporária de 24 h vai só ao e-mail de boas-vindas), `Idempotency-Key` obrigatória e
   * no-store; o reenvio com a mesma chave é 409 `CONFLITO` com `detalhes.codigo` = `CODIGOS_IDEMPOTENCIA.jaAtendido`
   * (não cria outra conta nem manda outro e-mail).
   */
  criar: '/equipe',
  /**
   * `PATCH` (T-0140-B; e-mail na T-0165, RN-CORE-56): `EditarUsuarioEquipeEntrada` → `UsuarioEquipe` com o perfil,
   * no-store. Com `email`, a `senha_confirmacao` de quem edita é obrigatória (400 em `campos.senha_confirmacao`; 429 no
   * limite da RN-CORE-42) e o e-mail antigo recebe o aviso. 409 `CONFLITO` `email_atual_divergente` se o e-mail mudou
   * entre a leitura e a escrita (recarregar).
   */
  editar: '/equipe/:id',
  /**
   * `POST` (T-0165, RN-CORE-57): sem corpo → `EmailEnviadoResposta`, no-store. Manda ao titular uma temporária de 24 h;
   * 429 nos `LIMITES_ENVIO_SENHA_TEMPORARIA`; 403 `HIERARQUIA` sobre o Master, nível acima ou a própria conta; 422
   * `REGRA_PLATAFORMA` `alvo_inativo`.
   */
  senhaTemporaria: '/equipe/:id/senha-temporaria',
  /** `POST` (T-0140-B): `SituacaoUsuarioEquipeEntrada` → `UsuarioEquipe` com o perfil, no-store. */
  situacao: '/equipe/:id/situacao',
  /** `GET` (T-0140-B, só superadmin): `AuditoriaEquipe`, os `LIMITE_AUDITORIA_EQUIPE` eventos mais recentes, no-store. */
  auditoria: '/equipe/auditoria',
});

/** Caminho com o `:id` preenchido (apps/web e testes). */
export function caminhoEquipeComId(caminho: '/equipe/:id' | '/equipe/:id/situacao' | '/equipe/:id/senha-temporaria', id: string): string {
  return caminho.replace(':id', encodeURIComponent(id));
}

export const ACOES_MUTACAO_EQUIPE = [
  'plataforma.equipe.criar',
  'plataforma.equipe.editar',
  'plataforma.equipe.situacao',
  // T-0165 (RN-CORE-56 e 57): gravadas pela `equipe_editar` (de 8 argumentos) e pela `equipe_enviar_senha_temporaria` da 0110
  'plataforma.equipe.trocar_email',
  'plataforma.equipe.enviar_senha_temporaria',
] as const;
/** As ações da aba Auditoria da equipe: as de mutação e a migração D1 da 0110 (`plataforma.equipe.migrar_perfil`, sem autor). */
export const ACOES_AUDITORIA_EQUIPE = [...ACOES_MUTACAO_EQUIPE, 'plataforma.equipe.migrar_perfil'] as const;
export const CODIGO_ULTIMO_ADMIN_EQUIPE = 'ULTIMO_ADMIN_EQUIPE';
export const MENSAGEM_ULTIMO_ADMIN_EQUIPE = 'Mantenha pelo menos um administrador ativo na equipe.';
/**
 * 409 `CONFLITO` do e-mail (normalizado: trim + minúsculas) já usado por outra conta de plataforma, com `campos.email` e
 * `detalhes.codigo` = `CODIGO_EMAIL_EQUIPE_EM_USO` (T-0140-B, W2: separado do `email_em_uso` de tenant e do reenvio da
 * Idempotency-Key, `CODIGOS_IDEMPOTENCIA`).
 */
export const CODIGO_EMAIL_EQUIPE_EM_USO = 'email_equipe_em_uso';
export const MENSAGEM_EMAIL_EQUIPE_EM_USO = 'Este e-mail já está em uso na equipe. Use outro e-mail.';

/**
 * 409 `CONFLITO` da troca de e-mail quando o e-mail do alvo mudou entre a leitura e a escrita (`MXS17` da 0110, T-0165):
 * a tela recarrega o usuário e pede de novo.
 */
export const CODIGO_EMAIL_ATUAL_DIVERGENTE = 'email_atual_divergente';
export const MENSAGEM_EMAIL_ATUAL_DIVERGENTE = 'O e-mail deste usuário mudou. Recarregue e tente de novo.';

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

const DataNascimentoEquipe = DataNascimentoIso;

const EmailRecuperacaoEquipe = z
  .union([EmailUsuario, z.literal('')])
  .transform((v) => (v === '' ? null : v))
  .nullable();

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
  data_nascimento: DataNascimentoEquipe.nullable().optional(),
  email_recuperacao: EmailUsuario.nullable().optional(),
  permanente: z.boolean().optional(),
  /** Último login no `/config` (ISO 8601 UTC; a entrada pelo BKO não conta, 0092); `null` = nunca entrou. */
  ultimo_acesso_em: Instante.nullable(),
});
export type UsuarioEquipe = z.infer<typeof UsuarioEquipe>;

/** Matriz aprovada (R-20261128-205823): os perfis de plataforma leem o e-mail da equipe; perfil desconhecido, não. */
export function veEmailDaEquipe(perfil: string): boolean {
  return PerfilPlataforma.safeParse(perfil).success;
}

/**
 * Linha da `plataforma.equipe_listar()` / `equipe_listar_completo()`: `id, nome, email, situacao, ultimo_acesso`.
 */
export interface LinhaEquipeBanco {
  id: string;
  nome: string;
  email: string;
  situacao: string;
  ultimo_acesso: Date | string | null;
  /** 0093/0110: preenchido só quando o ator é Master ou Administrador (nulo para o Analista). */
  perfil?: PerfilPlataforma | null;
  data_nascimento?: Date | string | null;
  email_recuperacao?: string | null;
  permanente?: boolean | null;
}

/** E-mail gravado fora do `EmailUsuario` (cadastro antigo) sai omitido só naquela linha, sem derrubar a lista (como o /eu). */
function emailDaLinha(email: string): { email?: string } {
  const r = EmailUsuario.safeParse(email);
  return r.success ? { email: r.data } : {};
}

function dataNascimentoIsoDaLinha(dn: Date | string | null | undefined): string | null | undefined {
  if (dn === undefined) return undefined;
  if (dn === null) return null;
  if (dn instanceof Date) return dn.toISOString().slice(0, 10);
  const s = String(dn).trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1]! : null;
}

/**
 * Projeta a linha do banco. Os dois perfis podem ler o e-mail válido, e a gestão do Administrador também vê o perfil
 * dos membros. A situação ainda é texto do banco e quem chama valida pelo contrato da resposta.
 */
export function usuarioEquipeDaLinha(
  l: LinhaEquipeBanco,
  o: { verEmail: boolean; verPerfil?: boolean },
): {
  id: string;
  nome: string;
  email?: string;
  situacao: string;
  perfil?: PerfilPlataforma;
  data_nascimento?: string | null;
  email_recuperacao?: string | null;
  permanente?: boolean;
  ultimo_acesso_em: string | null;
} {
  const dn = dataNascimentoIsoDaLinha(l.data_nascimento);
  const emailRec =
    l.email_recuperacao === undefined
      ? undefined
      : l.email_recuperacao === null
        ? null
        : EmailUsuario.safeParse(l.email_recuperacao).success
          ? l.email_recuperacao.trim().toLowerCase()
          : null;
  return {
    id: l.id,
    nome: l.nome,
    ...(o.verEmail ? emailDaLinha(l.email) : {}),
    situacao: l.situacao,
    ...(o.verPerfil && l.perfil !== undefined && l.perfil !== null ? { perfil: l.perfil } : {}),
    ...(dn !== undefined ? { data_nascimento: dn } : {}),
    ...(o.verEmail && emailRec !== undefined ? { email_recuperacao: emailRec } : {}),
    ...(l.permanente !== undefined && l.permanente !== null ? { permanente: l.permanente } : {}),
    ultimo_acesso_em: l.ultimo_acesso === null ? null : new Date(l.ultimo_acesso).toISOString(),
  };
}

/** Resposta do `GET /v1/plataforma/equipe`, na ordem do banco (por nome). */
export const EquipeMacuxi = z.object({ usuarios: z.array(UsuarioEquipe) });
export type EquipeMacuxi = z.infer<typeof EquipeMacuxi>;

/** `POST /equipe`: o perfil só entre os da tela (o Master nunca, RN-CORE-53). */
export const CriarUsuarioEquipeEntrada = z
  .object({
    nome: NomeEquipe,
    email: EmailUsuario,
    perfil: PerfilPlataformaDaTela,
    data_nascimento: DataNascimentoEquipe.nullable().optional(),
    email_recuperacao: EmailRecuperacaoEquipe.optional(),
  })
  .strict()
  .refine(
    (d) => !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
    { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
  );
export type CriarUsuarioEquipeEntrada = z.infer<typeof CriarUsuarioEquipeEntrada>;

/**
 * @deprecated Resposta da API anterior à T-0165 (com a senha exibida). A API da T-0165 responde `CriarUsuarioEquipeEnviada`;
 * sai quando a apps/web trocar (E4 da T-0165, engenheiro-apps).
 */
export const CriarUsuarioEquipeResposta = z.object({
  usuario: UsuarioEquipe.extend({ perfil: PerfilPlataforma }),
  senha_provisoria: z.string().min(16).max(64),
});
export type CriarUsuarioEquipeResposta = z.infer<typeof CriarUsuarioEquipeResposta>;

/**
 * Resposta das rotas que mandam a senha temporária por e-mail (RN-CORE-58): nenhuma devolve senha de terceiro. Vale para
 * `POST /equipe/:id/senha-temporaria` e para as rotas do `/config` e do BKO que criam ou redefinem a senha de alguém.
 */
export { EmailEnviadoResposta };

/** 201 do `POST /equipe` (T-0165): a conta criada e `email_enviado` (boas-vindas com a temporária de 24 h). Sem senha. */
export const CriarUsuarioEquipeEnviada = EmailEnviadoResposta.extend({ usuario: UsuarioEquipe.extend({ perfil: PerfilPlataforma }) });
export type CriarUsuarioEquipeEnviada = z.infer<typeof CriarUsuarioEquipeEnviada>;

/** Os campos do editar que o `executar` recebe (a `senha_confirmacao` já foi separada e conferida pela apps/api). */
const CamposEditarEquipe = z
  .object({
    nome: NomeEquipe.optional(),
    perfil: PerfilPlataformaDaTela.optional(),
    email: EmailUsuario.optional(),
    data_nascimento: DataNascimentoEquipe.nullable().optional(),
    email_recuperacao: EmailRecuperacaoEquipe.optional(),
  })
  .strict();
const algumCampo = ({
  nome,
  perfil,
  email,
  data_nascimento,
  email_recuperacao,
}: {
  nome?: string | undefined;
  perfil?: string | undefined;
  email?: string | undefined;
  data_nascimento?: string | null | undefined;
  email_recuperacao?: string | null | undefined;
}) =>
  nome !== undefined ||
  perfil !== undefined ||
  email !== undefined ||
  data_nascimento !== undefined ||
  email_recuperacao !== undefined;
const MENSAGEM_ALGUM_CAMPO = 'Informe o nome, o perfil, o e-mail, a data de nascimento ou o e-mail de recuperação';

/**
 * O que a apps/web manda no `PATCH /equipe/:id` (T-0165): nome, perfil (só os da tela) e/ou e-mail; com `email`, a
 * `senha_confirmacao` de quem edita (RN-CORE-56). O e-mail da própria conta fica fora (D7: a API responde 403 `HIERARQUIA`).
 */
export const EditarUsuarioEquipeEntrada = CamposEditarEquipe.extend({ senha_confirmacao: SenhaConfirmacao.optional() })
  .strict()
  .refine(algumCampo, MENSAGEM_ALGUM_CAMPO)
  .refine(({ email, senha_confirmacao }) => email === undefined || senha_confirmacao !== undefined, {
    message: 'Confirme a sua senha para trocar o e-mail',
    path: ['senha_confirmacao'],
  })
  .refine(
    (d) => !d.email || !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
    { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
  );
export type EditarUsuarioEquipeEntrada = z.infer<typeof EditarUsuarioEquipeEntrada>;

/** O corpo que a ROTA valida (sem a `senha_confirmacao`, que a apps/api separa antes: `separarSenhaConfirmacao`). */
export const EditarUsuarioEquipeCorpo = CamposEditarEquipe.refine(algumCampo, MENSAGEM_ALGUM_CAMPO).refine(
  (d) => !d.email || !d.email_recuperacao || d.email_recuperacao.toLowerCase() !== d.email.toLowerCase(),
  { path: ['email_recuperacao'], message: 'O e-mail de recuperação não pode ser igual ao e-mail de acesso.' },
);
export type EditarUsuarioEquipeCorpo = z.infer<typeof EditarUsuarioEquipeCorpo>;

export const SituacaoUsuarioEquipeEntrada = z.object({ ativo: z.boolean() }).strict();
export type SituacaoUsuarioEquipeEntrada = z.infer<typeof SituacaoUsuarioEquipeEntrada>;

/**
 * A auditoria de equipe expõe identificadores, perfil e situação, conforme a ADR 0012. T-0165 (0110): `trocar_email` e
 * `enviar_senha_temporaria` vêm com `antes` e `depois` nulos (a tela mostra "E-mail alterado" e "Senha temporária
 * enviada"; o HMAC nunca sai); a `migrar_perfil` (D1) vem sem `ativo` e sem autor.
 */
const EstadoAuditoriaEquipe = z.object({ perfil: PerfilPlataforma, ativo: z.boolean().nullable() });
const EventoAuditoriaEquipe = z.object({
  id: IdEquipe,
  acao: z.enum(ACOES_AUDITORIA_EQUIPE),
  ator_id: IdEquipe.nullable(),
  alvo_id: IdEquipe,
  request_id: z.string().min(1),
  ocorrido_em: Instante,
  antes: EstadoAuditoriaEquipe.nullable(),
  depois: EstadoAuditoriaEquipe.nullable(),
});
export const LIMITE_AUDITORIA_EQUIPE = 100;
export const AuditoriaEquipe = z.object({ eventos: z.array(EventoAuditoriaEquipe).max(LIMITE_AUDITORIA_EQUIPE) });
export type AuditoriaEquipe = z.infer<typeof AuditoriaEquipe>;
