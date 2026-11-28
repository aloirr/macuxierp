/**
 * Páginas do BKO do fiscal (T-0127), como dados: rota, menu, API, colunas, filtros na URL, CSV e permissão. O shell desenha; a proteção real é da
 * API (RN-CORE-02). Sem React nem Node: serve ao `web` e à `api` (a rota `GET /v1/fiscal/regras/exportar` usa o mesmo descritor).
 */
import type { PaginaBase } from '@macuxierp/platform-sdk/paginas';
import { definirPaginaLista, type ColunaLista } from '@macuxierp/platform-sdk/listas';
import { formatarDataCivil } from '@macuxierp/platform-sdk/formatar';
import { z } from 'zod';
import { CatalogoLinha, RegraLinha, SituacaoRegra, TributoRegra } from '../contracts';
import { ROTULO_TRIBUTO, TIPOS_CLIENTE, rotuloDoCodigoIcms } from './formulario';
import { Uf } from '@macuxierp/cadastros/contracts';

export { ROTULO_TRIBUTO };
export const ROTULO_SITUACAO: Readonly<Record<SituacaoRegra, string>> = { vigente: 'Vigente', futura: 'Futura', encerrada: 'Encerrada' };
export const TOM_SITUACAO: Readonly<Record<SituacaoRegra, 'ok' | 'aviso' | 'neutro'>> = { vigente: 'ok', futura: 'aviso', encerrada: 'neutro' };
export const ROTULO_CRT: Readonly<Record<number, string>> = { 1: '1 – Simples Nacional', 2: '2 – Simples Nacional, excesso de sublimite', 3: '3 – Regime normal', 4: '4 – MEI' };
const ROTULO_CLIENTE: Readonly<Record<string, string>> = Object.fromEntries(TIPOS_CLIENTE.map((o) => [o.valor, o.rotulo]));
/** Título de cada coluna da lista e do catálogo (RD-2435): fonte única; a tela e o CSV usam o mesmo. */
export const ROTULO_COLUNA = {
  tributo: 'Tributo', ncm_prefixo: 'NCM (produto)', cfop: 'CFOP', uf_origem: 'UF origem', uf_destino: 'UF destino', tipo_cliente: 'Tipo de cliente', crt: 'Regime (CRT)',
  codigo: 'Situação tributária', aliquota_icms: 'Alíquota ICMS', mva_original: 'Margem ST (MVA)', fonte_tipo: 'Tipo da fonte', fonte: 'Fonte', versao: 'Versão',
  vigencia_inicio: 'Vigência desde', vigencia_fim: 'Vigência até', situacao: 'Situação', chave: 'Modelo', titulo: 'Título', aplicavel: 'Situação',
} as const;

/** Percentual de 4 casas (180000 = 18%): sem zeros à direita. */
export function textoPercentual(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  const inteiro = Math.trunc(n / 10_000);
  const frac = String(n % 10_000).padStart(4, '0').replace(/0+$/, '');
  return `${inteiro}${frac ? `,${frac}` : ''}%`;
}

const ou = (t: string | null | undefined): string => (t && t.trim() !== '' ? t : 'Todos');

/** Tipo da coluna para o shell (o `ColunaLista` do sdk ainda não tem `tipo`). */
export type ColunaFiscal<L> = ColunaLista<L> & { tipo?: 'texto' | 'numero' | 'dinheiro' | 'data' | 'status'; selos?: (l: L) => readonly { texto: string; tom: 'ok' | 'aviso' | 'erro' | 'neutro' }[] };

const ROTULO_FONTE: Readonly<Record<string, string>> = { NT: 'NT', convenio: 'Convênio', anexo: 'Anexo', lei: 'Lei', ajuste_sinief: 'Ajuste SINIEF', resolucao: 'Resolução', outro: 'Outro' };

