/**
 * T-0146 / ADR 0035: regras puras do catálogo do produto publicado ao Macuxi FDV (decisão do Alexandre de 30/11/2026: o ERP é a fonte).
 * - RN-CAD-18: árvore de até 8 níveis; filho = pai + 1; sem ciclo; código único entre irmãos; a categoria do Hub é o nome do nó
 *   de nível 1 (sem campo próprio). Na árvore heterogênea gerida por `arvore_catalogo` (ADR 0035), o produto vincula-se ao último
 *   segmento mesmo quando outro produto possui subnós abaixo daquele segmento; no fluxo legado (`catalogo_no_external_id`), segue folha.
 * - RN-CAD-19: aplicação, referências, código e marca dentro de `LIMITES_CATALOGO` e `LIMITES_REFERENCIA`. Na API recusa (422); na entrada corta com aviso.
 * - RN-CAD-20: oferece junto até `LIMITES_CATALOGO.ofereceJunto`, sem o próprio produto e sem repetido. Na API recusa; na entrada corta com aviso.
 * O teto do "oferece junto" é regra deste módulo (não vem do SDK).
 */
import { LIMITES_REFERENCIA, limitarCatalogoDoProduto, type AvisoCatalogoProduto, type LimitesCatalogo } from '@macuxierp/platform-sdk';
import { NIVEL_MAXIMO_CATALOGO } from '../contracts';
import { violacao, type Violacao } from './violacao';

/** Tetos de negócio do ERP (RN-CAD-19 e RN-CAD-20). */
export const LIMITES_CATALOGO: LimitesCatalogo = Object.freeze({ aplicacao: 2000, referencias: 3, ofereceJunto: 3 });
export const LIMITE_MARCA_CODIGO = 30;
export const LIMITE_SEGMENTO_ARVORE_CATALOGO = 120;
export const LIMITE_CODIGO_NO_CATALOGO = 60;
export const LIMITE_EXTERNAL_ID_NO_CATALOGO = 200;
export const PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO = 'ARV:' as const;

export interface NoArvore {
  id: string;
  nome: string;
  pai_id: string | null;
  nivel: number;
  ativo: boolean;
}

export interface NoArvorePlanejado {
  readonly nivel: number;
  readonly nome: string;
  readonly codigo: string;
  readonly external_id: string;
}

/** Hash determinístico FNV-1a 32-bit em 8 dígitos hexadecimais maiúsculos (puro, sem I/O; idêntico ao FDV). */
function fnv1a32Hex8(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i += 1) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * ERP-01 (100% idêntico ao FDV): gera código ASCII determinístico (`<= 60` chars) preservando distinção
 * quando o segmento contém símbolos (ex.: `"Suporte"`, `"Suporte+"`, `"Suporte-"` nunca colidem).
 */
export function codigoSegmentoCatalogo(nome: string): string {
  const semAcento = nome.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ');
  const hash8 = fnv1a32Hex8(semAcento);
  const temSimbolo = /[^A-Z0-9 ]/.test(semAcento);
  const slug = semAcento.replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!temSimbolo && slug.length > 0 && slug.length <= LIMITE_CODIGO_NO_CATALOGO) {
    return slug;
  }
  if (!slug) {
    return `NO-${hash8}`;
  }
  const prefixo = slug.slice(0, LIMITE_CODIGO_NO_CATALOGO - 9).replace(/-+$/, '');
  return prefixo ? `${prefixo}-${hash8}` : `NO-${hash8}`;
}

function externalIdArvoreCatalogo(codigosAteNivel: readonly string[]): string {
  const bruto = `${PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO}${codigosAteNivel.join('/')}`;
  if (bruto.length <= LIMITE_EXTERNAL_ID_NO_CATALOGO) {
    return bruto;
  }
  const sufixo = fnv1a32Hex8(bruto);
  const maxPrefixo = LIMITE_EXTERNAL_ID_NO_CATALOGO - sufixo.length - 1;
  const prefixo = bruto.slice(0, maxPrefixo).replace(/[-/]+$/, '');
  return `${prefixo}-${sufixo}`;
}

