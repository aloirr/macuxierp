import type { Perfil } from '@macuxierp/platform-sdk';
import type { GrupoMenu } from './menu';
import { PAGINAS_REGISTRADAS, ROTAS_SEM_TELA, paginaVisivel, type PaginaRegistrada } from './paginas';
import { paraPublica, ROTA_LICENCAS_DO_MODULO } from './rotas-bko';
import type { TelaForaDoMenu } from './trilha';

/**
 * T-0149 (servidor): as telas que o perfil abre e que não são a própria tela do item de menu, cada uma com o `href` do item a que pertence:
 * detalhe e "novo" (`ocultaNoMenu`), o Ambiente fiscal e as seções de um item com rota própria (ex.: "EPEC pendentes", em Notas fiscais).
 * Sai da mesma lista de páginas do menu (sem lista por tela) e vai serializada ao cliente, que monta a trilha a cada navegação sem
 * importar `paginas.ts`.
 */
export function telasForaDoMenu(menu: readonly GrupoMenu[], perfil: Perfil, paginas: readonly PaginaRegistrada[] = PAGINAS_REGISTRADAS): TelaForaDoMenu[] {
  return paginas.flatMap((p): TelaForaDoMenu[] => {
    // Licenças é do shell (`/empresa/licencas`, item do menu): a rota do módulo só redireciona.
    if (ROTAS_SEM_TELA.has(p.rota) || p.rota === ROTA_LICENCAS_DO_MODULO || !paginaVisivel(p, perfil)) return [];
    const item = menu.find((g) => g.modulo === p.modulo)?.itens.find((i) => i.rotulo === p.menu);
    // A trilha lê a URL que o cliente vê (`/acesso/usuarios`, não `/core/usuarios`): rota da tela e item de origem vão na forma pública.
    return item && item.href !== p.rota ? [{ rota: paraPublica(p.rota), titulo: p.titulo, origem: paraPublica(item.href) }] : [];
  });
}
