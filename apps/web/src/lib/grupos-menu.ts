import type { ModuloId, Perfil } from '@macuxierp/platform-sdk';
import type { GrupoMenu, ItemMenu } from './menu';
import { PAGINAS_REGISTRADAS, paginaDaRota, paginaVisivel, type PaginaRegistrada } from './paginas';
import { PERFIL_DOS_PARAMETROS, SECOES_PARAMETROS, rotaParametros } from './parametros';
import { entradasPlataforma, podeVerIntegracaoPlataforma, type FiltroPlataforma, type ItemPlataforma } from './config/menu-config';
import { compararTexto, ordenarPorRotulo } from './ordem';
import { ROTA_LICENCAS, paraPublica } from './rotas-bko';

/**
 * Grupos do menu lateral único do BKO (T-0152, SIM-MENU aprovada), em ordem alfabética (pt-BR, TST-0013); o "Início" fica fixo acima deles.
 * "Plataforma" (só o time Macuxi, `acesso_config`) entra na ordem alfabética e só quando o `agruparMenu` recebe `acessoConfig`: a árvore dela
 * é de `lib/config/menu-config.ts` (T-0159); o NavLateral desenha botões (POST) no BKO e links no portal, e a trilha lê o mesmo grupo.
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

/**
 * Códigos fiscais (TST-0014): a página "Tabelas oficiais" do módulo cadastros (NCM, CEST, CFOP e IBGE, só leitura) vive em Parâmetros, com o nome novo.
 * O manifesto ainda traz o rótulo antigo; o shell troca o nome e o grupo aqui. Aparece para todo perfil que vê o item (`cadastros.ver`).
 */
export const ROTULO_OFICIAIS_DO_MODULO = 'Tabelas oficiais';
export const ROTULO_CODIGOS_FISCAIS = 'Códigos fiscais';

/** Itens de Empresa e Acesso que vêm de uma página de módulo: aparecem se o módulo está no menu (licença e perfil) e o perfil vê a página. */
const ITENS_DE_CONTA: readonly { rotulo: string; modulo: ModuloId; rota: string }[] = [
  { rotulo: 'Dados cadastrais', modulo: 'core', rota: '/core/empresa' },
  { rotulo: 'Integração', modulo: 'integracao-fdv', rota: '/integracao-fdv/integracao-fdv' },
  { rotulo: 'Usuários', modulo: 'core', rota: '/core/usuarios' },
  { rotulo: 'Perfis de acesso', modulo: 'core', rota: '/core/perfis' },
  { rotulo: 'Auditoria', modulo: 'core', rota: '/core/auditoria' },
];

export interface GrupoVisual {
  id: GrupoMenuId;
  nome: string;
  /** Folhas do grupo, na ordem do menu (o ativo e a trilha leem esta lista). */
  itens: ItemMenu[];
  /** Só na Plataforma: os itens com a chave do destino (o BKO desenha botões POST). */
  entradas?: ItemPlataforma[];
}

/**
 * Junta os módulos do menu (já filtrado por licença e perfil, `montarMenu`) nos grupos visuais; grupo sem item não existe. Todo item fica dentro de
 * um grupo e o `href` é o que o cliente vê (`/acesso/usuarios`, não `/core/usuarios`). Item só com perfil e licença do módulo (RN-CORE-02); a API revalida.
 * `acessoConfig` (`EuResposta.acesso_config === true`) acrescenta o grupo Plataforma, com os destinos de `/plataforma/*`; sem ele, o grupo não existe.
 * No portal vai o filtro (permissões e perfil da plataforma) no lugar do `true`.
 */
export function agruparMenu(menu: readonly GrupoMenu[], perfil: Perfil, paginas: readonly PaginaRegistrada[] = PAGINAS_REGISTRADAS, acessoConfig: boolean | FiltroPlataforma = false): GrupoVisual[] {
  const noMenu = (m: ModuloId) => menu.some((g) => g.modulo === m);
  const deConta = (rotulo: string): ItemMenu[] =>
    ITENS_DE_CONTA.filter((i) => i.rotulo === rotulo && noMenu(i.modulo)).flatMap((i) => {
      const pagina = paginaDaRota(i.rota, paginas);
      return pagina && paginaVisivel(pagina, perfil) ? [{ rotulo: i.rotulo, href: paraPublica(i.rota) }] : [];
    });
  // Licenças vale para todo perfil; Integração aparece com módulo FDV licenciado ou com permissão `plataforma.integracoes` (API REST v1).
  const integracaoConta = deConta('Integração');
  const integracaoEmpresa: ItemMenu[] =
    integracaoConta.length > 0
      ? integracaoConta
      : podeVerIntegracaoPlataforma(acessoConfig)
        ? [{ rotulo: 'Integração', href: paraPublica('/integracao-fdv/integracao-fdv') }]
        : [];
  const empresa: ItemMenu[] = [...deConta('Dados cadastrais'), { rotulo: 'Licenças', href: ROTA_LICENCAS }, ...integracaoEmpresa];
  const parametros: ItemMenu[] = perfil === PERFIL_DOS_PARAMETROS ? SECOES_PARAMETROS.filter((s) => noMenu(s.modulo)).map((s) => ({ rotulo: s.rotulo, href: rotaParametros(s.slug) })) : [];
  const itens: Record<GrupoMenuId, ItemMenu[]> = {
    cadastros: [], vendas: [], faturamento: [],
    empresa, parametros, acesso: [...deConta('Usuários'), ...deConta('Perfis de acesso'), ...deConta('Auditoria')],
    plataforma: [],
  };
  const entradas = acessoConfig === false ? [] : entradasPlataforma(acessoConfig === true ? undefined : acessoConfig);
  for (const g of menu) {
    const grupo = GRUPO_DO_MODULO[g.modulo];
    if (!grupo) continue;
    for (const i of g.itens) {
      const publico = { rotulo: i.rotulo, href: paraPublica(i.href) };
      if (g.modulo === 'cadastros' && i.rotulo === ROTULO_OFICIAIS_DO_MODULO) itens.parametros.push({ ...publico, rotulo: ROTULO_CODIGOS_FISCAIS });
      else itens[grupo].push(publico);
    }
  }
  // TST-0013: grupos e itens em ordem alfabética (pt-BR); o "Início" é fixo no topo e fica fora dos grupos.
  return GRUPOS_MENU.map((id): GrupoVisual => id === 'plataforma'
    ? { id, nome: NOMES_GRUPOS_MENU[id], itens: entradas.map((f) => ({ rotulo: f.rotulo, href: f.href })), entradas }
    : { id, nome: NOMES_GRUPOS_MENU[id], itens: ordenarPorRotulo(itens[id]) })
    .filter((g) => g.itens.length > 0)
    .sort((a, b) => compararTexto(a.nome, b.nome));
}

/** Conjunto de hrefs públicos já presentes como item próprio do menu lateral para o perfil. */
export function hrefsDoMenu(menu: readonly GrupoMenu[], perfil: Perfil, paginas: readonly PaginaRegistrada[] = PAGINAS_REGISTRADAS): ReadonlySet<string> {
  return new Set(agruparMenu(menu, perfil, paginas).flatMap((g) => g.itens.map((i) => i.href)));
}
