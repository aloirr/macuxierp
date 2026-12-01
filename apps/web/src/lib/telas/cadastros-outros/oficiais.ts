/**
 * Códigos fiscais (antes "Tabelas oficiais", TST-0014) no BKO (T-0123, v0.3.32): NCM, CEST, CFOP e municípios do IBGE, só leitura (RF-CAD-10). A busca, o filtro de vigência e a
 * paginação por cursor são do servidor (`/v1/cadastros/oficiais/:tabela`); a API devolve o que está vigente na data (padrão: hoje).
 * Quatro seções do mesmo item de menu. Nenhuma regra de negócio aqui.
 */
import { ROTA_OFICIAIS, paginaCest, paginaCfop, paginaIbge, paginaNcm } from '@macuxierp/cadastros/web';
import { UFS } from '@macuxierp/platform-sdk';
import { definirPaginaLista } from '@macuxierp/platform-sdk/listas';
import { formatarDataCivil } from '@macuxierp/platform-sdk/formatar';
import { z } from 'zod';
import type { FiltroTela, TelaLista } from '../../descritor/tipos';

export { ROTA_OFICIAIS };
export const ROTA_OFICIAIS_NCM = ROTA_OFICIAIS;
export const ROTA_OFICIAIS_CEST = '/cadastros/oficiais/cest';
export const ROTA_OFICIAIS_CFOP = '/cadastros/oficiais/cfop';
export const ROTA_OFICIAIS_IBGE = '/cadastros/oficiais/ibge';
const MENU_OFICIAIS = 'Tabelas oficiais'; // rótulo do manifesto do cadastros; o shell o exibe como "Códigos fiscais" (TST-0014)
/** Linha discreta abaixo do título de Códigos fiscais (TST-0014). A data é a da última carga das tabelas do Siscomex. */
export const TEXTO_FONTE_CODIGOS_FISCAIS = 'Somente leitura · Fonte: Siscomex · carga de 20/09/2026';

/** NCM em 8 dígitos vira 0000.00.00 e CEST em 7 vira 00.000.00 (só apresentação). Fora do formato volta como está. */
export const formatarNcm = (c: string): string => (/^\d{8}$/.test(c) ? `${c.slice(0, 4)}.${c.slice(4, 6)}.${c.slice(6)}` : c);
export const formatarCest = (c: string): string => (/^\d{7}$/.test(c) ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}` : c);

const FILTRO_DATA: FiltroTela = { chave: 'data', rotulo: 'Vigente em', tipo: 'data', colunas: 2 };
const FILTRO_UF: FiltroTela = { chave: 'uf', rotulo: 'UF', tipo: 'selecao', colunas: 1, vazio: 'Todas', opcoes: UFS.map((u) => ({ valor: u, rotulo: u })) };

const data = (v: unknown) => (typeof v === 'string' && v ? formatarDataCivil(v) : '');
const texto = (v: unknown) => (typeof v === 'string' ? v : '');

type Item = Readonly<Record<string, unknown>>;
type Formatar = (item: Item) => string;
const VIGENCIA: Record<string, Formatar> = { vigencia_inicio: (i) => data(i.vigencia_inicio), vigencia_fim: (i) => data(i.vigencia_fim) };

/** API, item e colunas (id e título) são da página do módulo; aqui entram só o filtro de vigência (e UF), a máscara e a data civil. */
type PaginaDoModulo = typeof paginaNcm;
function tabela(o: { base: PaginaDoModulo; id: string; titulo: string; rota: string; formatar?: Record<string, Formatar>; rotuloBusca: string; filtros: FiltroTela[]; uf?: boolean }) {
  const formatar = (id: string): Formatar => o.formatar?.[id] ?? VIGENCIA[id] ?? ((i) => texto(i[id]));
  const pagina = definirPaginaLista({
    id: o.id, api: o.base.api, item: o.base.item, busca: true,
    filtros: { data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), ...(o.uf ? { uf: z.string().regex(/^[A-Z]{2}$/).optional() } : {}) },
    colunas: o.base.colunas.map((c) => ({ id: c.id, titulo: c.titulo, valor: (i: Record<string, unknown>) => formatar(c.id)(i) })),
    csv: false,
    vazio: { semFiltro: `Nenhum registro vigente em ${o.titulo}.`, comFiltro: `Nenhum registro de ${o.titulo} com estes filtros.` },
  });
  const lista: TelaLista = {
    tipo: 'lista',
    pagina: pagina as unknown as TelaLista['pagina'],
    rotuloBusca: o.rotuloBusca,
    filtrosTela: o.filtros,
    colunas: () => o.base.colunas.map((c) => ({ id: c.id, rotulo: c.titulo })),
    linha: (item) => Object.fromEntries(o.base.colunas.map((c) => [c.id, formatar(c.id)(item)])),
  };
  return { rota: o.rota, titulo: o.titulo, menu: MENU_OFICIAIS, pagina, lista };
}

export const TABELAS_OFICIAIS_TELA = [
  tabela({ base: paginaNcm, id: 'oficiais-ncm', titulo: 'NCM', rota: ROTA_OFICIAIS_NCM, formatar: { codigo: (i) => formatarNcm(texto(i.codigo)) }, rotuloBusca: 'Código ou descrição do NCM', filtros: [FILTRO_DATA] }),
  tabela({ base: paginaCest, id: 'oficiais-cest', titulo: 'CEST', rota: ROTA_OFICIAIS_CEST, formatar: { codigo: (i) => formatarCest(texto(i.codigo)) }, rotuloBusca: 'Código ou descrição do CEST', filtros: [FILTRO_DATA] }),
  tabela({ base: paginaCfop, id: 'oficiais-cfop', titulo: 'CFOP', rota: ROTA_OFICIAIS_CFOP, rotuloBusca: 'Código ou descrição do CFOP', filtros: [FILTRO_DATA] }),
  tabela({ base: paginaIbge, id: 'oficiais-ibge', titulo: 'Municípios (IBGE)', rota: ROTA_OFICIAIS_IBGE, uf: true, rotuloBusca: 'Código ou nome do município', filtros: [FILTRO_UF, FILTRO_DATA] }),
] as const;
