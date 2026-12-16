import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { conferirMerge, consultarChecks, decidirMerge, REPO_OFICIAL } from './guarda-merge-lib.mjs';

const REPO = REPO_OFICIAL;
const REPO_ID = 1466065813;
const BASE_SHA = 'ef9ff1f2a9c298d7582c628fb6efb60af3bb51b3';
const ARVORE_BASE = '7244e77c60b4053e0e8dc56da9417f9e23b40c12';
const ENSAIO = '0acd64b6278ca0de8c266769b4992d6eb8e2ed35';
const ARVORE = 'dc3e75b6906cf582691a9f31e91031e36443c79c';
const VERIFICACAO = 'verificacao/erp-49797421503-ef9ff1f2';
const BRANCH = 'alexandre/prova-erp-49797421503';
const ID_COMPROVANTE = 17004299844;
const DIGEST_COMPROVANTE = 'sha256:59825157d460b6a89d91df7f333fa1b99ea8d5b46bbb4b01e461f69eaf3daeb3';
const ID_CI_OK_NOVO = 153452235669;

const verde = (id, head_sha = BASE_SHA) => ({
  id, head_sha, app: { id: 15368 }, name: 'build', status: 'completed', conclusion: 'success',
});

function paginar(lista, alterar = () => {}) {
  return (url) => {
    const pagina = Number(new URLSearchParams(url.split('?')[1]).get('page') || 1);
    const resposta = { total_count: lista.length, check_runs: lista.slice((pagina - 1) * 100, pagina * 100) };
    alterar(pagina, resposta);
    return resposta;
  };
}

test('PR e main leem exatamente todas as páginas, inclusive o último check', () => {
  const outro = 'a'.repeat(40);
  for (const ref of [outro, 'main']) {
    for (const n of [1, 99, 100, 101, 200, 201]) {
      const lista = Array.from({ length: n }, (_, i) => verde(i + 1, outro));
      const chamadas = [];
      assert.ok(consultarChecks(paginar(lista, (p) => chamadas.push(p)), ref).verde);
      assert.equal(chamadas.length, Math.ceil(n / 100));
      lista.at(-1).conclusion = 'failure';
      assert.equal(consultarChecks(paginar(lista), ref).verde, false);
      lista.at(-1).status = 'queued';
      assert.equal(consultarChecks(paginar(lista), ref).verde, false);
    }
  }
});

test('erro, página curta, excesso, total instável, outro SHA e ID repetido bloqueiam', () => {
  for (const mudar of [
    () => { throw new Error('rede'); }, (p) => p.check_runs.pop(), (p) => p.check_runs.push(verde(102)),
    (p) => { p.total_count++; }, (p) => { p.check_runs[0].head_sha = 'b'.repeat(40); },
    (p) => { p.check_runs[0].id = 2; }, (p) => { delete p.check_runs[0].id; },
  ]) {
    const lista = Array.from({ length: 101 }, (_, i) => verde(i + 1));
    assert.throws(() => consultarChecks(paginar(lista, (n, p) => { if (n === 2) mudar(p); }), 'main'));
  }
});

// Mesmo grupo nos dois runs, números das etapas bem-sucedidas e eventual falha anterior.
const grupos = [
  ['governança (coord, guardiões, cache do turbo, donos)', 153420573173, 153439270503, [2, 3, 4, 6, 7, 8, 9], null],
  ['escopo (economia e pacotes afetados)', 153420573211, 153439270958, [2, 3, 4, 5, 11], null],
  ['estático (verificar)', 153420726173, 153439488944, [2, 3, 4, 5, 7], null],
  ['estático (typecheck)', 153420725940, 153439488857, [2, 3, 6, 7], null],
  ['estático (build)', 153420726013, 153439489132, [2, 3, 8, 9], null],
  ['testes dos pacotes (1/6)', 153420726100, 153439489733, [2, 3, 4, 5], null],
  ['testes dos pacotes (2/6)', 153420726071, 153439489232, [2, 3, 4, 5, 6, 7], [6, 'testes']],
  ['testes dos pacotes (3/6)', 153420726099, 153439489219, [2, 3, 4, 5, 6, 7], null],
  ['testes dos pacotes (4/6)', 153420726087, 153439489072, [2, 3, 4, 5, 6, 7], [6, 'testes']],
  ['testes dos pacotes (5/6)', 153420726149, 153439488967, [2, 3, 4, 5, 6, 7], [6, 'testes']],
  ['testes dos pacotes (6/6)', 153420726310, 153439489029, [2, 3, 4, 5, 6, 7], null],
  ['testes de integração (tests/, 1/3)', 153420725869, 153439488890, [2, 3, 4, 5, 10, 11], null],
  ['testes de integração (tests/, 2/3)', 153420725819, 153439488869, [2, 3, 4, 5, 10, 11], [5, 'testes de tests/']],
  ['testes de integração (tests/, 3/3)', 153420725895, 153439489536, [2, 3, 4, 5, 10, 11], [5, 'testes de tests/']],
  ['e2e (login-sem-empresa)', 153420726182, 153439489208, [2, 3, 4, 5, 6], [6, 'e2e']],
  ['e2e (login-config)', 153420726105, 153439489307, [2, 3, 4, 5, 6], [6, 'e2e']],
  ['e2e (bko-cadastro)', 153420726018, 153439489192, [2, 3, 4, 5, 6], null],
  ['e2e (portal-integracao)', 153420726146, 153439489312, [2, 3, 4, 5, 6], [6, 'e2e']],
  ['e2e (ficha-receita)', 153420726091, 153439489027, [2, 3, 4, 5, 6], null],
  ['e2e (render-telas)', 153420726228, 153439490179, [2, 3, 4, 5, 6], null],
  ['e2e (regras-fiscais)', 153420726133, 153439489032, [2, 3, 4, 5, 6], null],
  ['ci-ok', 153431705719, ID_CI_OK_NOVO, [2, 3, 4, 5], [2, 'todos os jobs como o escopo pediu']],
];

