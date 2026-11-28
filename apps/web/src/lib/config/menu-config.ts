import { hrefAtivo } from '@/lib/menu';

/**
 * Menu lateral do /config (T-0140, docs/design/config-erp/README.md §1). O superadmin vê todos os itens que têm tela: o `GET /auth/eu`
 * da plataforma não traz permissões por menu (só `superadmin`), então não há filtro por perfil aqui; "Acesso" (Usuários, Perfis e
 * Auditoria) não entra enquanto não houver API da equipe da Macuxi ERP.
 */
export interface ItemConfig { rotulo: string; href: string }
export interface SubgrupoConfig { id: string; rotulo: string; itens: ItemConfig[] }
export interface GrupoConfig { id: string; rotulo: string; itens: ItemConfig[]; subgrupos: SubgrupoConfig[] }

/** Empresas é item solto (um item só não leva cabeçalho, como no BKO); Integrações abre o subgrupo do Macuxi FDV. */
export const ITEM_EMPRESAS: ItemConfig = { rotulo: 'Empresas', href: '/config' };
export const GRUPOS_CONFIG: readonly GrupoConfig[] = [
  {
    id: 'integracoes',
    rotulo: 'Integrações',
    itens: [],
    subgrupos: [{ id: 'fdv', rotulo: 'Macuxi FDV', itens: [{ rotulo: 'Integração e acesso', href: '/config/integracoes/fdv' }] }],
  },
];

/** Todos os hrefs do menu: serve ao `hrefAtivo`. */
export function hrefsConfig(): string[] {
  return [ITEM_EMPRESAS.href, ...GRUPOS_CONFIG.flatMap((g) => [...g.itens, ...g.subgrupos.flatMap((s) => s.itens)].map((i) => i.href))];
}

/** Item ativo pela rota atual; `/config/empresas/...` (ficha, nova) pertence a "Empresas". */
export function ativoConfig(caminho: string): string | undefined {
  const c = caminho.split('?')[0] ?? caminho;
  if (c === ITEM_EMPRESAS.href || c.startsWith('/config/empresas')) return ITEM_EMPRESAS.href;
  // Meu perfil e as demais telas sem item no menu não marcam nenhum (o prefixo "/config" não vale como "Empresas")
  return hrefAtivo(c, hrefsConfig().filter((h) => h !== ITEM_EMPRESAS.href));
}

/** Ids dos grupos e subgrupos que contêm o item ativo: abrem sozinhos. */
export function abertosDoAtivo(ativo: string | undefined): string[] {
  const ids: string[] = [];
  for (const g of GRUPOS_CONFIG) {
    if (g.itens.some((i) => i.href === ativo)) ids.push(g.id);
    for (const s of g.subgrupos) if (s.itens.some((i) => i.href === ativo)) ids.push(g.id, s.id);
  }
  return ids;
}
