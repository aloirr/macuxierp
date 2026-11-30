import { veAuditoriaEquipe, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import { hrefAtivo } from '@/lib/menu';

/**
 * Menu lateral do /config (T-0140, docs/design/config-erp/README.md §1). Os itens seguem `EuPlataforma.permissoes`
 * (Empresas, Integrações e Acesso) e o perfil (Auditoria); sem o campo, todo superadmin vê os itens que têm tela.
 */
export interface ItemConfig { rotulo: string; href: string }
export interface SubgrupoConfig { id: string; rotulo: string; itens: ItemConfig[] }
export interface GrupoConfig { id: string; rotulo: string; itens: ItemConfig[]; subgrupos: SubgrupoConfig[] }

/** Empresas é item solto (um item só não leva cabeçalho, como no BKO); Integrações abre o subgrupo do Macuxi FDV. */
export const ITEM_EMPRESAS: ItemConfig = { rotulo: 'Empresas', href: '/plataforma' };
export const GRUPOS_CONFIG: readonly GrupoConfig[] = [
  {
    id: 'integracoes',
    rotulo: 'Integrações',
    itens: [],
    subgrupos: [{ id: 'fdv', rotulo: 'Macuxi FDV', itens: [{ rotulo: 'Integração', href: '/plataforma/integracoes/fdv' }] }],
  },
];

/**
 * Acesso (T-0140-B): grupo depois de Integrações, com Usuários e Auditoria (a Auditoria só para o Administrador da plataforma).
 * O grupo existe para os dois perfis (a Consulta de equipe vê só Usuários).
 */
/** Rotas do Acesso, escritas aqui uma vez. */
export const ROTA_ACESSO = '/plataforma/acesso';
export const ROTA_NOVO_USUARIO = `${ROTA_ACESSO}/novo`;
export const rotaUsuarioEquipe = (id: string): string => `${ROTA_ACESSO}/${id}`;
export const ROTA_AUDITORIA = `${ROTA_ACESSO}/auditoria`;
export const ITEM_USUARIOS: ItemConfig = { rotulo: 'Usuários', href: ROTA_ACESSO };
export const ITEM_AUDITORIA: ItemConfig = { rotulo: 'Auditoria', href: ROTA_AUDITORIA };
export const GRUPO_ACESSO: GrupoConfig = { id: 'acesso', rotulo: 'Acesso', itens: [ITEM_USUARIOS, ITEM_AUDITORIA], subgrupos: [] };

/** T-0153: publicação de comunicados do sino (RN-CORE-49), item solto depois do Acesso; só o Administrador da plataforma (a API revalida). */
export const ROTA_NOTIFICACOES_CONFIG = '/plataforma/notificacoes';
export const ITEM_NOTIFICACOES: ItemConfig = { rotulo: 'Notificações', href: ROTA_NOTIFICACOES_CONFIG };
export const mostraNotificacoes = (perfil: PerfilPlataforma | undefined): boolean => perfil !== undefined && veAuditoriaEquipe(perfil);

/** Todos os grupos na ordem do menu, depois de Empresas. */
export const TODOS_GRUPOS_CONFIG: readonly GrupoConfig[] = [...GRUPOS_CONFIG, GRUPO_ACESSO];

const tem = (permissoes: readonly string[] | undefined, p: string): boolean => permissoes === undefined || permissoes.includes(p);
/** Itens do menu pela permissão de navegação de `EuPlataforma.permissoes`; sem o campo (API anterior), todo superadmin vê o que tem tela. */
export const mostraEmpresas = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.empresas');
export const mostraIntegracoes = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.integracoes');
export const mostraAcesso = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.acesso');
/** Auditoria só para o Administrador da plataforma (a API informa o perfil; sem ele, não aparece). */
export const mostraAuditoria = (perfil: PerfilPlataforma | undefined): boolean => perfil !== undefined && veAuditoriaEquipe(perfil);

/** Todos os hrefs do menu: serve ao `hrefAtivo`. */
export function hrefsConfig(): string[] {
  return [ITEM_EMPRESAS.href, ITEM_NOTIFICACOES.href, ...TODOS_GRUPOS_CONFIG.flatMap((g) => [...g.itens, ...g.subgrupos.flatMap((s) => s.itens)].map((i) => i.href))];
}

/** Item ativo pela rota atual; `/plataforma/empresas/...` (ficha, nova) pertence a "Empresas". */
export function ativoConfig(caminho: string): string | undefined {
  const c = caminho.split('?')[0] ?? caminho;
  if (c === ITEM_EMPRESAS.href || c.startsWith('/plataforma/empresas')) return ITEM_EMPRESAS.href;
  // Meu perfil e as demais telas sem item no menu não marcam nenhum (o prefixo "/plataforma" não vale como "Empresas")
  return hrefAtivo(c, hrefsConfig().filter((h) => h !== ITEM_EMPRESAS.href));
}

/** Acordeão de um grupo aberto por vez (RD-2450, como o BKO); o subgrupo (`pai`) abre dentro do pai aberto. */
export function alternarGrupo(abertos: string[], id: string, pai?: string): string[] {
  const fechando = abertos.includes(id);
  if (pai) return fechando ? abertos.filter((x) => x !== id) : [pai, id];
  return fechando ? [] : [id];
}

/** Ids dos grupos e subgrupos que contêm o item ativo: abrem sozinhos. */
export function abertosDoAtivo(ativo: string | undefined): string[] {
  const ids: string[] = [];
  for (const g of TODOS_GRUPOS_CONFIG) {
    if (g.itens.some((i) => i.href === ativo)) ids.push(g.id);
    for (const s of g.subgrupos) if (s.itens.some((i) => i.href === ativo)) ids.push(g.id, s.id);
  }
  return ids;
}