const colunasRegras: readonly ColunaFiscal<RegraLinha>[] = [
  { id: 'tributo', titulo: ROTULO_COLUNA.tributo, valor: (r) => ROTULO_TRIBUTO[r.tributo] },
  { id: 'ncm_prefixo', titulo: ROTULO_COLUNA.ncm_prefixo, valor: (r) => ou(r.ncm_prefixo) },
  { id: 'cfop', titulo: ROTULO_COLUNA.cfop, valor: (r) => ou(r.cfop) },
  { id: 'uf_origem', titulo: ROTULO_COLUNA.uf_origem, valor: (r) => ou(r.uf_origem) },
  { id: 'uf_destino', titulo: ROTULO_COLUNA.uf_destino, valor: (r) => ou(r.uf_destino) },
  { id: 'tipo_cliente', titulo: ROTULO_COLUNA.tipo_cliente, valor: (r) => (r.tipo_cliente ? (ROTULO_CLIENTE[r.tipo_cliente] ?? r.tipo_cliente) : 'Todos') },
  { id: 'crt', titulo: ROTULO_COLUNA.crt, valor: (r) => (r.crt === null ? 'Todos' : (ROTULO_CRT[r.crt] ?? String(r.crt))) },
  { id: 'codigo', titulo: ROTULO_COLUNA.codigo, valor: (r) => rotuloDoCodigoIcms(r.codigo) },
  { id: 'aliquota_icms', titulo: ROTULO_COLUNA.aliquota_icms, tipo: 'numero', valor: (r) => textoPercentual(r.aliquota_icms) },
  { id: 'mva_original', titulo: ROTULO_COLUNA.mva_original, tipo: 'numero', valor: (r) => textoPercentual(r.mva_original) },
  { id: 'fonte_tipo', titulo: ROTULO_COLUNA.fonte_tipo, valor: (r) => (r.fonte ? (ROTULO_FONTE[r.fonte.tipo] ?? r.fonte.tipo) : '') },
  { id: 'fonte', titulo: ROTULO_COLUNA.fonte, valor: (r) => r.fonte?.referencia ?? '' },
  { id: 'versao', titulo: ROTULO_COLUNA.versao, valor: (r) => r.versao },
  { id: 'vigencia_inicio', titulo: ROTULO_COLUNA.vigencia_inicio, tipo: 'data', valor: (r) => formatarDataCivil(r.vigencia_inicio) },
  { id: 'vigencia_fim', titulo: ROTULO_COLUNA.vigencia_fim, tipo: 'data', valor: (r) => (r.vigencia_fim ? formatarDataCivil(r.vigencia_fim) : '') },
  { id: 'situacao', titulo: ROTULO_COLUNA.situacao, tipo: 'status', valor: (r) => ROTULO_SITUACAO[r.situacao], selos: (r) => [{ texto: ROTULO_SITUACAO[r.situacao], tom: TOM_SITUACAO[r.situacao] }] },
];

const SIM_CRT = z.enum(['1', '2', '3', '4']);

export const paginaRegras = definirPaginaLista({
  id: 'regras-fiscais',
  api: '/v1/fiscal/regras',
  item: RegraLinha,
  busca: true,
  filtros: {
    tributo: TributoRegra.optional(),
    uf_origem: Uf.optional(),
    uf_destino: Uf.optional(),
    crt: SIM_CRT.optional(),
    situacao: SituacaoRegra.optional(),
  },
  colunas: colunasRegras,
  csv: { arquivo: 'regras-fiscais.csv' },
  vazio: { semFiltro: 'Nenhuma regra cadastrada. Aplique o catálogo base ou cadastre a primeira regra.', comFiltro: 'Nenhuma regra com esses filtros.' },
});
export type ItemListaRegra = RegraLinha;

