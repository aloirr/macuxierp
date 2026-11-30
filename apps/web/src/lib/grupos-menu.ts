import type { ModuloId } from '@macuxierp/platform-sdk';
import type { GrupoMenu, ItemMenu } from './menu';

/** Grupos do menu lateral do BKO (T-0142, "M1 a"), na ordem de exibição. "Conta" é montado à parte, no fim. */
export const GRUPOS_MENU = ['empresa', 'cadastros', 'vendas', 'faturamento', 'integracoes'] as const;
export type GrupoMenuId = (typeof GRUPOS_MENU)[number];

export const NOMES_GRUPOS_MENU: Record<GrupoMenuId, string> = {
  empresa: 'Empresa',
  cadastros: 'Cadastros',
  vendas: 'Vendas',
  faturamento: 'Faturamento',
  integracoes: 'Integrações',
};

/**
 * Único lugar que diz em que grupo cada módulo entra. O agrupamento é do shell: os manifestos dos módulos não mudam.
 * O fiscal entra no grupo do faturamento.
 */
export const GRUPO_DO_MODULO: Record<ModuloId, GrupoMenuId> = {
  core: 'empresa',
  cadastros: 'cadastros',
  pedido: 'vendas',
  faturamento: 'faturamento',
  fiscal: 'faturamento',
  'integracao-fdv': 'integracoes',
};

export interface GrupoVisual {
  id: GrupoMenuId;
  nome: string;
  itens: ItemMenu[];
}

/** Junta os módulos do menu (já filtrado por licença e perfil) nos grupos visuais; grupo sem item não existe. Todo item fica dentro de um grupo. */
export function agruparMenu(menu: readonly GrupoMenu[]): GrupoVisual[] {
  return GRUPOS_MENU.map((id) => ({
    id,
    nome: NOMES_GRUPOS_MENU[id],
    itens: menu.filter((g) => GRUPO_DO_MODULO[g.modulo] === id).flatMap((g) => g.itens),
  })).filter((g) => g.itens.length > 0);
}
