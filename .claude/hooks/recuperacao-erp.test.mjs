import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { conferirMerge, consultarChecks, decidirMerge, REPO_OFICIAL } from './guarda-merge-lib.mjs';

const REPO = REPO_OFICIAL;
const REPO_ID = 1466065813;
const BASE_SHA = '9097341767c119bac791657ed6ae3b5f205109dc';
const ARVORE_BASE = '910e7ef418e574aa3a0af2748384522ae8fd2eec';
const ENSAIO = '9943b9f2c094860d49c44a17710577c57ed50dd8';
const ARVORE = '0c3675d69c11142b74cdfb20b628ef29df9b1bdd';
const VERIFICACAO = 'verificacao/erp-1791-1794-90973417';
const BRANCH = 'alexandre/guardiao-prova-erp-1791-1794';
const ID_COMPROVANTE = 16751073958;
const DIGEST_COMPROVANTE = 'sha256:1a7fbad2ee6df00be9db984b2ac2a056ce80e837f2ed382c2384e4acb6e78064';
const ID_CI_OK_NOVO = 151645548119;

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
  ['governança (coord, guardiões, cache do turbo, donos)', 151506073257, 151637960196, [2, 3, 4, 6, 7, 8, 9], null],
  ['escopo (economia e pacotes afetados)', 151506073329, 151637960816, [2, 3, 4, 5, 9, 10, 11], null],
  ['estático (verificar)', 151506260084, 151638100779, [2, 3, 4, 5, 7], null],
  ['estático (typecheck)', 151506259880, 151638100816, [2, 3, 6, 7], null],
  ['estático (build)', 151506259890, 151638100751, [2, 3, 8, 9], null],
  ['testes dos pacotes (1/6)', 151506260138, 151638100685, [2, 3, 4, 5], null],
  ['testes dos pacotes (2/6)', 151506260077, 151638100788, [2, 3, 4, 5, 6, 7], [6, 'testes']],
  ['testes dos pacotes (3/6)', 151506259979, 151638100822, [2, 3, 4, 5, 6, 7], [6, 'testes']],
  ['testes dos pacotes (4/6)', 151506259967, 151638100841, [2, 3, 4, 5, 6, 7], [6, 'testes']],
  ['testes dos pacotes (5/6)', 151506260106, 151638100849, [2, 3, 4, 5, 6, 7], null],
  ['testes dos pacotes (6/6)', 151506259957, 151638100714, [2, 3, 4, 5, 6, 7], null],
  ['testes de integração (tests/, 1/3)', 151506260017, 151638100555, [2, 3, 4, 5], [5, 'testes de tests/']],
  ['testes de integração (tests/, 2/3)', 151506259906, 151638100587, [2, 3, 4, 5], [5, 'testes de tests/']],
  ['testes de integração (tests/, 3/3)', 151506259892, 151638100665, [2, 3, 4, 5], null],
  ['e2e (login-sem-empresa)', 151506260107, 151638101105, [2, 3, 4, 5, 6], null],
  ['e2e (login-config)', 151506260205, 151638100950, [2, 3, 4, 5, 6], null],
  ['e2e (bko-cadastro)', 151506260178, 151638100976, [2, 3, 4, 5, 6], null],
  ['e2e (portal-integracao)', 151506260072, 151638101247, [2, 3, 4, 5, 6], null],
  ['e2e (ficha-receita)', 151506260174, 151638100920, [2, 3, 4, 5, 6], null],
  ['e2e (render-telas)', 151506260242, 151638101094, [2, 3, 4, 5, 6], null],
  ['e2e (regras-fiscais)', 151506260280, 151638101024, [2, 3, 4, 5, 6], null],
  ['ci-ok', 151515311263, ID_CI_OK_NOVO, [2, 3, 4], [2, 'todos os jobs como o escopo pediu']],
];

const outras = [
  [151505839596, 'versão nova, commit no main, CI verde e impacto mail', 'success'],
  [151506072470, 'pacote offline .tar.zst no S3 staging (em paralelo à suíte)', 'success'],
  [151515367856, 'abre a issue "Aprovar deploy" somente após suite E pacote_staging verdes', 'skipped'],
];

