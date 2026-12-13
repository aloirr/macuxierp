import type { ModuloId } from '@macuxierp/platform-sdk';
import {
  type DescritorCampo,
  type DescritorPainel,
  type OpcaoCampo,
  type TipoCampoParametro,
  validarDescritores,
} from '@macuxierp/platform-sdk/parametros-tela';
import { PAINEIS_PARAMETROS_CORE } from '@macuxierp/core/web';
import { PARAMETROS_CADASTROS } from '@macuxierp/cadastros/web';
import { PAINEIS_PARAMETROS_PEDIDO } from '@macuxierp/pedido/web';
import { PAINEIS_PARAMETROS_FATURAMENTO } from '@macuxierp/faturamento/web';
import { PAINEIS_PARAMETROS_INTEGRACAO_FDV } from '@macuxierp/integracao-fdv/web';

export type { DescritorCampo, DescritorPainel, OpcaoCampo, TipoCampoParametro };
export { validarDescritores };

/**
 * Descritor de painel de Parâmetros (T-0152, ADR 0026): unificado sobre `DescritorPainel` de `@macuxierp/platform-sdk/parametros-tela`.
 * Os painéis dos módulos donos (core, cadastros, pedido, faturamento, integracao-fdv) entram agrupados por `(modulo, secao)`.
 */
export interface CampoParametro {
  chave: string;
  rotulo: string;
  tipo: TipoCampoParametro;
  colunas?: number;
  opcoes?: readonly OpcaoCampo[];
  opcoesDe?: string;
  min?: number;
  max?: number;
  passo?: number;
  ajuda?: string;
  valorPadrao?: string;
  colunasFilial?: readonly CampoParametro[];
}

export interface PainelParametros {
  id: string;
  titulo: string;
  aConfirmar?: boolean;
  colunas?: number;
  ordem?: number;
  campos: readonly CampoParametro[];
}

export interface DescritorParametros {
  modulo: ModuloId;
  secao: string;
  paineis: readonly PainelParametros[];
}

/** O que a página (servidor) entrega por módulo dono: o estado da leitura e, se deu certo, os valores já em texto. */
export interface BlocoParametros {
  modulo: ModuloId;
  nome: string;
  secao: string;
  situacao: 'ok' | 'bloqueado' | 'sem-rota' | 'erro';
  paineis: readonly PainelParametros[];
  valores?: ValoresTela;
  /** Opções carregadas de `opcoesDe` no servidor, indexadas por chave do campo. */
  opcoesDinamicas?: Readonly<Record<string, readonly OpcaoCampo[]>>;
  /** Nomes das filiais para exibição na `tabela-por-filial`, indexados por `filial_id`. */
  nomesFiliais?: Readonly<Record<string, string>>;
  mensagem?: string;
}

/** Todos os painéis oficiais declarados pelos módulos donos (ADR 0026). */
export const TODOS_PAINEIS_PARAMETROS: readonly DescritorPainel[] = Object.freeze([
  ...PAINEIS_PARAMETROS_CORE,
  ...PARAMETROS_CADASTROS,
  ...PAINEIS_PARAMETROS_PEDIDO,
  ...PAINEIS_PARAMETROS_FATURAMENTO,
  ...PAINEIS_PARAMETROS_INTEGRACAO_FDV,
]);

/** Agrupa uma lista de `DescritorPainel` por `(modulo, secao)`, mantendo a ordem por `ordem` e `id`. */
export function agruparPaineis(paineis: readonly DescritorPainel[]): readonly DescritorParametros[] {
  const ordenados = [...paineis].sort((a, b) => a.ordem - b.ordem || a.id.localeCompare(b.id));
  const mapa = new Map<string, { modulo: ModuloId; secao: string; paineis: PainelParametros[] }>();
  for (const p of ordenados) {
    const k = `${p.secao}:${p.modulo}`;
    let grupo = mapa.get(k);
    if (!grupo) {
      grupo = { modulo: p.modulo, secao: p.secao, paineis: [] };
      mapa.set(k, grupo);
    }
    grupo.paineis.push({
      id: p.id,
      titulo: p.titulo,
      aConfirmar: p.aConfirmar,
      colunas: p.colunas,
      ordem: p.ordem,
      campos: p.campos,
    });
  }
  return Object.freeze([...mapa.values()]);
}

