/**
 * Hierarquia de usuários (ADR 0025, T-0151): superior imediato, gerente herdado e usuário sem acesso.
 * Funções puras; a API revalida e o banco defende (gatilho `usuario_sem_ciclo`, CHECKs de acesso).
 */
import { escopoDoPerfil, NIVEL_HIERARQUIA, PERFIS_SEM_ACESSO_PERMITIDO, type EscopoDaEquipe, type Perfil } from '../contracts';

export type RecusaHierarquia = { ok: false; status: 422; mensagem: string };
export type AvaliacaoHierarquia = { ok: true } | RecusaHierarquia;

export const MENSAGEM_CICLO = 'Esse superior criaria um ciclo na hierarquia.';
export const MENSAGEM_EMAIL_DO_ACESSO = 'Informe o e-mail para dar acesso ao sistema.';
export const MENSAGEM_SEM_ACESSO_NAO_PERMITIDO = 'Esse perfil precisa de acesso ao sistema.';
export const MENSAGEM_SEM_SUPERIOR = 'Esse perfil não tem superior.';
export const MENSAGEM_USUARIO_SEM_ACESSO = 'Esse usuário não acessa o sistema.';

const recusa = (mensagem: string): RecusaHierarquia => ({ ok: false, status: 422, mensagem });

/** RN-CORE-43: perfis aceitos como superior (níveis acima do perfil, do menor para o maior). */
export function superioresAceitos(perfil: Perfil): Perfil[] {
  const nivel = NIVEL_HIERARQUIA[perfil];
  if (nivel === null) return [];
  return (Object.keys(NIVEL_HIERARQUIA) as Perfil[])
    .filter((p) => (NIVEL_HIERARQUIA[p] ?? 0) > nivel)
    .sort((a, b) => (NIVEL_HIERARQUIA[a] ?? 0) - (NIVEL_HIERARQUIA[b] ?? 0));
}

function listaDePerfis(perfis: readonly string[]): string {
  return perfis.length < 2 ? (perfis[0] ?? '') : `${perfis.slice(0, -1).join(', ')} ou ${perfis[perfis.length - 1]}`;
}

export interface CandidatoSuperior {
  id: string;
  perfil: Perfil;
  ativo: boolean;
  excluido: boolean;
}

/** O candidato serve de superior do perfil dado? (perfil, ativo e vivo; o ciclo é outra checagem.) */
export function superiorValido(perfilDoUsuario: Perfil, c: CandidatoSuperior): boolean {
  return c.ativo && !c.excluido && superioresAceitos(perfilDoUsuario).includes(c.perfil);
}

/**
 * RN-CORE-43 e RN-CORE-44. `abaixo` = ids de todos os subordinados vivos do usuário (diretos e indiretos),
 * vindos da porta; superior que esteja entre eles fecha ciclo. 422 "Escolha um superior com perfil {perfis aceitos}." ou 422 de ciclo.
 */
export function avaliarSuperior(p: {
  usuario: { id: string; perfil: Perfil };
  superior: CandidatoSuperior | null;
  abaixo: readonly string[];
}): AvaliacaoHierarquia {
  if (!p.superior) return { ok: true };
  if (p.superior.id === p.usuario.id || p.abaixo.includes(p.superior.id)) return recusa(MENSAGEM_CICLO);
  const aceitos = superioresAceitos(p.usuario.perfil);
  if (aceitos.length === 0) return recusa(MENSAGEM_SEM_SUPERIOR);
  if (!superiorValido(p.usuario.perfil, p.superior)) return recusa(`Escolha um superior com perfil ${listaDePerfis(aceitos)}.`);
  return { ok: true };
}

/** RN-CORE-43: trocar perfil, inativar ou excluir quem tem subordinados vivos é recusado. */
export function avaliarTrocaComSubordinados(p: { subordinados_vivos: number; muda_perfil: boolean; inativa_ou_exclui: boolean }): AvaliacaoHierarquia {
  if (p.subordinados_vivos > 0 && (p.muda_perfil || p.inativa_ou_exclui)) {
    return recusa(`Troque o superior dos ${p.subordinados_vivos} subordinados antes.`);
  }
  return { ok: true };
}

interface EloDaCadeia {
  id: string;
  perfil: Perfil;
}

function daCadeia(cadeia: readonly EloDaCadeia[], perfil: Perfil): string | null {
  // RN-CORE-45: só o superior e o superior do superior contam.
  return cadeia.slice(0, 2).find((e) => e.perfil === perfil)?.id ?? null;
}

/** RN-CORE-45: `cadeia` = [superior, superior do superior]. O gerente nunca é digitado. */
export function gerenteHerdado(cadeia: readonly EloDaCadeia[]): string | null {
  return daCadeia(cadeia, 'gerente');
}

/** RN-CORE-45: o supervisor do momento, pela mesma regra com o perfil supervisor. */
export function supervisorDoMomento(cadeia: readonly EloDaCadeia[]): string | null {
  return daCadeia(cadeia, 'supervisor');
}

/** RN-CORE-46: sem acesso só nos perfis permitidos; com acesso, o e-mail é obrigatório. */
export function avaliarAcesso(p: { perfil: Perfil; acessa_sistema: boolean; email: string | null | undefined }): AvaliacaoHierarquia {
  if (!p.acessa_sistema) {
    return (PERFIS_SEM_ACESSO_PERMITIDO as readonly string[]).includes(p.perfil) ? { ok: true } : recusa(MENSAGEM_SEM_ACESSO_NAO_PERMITIDO);
  }
  return p.email && p.email.trim() !== '' ? { ok: true } : recusa(MENSAGEM_EMAIL_DO_ACESSO);
}

/**
 * RN-CORE-47: quem vê o quê. Gerente e supervisor veem só a equipe (subordinados diretos e indiretos, `ids` vindos da
 * porta); vendedor, só a própria carteira; os demais perfis, tudo.
 */
export function escopoDaEquipe(ator: { id: string; perfil: Perfil }, subordinados: readonly string[]): EscopoDaEquipe {
  const escopo = escopoDoPerfil(ator.perfil);
  if (escopo === 'equipe') return { tipo: 'equipe', ids: [...subordinados] };
  if (escopo === 'propria') return { tipo: 'propria', id: ator.id };
  return { tipo: 'tudo' };
}
