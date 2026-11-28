import { hrefAtivo } from '@/lib/menu';

/**
 * Menu lateral do /config (T-0140, docs/design/config-erp/README.md §1). "Acesso" (lista da equipe, só leitura) segue
 * `EuPlataforma.permissoes`; sem o campo, todo superadmin vê os itens que têm tela.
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
    subgrupos: [{ id: 'fdv', rotulo: 'Macuxi FDV', itens: [{ rotulo: 'Integração', href: '/config/integracoes/fdv' }] }],
  },
];

/** Acesso (v0.3.33, decisão 144 B): item de primeiro nível depois de Integrações; a lista da equipe, só leitura. */
export const ITEM_ACESSO: ItemConfig = { rotulo: 'Acesso', href: '/config/acesso' };

/** Menu "Acesso" pela permissão `plataforma.acesso` de `EuPlataforma.permissoes`; sem o campo (API anterior), todo superadmin vê. */
export function mostraAcesso(permissoes: readonly string[] | undefined): boolean {
  return permissoes === undefined || permissoes.includes('plataforma.acesso');
}

/** Todos os hrefs do menu: serve ao `hrefAtivo`. */
export function hrefsConfig(): string[] {
  return [ITEM_EMPRESAS.href, ...GRUPOS_CONFIG.flatMap((g) => [...g.itens, ...g.subgrupos.flatMap((s) => s.itens)].map((i) => i.href)), ITEM_ACESSO.href];
}

/** Item ativo pela rota atual; `/config/empresas/...` (ficha, nova) pertence a "Empresas". */
export function ativoConfig(caminho: string): string | undefined {
  const c = caminho.split('?')[0] ?? caminho;
  if (c === ITEM_EMPRESAS.href || c.startsWith('/config/empresas')) return ITEM_EMPRESAS.href;
  // Meu perfil e as demais telas sem item no menu não marcam nenhum (o prefixo "/config" não vale como "Empresas")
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
  for (const g of GRUPOS_CONFIG) {
    if (g.itens.some((i) => i.href === ativo)) ids.push(g.id);
    for (const s of g.subgrupos) if (s.itens.some((i) => i.href === ativo)) ids.push(g.id, s.id);
  }
  return ids;
}