/** Registro unificado dos descritores dos módulos donos (core, cadastros, pedido, faturamento, integracao-fdv). */
export const DESCRITORES_PARAMETROS: readonly DescritorParametros[] = agruparPaineis(TODOS_PAINEIS_PARAMETROS);

export const caminhoDosParametros = (modulo: ModuloId, secao: string): string => `/v1/${modulo}/parametros/${secao}`;

/** Descritores da seção, na ordem do registro. */
export const descritoresDaSecao = (secao: string, registro: readonly DescritorParametros[] = DESCRITORES_PARAMETROS): DescritorParametros[] =>
  registro.filter((d) => d.secao === secao);

/** Valor do campo na tela (sempre string; `multiselecao-caixas` e `tabela-por-filial` usam JSON serializado). */
export type ValoresTela = Readonly<Record<string, string>>;

export function valorParaTela(campo: CampoParametro, bruto: unknown): string {
  if (campo.tipo === 'booleano') return bruto === true ? 'true' : 'false';
  if (campo.tipo === 'multiselecao-caixas') {
    const lista = Array.isArray(bruto) ? bruto.filter((x): x is string => typeof x === 'string') : [];
    return JSON.stringify([...new Set(lista)].sort());
  }
  if (campo.tipo === 'tabela-por-filial') {
    const linhas = Array.isArray(bruto) ? bruto : [];
    return JSON.stringify(linhas);
  }
  if (bruto === null || bruto === undefined) return '';
  return typeof bruto === 'string' || typeof bruto === 'number' ? String(bruto) : '';
}

export function valoresParaTela(campos: readonly CampoParametro[], valores: unknown): ValoresTela {
  const origem = (valores && typeof valores === 'object' ? valores : {}) as Record<string, unknown>;
  return Object.fromEntries(campos.map((c) => [c.chave, valorParaTela(c, origem[c.chave])]));
}

