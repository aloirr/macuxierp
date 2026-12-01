import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * T-0154: as páginas públicas `/termos` e `/privacidade` leem os .md de `docs/legal` (fonte única; nenhum texto copiado para o código).
 * No build e no `next dev` o cwd é `apps/web`; no standalone o `server.js` troca para a própria pasta (`apps/web`) e o
 * `outputFileTracingIncludes` (next.config.ts) leva os .md junto. Sem o arquivo, falha alto: página legal vazia seria pior.
 */
export const DOCUMENTOS_LEGAIS = {
  termos: { arquivo: 'erp-termos-de-uso.md', rota: '/termos', rotulo: 'Termos de uso' },
  privacidade: { arquivo: 'erp-politica-de-privacidade.md', rota: '/privacidade', rotulo: 'Política de privacidade' },
} as const;
export type DocumentoLegal = keyof typeof DOCUMENTOS_LEGAIS;

export type Bloco =
  | { tipo: 'p'; texto: string }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'lista'; itens: ItemLista[] }
  | { tipo: 'tabela'; cabecalho: string[]; linhas: string[][] };
export interface ItemLista { texto: string; filhos: ItemLista[] }
export interface Secao { id: string; titulo: string; blocos: Bloco[] }
export interface DocumentoLido { titulo: string; abertura: Bloco[]; secoes: Secao[] }

export function caminhoDosDocumentos(): string {
  return resolve(process.cwd(), '../../docs/legal');
}

export function lerDocumentoLegal(qual: DocumentoLegal, pasta = caminhoDosDocumentos()): DocumentoLido {
  return analisarMarkdown(readFileSync(resolve(pasta, DOCUMENTOS_LEGAIS[qual].arquivo), 'utf8'));
}

/** Âncora estável da seção: "3. Conta e responsabilidades" -> "3-conta-e-responsabilidades". */
export function idDaSecao(titulo: string): string {
  return titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const celulas = (l: string): string[] => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/** Subconjunto de Markdown que os documentos usam: # título, ## seção, parágrafo, > aviso, lista (com um nível aninhado) e tabela. */
export function analisarMarkdown(md: string): DocumentoLido {
  const linhas = md.replace(/\r/g, '').split('\n');
  let titulo = '';
  const abertura: Bloco[] = [];
  const secoes: Secao[] = [];
  let destino: Bloco[] = abertura;
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i]!;
    if (!l.trim()) continue;
    if (l.startsWith('# ')) { titulo = l.slice(2).trim(); continue; }
    if (l.startsWith('## ')) {
      const t = l.slice(3).trim();
      const s: Secao = { id: idDaSecao(t), titulo: t, blocos: [] };
      secoes.push(s);
      destino = s.blocos;
      continue;
    }
    if (l.startsWith('>')) { destino.push({ tipo: 'aviso', texto: l.replace(/^>\s?/, '') }); continue; }
    if (l.startsWith('|')) {
      const cab = celulas(l);
      i += 1; // separador |---|
      const linhasTabela: string[][] = [];
      while (i + 1 < linhas.length && linhas[i + 1]!.startsWith('|')) { i += 1; linhasTabela.push(celulas(linhas[i]!)); }
      destino.push({ tipo: 'tabela', cabecalho: cab, linhas: linhasTabela });
      continue;
    }
    if (/^\s*- /.test(l)) {
      const itens: ItemLista[] = [];
      for (; i < linhas.length && /^\s*- /.test(linhas[i]!); i++) {
        const filho = /^\s+- /.test(linhas[i]!);
        const item = { texto: linhas[i]!.replace(/^\s*- /, ''), filhos: [] };
        if (filho && itens.length) itens[itens.length - 1]!.filhos.push(item);
        else itens.push(item);
      }
      i -= 1;
      destino.push({ tipo: 'lista', itens });
      continue;
    }
    destino.push({ tipo: 'p', texto: l.trim() });
  }
  return { titulo, abertura, secoes };
}
