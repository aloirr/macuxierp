/**
 * Contrato do menu "Acesso" do portal `/config` (v0.3.33, T-0140): a lista da equipe Macuxi ERP (os superadmins), só
 * leitura. Cadastro, edição e perfil ficam para a v0.3.34, com a emenda da ADR 0012 (§4 e §5: hoje o superadmin não tem
 * perfil e só o `operador.sh` cria). Por que aqui: a apps/api monta a rota e a apps/web lê, sem módulo no meio (o
 * superadmin é identidade de plataforma, ADR 0012 §1). Regra 3: tipos só de Zod. Sem Node.
 *
 * LGPD: nome e e-mail da equipe são dado pessoal. Saem só nesta resposta, para quem tem sessão de superadmin, e nunca vão
 * para log, recado nem auditoria.
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';
import { EmailUsuario, Instante } from './portal-config';

/** Caminhos relativos a `/v1/plataforma` (fonte única para a apps/api, a apps/web e os testes). */
export const CAMINHOS_EQUIPE_PLATAFORMA = Object.freeze({
  /** `GET`: `EquipeMacuxi`, com `cache-control: no-store`. */
  listar: '/equipe',
});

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
 * o que vier a mais do banco). `email` só sai para quem tem o perfil `superadmin` (`veEmailDaEquipe`); para os outros
 * perfis o campo não vem.
 */
export const UsuarioEquipe = z.object({
  id: z.string().regex(PADRAO_UUID),
  nome: z.string().min(1),
  email: EmailUsuario.optional(),
  situacao: z.enum(SITUACOES_EQUIPE),
  /** Último login no `/config` (ISO 8601 UTC; a entrada pelo BKO não conta, 0092); `null` = nunca entrou. */
  ultimo_acesso_em: Instante.nullable(),
});
export type UsuarioEquipe = z.infer<typeof UsuarioEquipe>;

/**
 * Quem vê o e-mail da equipe (PO, 28/11 11h10): só o perfil `superadmin`. Até a emenda da ADR 0012 (perfis da equipe,
 * v0.3.34) toda sessão do `/config` é de superadmin, e a API passa `'superadmin'`; com os perfis, passa o da sessão.
 */
export function veEmailDaEquipe(perfil: string): boolean {
  return perfil === 'superadmin';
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
}

/** E-mail gravado fora do `EmailUsuario` (cadastro antigo) sai omitido só naquela linha, sem derrubar a lista (como o /eu). */
function emailDaLinha(email: string): { email?: string } {
  const r = EmailUsuario.safeParse(email);
  return r.success ? { email: r.data } : {};
}

/**
 * Monta o candidato a `UsuarioEquipe` só com os campos do contrato, com o e-mail só quando `verEmail` e válido. A situação ainda é
 * texto do banco: quem chama valida pelo `EquipeMacuxi`.
 */
export function usuarioEquipeDaLinha(
  l: LinhaEquipeBanco,
  o: { verEmail: boolean },
): { id: string; nome: string; email?: string; situacao: string; ultimo_acesso_em: string | null } {
  return {
    id: l.id,
    nome: l.nome,
    ...(o.verEmail ? emailDaLinha(l.email) : {}),
    situacao: l.situacao,
    ultimo_acesso_em: l.ultimo_acesso === null ? null : new Date(l.ultimo_acesso).toISOString(),
  };
}

/** Teto da lista: a equipe é pequena; acima disso a resposta é erro nosso (500), nunca lista cortada em silêncio. */
export const LIMITE_EQUIPE = 500;

/** Resposta do `GET /v1/plataforma/equipe`, na ordem do banco (por nome). */
export const EquipeMacuxi = z.object({ usuarios: z.array(UsuarioEquipe).max(LIMITE_EQUIPE) });
export type EquipeMacuxi = z.infer<typeof EquipeMacuxi>;
