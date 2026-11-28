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

/** Situação na lista: `bloqueado` = travado por senha errada (`bloqueado_ate` no futuro); `inativo` = desativado pelo operador. */
export const SITUACOES_EQUIPE = ['ativo', 'bloqueado', 'inativo'] as const;
export type SituacaoEquipe = (typeof SITUACOES_EQUIPE)[number];

/** Texto da situação na tela (fonte única da apps/web). */
export const ROTULO_SITUACAO_EQUIPE: Readonly<Record<SituacaoEquipe, string>> = Object.freeze({
  ativo: 'Ativo',
  bloqueado: 'Bloqueado',
  inativo: 'Inativo',
});

/**
 * A situação a partir da linha do banco (`plataforma.equipe_listar()`, 0092): inativo vence bloqueado (quem foi desativado
 * não entra nem depois da trava), e a trava só vale enquanto `bloqueado_ate` estiver no futuro.
 */
export function situacaoEquipe(l: { ativo: boolean; bloqueado_ate: Date | string | null }, agora: Date): SituacaoEquipe {
  if (!l.ativo) return 'inativo';
  if (l.bloqueado_ate !== null && new Date(l.bloqueado_ate).getTime() > agora.getTime()) return 'bloqueado';
  return 'ativo';
}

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
  /** Último uso de uma sessão do `/config` (ISO 8601 UTC); `null` = nunca entrou. */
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

/** Linha da `plataforma.equipe_listar()` (0092) que a API recebe; o que vier a mais (hash, MFA) não é lido. */
export interface LinhaEquipeBanco {
  id: string;
  nome: string;
  email: string;
  ativo: boolean;
  bloqueado_ate: Date | string | null;
  ultimo_acesso_em: Date | string | null;
}

/** Monta o `UsuarioEquipe` só com os campos do contrato, com o e-mail só quando `verEmail`. */
export function usuarioEquipeDaLinha(l: LinhaEquipeBanco, agora: Date, o: { verEmail: boolean }): UsuarioEquipe {
  return {
    id: l.id,
    nome: l.nome,
    ...(o.verEmail ? { email: l.email } : {}),
    situacao: situacaoEquipe(l, agora),
    ultimo_acesso_em: l.ultimo_acesso_em === null ? null : new Date(l.ultimo_acesso_em).toISOString(),
  };
}

/** Teto da lista: a equipe é pequena; acima disso a resposta é erro nosso (500), nunca lista cortada em silêncio. */
export const LIMITE_EQUIPE = 500;

/** Resposta do `GET /v1/plataforma/equipe`, na ordem do banco (por nome). */
export const EquipeMacuxi = z.object({ usuarios: z.array(UsuarioEquipe).max(LIMITE_EQUIPE) });
export type EquipeMacuxi = z.infer<typeof EquipeMacuxi>;
