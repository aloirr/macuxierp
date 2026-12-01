/**
 * T-0159 A2 (v0.3.40): varredura estática das células de tabela com ação solta. Regra do Alexandre (30/11/2026, ~20h10,
 * Manaus), literal: "Todas as tabelas que tem ações a serem feitas precisam ter o botão ações." Regras 1 e 2 de
 * docs/marca/botao-acoes.md e "Regra de uso" de docs/design/menu-acoes.md: na linha, a ação mora no `MenuAcoes` (gatilho
 * "Ações ▾" e, no máximo, uma principal dentro dele) ou no `AcoesDetalhe`; fora deles, só o link do registro (o nome ou o
 * código do próprio registro, em dado da linha).
 *
 * Só leitura de texto, sem executar (o tsx não roda aqui). Células reconhecidas:
 *   - JSX `<td ...>...</td>`;
 *   - elemento com `role="cell"` (grade em <div>/<span>, como a grade de itens do pedido);
 *   - a função `celula: (linha) => ...` das colunas do `TabelaDensa`/`ColunaTabela`.
 * Ação solta na célula (depois de tirar o `MenuAcoes` e o `AcoesDetalhe` com `menu`; sem `menu`, o AcoesDetalhe é a fileira
 * de botões `barra-acoes` e conta como ação solta):
 *   - `<button`, ou componente próprio que desenha botão sem o MenuAcoes (olhando o corpo dele, um nível; sem o corpo à
 *     vista, o nome `Botao...` basta);
 *   - `<a`/`<Link` com classe `mx-botao*`, ou cujo texto não é dado da linha (literal ou constante, ex.: "Corrigir").
 * O link do registro (`<Link href=...>{c.nome}</Link>`, texto só com dado da linha) não é ação. A posição dele (1ª coluna)
 * só o e2e confere (`tests/e2e/menu-acoes.mjs`).
 */

export interface AchadoAcaoSolta {
  /** Linha (1-based) do elemento interativo. */
  linha: number;
  /** Elemento achado: `button`, `a`, `Link` ou `Botao...`. */
  elemento: string;
  /** Texto visível (ou expressão) do elemento, para a mensagem e para a lista de exceções. */
  rotulo: string;
  /** Trecho curto da linha, para a mensagem. */
  trecho: string;
}

const ABRE = new Set(['(', '[', '{']);
const FECHA = new Set([')', ']', '}']);

/** Pula string/template literal começando em `i` (aspas em `texto[i]`); devolve o índice depois do fecho. */
function pularString(texto: string, i: number): number {
  const q = texto[i];
  let j = i + 1;
  while (j < texto.length) {
    const c = texto[j];
    if (c === '\\') j += 2;
    else if (c === q) return j + 1;
    else if (q === '`' && c === '$' && texto[j + 1] === '{') j = fimDoBloco(texto, j + 1) + 1;
    else j += 1;
  }
  return j;
}

/** Índice do fecho que casa com a abertura em `i` (`(`, `[` ou `{`), atento a strings. */
function fimDoBloco(texto: string, i: number): number {
  let prof = 0;
  let j = i;
  while (j < texto.length) {
    const c = texto[j]!;
    if (c === '"' || c === "'" || c === '`') {
      j = pularString(texto, j);
      continue;
    }
    if (ABRE.has(c)) prof += 1;
    else if (FECHA.has(c)) {
      prof -= 1;
      if (prof === 0) return j;
    }
    j += 1;
  }
  return texto.length;
}

/** Fim (índice depois do `>`) da tag de abertura que começa em `i` (`<`), atento a `{...}` nos atributos; `auto` = `/>`. */
function fimDaTag(texto: string, i: number): { fim: number; auto: boolean } {
  let j = i + 1;
  while (j < texto.length) {
    const c = texto[j]!;
    if (c === '{') j = fimDoBloco(texto, j) + 1;
    else if (c === '"' || c === "'") j = pularString(texto, j);
    else if (c === '/' && texto[j + 1] === '>') return { fim: j + 2, auto: true };
    else if (c === '>') return { fim: j + 1, auto: false };
    else j += 1;
  }
  return { fim: texto.length, auto: true };
}