/**
 * ADR 0035 / RN-CAD-18: planeja os nós `1..N` da árvore de catálogo embutida em `produtos`.
 * - Aplica `trim()`, descarta segmentos vazios e valida no máximo `NIVEL_MAXIMO_CATALOGO` (8) níveis e `1..120` chars por segmento;
 * - Deriva `codigo` determinístico (`[A-Z0-9-]`, <= 60 chars) e `external_id` determinístico (`ARV:<slug1>/...`, <= 200 chars).
 */
export function planejarArvoreCatalogo(
  arvore: readonly string[],
): { readonly ok: true; readonly nos: NoArvorePlanejado[] } | { readonly ok: false; readonly violacoes: Violacao[] } {
  const segmentos = arvore.map((s) => s.trim()).filter((s) => s.length > 0);
  const v: Violacao[] = [];
  if (segmentos.length > NIVEL_MAXIMO_CATALOGO) {
    v.push(violacao('RN-CAD-18', 'arvore_catalogo', `A árvore do catálogo tem até ${NIVEL_MAXIMO_CATALOGO} níveis.`));
  }
  segmentos.forEach((seg, i) => {
    if (seg.length > LIMITE_SEGMENTO_ARVORE_CATALOGO) {
      v.push(violacao('RN-CAD-18', `arvore_catalogo[${i}]`, `Cada nível da árvore do catálogo tem de 1 a ${LIMITE_SEGMENTO_ARVORE_CATALOGO} caracteres.`));
    }
  });
  if (v.length > 0) return { ok: false, violacoes: v };

  const codigos: string[] = [];
  const nos: NoArvorePlanejado[] = [];
  for (let i = 0; i < segmentos.length; i += 1) {
    const nome = segmentos[i]!;
    const codigo = codigoSegmentoCatalogo(nome);
    codigos.push(codigo);
    nos.push({
      nivel: i + 1,
      nome,
      codigo,
      external_id: externalIdArvoreCatalogo(codigos),
    });
  }
  return { ok: true, nos };
}

/** RN-CAD-18: nível do nó novo a partir do pai (`null` = raiz, nível 1). Pai inativo ou no nível 8 não recebe filho. */
export function nivelDoNo(pai: Pick<NoArvore, 'nivel' | 'ativo'> | null): { ok: true; nivel: number } | { ok: false; violacao: Violacao } {
  if (pai === null) return { ok: true, nivel: 1 };
  if (!pai.ativo) return { ok: false, violacao: violacao('RN-CAD-18', 'pai_id', 'O nó pai está inativo: escolha outro pai.') };
  if (pai.nivel >= NIVEL_MAXIMO_CATALOGO) {
    return { ok: false, violacao: violacao('RN-CAD-18', 'pai_id', `A árvore tem até ${NIVEL_MAXIMO_CATALOGO} níveis: este pai já está no último.`) };
  }
  return { ok: true, nivel: pai.nivel + 1 };
}

/** O nó e toda a descendência dele, com a altura (níveis abaixo dele). */
function subarvoreDoNo(id: string, nos: ReadonlyMap<string, NoArvore>): { ids: Set<string>; altura: number } {
  const filhos = new Map<string, string[]>();
  for (const n of nos.values()) if (n.pai_id) filhos.set(n.pai_id, [...(filhos.get(n.pai_id) ?? []), n.id]);
  const ids = new Set<string>([id]);
  let altura = 0;
  let nivel = [id];
  while (nivel.length > 0) {
    const prox = nivel.flatMap((x) => filhos.get(x) ?? []).filter((x) => !ids.has(x));
    if (prox.length > 0) altura += 1;
    prox.forEach((x) => ids.add(x));
    nivel = prox;
  }
  return { ids, altura };
}

