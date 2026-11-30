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
  { slug: 'vendas-e-pedido', rotulo: 'Vendas e pedido', modulo: 'pedido' },
  { slug: 'faturamento-e-nfe', rotulo: 'Faturamento e NF-e', modulo: 'faturamento' },
  { slug: 'fiscal', rotulo: 'Fiscal', modulo: 'fiscal' },
  { slug: 'integracao', rotulo: 'Integração', modulo: 'integracao-fdv' },
  { slug: 'cadastros', rotulo: 'Cadastros', modulo: 'cadastros' },
  { slug: 'carteira', rotulo: 'Carteira', modulo: 'cadastros' },
];

/** Slugs que a primeira entrega usou (T-0152, etapa 1) e o desenho trocou pelos canônicos: o link salvo continua valendo (308). */
export const SLUGS_ANTIGOS_PARAMETROS: Readonly<Record<string, string>> = {
  'vendas-pedido': 'vendas-e-pedido',
  'faturamento-nfe': 'faturamento-e-nfe',
};

/** Redirecionamentos 308 dos slugs antigos para os novos, com o `?` acompanhando (entram no `next.config.ts`). */
export function redirecionamentosParametros(): { source: string; destination: string; permanent: true }[] {
  return Object.entries(SLUGS_ANTIGOS_PARAMETROS).map(([antigo, novo]) => ({ source: rotaParametros(antigo), destination: rotaParametros(novo), permanent: true as const }));
}

export const rotaParametros = (slug: string): string => `/parametros/${slug}`;
export const secaoDeParametros = (slug: string): SecaoParametros | undefined => SECOES_PARAMETROS.find((s) => s.slug === slug);

/** Parâmetro é ajuste da empresa: só o administrador vê o grupo (a API revalida em toda rota). */
export const PERFIL_DOS_PARAMETROS = 'administrador';
