import type { ModuloId, Perfil } from '@macuxierp/platform-sdk';
import type { GrupoMenu, ItemMenu } from './menu';
import { PAGINAS_REGISTRADAS, paginaDaRota, paginaVisivel, type PaginaRegistrada } from './paginas';
import { PERFIL_DOS_PARAMETROS, SECOES_PARAMETROS, rotaParametros } from './parametros';
import { CHAVES_DESTINO_PLATAFORMA, DESTINOS_PLATAFORMA } from './plataforma-menu';
import { ROTA_LICENCAS, paraPublica } from './rotas-bko';

/**
 * Grupos do menu lateral único do BKO (T-0152, SIM-MENU aprovada), na ordem de exibição: os de negócio, depois Empresa, Parâmetros e Acesso.
 * "Plataforma" (só o time Macuxi, `acesso_config`) vem por último e só quando o `agruparMenu` recebe `acessoConfig`: o NavLateral
 * desenha os itens dela como botões (POST), e a trilha lê o mesmo grupo (Plataforma › item). O grupo "Conta" e o item "Configuração" saíram.
 */
export const GRUPOS_MENU = ['cadastros', 'vendas', 'faturamento', 'empresa', 'parametros', 'acesso', 'plataforma'] as const;
export type GrupoMenuId = (typeof GRUPOS_MENU)[number];

export const NOMES_GRUPOS_MENU: Record<GrupoMenuId, string> = {
  cadastros: 'Cadastros',
  vendas: 'Vendas',
  faturamento: 'Faturamento',
  empresa: 'Empresa',
  parametros: 'Parâmetros',
  acesso: 'Acesso',
  plataforma: 'Plataforma',
};

/**
 * Grupos de negócio: em que grupo cada módulo entra. O agrupamento é do shell: os manifestos dos módulos não mudam.
 * O fiscal entra no grupo do faturamento. Core e Integração FDV não entram aqui: seus itens vão para Empresa e Acesso (`ITENS_DE_CONTA`).
 */
export const GRUPO_DO_MODULO: Partial<Record<ModuloId, GrupoMenuId>> = {
  cadastros: 'cadastros',
  pedido: 'vendas',
  faturamento: 'faturamento',
  fiscal: 'faturamento',
};

/** Itens de Empresa e Acesso que vêm de uma página de módulo: aparecem se o módulo está no menu (licença e perfil) e o perfil vê a página. */
const ITENS_DE_CONTA: readonly { rotulo: string; modulo: ModuloId; rota: string }[] = [
  { rotulo: 'Dados cadastrais', modulo: 'core', rota: '/core/empresa' },
  { rotulo: 'Integração', modulo: 'integracao-fdv', rota: '/integracao-fdv/integracao-fdv' },
  { rotulo: 'Usuários', modulo: 'core', rota: '/core/usuarios' },
  { rotulo: 'Auditoria', modulo: 'core', rota: '/core/auditoria' },
];

export interface GrupoVisual {
  id: GrupoMenuId;
  nome: string;
  itens: ItemMenu[];
}

/**
 * Junta os módulos do menu (já filtrado por licença e perfil, `montarMenu`) nos grupos visuais; grupo sem item não existe. Todo item fica dentro de
 * um grupo e o `href` é o que o cliente vê (`/acesso/usuarios`, não `/core/usuarios`). Item só com perfil e licença do módulo (RN-CORE-02); a API revalida.
 * `acessoConfig` (`EuResposta.acesso_config === true`) acrescenta o grupo Plataforma, com os destinos de `/plataforma/*`; sem ele, o grupo não existe.
 */
export function agruparMenu(menu: readonly GrupoMenu[], perfil: Perfil, paginas: readonly PaginaRegistrada[] = PAGINAS_REGISTRADAS, acessoConfig = false): GrupoVisual[] {
  const noMenu = (m: ModuloId) => menu.some((g) => g.modulo === m);
  const deConta = (rotulo: string): ItemMenu[] =>
    ITENS_DE_CONTA.filter((i) => i.rotulo === rotulo && noMenu(i.modulo)).flatMap((i) => {
      const pagina = paginaDaRota(i.rota, paginas);
      return pagina && paginaVisivel(pagina, perfil) ? [{ rotulo: i.rotulo, href: paraPublica(i.rota) }] : [];
    });
  // Licenças é só leitura e vale para todo perfil: fica entre Dados cadastrais e Integração.
  const empresa: ItemMenu[] = [...deConta('Dados cadastrais'), { rotulo: 'Licenças', href: ROTA_LICENCAS }, ...deConta('Integração')];
  const parametros: ItemMenu[] = perfil === PERFIL_DOS_PARAMETROS ? SECOES_PARAMETROS.filter((s) => noMenu(s.modulo)).map((s) => ({ rotulo: s.rotulo, href: rotaParametros(s.slug) })) : [];
  const itens: Record<GrupoMenuId, ItemMenu[]> = {
    cadastros: [], vendas: [], faturamento: [],
    empresa, parametros, acesso: [...deConta('Usuários'), ...deConta('Auditoria')],
    plataforma: acessoConfig ? CHAVES_DESTINO_PLATAFORMA.map((c) => ({ rotulo: DESTINOS_PLATAFORMA[c].rotulo, href: DESTINOS_PLATAFORMA[c].rota })) : [],
  };
  for (const g of menu) {
    const grupo = GRUPO_DO_MODULO[g.modulo];
    if (grupo) itens[grupo].push(...g.itens.map((i) => ({ rotulo: i.rotulo, href: paraPublica(i.href) })));
  }
  return GRUPOS_MENU.map((id) => ({ id, nome: NOMES_GRUPOS_MENU[id], itens: itens[id] })).filter((g) => g.itens.length > 0);
}