/** RN-CAD-18: mover o nó para outro pai (`null` = raiz): sem ciclo, pai ativo e a subárvore cabe nos 8 níveis. */
export function validarMoverNo(id: string, novoPaiId: string | null, nos: ReadonlyMap<string, NoArvore>): Violacao[] {
  const { ids, altura } = subarvoreDoNo(id, nos);
  if (novoPaiId === null) return [];
  if (ids.has(novoPaiId)) return [violacao('RN-CAD-18', 'pai_id', 'Um nó não pode ficar dentro dele mesmo nem de um descendente.')];
  const pai = nos.get(novoPaiId);
  if (!pai) return [violacao('RN-CAD-18', 'pai_id', 'O nó pai não existe.')];
  const n = nivelDoNo(pai);
  if (!n.ok) return [n.violacao];
  if (n.nivel + altura > NIVEL_MAXIMO_CATALOGO) {
    return [violacao('RN-CAD-18', 'pai_id', `Com a subárvore, o nó passaria do nível ${NIVEL_MAXIMO_CATALOGO}.`)];
  }
  return [];
}

/**
 * RN-CAD-18 (alinhada à ADR 0035): o produto aponta para nó ativo.
 * Na árvore heterogênea gerida por `arvore_catalogo` (`permitirComFilhos: true`), permite vincular ao último segmento mesmo
 * quando outro produto possuir subnós abaixo dele; no fluxo legado (`catalogo_no_external_id`), mantém a exigência de nó folha.
 */
export function validarNoDoProduto(
  no: { ativo: boolean; temFilhos: boolean } | null,
  opcoes?: { readonly permitirComFilhos?: boolean },
): Violacao[] {
  if (no === null) return [violacao('RN-CAD-18', 'catalogo_no_id', 'O nó do catálogo não existe.')];
  if (!no.ativo) return [violacao('RN-CAD-18', 'catalogo_no_id', 'O nó do catálogo está inativo.')];
  if (no.temFilhos && !opcoes?.permitirComFilhos) {
    return [violacao('RN-CAD-18', 'catalogo_no_id', 'O produto fica num nó sem filhos (a última folha da árvore).')];
  }
  return [];
}

/** RN-CAD-18: a categoria enviada ao Hub = nome do nó de nível 1 acima do nó do produto (ele próprio, se for a raiz). */
export function categoriaDoProduto(noId: string | null | undefined, nos: ReadonlyMap<string, NoArvore>): string | null {
  let atual = noId ? nos.get(noId) : undefined;
  for (let i = 0; atual && i <= NIVEL_MAXIMO_CATALOGO; i += 1) {
    if (atual.pai_id === null) return atual.nome;
    atual = nos.get(atual.pai_id);
  }
  return null;
}

export interface CatalogoDoProdutoDados {
  marca_codigo?: string | null;
  aplicacao?: string | null;
  referencias?: readonly { codigo: string; marca_nome?: string | null }[] | null;
}

/** RN-CAD-19, na API: acima do teto, 422 (a entrada é que corta). */
export function validarCatalogoDoProduto(d: CatalogoDoProdutoDados): Violacao[] {
  const v: Violacao[] = [];
  if (typeof d.marca_codigo === 'string' && d.marca_codigo.length > LIMITE_MARCA_CODIGO) {
    v.push(violacao('RN-CAD-19', 'marca_codigo', `O código da marca tem até ${LIMITE_MARCA_CODIGO} caracteres.`));
  }
  if (typeof d.aplicacao === 'string' && d.aplicacao.length > LIMITES_CATALOGO.aplicacao) {
    v.push(violacao('RN-CAD-19', 'aplicacao', `A aplicação tem até ${LIMITES_CATALOGO.aplicacao} caracteres.`));
  }
  const refs = d.referencias ?? [];
  if (refs.length > LIMITES_CATALOGO.referencias) v.push(violacao('RN-CAD-19', 'referencias', `O produto tem até ${LIMITES_CATALOGO.referencias} referências cruzadas.`));
  refs.forEach((r, i) => {
    const codigo = r.codigo.trim();
    if (codigo.length === 0 || codigo.length > LIMITES_REFERENCIA.codigo) {
      v.push(violacao('RN-CAD-19', `referencias[${i}].codigo`, `O código da referência tem de 1 a ${LIMITES_REFERENCIA.codigo} caracteres.`));
    }
    if ((r.marca_nome ?? '').length > LIMITES_REFERENCIA.marcaNome) {
      v.push(violacao('RN-CAD-19', `referencias[${i}].marca_nome`, `A marca da referência tem até ${LIMITES_REFERENCIA.marcaNome} caracteres.`));
    }
  });
  return v;
}

