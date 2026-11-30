import type { Perfil } from '@macuxierp/platform-sdk';
import type { GrupoMenu } from './menu';
import { PAGINAS_REGISTRADAS, ROTAS_SEM_TELA, paginaVisivel, type PaginaRegistrada } from './paginas';
import type { TelaForaDoMenu } from './trilha';

/**
 * T-0149 (servidor): as telas que o perfil abre e que não são a própria tela do item de menu, cada uma com o `href` do item a que pertence:
 * detalhe e "novo" (`ocultaNoMenu`), o Ambiente fiscal e as seções de um item com rota própria (ex.: "EPEC pendentes", em Notas fiscais).
 * Sai da mesma lista de páginas do menu (sem lista por tela) e vai serializada ao cliente, que monta a trilha a cada navegação sem
 * importar `paginas.ts`.
 */
export function telasForaDoMenu(menu: readonly GrupoMenu[], perfil: Perfil, paginas: readonly PaginaRegistrada[] = PAGINAS_REGISTRADAS): TelaForaDoMenu[] {
  return paginas.flatMap((p): TelaForaDoMenu[] => {
    if (ROTAS_SEM_TELA.has(p.rota) || !paginaVisivel(p, perfil)) return [];
    const item = menu.find((g) => g.modulo === p.modulo)?.itens.find((i) => i.rotulo === p.menu);
    return item && item.href !== p.rota ? [{ rota: p.rota, titulo: p.titulo, origem: item.href }] : [];
  });
}