/** Elemento JSX inteiro que começa em `i` (`<nome`): índice do fim e o conteúdo entre as tags. */
function elemento(texto: string, i: number): { fim: number; nome: string; abertura: string; conteudo: string } {
  const nome = /^<([A-Za-z][\w.]*)/.exec(texto.slice(i))?.[1] ?? '';
  const tag = fimDaTag(texto, i);
  const abertura = texto.slice(i, tag.fim);
  if (tag.auto) return { fim: tag.fim, nome, abertura, conteudo: '' };
  const re = new RegExp(`<${nome.replace('.', '\\.')}(?=[\\s>/])|</${nome.replace('.', '\\.')}\\s*>`, 'g');
  re.lastIndex = tag.fim;
  let prof = 1;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    if (m[0].startsWith('</')) {
      prof -= 1;
      if (prof === 0) return { fim: m.index + m[0].length, nome, abertura, conteudo: texto.slice(tag.fim, m.index) };
    } else {
      const sub = fimDaTag(texto, m.index);
      if (!sub.auto) prof += 1;
      re.lastIndex = sub.fim;
    }
  }
  return { fim: texto.length, nome, abertura, conteudo: texto.slice(tag.fim) };
}

/** Faixas [início, fim) das células: `<td>`, `role="cell"` e o corpo das funções `celula:`. */
export function celulas(texto: string): Array<[number, number]> {
  const r: Array<[number, number]> = [];
  for (const m of texto.matchAll(/<td(?=[\s>])/g)) r.push([m.index, elemento(texto, m.index).fim]);
  for (const m of texto.matchAll(/role=["{']+cell["}']+/g)) {
    const ini = texto.lastIndexOf('<', m.index);
    if (ini >= 0) r.push([ini, elemento(texto, ini).fim]);
  }
  for (const m of texto.matchAll(/\bcelula\s*:/g)) {
    // O corpo vai até a vírgula ou o fecho do objeto no mesmo nível.
    let j = m.index + m[0].length;
    while (j < texto.length) {
      const c = texto[j]!;
      if (c === '"' || c === "'" || c === '`') j = pularString(texto, j);
      else if (ABRE.has(c)) j = fimDoBloco(texto, j) + 1;
      else if (c === ',' || FECHA.has(c)) break;
      else if (c === '<' && /[A-Za-z]/.test(texto[j + 1] ?? '')) j = elemento(texto, j).fim;
      else j += 1;
    }
    r.push([m.index, j]);
  }
  return r;
}

/** O que não conta como ação solta: o `MenuAcoes` e o `AcoesDetalhe` (tirados da célula antes da busca). */
const COMPONENTES_DE_ACOES = /<(MenuAcoes|AcoesDetalhe)(?=[\s>/])/g;

/** Texto só com dado da linha: `{c.nome}`, `{l.codigo ?? '—'}` (variável minúscula com campo), sem literal solto. */
export function soDadoDaLinha(conteudo: string): boolean {
  const t = conteudo.trim();
  return /^\{\s*[a-z]\w*(\??\.\w+)+(\s*(\?\?|\|\|)\s*(['"][^'"]*['"]|[a-z]\w*(\??\.\w+)+))?\s*\}$/.test(t);
}

const INTERATIVO = /<(button|a|Link|[A-Z]\w*)(?=[\s>/])/g;

/**
 * Corpo de cada componente declarado no arquivo (`function Nome(...) {...}` ou `const Nome = (...) => ...`), para a célula
 * que usa um componente próprio (ex.: `<BotaoLog>`): a varredura olha o que ele desenha, um nível só.
 */
export function corposDeComponentes(texto: string): Map<string, string> {
  const r = new Map<string, string>();
  for (const m of texto.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:function\s+([A-Z]\w*)\s*(?:<[^>]*>)?\s*\(|const\s+([A-Z]\w*)\s*=\s*(?:\([^)]*\)|\w+)\s*=>\s*)/g)) {
    const nome = (m[1] ?? m[2])!;
    let j = m.index + m[0].length;
    if (m[1]) j = fimDoBloco(texto, j - 1) + 1; // pula os parâmetros
    const ini = texto.slice(j).search(/[{(<]/);
    if (ini < 0) continue;
    const a = j + ini;
    const fim = texto[a] === '<' ? elemento(texto, a).fim : fimDoBloco(texto, a) + 1;
    r.set(nome, texto.slice(a, fim));
  }
  return r;
}

/** Componente próprio é de ações quando desenha o MenuAcoes (ou o AcoesDetalhe com `menu`); é ação solta quando desenha botão. */
function classificarComponente(corpo: string): 'acoes' | 'acao' | 'neutro' {
  if (/<MenuAcoes(?=[\s>/])/.test(corpo) || /<AcoesDetalhe[^>]*\smenu(?=[\s/>])/.test(corpo)) return 'acoes';
  if (/<button(?=[\s>/])/.test(corpo) || /<(a|Link)\b[^>]*className=["{'`][^"'`}]*\bmx-botao/.test(corpo)) return 'acao';
  return 'neutro';
}

/**
 * Ações soltas nas células de tabela de um arquivo .tsx (vazio = conforme). `componentes`: corpos dos componentes próprios
 * (de `corposDeComponentes` sobre todas as telas); sem o corpo, só o nome `Botao...` conta como ação.
 */
export function celulasComAcaoSolta(texto: string, componentes: ReadonlyMap<string, string> = corposDeComponentes(texto)): AchadoAcaoSolta[] {
  const vistos = new Set<number>();
  const r: AchadoAcaoSolta[] = [];
  const linhaDe = (i: number) => texto.slice(0, i).split('\n').length;
  for (const [ini, fim] of celulas(texto)) {
    // Apaga (com espaços, para manter os índices) o MenuAcoes e o AcoesDetalhe da célula.
    let cel = texto.slice(ini, fim);
    for (const m of [...cel.matchAll(COMPONENTES_DE_ACOES)]) {
      const e = elemento(cel, m.index);
      // Sem `menu`, o AcoesDetalhe vira fileira de botões (barra-acoes): na célula, é ação solta.
      if (m[1] === 'AcoesDetalhe' && !/\smenu(?=[\s/>])/.test(e.abertura) && !vistos.has(ini + m.index)) {
        vistos.add(ini + m.index);
        const n = linhaDe(ini + m.index);
        r.push({ linha: n, elemento: 'AcoesDetalhe', rotulo: 'sem menu', trecho: (texto.split('\n')[n - 1] ?? '').trim().slice(0, 120) });
      }
      cel = cel.slice(0, m.index) + ' '.repeat(e.fim - m.index) + cel.slice(e.fim);
    }
    for (const m of cel.matchAll(INTERATIVO)) {
      const pos = ini + m.index;
      if (vistos.has(pos)) continue;
      const e = elemento(cel, m.index);
      const nome = m[1]!;
      if (/^[A-Z]/.test(nome) && nome !== 'Link') {
        const corpo = componentes.get(nome);
        const tipo = corpo === undefined ? (/^Botao/.test(nome) ? 'acao' : 'neutro') : classificarComponente(corpo);
        if (tipo !== 'acao') continue;
      }
      const ehLink = nome === 'a' || nome === 'Link';
      const comCaraDeBotao = /className=["{'`][^"'`}]*\bmx-botao/.test(e.abertura);
      if (ehLink && !comCaraDeBotao && soDadoDaLinha(e.conteudo)) continue; // link do registro
      vistos.add(pos);
      const rotulo = (e.conteudo.replace(/\s+/g, ' ').trim() || (/aria-label=(\{`[^`]*`\}|"[^"]*")/.exec(e.abertura)?.[1] ?? '')).slice(0, 60);
      const n = linhaDe(pos);
      r.push({ linha: n, elemento: nome, rotulo, trecho: (texto.split('\n')[n - 1] ?? '').trim().slice(0, 120) });
    }
  }
  return r.sort((a, b) => a.linha - b.linha);
}