const outras = [
  [153420425331, 'versão nova, commit no main, CI verde e impacto mail', 'success'],
  [153420572468, 'pacote offline .tar.zst no S3 staging (em paralelo à suíte)', 'success'],
  [153431811866, 'abre a issue "Aprovar deploy" somente após suite E pacote_staging verdes', 'skipped'],
];

const governanca = [
  ['.claude/hooks/guarda-merge-lib.mjs', 'modified', './guarda-merge-lib.mjs'],
  ['.claude/hooks/recuperacao-erp.mjs', 'modified', './recuperacao-erp.mjs'],
  ['.claude/hooks/recuperacao-erp.test.mjs', 'modified', './recuperacao-erp.test.mjs'],
];

const correcoes = [
  ['apps/api/src/equipe-gestao.test.ts', 'modified', '31e079577d4a524373440898e2b3157ea988f5b9'],
  ['apps/api/src/equipe.db.test.ts', 'modified', '29e5940ddb1fb0f954595621d556ad4400e3ad52'],
  ['apps/api/src/esqueci-senha.test.ts', 'modified', '29985ef820eb32ece4c728a3ca21f6c44e3e51cb'],
  ['apps/api/src/plataforma/equipe.ts', 'modified', 'd61c0be82257d1c326b03b66b78eb7c09f4a0ed0'],
  ['apps/api/src/plataforma/token-empresa.test.ts', 'modified', '31146c785ebe59ad887a0866b572cee2ba8ecd3d'],
  ['db/migrations/0159_permissao_criar_usuario_completo.sql', 'added', '1f235aa84776ad64d5e46435e408386c2026e653'],
  ['db/testes/perfis-email-temporaria-0110.db.test.ts', 'modified', 'c38eb9d6f54b06c4d5f7a2fe2bb94c7853b93dbb'],
  ['modules/core/api/hierarquia.db.test.ts', 'modified', 'c7efe48b1cdbd0cd5d7154eefcdf54d346ea7c64'],
  ['tests/e2e/login-config.mjs', 'modified', '105d17e7b275122c615aa982a9ffeeaed8e1dd0a'],
  ['tests/e2e/login-sem-empresa.test.ts', 'modified', '55cb629009afe53e458e80d820f11c919cbd91d5'],
  ['tests/e2e/portal-integracao.mjs', 'modified', '345d7a25a2c56992978bf798c4094a366e7b9086'],
  ['tests/integracao/rotas/autorizacao-rotas.test.ts', 'modified', 'dd2aa89e5fce7ff5e43dda0c4f3a828363cdd2af'],
  ['tests/integracao/web/acoes-tabelas-estatico.test.ts', 'modified', '5535f102c90f31ca4bd4581ddac3a7cbba791962'],
];

function blob(relativo) {
  const b = readFileSync(new URL(relativo, import.meta.url));
  return createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');
}

