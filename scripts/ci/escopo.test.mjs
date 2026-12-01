// Testes do escopo do CI (T-0033 → T-0160; ADR 0014 e ADR 0044). node --test scripts/ci/*.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  afetados,
  classificar,
  decidir,
  ehDocumentacao,
  lerWorkspace,
  lidosPeloCodigo,
} from './escopo.mjs';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));

/** Workspace de mentira: sdk ← core ← vendedor; web e mobile usam core; gestor lê modules/pedido e docs/modulos (inputs). */
const WS = {
  pacotes: [
    { nome: '@macuxierp/sdk', dir: 'packages/sdk', deps: [] },
    { nome: '@macuxierp/core', dir: 'modules/core', deps: ['@macuxierp/sdk'] },
    { nome: '@macuxierp/vendedor', dir: 'modules/pedido', deps: ['@macuxierp/core'] },
    { nome: '@macuxierp/gestor', dir: 'modules/fiscal', deps: ['@macuxierp/sdk'] },
    { nome: '@macuxierp/db', dir: 'db', deps: [] },
    { nome: 'web', dir: 'apps/web', deps: ['@macuxierp/core'] },
    { nome: 'mobile', dir: 'apps/mobile', deps: ['@macuxierp/vendedor'] },
  ],
  turbo: {
    tasks: {
      '@macuxierp/gestor#test': {
        inputs: [
          '$TURBO_DEFAULT$',
          '$TURBO_ROOT$/modules/pedido/**',
          '$TURBO_ROOT$/docs/modulos/**',
          '!$TURBO_ROOT$/**/node_modules/**',
        ],
      },
    },
  },
};
const LIDOS = lidosPeloCodigo(WS.turbo);

test('documentação: .coord/**, docs/** e *.md da raiz; fora dela, as pastas que o código lê (inputs do turbo.json)', () => {
  assert.deepEqual(LIDOS, ['docs/modulos/']);
  for (const a of [
    '.coord/quadro.md',
    '.coord/donos.json',
    'docs/status/demo.md',
    'docs/desenho/T-0160.md',
    'docs/decisoes/0044-x.md',
    'CLAUDE.md',
    'README.md',
  ]) {
    assert.equal(ehDocumentacao(a, LIDOS), true, a);
  }
  for (const a of [
    'docs/modulos/integracao-fdv/hub-api.md',
    'modules/core/README.md',
    'tests/a.md',
    '.coordenacao/x.md',
    'docsx/a.md',
    'package.json',
    '',
  ]) {
    assert.equal(ehDocumentacao(a, LIDOS), false, a);
  }
  assert.equal(classificar(['.coord/quadro.md', 'docs/backlog.md', 'CLAUDE.md'], LIDOS), 'documentacao');
  assert.equal(classificar(['.coord/quadro.md', 'docs/modulos/integracao-fdv/hub-api.md'], LIDOS), 'codigo');
  assert.equal(classificar(['.coord/quadro.md', 'modules/core/domain/a.ts'], LIDOS), 'codigo');
  assert.equal(classificar([], LIDOS), 'codigo');
  assert.equal(classificar(['', '  '], LIDOS), 'codigo');
});

test('no repositório real o código lê só as pastas de documentação permitidas (inputs $TURBO_ROOT$/docs/ do turbo.json)', () => {
  // Lista fechada: pasta nova só com decisão do engenheiro-software (recado) e linha aqui.
  // T-0024 (#219): o DANFE lê o ativo da marca, declarado em $TURBO_ROOT$/docs/marca/ativos/** no turbo.json.
  // T-0154: o web lê docs/legal/** (fonte única de /termos e /privacidade), nos inputs de web#test e web#build.
  assert.deepEqual(lidosPeloCodigo(lerWorkspace(RAIZ).turbo), ['docs/legal/', 'docs/marca/ativos/']);
});

test('no repositório real, mudança só em docs/legal é código: dispara o teste e o build do web; os outros docs não', () => {
  const ws = lerWorkspace(RAIZ);
  const lidos = lidosPeloCodigo(ws.turbo);
  assert.equal(classificar(['docs/legal/erp-termos-de-uso.md'], lidos), 'codigo');
  const d = decidir({ evento: 'pull_request', arquivos: ['docs/legal/erp-termos-de-uso.md'], workspace: ws });
  assert.equal(d.escopo, 'codigo');
  assert.match(d.filtro_test, /--filter=web\b/);
  assert.equal(d.build, 'true');
  for (const doc of ['docs/produto/01-visao.md', 'docs/decisoes/0001-x.md', 'docs/status/x.md', 'docs/legalidade.md'])
    assert.equal(classificar([doc], lidos), 'documentacao', doc);
});

