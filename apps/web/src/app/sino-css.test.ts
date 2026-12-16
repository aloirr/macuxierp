import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'globals.css'), 'utf8');

describe('T-0163: links do sino (globals.css)', () => {
  it('o link do topo exclui o painel e o atalho do sino (sem sublinhado herdado)', () => {
    expect(css).toMatch(/\.topo a:not\(\.mx-notif-painel a, \.mx-sino\) \{[^}]*text-decoration: underline;/);
    expect(css).not.toMatch(/\.topo a \{[^}]*underline/);
  });
  it('nenhuma regra do shell sublinha ou recolore link do sino; o rodapé segue o pacote', () => {
    const regras = css.replace(/\/\*[^]*?\*\//g, '').split('}').filter((r) => /^\s*\.mx-notif/.test(r));
    for (const r of regras) expect(r).not.toMatch(/text-decoration:\s*underline/);
    expect(css).not.toMatch(/\.mx-notif-rodape a\.mx-botao-secundario/);
  });
});