function conjunta() {
  const respostas = new Map();
  const base = 'repos/' + REPO;
  const acoes = base + '/actions/runs/';
  const repo = { id: REPO_ID, full_name: REPO };
  const pr = 9998;
  const head = 'd'.repeat(40);
  const tree = 'e'.repeat(40);
  const arquivos = [
    ...correcoes.map(([filename, status, sha]) => ({ filename, status, sha })),
    ...governanca.map(([filename, status, rel]) => ({ filename, status, sha: blob(rel) })),
  ];
  const p = {
    number: pr, state: 'open', merged: false, draft: false, commits: 1, changed_files: arquivos.length,
    base: { ref: 'main', sha: BASE_SHA, repo }, head: { ref: BRANCH, sha: head, repo },
  };
  const commit = { sha: head, parents: [{ sha: BASE_SHA }], tree: { sha: tree } };
  const raiz = {
    sha: tree, truncated: false,
    tree: [
      { path: 'apps', type: 'tree', mode: '040000', sha: 'c951315bac278827cf6915ca324461944b6a187b' },
      { path: 'db', type: 'tree', mode: '040000', sha: '5e9cb2eaab1f87a7e2fd4754cf21ab2f21b5b6b0' },
      { path: 'modules', type: 'tree', mode: '040000', sha: '687b3337fbc0199a35c8e5879326eb94d41b65bc' },
      { path: 'tests', type: 'tree', mode: '040000', sha: '614e53572a5a22faf1be421a399a6b425788b098' },
    ],
  };
  respostas.set(base + '/pulls/' + pr, p);
  respostas.set(base + '/git/commits/' + head, commit);
  respostas.set(base + '/git/trees/' + tree, raiz);

  const run = (id, workflow_id, path, head_branch, head_sha, check_suite_id, conclusion, extra = {}) => ({
    id, workflow_id, path, repository: repo, head_repository: repo, head_branch, head_sha,
    status: 'completed', conclusion, event: 'workflow_dispatch', run_attempt: 1, check_suite_id, ...extra,
  });
  const antigo = run(49797421503, 425654335, '.github/workflows/producao-liberar.yml', 'main', BASE_SHA, 134603150300, 'failure',
    { head_commit: { id: BASE_SHA, tree_id: ARVORE_BASE } });
  const novo = run(49802860350, 425608129, '.github/workflows/ci.yml', VERIFICACAO, ENSAIO, 134617969269, 'success',
    { head_commit: { id: ENSAIO, tree_id: ARVORE }, actor: { id: 29822524 }, triggering_actor: { id: 29822524 } });
  const proprio = run(49290000000, 425608129, '.github/workflows/ci.yml', BRANCH, head, 133230000000, 'success',
    { event: 'pull_request', pull_requests: [{ number: pr, head: { sha: head }, base: { sha: BASE_SHA } }] });
  for (const r of [antigo, novo, proprio]) respostas.set(acoes + r.id, r);

  const job = (r, id, name, steps, conclusion = 'success') => ({
    id, name, head_sha: r.head_sha, head_branch: r.head_branch, run_id: r.id, run_attempt: 1,
    status: 'completed', conclusion, steps, check_run_url: 'https://api.github.com/' + base + '/check-runs/' + id,
  });
  const check = (r, j) => ({
    id: j.id, name: j.name, head_sha: r.head_sha, status: 'completed', conclusion: j.conclusion,
    app: { id: 15368 }, check_suite: { id: r.check_suite_id },
    details_url: 'https://github.com/' + REPO + '/actions/runs/' + r.id + '/job/' + j.id,
  });

  const anteriores = outras.map(([id, nome, resultado]) => job(antigo, id, nome, [], resultado));
  const atuais = [];
  for (const [nome, id, agora, numeros, falha] of grupos) {
    const steps = numeros.map((number) => ({
      number, status: 'completed', conclusion: 'success',
      name: number === falha?.[0] ? falha[1] : 'etapa ' + number,
    }));
    atuais.push(job(novo, agora, nome, steps));
    anteriores.push(job(antigo, id, 'suíte completa no SHA da versão / ' + nome,
      falha ? [{ number: falha[0], name: falha[1], status: 'completed', conclusion: 'failure' }] : [],
      falha ? 'failure' : 'success'));
  }
  for (const [r, jobs] of [[antigo, anteriores], [novo, atuais]]) {
    respostas.set(acoes + r.id + '/jobs?per_page=100', { total_count: jobs.length, jobs });
  }
  const a = {
    name: 'ci-verde-completa-' + ARVORE, expired: false, id: ID_COMPROVANTE, digest: DIGEST_COMPROVANTE,
    workflow_run: { id: novo.id, repository_id: REPO_ID, head_repository_id: REPO_ID, head_sha: ENSAIO, head_branch: VERIFICACAO },
  };
  respostas.set(acoes + novo.id + '/artifacts', { total_count: 1, artifacts: [a] });

  const resumo = { id: 49797103421, check_suite_id: 134602285893, head_sha: BASE_SHA, head_branch: 'main' };
  const originais = [
    ...anteriores.map((j) => check(antigo, j)),
    check(resumo, job(resumo, 153420142386, 'ci-ok', [])),
  ];
  const revisao = atuais
    .filter((j) => !j.name.startsWith('testes') && !j.name.startsWith('e2e'))
    .map((j, i) => check(proprio, { ...j, id: 500 + i }));
  const criados = atuais.map((j) => check(novo, j));
  const rota = (ref) => base + '/commits/' + ref + '/check-runs?per_page=100';
  for (const [ref, check_runs] of [['main', originais], [ENSAIO, criados], [head, revisao]]) {
    respostas.set(rota(ref), { total_count: check_runs.length, check_runs });
  }
  const contexto = { pr, p, arquivos, checksPr: respostas.get(rota(head)) };
  const api = (url) => structuredClone(respostas.get(url));
  const validar = (consulta = api) => consultarChecks(consulta, 'main', contexto);
  return {
    api, contexto, validar, rota, arquivos, p, pr, head, commit, raiz, antigo, novo, proprio,
    anteriores, atuais, originais, revisao, criados, a,
  };
}