test('afetados: o pacote alterado e os dependentes declarados, em cadeia; inputs do turbo.json valem só para a tarefa deles', () => {
  const af = afetados(['packages/sdk/src/a.ts'], WS);
  assert.equal(af.todos, false);
  assert.deepEqual([...af.porTarefa.test].sort(), [
    '@macuxierp/core',
    '@macuxierp/gestor',
    '@macuxierp/sdk',
    '@macuxierp/vendedor',
    'mobile',
    'web',
  ]);
  const v = afetados(['modules/pedido/domain/a.ts'], WS);
  assert.deepEqual([...v.porTarefa.lint].sort(), ['@macuxierp/vendedor', 'mobile']);
  assert.deepEqual([...v.porTarefa.test].sort(), ['@macuxierp/gestor', '@macuxierp/vendedor', 'mobile']); // gestor#test lê modules/pedido
  const d = afetados(['docs/modulos/gestor/regras.md'], WS);
  assert.deepEqual([d.todos, [...d.porTarefa.test], [...d.porTarefa.lint]], [false, ['@macuxierp/gestor'], []]);
});

test('afetados: tests/ não seleciona pacote; arquivo global (lockfile, package.json, turbo.json, .github, scripts) = todos', () => {
  const t = afetados(['tests/integracao/a.test.ts', '.coord/quadro.md'], WS);
  assert.deepEqual([t.todos, t.porTarefa.test.size, t.porTarefa.lint.size], [false, 0, 0]);
  for (const a of [
    'pnpm-lock.yaml',
    'package.json',
    'turbo.json',
    'tsconfig.json',
    '.github/workflows/ci.yml',
    'scripts/fronteiras.mjs',
    '.nvmrc',
  ]) {
    assert.equal(afetados(['modules/core/a.ts', a], WS).todos, true, a);
  }
});

test('decidir: só documentação → documentacao (PR, push e ensaio); manual completo (a suíte da versão) roda tudo', () => {
  const docs = ['.coord/quadro.md', 'docs/desenho/T-0160.md', 'CLAUDE.md'];
  for (const evento of ['pull_request', 'push', 'workflow_dispatch'])
    assert.equal(decidir({ evento, arquivos: docs, workspace: WS }).escopo, 'documentacao', evento);
  const d = decidir({ evento: 'workflow_dispatch', arquivos: docs, completo: true, workspace: WS });
  assert.deepEqual(
    [d.escopo, d.matriz, d.filtro_test, d.build, d.db_sem_super],
    ['codigo', 'completa', '', 'true', 'true'],
  );
  assert.deepEqual(d.jobs, ['estatico', 'testes-pacotes', 'testes-integracao', 'e2e']);
});

test('decidir: PR e push só com o estático (R-20261120-073449-alexandre); só o manual com as suítes', () => {
  for (const evento of ['pull_request', 'push']) {
    for (const arquivos of [
      ['modules/core/domain/a.ts'],
      ['db/migrations/0060.sql'],
      ['tests/a.test.ts'],
      null,
    ]) {
      const d = decidir({ evento, arquivos, workspace: WS });
      assert.deepEqual([d.escopo, d.jobs], ['codigo', ['estatico']], `${evento} ${arquivos}`);
    }
  }
  const d = decidir({ evento: 'workflow_dispatch', arquivos: ['modules/core/domain/a.ts'], workspace: WS });
  assert.deepEqual(d.jobs, ['estatico', 'testes-pacotes', 'testes-integracao']);
  const t = decidir({ evento: 'workflow_dispatch', arquivos: ['tests/a.test.ts'], workspace: WS });
  assert.deepEqual(t.jobs, ['estatico', 'testes-integracao']);
});

test('decidir: e2e só na matriz completa (decisão 137 A: sempre no liberar); nunca no PR, no push nem no ensaio', () => {
  for (const evento of ['pull_request', 'push'])
    for (const completo of [false, true])
      assert.ok(!decidir({ evento, arquivos: ['apps/web/a.tsx'], completo, workspace: WS }).jobs.includes('e2e'), evento);
  const ensaio = decidir({ evento: 'workflow_dispatch', arquivos: ['apps/web/a.tsx'], workspace: WS });
  assert.ok(!ensaio.jobs.includes('e2e'));
  for (const arquivos of [['apps/web/a.tsx'], ['docs/a.md'], null]) {
    const d = decidir({ evento: 'workflow_dispatch', arquivos, completo: true, workspace: WS });
    assert.deepEqual([d.matriz, d.jobs.at(-1)], ['completa', 'e2e'], String(arquivos));
  }
});

