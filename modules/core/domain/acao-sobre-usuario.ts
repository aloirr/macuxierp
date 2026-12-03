/**
 * Hierarquia dos usuários do cliente (RN-CORE-54, T-0165; ADR 0012 §1-C §3). Função pura; a API revalida em toda rota que
 * age sobre outro usuário. O banco da plataforma defende a equipe (MXS16); aqui é só o tenant.
 */
import type { Perfil } from '../contracts';

/** Níveis: administrador 4 > gerente 3 > supervisor 2 > demais perfis 1. */
export function nivelDoPerfilCliente(perfil: Perfil): 1 | 2 | 3 | 4 {
  if (perfil === 'administrador') return 4;
  if (perfil === 'gerente') return 3;
  if (perfil === 'supervisor') return 2;
  return 1;
}

/**
 * `criar` e `conceder` olham o perfil concedido (o `alvo.perfil` é o novo perfil); `conceder` também olha quem a pessoa
 * é hoje (`perfil_atual`). `inativar` vale para inativar e reativar (situação); `excluir` é a exclusão lógica.
 */
export const ACOES_SOBRE_USUARIO_CLIENTE = Object.freeze(['criar', 'conceder', 'editar', 'inativar', 'excluir', 'trocar_email', 'enviar_senha_temporaria'] as const);
export type AcaoSobreUsuarioCliente = (typeof ACOES_SOBRE_USUARIO_CLIENTE)[number];

export const MOTIVOS_HIERARQUIA_CLIENTE = Object.freeze(['nivel_acima', 'perfil_acima', 'ultimo_administrador', 'propria_conta'] as const);
export type MotivoHierarquiaCliente = (typeof MOTIVOS_HIERARQUIA_CLIENTE)[number];
export type ResultadoHierarquiaCliente = { ok: true } | { ok: false; motivo: MotivoHierarquiaCliente };

export const MENSAGEM_HIERARQUIA_CLIENTE = 'Você não pode agir sobre este usuário.';

export interface AtorUsuarioCliente {
  id: string;
  perfil: Perfil;
}

export interface AlvoUsuarioCliente {
  /** Ausente em `criar`. */
  id?: string | undefined;
  /** O perfil do alvo; em `criar` e `conceder`, o perfil concedido. */
  perfil: Perfil;
  /** `conceder`: o perfil que a pessoa tem hoje. */
  perfil_atual?: Perfil | undefined;
  /** RN-CORE-01: o alvo é o único administrador ativo (a API conta sob trava). */
  ultimo_administrador_ativo?: boolean | undefined;
}

/**
 * RN-CORE-54, na ordem: (1) quem é o alvo hoje não está acima do ator; (2) o perfil concedido não está acima do do ator;
 * (3) RN-CORE-01: o último administrador ativo não sai de administrador nem de ativo; (4) ninguém muda o próprio perfil
 * nem a própria situação, nem troca o próprio e-mail, nem envia a si mesmo a senha temporária (D7); editar o resto de si
 * segue permitido. O administrador age sobre outro administrador.
 */
export function podeAgirSobreUsuarioCliente(ator: AtorUsuarioCliente, alvo: AlvoUsuarioCliente, acao: AcaoSobreUsuarioCliente): ResultadoHierarquiaCliente {
  const nivelAtor = nivelDoPerfilCliente(ator.perfil);
  const concede = acao === 'criar' || acao === 'conceder';
  const atual = acao === 'conceder' ? (alvo.perfil_atual ?? alvo.perfil) : alvo.perfil;
  if (acao !== 'criar' && nivelDoPerfilCliente(atual) > nivelAtor) return { ok: false, motivo: 'nivel_acima' };
  if (concede && nivelDoPerfilCliente(alvo.perfil) > nivelAtor) return { ok: false, motivo: 'perfil_acima' };
  const saiDeAdministrador = acao === 'inativar' || acao === 'excluir' || (acao === 'conceder' && alvo.perfil !== 'administrador');
  if (saiDeAdministrador && alvo.ultimo_administrador_ativo === true) return { ok: false, motivo: 'ultimo_administrador' };
  const sobreSi = alvo.id !== undefined && alvo.id.toLowerCase() === ator.id.toLowerCase();
  if (sobreSi && acao !== 'editar' && acao !== 'criar') return { ok: false, motivo: 'propria_conta' };
  return { ok: true };
}