test('somente no PR conjunto, com autorização nominal de 40 caracteres, sem tornar verde a consulta geral', () => {
  const f = conjunta();
  const ciMain = f.validar();
  assert.equal(ciMain.verde, true);
  assert.equal(consultarChecks(f.api, 'main').verde, false);
  const pedido = {
    pr: f.pr, sha: f.head,
    consulta: {
      ok: true, estado: 'open', headRefOid: f.head,
      arquivos: f.arquivos.map((x) => x.filename), total: f.arquivos.length, ciMain, ciPr: { verde: true },
    },
  };
  const autor = { pr: f.pr, sha: f.head, id: 'registro-de-teste' };
  const validar = (campos, autorizacoes = [autor]) => decidirMerge({ ...pedido, ...campos, autorizacoes }).ok;
  assert.ok(validar({}));
  assert.ok(!validar({}, []));
  assert.ok(!validar({}, [{ ...autor, sha: f.head.slice(0, 12) }]));
  assert.ok(!validar({ sha: f.head.slice(0, 12) }));
  assert.ok(!validar({ pr: 1795 }, [{ ...autor, pr: 1795 }]));
  assert.ok(!validar({ consulta: { ...pedido.consulta, ciPr: { verde: false } } }));
});

test('não aceita outro PR, árvore parcial, alteração de arquivos ou troca de titular', () => {
  for (const alterar of [
    (f) => { f.p.number++; }, (f) => { f.p.base.sha = f.head; }, (f) => { f.p.head.ref = 'outra'; },
    (f) => { f.p.head.repo.id++; }, (f) => { f.p.base.ref = 'outra'; }, (f) => { f.p.draft = true; },
    (f) => { f.p.commits++; }, (f) => { f.p.changed_files--; },
    (f) => { f.arquivos[0].sha = f.head; }, (f) => { f.arquivos.at(-1).sha = f.head; },
    (f) => { f.arquivos.pop(); }, (f) => { f.arquivos[1].previous_filename = 'renomeado'; },
    (f) => { f.arquivos[0].filename = 'db/outro.sql'; }, (f) => { f.commit.parents[0].sha = f.head; },
    (f) => { f.arquivos.find((a) => a.status === 'added').status = 'modified'; },
    (f) => { f.raiz.tree.find((a) => a.path === 'db').sha = f.head; },
    (f) => { f.p.head.ref = 'alexandre/guardiao-prova-erp-1791-1794'; },
    (f) => { f.raiz.truncated = true; }, (f) => { f.raiz.tree[2].sha = f.head; },
    (f) => { f.proprio.pull_requests[0].base.sha = f.head; }, (f) => { f.proprio.conclusion = 'failure'; },
    (f) => { f.revisao.find((j) => j.name === 'ci-ok').conclusion = 'skipped'; },
    (f) => { f.revisao.find((j) => j.name === 'estático (build)').name = 'outro'; },
  ]) {
    const f = conjunta();
    alterar(f);
    assert.equal(f.validar().verde, false, String(alterar));
  }
});