test('decidir: PR, ensaio e push = pacotes afetados com o tests/ da raiz; build só se web ou mobile; db sem superusuário só se o db', () => {
  const d = decidir({
    evento: 'pull_request',
    arquivos: ['modules/core/domain/a.ts'],
    workspace: WS,
  });
  assert.deepEqual([d.escopo, d.matriz], ['codigo', 'afetados']);
  assert.equal(
    d.filtro_lint,
    '--filter=@macuxierp/core --filter=@macuxierp/vendedor --filter=mobile --filter=web --filter=//',
  );
  assert.equal(d.filtro_test, '--filter=@macuxierp/core --filter=@macuxierp/vendedor --filter=mobile --filter=web');
  assert.deepEqual([d.build, d.db_sem_super], ['true', 'false']);
  const db = decidir({
    evento: 'workflow_dispatch',
    arquivos: ['db/migrations/0060.sql'],
    workspace: WS,
  });
  assert.deepEqual([db.filtro_test, db.build, db.db_sem_super], ['--filter=@macuxierp/db', 'false', 'true']);
  const t = decidir({ evento: 'push', arquivos: ['tests/a.test.ts'], workspace: WS });
  assert.deepEqual([t.filtro_lint, t.filtro_typecheck, t.build], ['--filter=//', '--filter=//', 'false']);
});

test('decidir: build do Conector só com a pasta apps/conector no workspace e afetada (T-0057)', () => {
  // Sem a pasta: nunca, nem com todos os pacotes (o pnpm --filter falharia sem pacote).
  for (const arquivos of [null, ['packages/sdk/a.ts'], ['apps/web/a.ts']])
    assert.equal(decidir({ evento: 'pull_request', arquivos, workspace: WS }).build_conector, 'false');
  const ws = {
    ...WS,
    pacotes: [...WS.pacotes, { nome: '@macuxierp/conector', dir: 'apps/conector', deps: ['@macuxierp/sdk'] }],
  };
  const c = decidir({ evento: 'pull_request', arquivos: ['apps/conector/src/a.ts'], workspace: ws });
  assert.deepEqual([c.build_conector, c.build], ['true', 'false']);
  assert.ok(c.filtro_lint.split(' ').includes('--filter=@macuxierp/conector'));
  assert.ok(c.filtro_typecheck.split(' ').includes('--filter=@macuxierp/conector'));
  assert.equal(decidir({ evento: 'pull_request', arquivos: ['packages/sdk/a.ts'], workspace: ws }).build_conector, 'true');
  assert.equal(decidir({ evento: 'pull_request', arquivos: null, workspace: ws }).build_conector, 'true');
  assert.equal(decidir({ evento: 'pull_request', arquivos: ['modules/core/a.ts'], workspace: ws }).build_conector, 'false');
  assert.equal(decidir({ evento: 'pull_request', arquivos: ['docs/a.md'], workspace: ws }).build_conector, 'false');
});

test('decidir: lista vazia ou sem lista = todos os pacotes', () => {
  for (const arquivos of [null, []]) {
    const d = decidir({ evento: 'push', arquivos, workspace: WS });
    assert.deepEqual([d.escopo, d.matriz, d.filtro_test, d.build], ['codigo', 'afetados', '', 'true']);
  }
});

test('decidir: push de árvore já verde = reaproveitado (só no push; PR e manual sempre rodam)', () => {
  const d = decidir({
    evento: 'push',
    arquivos: ['modules/core/a.ts'],
    workspace: WS,
    reaproveitado: 123,
  });
  assert.deepEqual([d.escopo, d.reaproveitado_de, d.jobs], ['reaproveitado', '123', []]);
  assert.equal(
    decidir({
      evento: 'pull_request',
      arquivos: ['modules/core/a.ts'],
      workspace: WS,
      reaproveitado: 123,
    }).escopo,
    'codigo',
  );
  // só documentação continua documentacao (a governança é a mesma)
  assert.equal(
    decidir({ evento: 'push', arquivos: ['docs/a.md'], workspace: WS, reaproveitado: 123 })
      .escopo,
    'documentacao',
  );
  const manual = decidir({ evento: 'workflow_dispatch', arquivos: null, completo: true, workspace: WS, reaproveitado: 456 });
  assert.deepEqual([manual.escopo, manual.matriz], ['codigo', 'completa']);
});