const colunasCatalogo: readonly ColunaFiscal<CatalogoLinha>[] = [
  { id: 'chave', titulo: ROTULO_COLUNA.chave, valor: (c) => c.chave },
  { id: 'titulo', titulo: ROTULO_COLUNA.titulo, valor: (c) => c.titulo },
  { id: 'tributo', titulo: ROTULO_COLUNA.tributo, valor: (c) => ROTULO_TRIBUTO[c.tributo] },
  { id: 'ncm_prefixo', titulo: ROTULO_COLUNA.ncm_prefixo, valor: (c) => ou(c.ncm_prefixo) },
  { id: 'uf_destino', titulo: ROTULO_COLUNA.uf_destino, valor: (c) => ou(c.uf_destino) },
  { id: 'crt', titulo: ROTULO_COLUNA.crt, valor: (c) => (c.crt === null ? 'Todos' : (ROTULO_CRT[c.crt] ?? String(c.crt))) },
  { id: 'codigo', titulo: ROTULO_COLUNA.codigo, valor: (c) => rotuloDoCodigoIcms(c.codigo) },
  { id: 'fonte_tipo', titulo: ROTULO_COLUNA.fonte_tipo, valor: (c) => (c.fonte ? (ROTULO_FONTE[c.fonte.tipo] ?? c.fonte.tipo) : '') },
  { id: 'fonte', titulo: ROTULO_COLUNA.fonte, valor: (c) => c.fonte?.referencia ?? '' },
  { id: 'versao', titulo: ROTULO_COLUNA.versao, valor: (c) => c.versao },
  { id: 'vigencia_inicio', titulo: ROTULO_COLUNA.vigencia_inicio, tipo: 'data', valor: (c) => formatarDataCivil(c.vigencia_inicio) },
  { id: 'vigencia_fim', titulo: ROTULO_COLUNA.vigencia_fim, tipo: 'data', valor: (c) => (c.vigencia_fim ? formatarDataCivil(c.vigencia_fim) : '') },
  {
    id: 'aplicavel', titulo: ROTULO_COLUNA.aplicavel, tipo: 'status', valor: (c) => (c.aplicavel ? 'Pronta para aplicar' : (c.motivo_nao_aplicavel ?? 'Não aplicável')),
    selos: (c) => [c.aplicavel ? { texto: 'Pronta', tom: 'ok' as const } : { texto: 'Bloqueada', tom: 'erro' as const }],
  },
];

export const paginaCatalogo = definirPaginaLista({
  id: 'catalogo-fiscal',
  api: '/v1/fiscal/catalogo',
  item: CatalogoLinha,
  busca: true,
  filtros: { tributo: TributoRegra.optional() },
  colunas: colunasCatalogo,
  csv: { arquivo: 'catalogo-fiscal.csv' },
  vazio: { semFiltro: 'O catálogo base ainda não tem modelos.', comFiltro: 'Nenhum modelo com esses filtros.' },
});

export type TipoPaginaFiscal = 'lista' | 'catalogo' | 'nova' | 'detalhe';
export interface PaginaFiscal extends PaginaBase {
  readonly id: string;
  readonly tipo: TipoPaginaFiscal;
}

export const ROTA_REGRAS = '/fiscal/regras-fiscais';
/** Fixas antes de `/:id`: a rota exata vence o parâmetro. */
export const PAGINAS_FISCAL: readonly PaginaFiscal[] = [
  { id: 'regras-fiscais', tipo: 'lista', menu: 'Regras fiscais', titulo: 'Regras fiscais', rota: ROTA_REGRAS, ver: 'fiscal.ver' },
  { id: 'catalogo-fiscal', tipo: 'catalogo', menu: 'Regras fiscais', titulo: 'Catálogo base', rota: `${ROTA_REGRAS}/catalogo`, ver: 'fiscal.ver' },
  { id: 'nova', tipo: 'nova', menu: 'Regras fiscais', titulo: 'Nova regra', rota: `${ROTA_REGRAS}/nova`, ver: 'fiscal.regra.editar', ocultaNoMenu: true },
  { id: 'detalhe', tipo: 'detalhe', menu: 'Regras fiscais', titulo: 'Regra fiscal', rota: `${ROTA_REGRAS}/:id`, ver: 'fiscal.ver', ocultaNoMenu: true },
];