test('sem qualquer um dos nove resultados originais, nova falha, ou execução incompleta (incl. e2e), bloqueia', () => {
  for (const alterar of [
    (f) => { f.antigo.id++; }, (f) => { f.antigo.run_attempt++; }, (f) => { f.novo.run_attempt++; },
    (f) => { f.antigo.head_commit.id = f.head; }, (f) => { f.antigo.head_commit.tree_id = f.head; },
    (f) => { f.novo.triggering_actor.id++; }, (f) => { f.novo.actor.id++; },
    (f) => { f.novo.event = 'push'; }, (f) => { f.novo.head_branch = 'main'; },
    (f) => { f.novo.head_commit.tree_id = f.head; }, (f) => { f.a.expired = true; },
    (f) => { f.a.digest += '0'; }, (f) => { f.a.id++; }, (f) => { f.a.workflow_run.head_sha = f.head; },
    (f) => { f.criados[0].conclusion = 'cancelled'; }, (f) => { f.atuais[1].steps = []; },
    (f) => { f.atuais[0].conclusion = 'failure'; }, (f) => { f.atuais[0].name = 'impostor'; },
    (f) => { f.atuais.find((j) => j.name === 'e2e (regras-fiscais)').steps.find((s) => s.number === 6).conclusion = 'skipped'; },
    (f) => { f.anteriores[1].conclusion = 'failure'; }, (f) => { f.anteriores.pop(); },
    (f) => { f.atuais.pop(); }, (f) => { f.originais.find((j) => j.id === 153420142386).conclusion = 'skipped'; },
  ]) {
    const f = conjunta();
    alterar(f);
    assert.equal(f.validar().verde, false, String(alterar));
  }
  for (const [, id, , , falha] of grupos) {
    if (!falha) continue;
    const f = conjunta();
    f.originais.find((j) => j.id === id).conclusion = 'success';
    assert.equal(f.validar().verde, false);
  }
});

test('cada falha requer a mesma etapa verde no ensaio, inclusive os fluxos de navegador', () => {
  const afetados = grupos.filter((g) => g[4]);
  assert.equal(afetados.length, 9);
  for (const [nome, id, agora, , [numero]] of afetados) {
    const f = conjunta();
    f.atuais.find((j) => j.id === agora).steps.find((e) => e.number === numero).name = 'outra etapa';
    assert.equal(f.validar().verde, false, nome);
    const g = conjunta();
    g.anteriores.find((j) => j.id === id).steps[0].name = 'outra falha';
    assert.equal(g.validar().verde, false, nome);
  }
});

test('recusa novo check em qualquer lado, nova revisão durante a prova ou rede indisponível', () => {
  for (const ref of ['main', 'head', 'ensaio']) {
    const f = conjunta();
    const chave = f.rota(ref === 'main' ? ref : ref === 'head' ? f.head : f.novo.head_sha);
    let n = 0;
    assert.equal(f.validar((url) => {
      const resposta = f.api(url);
      if (url === chave && ++n === (ref === 'head' ? 1 : 2)) {
        resposta.check_runs.push({ ...resposta.check_runs[0], id: 9999 });
        resposta.total_count++;
      }
      return resposta;
    }).verde, false);
  }
  const f = conjunta();
  assert.equal(f.validar((url) => {
    const r = f.api(url);
    if (url.endsWith('/pulls/' + f.pr)) r.head.sha = 'c'.repeat(40);
    return r;
  }).verde, false);
  assert.throws(() => f.validar(() => { throw Error('indisponível'); }), /indisponível/);
});

test('no Bash, recuperação requer o corpo exato do squash de governança, uma única vez', () => {
  const f = conjunta(), ciMain = f.validar();
  const id = 'R-20261214-080000-gerente-projetos';
  const conferir = (corpo) => conferirMerge({
    comando: 'gh pr merge ' + f.pr + ' -R ' + REPO + ' --squash --match-head-commit ' + f.head + ' ' + corpo,
    agente: 'gerente-projetos', origem: 'variável MACUXI_AGENTE',
    consultarPr: () => ({
      ok: true, estado: 'open', headRefOid: f.head, arquivos: f.arquivos.map((x) => x.filename),
      total: f.arquivos.length, ciMain, ciPr: { verde: true },
    }),
    lerRecados: () => [{
      nome: id + '.md',
      texto: '---\nid: ' + id + '\nde: gerente-projetos\n---\nautorizo o merge do PR #' + f.pr + ' no commit ' + f.head,
    }],
  });
  const corpo = '--body "Agente: alexandre"';
  assert.equal(conferir(corpo).ok, true);
  for (const errado of ['', '-b "Agente: testes"', corpo + ' ' + corpo, '--subject "Agente: alexandre"']) {
    assert.match(conferir(errado).mensagem, /corpo|único --body/);
  }
});
