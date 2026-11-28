/**
 * T-0132 (decisão 63 A, RN-FIS-05): fronteira e ciclo entre o pedido e o fiscal, lidos só do código (sem banco, roda sempre).
 * Veio de `st-ipi-63a.db.test.ts` (item 3 da revisão do engenheiro, v0.3.33): lá ficava dentro do `describe.skipIf(!PG_DISPONIVEL)`
 * e pulava sem Postgres, embora não use o banco.
 *   - o pedido importa do fiscal só `@macuxierp/fiscal/contracts` (nada de `/api`, `/domain`, `/web`, `/manifest`, do pacote sem
 *     subcaminho nem de caminho relativo para `modules/fiscal`) e não chama o cálculo: o pedido não trava esperando o fiscal;
 *   - o fiscal não importa o pedido nem depende do pacote dele (sem ciclo);
 *   - o autoteste com exemplos garante que a varredura pega de fato o que é recusado.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = join(__dirname, '../../..');
const PEDIDO = join(RAIZ, 'modules/pedido');
const FISCAL = join(RAIZ, 'modules/fiscal');

/** Arquivos de produção do módulo (sem testes nem apoio de teste). */
const fontes = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const c = join(dir, n);
    if (statSync(c).isDirectory()) return n === 'node_modules' ? [] : fontes(c);
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$|apoio-teste|fixtures/.test(n) ? [c] : [];
  });
/** Especificadores de import, export ... from, import() e require() do arquivo. */
const especificadores = (t: string): string[] =>
  [...t.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);
/** O especificador aponta para o módulo `alvo` (pacote `@macuxierp/<alvo>` ou caminho relativo que cai em modules/<alvo>)? Devolve o subcaminho. */
const alvoDe = (arquivo: string, esp: string, alvo: string): string | null => {
  const pacote = new RegExp(`^@macuxierp/${alvo}(/.*)?$`).exec(esp);
  if (pacote) return pacote[1] ?? '';
  if (!esp.startsWith('.')) return null;
  const dest = relative(join(RAIZ, 'modules', alvo), resolve(dirname(arquivo), esp));
  return dest.startsWith('..') ? null : `relativo:${dest}`;
};

describe('T-0132 (63 A): fronteira e ciclo entre pedido e fiscal (só código, sem banco)', () => {
  it('T-0132 (precisão do engenheiro, v0.3.32): o pedido importa do fiscal só `@macuxierp/fiscal/contracts` (tipos e esquemas Zod) e não chama o cálculo', () => {
    const arquivos = fontes(PEDIDO);
    expect(arquivos.length).toBeGreaterThan(10); // contra a varredura vazia
    const achados = arquivos.flatMap((f) => {
      const t = readFileSync(f, 'utf8');
      const a: string[] = [];
      for (const esp of especificadores(t)) {
        const sub = alvoDe(f, esp, 'fiscal');
        // aceito: o pacote de contracts (inclusive import de valor, para o parse do evento); recusado: o resto
        // (api, domain, web, manifest, o pacote sem subcaminho e qualquer caminho relativo para modules/fiscal).
        if (sub !== null && sub !== '/contracts') a.push(`${relative(RAIZ, f)}: importa ${esp}`);
      }
      if (/criarCalculoFiscal|calcularDocumento|fiscal\.calculo@/.test(t)) a.push(`${relative(RAIZ, f)}: chama o cálculo fiscal`);
      return a;
    });
    expect(achados).toEqual([]);
  });

  it('T-0132 (sem ciclo): nenhum arquivo de produção do fiscal (contracts, domain, api, web) importa o pedido, e o pacote não depende dele', () => {
    const arquivos = fontes(FISCAL);
    expect(arquivos.length).toBeGreaterThan(10);
    for (const pasta of ['contracts', 'domain', 'api']) expect(arquivos.some((f) => f.startsWith(join(FISCAL, pasta))), pasta).toBe(true);
    const achados = arquivos.flatMap((f) => especificadores(readFileSync(f, 'utf8')).filter((esp) => alvoDe(f, esp, 'pedido') !== null).map((esp) => `${relative(RAIZ, f)}: importa ${esp}`));
    expect(achados).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(FISCAL, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })).not.toContain('@macuxierp/pedido');
  });

  it('autoteste: a varredura pega de fato o que é recusado (contra regex que não casa nada)', () => {
    const aqui = join(PEDIDO, 'api/x.ts');
    expect(['@macuxierp/fiscal/api', '@macuxierp/fiscal/domain', '@macuxierp/fiscal/web', '@macuxierp/fiscal/manifest', '@macuxierp/fiscal', '../../fiscal/contracts', '../../fiscal/api/calculo'].map((e) => alvoDe(aqui, e, 'fiscal')))
      .toEqual(['/api', '/domain', '/web', '/manifest', '', 'relativo:contracts', 'relativo:api/calculo']);
    expect(alvoDe(aqui, '@macuxierp/fiscal/contracts', 'fiscal')).toBe('/contracts');
    expect(alvoDe(aqui, '@macuxierp/pedido/contracts', 'fiscal')).toBeNull();
    expect(alvoDe(join(FISCAL, 'api/y.ts'), '../../pedido/api/eventos', 'pedido')).toBe('relativo:api/eventos');
    expect(especificadores(`import { A } from '@macuxierp/fiscal/api';\nexport { B } from "../../fiscal/domain";\nconst c = await import('@macuxierp/fiscal/web');\nconst d = require('../../fiscal/manifest');\nimport '@macuxierp/fiscal';`))
      .toEqual(['@macuxierp/fiscal/api', '../../fiscal/domain', '@macuxierp/fiscal/web', '../../fiscal/manifest', '@macuxierp/fiscal']);
  });
});
