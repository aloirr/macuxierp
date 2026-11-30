import type { EuPlataforma, PermissaoPlataforma } from '@macuxierp/platform-sdk';
import { redirect } from 'next/navigation';
import { euPlataforma } from './api';
import { ConfigNaoAutenticado } from './erros';
import { ROTA_ACESSO } from './menu-config';
import { ROTA_ENCERRAR } from './sessao';

/** Rota de quem só tem Acesso (a Consulta de equipe): Empresas e Integrações levam para cá. */
export { ROTA_ACESSO } from './menu-config';

/**
 * Guarda da página (T-0140-B): sem a permissão de navegação, vai ao Acesso em vez de abrir uma tela que a API recusaria (403).
 * `permissoes` ausente = API anterior, tudo liberado. A API revalida cada chamada: esta guarda só poupa a tela de erro.
 */
export async function exigirPermissaoConfig(permissao: PermissaoPlataforma, token: string): Promise<EuPlataforma> {
  let eu: EuPlataforma;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    throw e;
  }
  if (eu.permissoes !== undefined && !eu.permissoes.includes(permissao)) redirect(ROTA_ACESSO);
  return eu;
}
