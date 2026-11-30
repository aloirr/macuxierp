import type { ModuloId } from '@macuxierp/platform-sdk';

/**
 * Seções de Parâmetros (T-0152, SIM-MENU, N7 a): uma página por assunto em `/parametros/<slug>`. Cada seção grava só os parâmetros do módulo dono,
 * então só aparece com a licença dele (RN-CORE-02). O conteúdo entra na etapa seguinte; hoje a página é a casca.
 */
export interface SecaoParametros {
  slug: string;
  rotulo: string;
  modulo: ModuloId;
}

export const SECOES_PARAMETROS: readonly SecaoParametros[] = [
  { slug: 'geral', rotulo: 'Geral', modulo: 'core' },
  { slug: 'vendas-pedido', rotulo: 'Vendas e pedido', modulo: 'pedido' },
  { slug: 'faturamento-nfe', rotulo: 'Faturamento e NF-e', modulo: 'faturamento' },
  { slug: 'fiscal', rotulo: 'Fiscal', modulo: 'fiscal' },
  { slug: 'integracao', rotulo: 'Integração', modulo: 'integracao-fdv' },
  { slug: 'cadastros', rotulo: 'Cadastros', modulo: 'cadastros' },
  { slug: 'carteira', rotulo: 'Carteira', modulo: 'cadastros' },
];

export const rotaParametros = (slug: string): string => `/parametros/${slug}`;
export const secaoDeParametros = (slug: string): SecaoParametros | undefined => SECOES_PARAMETROS.find((s) => s.slug === slug);

/** Parâmetro é ajuste da empresa: só o administrador vê o grupo (a API revalida em toda rota). */
export const PERFIL_DOS_PARAMETROS = 'administrador';