/** RN-CAD-20, na API: até `LIMITES_CATALOGO.ofereceJunto`, sem o próprio produto (`produtoExternalId`, se já conhecido) e sem repetido. */
export function validarOfereceJunto(produtoExternalId: string | null | undefined, itens: readonly string[] | null | undefined): Violacao[] {
  const lista = itens ?? [];
  const v: Violacao[] = [];
  if (lista.length > LIMITES_CATALOGO.ofereceJunto) v.push(violacao('RN-CAD-20', 'oferece_junto', `O "oferece junto" tem até ${LIMITES_CATALOGO.ofereceJunto} produtos.`));
  const vistos = new Set<string>();
  lista.forEach((x, i) => {
    if (produtoExternalId && x === produtoExternalId) v.push(violacao('RN-CAD-20', `oferece_junto[${i}]`, 'O produto não pode oferecer ele mesmo.'));
    else if (vistos.has(x)) v.push(violacao('RN-CAD-20', `oferece_junto[${i}]`, 'Produto repetido na lista.'));
    vistos.add(x);
  });
  return v;
}

export interface CatalogoDaEntrada {
  aplicacao?: string | null;
  referencias?: readonly { codigo: string; marca_external_id?: string | null; marca_nome?: string | null }[] | null;
  oferece_junto?: readonly string[] | null;
}

/**
 * RN-CAD-19 e RN-CAD-20, na entrada: o próprio produto e o repetido saem do "oferece junto" sem aviso (não há o que corrigir); acima dos
 * tetos (`LIMITES_CATALOGO`) corta e devolve o aviso do Hub; a linha segue. Ausente não altera, `null` limpa.
 */
export function cortarCatalogoDaEntrada<T extends CatalogoDaEntrada>(payload: T, produtoExternalId?: string): { payload: T; avisos: AvisoCatalogoProduto[] } {
  const lista = payload.oferece_junto;
  const limpo = Array.isArray(lista) ? ([...new Set(lista)].filter((x) => x !== produtoExternalId) as readonly string[]) : lista;
  return limitarCatalogoDoProduto({ ...payload, oferece_junto: limpo } as T, LIMITES_CATALOGO);
}

/** RN-CAD-18, na entrada: o pai antes do filho dentro do lote (ordem estável; ciclo ou pai fora do lote mantém a ordem original). */
export function ordenarNosPaiPrimeiro<L extends { external_id: string; refs: { pai?: string | undefined } }>(linhas: readonly L[]): L[] {
  const porId = new Map(linhas.map((l) => [l.external_id, l]));
  const feitos = new Set<string>();
  const saida: L[] = [];
  const visitar = (l: L, pilha: Set<string>): void => {
    if (feitos.has(l.external_id) || pilha.has(l.external_id)) return;
    pilha.add(l.external_id);
    const pai = l.refs.pai ? porId.get(l.refs.pai) : undefined;
    if (pai) visitar(pai, pilha);
    feitos.add(l.external_id);
    saida.push(l);
  };
  for (const l of linhas) visitar(l, new Set());
  return saida;
}

/** RN-CAD-18: motivo da recusa quando o código já é de um nó irmão (mesmo pai). Cabe nos 200 caracteres do `ErroCarga.motivo`; só catálogo, sem dado pessoal. */
export const MSG_PAI_RECUSADO = 'Pai recusado antes no mesmo lote: corrija o pai e reenvie.';
export function mensagemCodigoDeIrmao(nome: string | null | undefined, externalId: string | null | undefined): string {
  const corta = (t: string | null | undefined, max: number) => {
    const s = (t ?? '').replace(/\s+/g, ' ').trim();
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  };
  return `O código já é usado pelo nó irmão "${corta(nome, 60)}" (external_id ${corta(externalId, 60) || 'sem external_id'}) debaixo do mesmo pai.`;
}