test('workspace real: mudança no SDK seleciona api, web, worker e os módulos; no db, o @macuxierp/db', () => {
  const ws = lerWorkspace(RAIZ);
  const d = decidir({
    evento: 'pull_request',
    arquivos: ['packages/platform-sdk/src/diagnostico.ts'],
    workspace: ws,
  });
  for (const n of ['api', 'web', 'worker', '@macuxierp/core'])
    assert.ok(d.filtro_test.split(' ').includes(`--filter=${n}`), n);
  assert.equal(d.build, 'true');
  assert.equal(
    decidir({ evento: 'pull_request', arquivos: ['db/migrations/x.sql'], workspace: ws })
      .db_sem_super,
    'true',
  );
});

test('CLI num repositório git: PR só de .coord → documentacao; push → afetados pela base; ANTES zerado e manual completo → todos', () => {
  const dir = mkdtempSync(join(tmpdir(), 'escopo-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const escrever = (rel, c) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), c);
  };
  const script = fileURLToPath(new URL('./escopo.mjs', import.meta.url));
  const rodar = (env) => {
    const out = join(dir, 'saida.txt');
    writeFileSync(out, '');
    execFileSync(process.execPath, [script], {
      cwd: dir,
      env: {
        ...process.env,
        MACUXI_CI_SEM_API: '1',
        ...env,
        GITHUB_OUTPUT: out,
      },
      encoding: 'utf8',
    });
    return Object.fromEntries(
      readFileSync(out, 'utf8')
        .trim()
        .split('\n')
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
  };
  try {
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    escrever('modules/core/package.json', JSON.stringify({ name: '@macuxierp/core' }));
    escrever('modules/core/a.ts', '1');
    escrever(
      'apps/web/package.json',
      JSON.stringify({ name: 'web', dependencies: { '@macuxierp/core': 'workspace:*' } }),
    );
    escrever('turbo.json', JSON.stringify({ tasks: {} }));
    escrever('saida.txt', '');
    escrever('.gitignore', 'saida.txt\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('checkout', '-qb', 'pr');
    escrever('.coord/recados/R.md', 'x');
    git('add', '-A');
    git('commit', '-qm', 'recado');
    const recado = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-');
    escrever('modules/core/b.ts', '2'); // a base andou (código) depois do PR abrir
    git('add', '-A');
    git('commit', '-qm', 'base andou');
    const andou = git('rev-parse', 'HEAD');
    git('merge', '-q', '--no-ff', 'pr', '-m', 'merge'); // como o refs/pull/N/merge
    let r = rodar({ GITHUB_EVENT_NAME: 'pull_request' });
    assert.deepEqual([r.escopo, r.jobs], ['documentacao', '[]']);
    git('checkout', '-q', andou); // PR de código: só o estático
    r = rodar({ GITHUB_EVENT_NAME: 'pull_request' });
    assert.deepEqual([r.escopo, r.jobs], ['codigo', '["estatico"]']);
    git('checkout', '-q', '-');
    assert.match(r.arvore, /^[0-9a-f]{40}$/);
    r = rodar({ GITHUB_EVENT_NAME: 'push', ANTES: base, DEPOIS: recado });
    assert.deepEqual([r.escopo, r.base], ['documentacao', base]);
    r = rodar({ GITHUB_EVENT_NAME: 'push', ANTES: base, DEPOIS: andou });
    assert.deepEqual(
      [r.escopo, r.matriz, r.filtro_test, r.build],
      ['codigo', 'afetados', '--filter=@macuxierp/core --filter=web', 'true'],
    );
    assert.equal(r.jobs, '["estatico"]');
    r = rodar({ GITHUB_EVENT_NAME: 'workflow_dispatch', COMPLETO: 'true' });
    assert.deepEqual(
      [r.escopo, r.matriz, r.filtro_test, r.jobs],
      ['codigo', 'completa', '', '["estatico","testes-pacotes","testes-integracao","e2e"]'],
    );
    r = rodar({
      GITHUB_EVENT_NAME: 'push',
      ANTES: '0000000000000000000000000000000000000000',
      DEPOIS: recado,
    });
    assert.deepEqual([r.escopo, r.base, r.filtro_test], ['codigo', '', '']);
    r = rodar({ GITHUB_EVENT_NAME: 'push', ANTES: 'naoexiste', DEPOIS: recado });
    assert.deepEqual([r.escopo, r.filtro_test], ['codigo', '']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
