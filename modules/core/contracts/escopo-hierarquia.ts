/**
 * RN-CORE-47: quem vê o quê, numa função única e pura que os outros módulos importam (só `contracts`).
 * Gerente e supervisor = equipe; vendedor = própria; administrador e perfis sem equipe = tudo.
 */
import type { Perfil } from '@macuxierp/platform-sdk';

export type EscopoDoPerfil = 'tudo' | 'equipe' | 'propria';

/** RN-CORE-47: a abrangência do perfil. */
export function escopoDoPerfil(perfil: Perfil): EscopoDoPerfil {
  if (perfil === 'gerente' || perfil === 'supervisor') return 'equipe';
  if (perfil === 'vendedor') return 'propria';
  return 'tudo';
}

/** RN-CORE-47 (H6): quem enxerga o cliente sem vendedor: administrador, perfis de escopo "tudo" e gerente. */
export function veClienteSemVendedor(perfil: Perfil): boolean {
  return perfil === 'gerente' || escopoDoPerfil(perfil) === 'tudo';
}

/** RN-CORE-47: o filtro de ids do escopo (equipe = ids, própria = [id], tudo = undefined, sem restrição). */
export function restritoA(escopo: { tipo: 'tudo' } | { tipo: 'equipe'; ids: readonly string[] } | { tipo: 'propria'; id: string }): string[] | undefined {
  if (escopo.tipo === 'equipe') return [...escopo.ids];
  if (escopo.tipo === 'propria') return [escopo.id];
  return undefined;
}
