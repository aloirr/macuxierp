/**
 * T-0099, A-6 do plano da v0.3.13 (estático): o botão "Ações" das linhas é um componente só, o `MenuAcoes` de
 * `packages/ui` (regras 1 e 8 de docs/marca/botao-acoes.md; R-20261124-224843). Lê o código-fonte de `apps/web/src` e
 * `modules/<m>/web`, sem executar: nenhum "⋯" (U+22EF) nem "…"/"..." sozinho como rótulo de botão, nenhum menu próprio
 * (`role="menu"`, `aria-haspopup="menu"`, `role="menuitem"`) e nenhuma cópia local do componente. A fileira de botões
 * na linha e o comportamento (teclado, Esc, clique fora, rolagem, 44 px) ficam no e2e `tests/e2e/menu-acoes.mjs`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = join(__dirname, '../../..');

function fontes(dir: string): string[] {
  const r: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const c = join(dir, e.name);
    if (e.isDirectory()) r.push(...fontes(c));
    else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.test\.|\.spec\./.test(e.name)) r.push(c);
  }
  return r;
}

const MODULOS = readdirSync(join(RAIZ, 'modules'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(RAIZ, 'modules', d.name, 'web'))
  .filter((d) => existsSync(d));
const TELAS = [join(RAIZ, 'apps/web/src'), ...MODULOS].flatMap(fontes).map((f) => ({ arquivo: relative(RAIZ, f), texto: readFileSync(f, 'utf8') }));

/** Linhas (arquivo:linha: trecho) em que `re` casa, fora de comentário de linha; `limpar` tira da linha o que não conta. */
function achados(re: RegExp, arquivos = TELAS, limpar: (l: string) => string = (l) => l): string[] {
  const r: string[] = [];
  for (const { arquivo, texto } of arquivos)
    texto.split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (re.test(limpar(l))) r.push(`${arquivo}:${i + 1}: ${l.trim().slice(0, 120)}`);
    });
  return r;
}

const MENU_PROPRIO = /role=["{']+menu(item)?["}']+|aria-haspopup=["{']+(menu|true)["}']+/;
/**
 * Seletor só de leitura não declara menu: o texto literal passado a `closest`, `querySelector`, `querySelectorAll` ou
 * `matches` (ex.: `alvo.closest('[role="menu"], [role="dialog"]')` da janela de cadastro, T-0147) sai da linha antes da
 * busca. O `role="menu"` declarado em JSX ou em atributo continua contando.
 */
const SELETOR_LEITURA = /\.(closest|querySelectorAll|querySelector|matches)\(\s*(['"`])(?:(?!\2)[^\\]|\\.)*\2/g;
const semSeletorLeitura = (l: string): string => l.replace(SELETOR_LEITURA, '.$1(');
/** Menu próprio declarado (fora de seletor só de leitura). */
const menusProprios = (arquivos = TELAS): string[] => achados(MENU_PROPRIO, arquivos, semSeletorLeitura);
/**
 * Exceção nominal à regra do menu próprio: o menu do botão do usuário no topo (T-0139, decisão 139 A, aprovado pela marca e
 * pelo PO) é um menu ARIA legítimo, não o "Ações" de linha. Só este arquivo; qualquer outro com role="menu" segue recusado.
 */
const MENU_USUARIO = 'apps/web/src/components/menu-usuario.tsx';
const BOTAO_AJUDA = 'apps/web/src/components/botao-ajuda.tsx';
const MENUS_PROPRIOS_APROVADOS: ReadonlySet<string> = new Set([MENU_USUARIO, BOTAO_AJUDA]);

describe('T-0099 A-6: botão "Ações" único, sem "⋯" nas telas (estático)', () => {
  it('lê as telas do shell e de módulos com web (a varredura não está vazia)', () => {
    expect(TELAS.length).toBeGreaterThan(20);
    expect(MODULOS.length).toBeGreaterThan(0);
  });

  it('nenhum "⋯" (U+22EF) nas telas do /config e do BKO', () => {
    expect(achados(/⋯|\\u22[eE][fF]|&#8943;|&ctdot;/)).toEqual([]);
  });

  it('nenhum botão com rótulo só de reticências ("…" ou "...")', () => {
    expect(achados(/>\s*(…|\.\.\.|\{'(…|\.\.\.)'\}|\{"(…|\.\.\.)"\})\s*<\/(button|Botao|a)>/)).toEqual([]);
    expect(achados(/rotulo:\s*['"](…|\.\.\.|⋯)['"]/)).toEqual([]);
  });

  it('nenhum menu próprio nas telas: role="menu", role="menuitem" e aria-haspopup="menu" só no MenuAcoes', () => {
    const fora = TELAS.filter((t) => !MENUS_PROPRIOS_APROVADOS.has(t.arquivo));
    expect(fora.length).toBe(TELAS.length - MENUS_PROPRIOS_APROVADOS.size); // cada exceção existe no disco
    expect(menusProprios(fora)).toEqual([]);
  });

  it('exceção nominal só para o menu do botão do usuário (T-0139, decisão 139 A); outro arquivo com role="menu" segue recusado', () => {
    const usuario = TELAS.filter((t) => t.arquivo === MENU_USUARIO);
    // A exceção é viva: o menu do usuário casa a regra (sem isso, a exceção sobraria calada).
    const noUsuario = menusProprios(usuario);
    expect(noUsuario.length).toBeGreaterThan(0);
    // O mesmo código em outro arquivo cai na regra, com os mesmos achados.
    const copia = usuario.map((t) => ({ ...t, arquivo: 'apps/web/src/components/menu-outro.tsx' }));
    expect(menusProprios(copia.filter((t) => !MENUS_PROPRIOS_APROVADOS.has(t.arquivo)))).toHaveLength(noUsuario.length);
    expect(menusProprios([{ arquivo: 'apps/web/src/components/outro.tsx', texto: '<div role="menu" aria-label="Outro">' }])).toHaveLength(1);
    expect([...MENUS_PROPRIOS_APROVADOS]).toEqual([MENU_USUARIO, BOTAO_AJUDA]);
  });

  it('regra de busca: seletor só de leitura (closest, querySelector, querySelectorAll, matches) não conta; menu declarado conta (T-0147)', () => {
    const t = (texto: string) => menusProprios([{ arquivo: 'apps/web/src/components/x.tsx', texto }]);
    expect(t(`if (!alvo || alvo.closest('[role="menu"], [role="dialog"]')) return null;`)).toEqual([]);
    expect(t(`const m = document.querySelector('[role="menuitem"]');`)).toEqual([]);
    expect(t('const ms = raiz.querySelectorAll(`[aria-haspopup="menu"]`);')).toEqual([]);
    expect(t(`if (el.matches("[role='menu']")) fechar();`)).toEqual([]);
    expect(t('<div role="menu" aria-label="Outro">')).toHaveLength(1);
    expect(t(`<li role='menuitem'>Abrir</li>`)).toHaveLength(1);
    expect(t('<button aria-haspopup="menu">Mais</button>')).toHaveLength(1);
    expect(t(`if (alvo.closest('[role="dialog"]')) return; return <div role="menu" />;`)).toHaveLength(1);
  });

  it('nenhuma cópia local do componente (função ou const MenuAcoes fora de packages/ui)', () => {
    expect(achados(/(function|const|class)\s+MenuAcoes\b/)).toEqual([]);
  });
});