const governanca = [
  ['.claude/settings.json', 'modified', '../settings.json'],
  ['.claude/hooks/fixtures/gh-merge.mjs', 'added', './fixtures/gh-merge.mjs'],
  ['.claude/hooks/guarda-bash.mjs', 'modified', './guarda-bash.mjs'],
  ['.claude/hooks/guarda-gh.test.mjs', 'modified', './guarda-gh.test.mjs'],
  ['.claude/hooks/guarda-merge-lib.mjs', 'modified', './guarda-merge-lib.mjs'],
  ['.claude/hooks/guarda-merge-mcp.test.mjs', 'modified', './guarda-merge-mcp.test.mjs'],
  ['.claude/hooks/guarda-merge.test.mjs', 'modified', './guarda-merge.test.mjs'],
  ['.claude/hooks/recuperacao-erp.mjs', 'added', './recuperacao-erp.mjs'],
  ['.claude/hooks/recuperacao-erp.test.mjs', 'added', './recuperacao-erp.test.mjs'],
];

const correcoes = [
  ['apps/api/src/esqueci-senha.test.ts', 'e86d34916016eda461e2967e4c3269232ea11e5b'],
  ['apps/web/src/app/celular-css.test.ts', 'a02181a4b946ded8ac00c611e60412797a524c6e'],
  ['db/sql/reaplicar-grants-pos-restore.sql', '2f15f4c6fd0acf61462bfc0c5df799552f5c4a7a'],
  ['tests/integracao/auth/conta-bloqueada.db.test.ts', 'bf847ddc94b56ce16d9cb2d0403993cd46172fe4'],
  ['tests/integracao/auth/troca-senha.db.test.ts', '2b9e7ab1c74af0d9b7497759fe74ae123ac02ba5'],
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
  const pr = 1795;
  const head = 'd'.repeat(40);
  const tree = 'e'.repeat(40);
  const arquivos = [
    ...correcoes.map(([filename, sha]) => ({ filename, status: 'modified', sha })),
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
      { path: 'apps', type: 'tree', mode: '040000', sha: 'ebd9dbbb4466b0299dbe7b70ac27a00d5d444063' },
      { path: 'db', type: 'tree', mode: '040000', sha: 'c82e604384273356ee1ad7925d8ae01cf8bc30ae' },
      { path: 'tests', type: 'tree', mode: '040000', sha: 'dca078dc972245060400840d5c19b97c5acb5ef6' },
    ],
  };
  respostas.set(base + '/pulls/' + pr, p);
  respostas.set(base + '/git/commits/' + head, commit);
  respostas.set(base + '/git/trees/' + tree, raiz);

  const run = (id, workflow_id, path, head_branch, head_sha, check_suite_id, conclusion, extra = {}) => ({
    id, workflow_id, path, repository: repo, head_repository: repo, head_branch, head_sha,
    status: 'completed', conclusion, event: 'workflow_dispatch', run_attempt: 1, check_suite_id, ...extra,
  });
  const antigo = run(49246553398, 425654335, '.github/workflows/producao-liberar.yml', 'main', BASE_SHA, 133126167580, 'failure',
    { head_commit: { id: BASE_SHA, tree_id: ARVORE_BASE } });
  const novo = run(49285204216, 425608129, '.github/workflows/ci.yml', VERIFICACAO, ENSAIO, 133229541836, 'success',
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

  const resumo = { id: 49194238090, check_suite_id: 132988997773, head_sha: BASE_SHA, head_branch: 'main' };
  const originais = [
    ...anteriores.map((j) => check(antigo, j)),
    check(resumo, job(resumo, 151336604769, 'ci-ok', [])),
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
  assert.ok(!validar({ pr: 1791 }, [{ ...autor, pr: 1791 }]));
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

test('sem qualquer um dos seis grupos originais, nova falha, ou execução incompleta (incl. e2e), bloqueia', () => {
  for (const alterar of [
    (f) => { f.antigo.id++; }, (f) => { f.antigo.run_attempt++; }, (f) => { f.novo.run_attempt++; },
    (f) => { f.novo.event = 'push'; }, (f) => { f.novo.head_branch = 'main'; },
    (f) => { f.novo.head_commit.tree_id = f.head; }, (f) => { f.a.expired = true; },
    (f) => { f.a.digest += '0'; }, (f) => { f.a.id++; }, (f) => { f.a.workflow_run.head_sha = f.head; },
    (f) => { f.criados[0].conclusion = 'cancelled'; }, (f) => { f.atuais[1].steps = []; },
    (f) => { f.atuais[0].conclusion = 'failure'; }, (f) => { f.atuais[0].name = 'impostor'; },
    (f) => { f.atuais.find((j) => j.name === 'e2e (regras-fiscais)').steps.find((s) => s.number === 6).conclusion = 'skipped'; },
    (f) => { f.anteriores[1].conclusion = 'failure'; }, (f) => { f.anteriores.pop(); },
    (f) => { f.atuais.pop(); }, (f) => { f.originais.find((j) => j.id === 151336604769).conclusion = 'skipped'; },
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
