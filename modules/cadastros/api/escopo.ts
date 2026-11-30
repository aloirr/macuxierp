/**
 * RN-CORE-47: o escopo do ator (quem vê e mexe em quê), num lugar só para os clientes (`rotas.ts`) e a carteira (`carteira.ts`).
 * O perfil decide a abrangência (`escopoDoPerfil`, do core); a equipe vem da `PortaHierarquia` (`escopoDe`, com fallback para `subordinados`).
 */
import { erros, type Sessao } from '@macuxierp/platform-sdk';
import { escopoDoPerfil, type PortaHierarquia } from '@macuxierp/core/contracts';
import type { Dependencias, Repositorios } from './portas';

/** `usuarios` = ids de USUÁRIO da equipe (gerente e supervisor) ou o próprio (vendedor); `vendedores()` os traduz para ids de VENDEDOR. `tudo` = sem restrição. */
export type EscopoDoAtor =
  | { tipo: 'tudo' }
  | { tipo: 'equipe' | 'propria'; usuarios: readonly string[]; vendedores(): Promise<string[]> };

/** Sem a porta ligada (apps/api) não se sabe quem é da equipe: 503 em vez de abrir ou fechar o acesso por engano. */
export function exigirHierarquia(deps: Pick<Dependencias, 'hierarquia'>): PortaHierarquia {
  if (!deps.hierarquia) throw erros.indisponivel('Hierarquia de usuários');
  return deps.hierarquia;
}

export async function escopoDoAtor(deps: Pick<Dependencias, 'hierarquia'>, r: Repositorios, s: Pick<Sessao, 'usuario_id' | 'perfil'>): Promise<EscopoDoAtor> {
  const escopo = escopoDoPerfil(s.perfil);
  if (escopo === 'tudo') return { tipo: 'tudo' };
  const deUsuarios = (usuarios: readonly string[], soAtivos: boolean) => async (): Promise<string[]> =>
    usuarios.length === 0 ? [] : [...(await r.vendedores.vendedoresDosUsuarios(usuarios, { soAtivos })).values()];
  if (escopo === 'propria') return { tipo: 'propria', usuarios: [s.usuario_id], vendedores: deUsuarios([s.usuario_id], true) };
  const h = exigirHierarquia(deps);
  // `escopoDe` é opcional na porta por enquanto: sem ele, cai em `subordinados`.
  const dele = h.escopoDe ? await h.escopoDe({ id: s.usuario_id, perfil: s.perfil }) : null;
  if (dele?.tipo === 'tudo') return { tipo: 'tudo' };
  const usuarios = dele?.tipo === 'equipe' ? dele.ids : await h.subordinados(s.usuario_id);
  return { tipo: 'equipe', usuarios, vendedores: deUsuarios(usuarios, false) };
}