export function lerListaTela(texto: string): string[] {
  try {
    const x = JSON.parse(texto);
    return Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export type LinhaFilialTela = Record<string, unknown> & { filial_id: string };

export function lerFiliaisTela(texto: string): LinhaFilialTela[] {
  try {
    const x = JSON.parse(texto);
    return Array.isArray(x) ? x.filter((v): v is LinhaFilialTela => Boolean(v && typeof v === 'object' && typeof (v as Record<string, unknown>).filial_id === 'string')) : [];
  } catch {
    return [];
  }
}

/** Erro de preenchimento do campo (texto para pessoas) ou `undefined`. Só o formato: a regra de negócio é do módulo, a API revalida. */
export function erroDoCampo(campo: CampoParametro, texto: string): string | undefined {
  if (campo.tipo !== 'numero') return undefined;
  const t = texto.trim();
  if (t === '') return 'Informe um número.';
  if (!/^-?\d+$/.test(t)) return 'Use só números inteiros.';
  const n = Number(t);
  if (!Number.isSafeInteger(n)) return 'Número grande demais.';
  if (campo.min !== undefined && n < campo.min) return `O mínimo é ${campo.min}.`;
  if (campo.max !== undefined && n > campo.max) return `O máximo é ${campo.max}.`;
  return undefined;
}

/** Valor do PUT a partir do texto da tela. */
export function valorParaApi(campo: CampoParametro, texto: string): unknown {
  if (campo.tipo === 'booleano') return texto === 'true';
  if (campo.tipo === 'numero') return texto.trim() === '' ? null : Number(texto.trim());
  if (campo.tipo === 'selecao' && campo.opcoesDe && texto === '') return null;
  if (campo.tipo === 'multiselecao-caixas') return lerListaTela(texto);
  if (campo.tipo === 'tabela-por-filial') return lerFiliaisTela(texto);
  return texto;
}

/** Só os campos alterados (PUT parcial, `strict` na API): chave -> valor da API. Campo de outro painel ou sem descritor nunca entra. */
export function camposAlterados(campos: readonly CampoParametro[], inicial: ValoresTela, atual: ValoresTela): Record<string, unknown> {
  const corpo: Record<string, unknown> = {};
  for (const c of campos) if ((atual[c.chave] ?? '') !== (inicial[c.chave] ?? '')) corpo[c.chave] = valorParaApi(c, atual[c.chave] ?? '');
  return corpo;
}

const LARGURAS_PAINEL = [4, 6, 8, 12] as const;
export const larguraDoPainel = (painel: PainelParametros, totalPaineis: number): 4 | 6 | 8 | 12 => {
  if (painel.colunas !== undefined) {
    if (painel.colunas <= 4) return 4;
    if (painel.colunas <= 6) return 6;
    if (painel.colunas <= 8) return 8;
    return 12;
  }
  return totalPaineis <= 1 ? LARGURAS_PAINEL[3] : totalPaineis === 2 ? LARGURAS_PAINEL[1] : LARGURAS_PAINEL[0];
};

/** Larguras que a grade do formulário do shell conhece (`campo-col-N`, `globals.css`): a pedida sobe para a próxima. */
const LARGURAS = [1, 2, 3, 4, 5, 6, 8, 12] as const;
export const larguraDoCampoParametro = (c: CampoParametro): number => {
  const padrao = c.tipo === 'booleano' || c.tipo === 'multiselecao-caixas' || c.tipo === 'tabela-por-filial' ? 12 : c.tipo === 'numero' ? 3 : 6;
  const pedida = Math.min(12, Math.max(1, c.colunas ?? padrao));
  return LARGURAS.find((l) => l >= pedida) ?? 12;
};

function validarValorSimples(c: CampoParametro, valor: unknown, aceitaNulo: boolean): boolean {
  if (valor === null) return aceitaNulo;
  if (c.tipo === 'booleano') return typeof valor === 'boolean';
  if (c.tipo === 'numero') return typeof valor === 'number' && Number.isSafeInteger(valor) && erroDoCampo(c, String(valor)) === undefined;
  if (c.tipo === 'texto' || c.tipo === 'hora') return typeof valor === 'string' && valor.length <= 500;
  if (c.tipo === 'fuso') return typeof valor === 'string' && valor.length >= 3 && valor.length <= 60;
  if (c.tipo === 'selecao') {
    if (typeof valor !== 'string') return false;
    if (c.opcoesDe) return valor.length > 0 && valor.length <= 100;
    return (c.opcoes ?? []).some((o) => o.valor === valor);
  }
  return false;
}

/**
 * Barreira do servidor para o PUT: o corpo só pode ter chaves declaradas no descritor, com valor do tipo do campo.
 * O resto o cliente não alcança (a API ainda valida com `strict`). Devolve o motivo ou `undefined` se serve.
 */
export function motivoCorpoInvalido(descritor: DescritorParametros, corpo: unknown): string | undefined {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return 'Corpo inválido.';
  const entradas = Object.entries(corpo as Record<string, unknown>);
  if (entradas.length === 0) return 'Nada foi alterado.';
  const campos = new Map(descritor.paineis.flatMap((p) => p.campos).map((c) => [c.chave, c] as const));
  for (const [chave, valor] of entradas) {
    const c = campos.get(chave);
    if (!c) return 'Campo desconhecido.';
    if (c.tipo === 'multiselecao-caixas') {
      const permitidas = new Set((c.opcoes ?? []).map((o) => o.valor));
      if (!Array.isArray(valor) || !valor.every((x) => typeof x === 'string' && permitidas.has(x))) return 'Valor inválido.';
      continue;
    }
    if (c.tipo === 'tabela-por-filial') {
      if (!Array.isArray(valor) || valor.length > 500) return 'Valor inválido.';
      const cols = new Map((c.colunasFilial ?? []).map((f) => [f.chave, f] as const));
      for (const item of valor) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return 'Valor inválido.';
        const obj = item as Record<string, unknown>;
        if (typeof obj.filial_id !== 'string' || obj.filial_id.trim() === '') return 'Valor inválido.';
        for (const [k, v] of Object.entries(obj)) {
          if (k === 'filial_id') continue;
          const col = cols.get(k);
          if (!col || !validarValorSimples(col, v, true)) return 'Valor inválido.';
        }
      }
      continue;
    }
    const aceitaNulo = Boolean(c.opcoesDe);
    if (!validarValorSimples(c, valor, aceitaNulo)) return 'Valor inválido.';
  }
  return undefined;
}
