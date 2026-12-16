// Prova nominal de 16/12/2026, exclusivamente para #49797421503.
// Substitui a prova já consumida no PR #1795. Não altera o histórico nem a consulta geral.
// A aprovação do PR exige o SHA integral. As 13 correções são indivisíveis.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const REPO = 'aloirr/macuxierp';
const REPO_ID = 1466065813;
const API = 'repos/' + REPO;
const SHA40 = /^[0-9a-f]{40}$/;
const BASE = 'ef9ff1f2a9c298d7582c628fb6efb60af3bb51b3';
const ARVORE_BASE = '7244e77c60b4053e0e8dc56da9417f9e23b40c12';
const BRANCH = 'alexandre/prova-erp-49797421503';
const ENSAIO = '0acd64b6278ca0de8c266769b4992d6eb8e2ed35';
const ARVORE = 'dc3e75b6906cf582691a9f31e91031e36443c79c';
const VERIFICACAO = 'verificacao/erp-49797421503-ef9ff1f2';
const RUN_CI = 49802860350;
const SUITE_CI = 134617969269;
const ID_COMPROVANTE = 17004299844;
const DIGEST_COMPROVANTE = 'sha256:59825157d460b6a89d91df7f333fa1b99ea8d5b46bbb4b01e461f69eaf3daeb3';
const RUN_SUITE = 49797421503;
const SUITE_LIBERAR = 134603150300;
const JOB_PULADO_LIBERAR = 153431811866;
const ESC = 'escopo (economia e pacotes afetados)';
const GOV = 'governança (coord, guardiões, cache do turbo, donos)';
const CI = '.github/workflows/ci.yml';
const INTEGRACAO = 'testes de tests/';
const TESTES_PACOTES = 'testes';
const PREFIXO = 'suíte completa no SHA da versão / ';

const FALHAS = new Map([
  [153420725819, ['testes de integração (tests/, 2/3)', INTEGRACAO]],
  [153420725895, ['testes de integração (tests/, 3/3)', INTEGRACAO]],
  [153420726071, ['testes dos pacotes (2/6)', TESTES_PACOTES]],
  [153420726087, ['testes dos pacotes (4/6)', TESTES_PACOTES]],
  [153420726105, ['e2e (login-config)', 'e2e']],
  [153420726146, ['e2e (portal-integracao)', 'e2e']],
  [153420726149, ['testes dos pacotes (5/6)', TESTES_PACOTES]],
  [153420726182, ['e2e (login-sem-empresa)', 'e2e']],
  [153431705719, ['ci-ok', 'todos os jobs como o escopo pediu']],
]);

const E2E = [
  'login-sem-empresa', 'login-config', 'bko-cadastro', 'portal-integracao',
  'ficha-receita', 'render-telas', 'regras-fiscais',
];

const EXIGIDOS = new Map([
  [ESC, [5]],
  [GOV, [6, 7, 8, 9]],
  ['estático (verificar)', [4, 5]],
  ['estático (typecheck)', [6]],
  ['estático (build)', [9]],
  ['ci-ok', [2, 3, 4]],
  ['testes dos pacotes (1/6)', [4, 5]],
  ...Array.from({ length: 5 }, (_, i) => ['testes dos pacotes (' + (i + 2) + '/6)', [4, 6]]),
  ...Array.from({ length: 3 }, (_, i) => ['testes de integração (tests/, ' + (i + 1) + '/3)', [5]]),
  ...E2E.map((script) => ['e2e (' + script + ')', [5, 6]]),
]);

const GOVERNANCA = [
  ['.claude/hooks/guarda-merge-lib.mjs', 'modified', './guarda-merge-lib.mjs'],
  ['.claude/hooks/recuperacao-erp.mjs', 'modified', './recuperacao-erp.mjs'],
  ['.claude/hooks/recuperacao-erp.test.mjs', 'modified', './recuperacao-erp.test.mjs'],
];

const CORRECOES_SHA256 = '55c16362550502be9dfbc6fe2e535356e5df9d0091831d25d0a01fb08ccec353';

// git ls-tree do ensaio. A igualdade dos subdiretórios inclui modos, nomes e conteúdo.
const DIRETORIOS = {
  apps: 'c951315bac278827cf6915ca324461944b6a187b',
  db: '5e9cb2eaab1f87a7e2fd4754cf21ab2f21b5b6b0',
  modules: '687b3337fbc0199a35c8e5879326eb94d41b65bc',
  tests: '614e53572a5a22faf1be421a399a6b425788b098',
};

function proprio(repo) {
  return repo?.id === REPO_ID && repo.full_name === REPO;
}

function candidato(p) {
  return Number.isSafeInteger(p?.number) && p.number > 0 && p.state === 'open' && p.merged === false &&
    p.draft === false && p.commits === 1 && p.changed_files === 13 + GOVERNANCA.length &&
    proprio(p.base?.repo) && proprio(p.head?.repo) && p.base.ref === 'main' && p.base.sha === BASE &&
    p.head.ref === BRANCH && SHA40.test(p.head.sha) && p.head.sha !== BASE;
}

function arquivosConferem(api, p, arquivos) {
  if (arquivos.length !== p.changed_files || new Set(arquivos.map((f) => f.filename)).size !== arquivos.length ||
      arquivos.some((f) => f.previous_filename || !SHA40.test(f.sha))) return false;
  for (const [caminho, status, relativo] of GOVERNANCA) {
    const item = arquivos.find((f) => f.filename === caminho);
    if (item?.status !== status) return false;
    // O Guardião que decide tem de ser exatamente o que foi submetido à aprovação.
    const b = readFileSync(new URL(relativo, import.meta.url));
    const blob = createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');
    if (item.sha !== blob) return false;
  }
  // O hash inclui o estado de cada arquivo. A única inclusão é a migração 0159.
  const corrigidos = arquivos.filter((f) => /^(apps|db|modules|tests)\//.test(f.filename));
  if (corrigidos.length !== 13) return false;
  const ids = corrigidos.map((f) => [f.filename, f.status, f.sha]).sort();
  if (createHash('sha256').update(JSON.stringify(ids)).digest('hex') !== CORRECOES_SHA256) return false;
  const commit = api(API + '/git/commits/' + p.head.sha);
  if (commit?.sha !== p.head.sha || commit.parents?.length !== 1 || commit.parents[0].sha !== BASE ||
      !SHA40.test(commit.tree?.sha)) return false;
  const raiz = api(API + '/git/trees/' + commit.tree.sha);
  return raiz?.sha === commit.tree.sha && raiz.truncated === false && Array.isArray(raiz.tree) &&
    Object.entries(DIRETORIOS).every(([nome, hash]) => {
      const itens = raiz.tree.filter((i) => i.path === nome);
      return itens.length === 1 && itens[0].type === 'tree' && itens[0].mode === '040000' && itens[0].sha === hash;
    });
}

function checkOficial(c, id, nome, run, suite, sha, conclusao) {
  return c?.id === id && c.name === nome && c.check_suite?.id === suite && c.app?.id === 15368 &&
    c.status === 'completed' && c.head_sha === sha && c.conclusion === conclusao &&
    c.details_url === 'https://github.com/' + REPO + '/actions/runs/' + run + '/job/' + id;
}

function origem(run, id, workflow, caminho, ref, sha, evento, conclusao) {
  return run?.id === id && run.workflow_id === workflow && run.path === caminho &&
    proprio(run.repository) && proprio(run.head_repository) && run.head_branch === ref &&
    run.head_sha === sha && run.status === 'completed' && run.conclusion === conclusao &&
    run.event === evento && run.run_attempt === 1 && Number.isSafeInteger(run.check_suite_id);
}

function ciDoPr(api, p, checks) {
  const jobs = checks.filter((c) => c.name === 'ci-ok' && c.app?.id === 15368);
  const id = Number(jobs[0]?.details_url?.match(/\/actions\/runs\/(\d+)\/job\/\d+$/)?.[1]);
  if (jobs.length !== 1 || !Number.isSafeInteger(id)) return false;
  const run = api(API + '/actions/runs/' + id);
  if (!origem(run, id, 425608129, CI, BRANCH, p.head.sha, 'pull_request', 'success') ||
      !run.pull_requests?.some((r) => r.number === p.number && r.head?.sha === p.head.sha && r.base?.sha === BASE)) return false;
  return ['ci-ok', ESC, GOV, 'estático (verificar)', 'estático (typecheck)', 'estático (build)'].every((nome) =>
    checks.some((c) => checkOficial(c, c.id, nome, id, run.check_suite_id, p.head.sha, 'success')));
}

function jobConfere(j, run, nome, resultado) {
  return j?.name === nome && j.run_id === run.id && j.run_attempt === 1 && j.head_sha === run.head_sha &&
    j.head_branch === run.head_branch && j.status === 'completed' && j.conclusion === resultado &&
    j.check_run_url === 'https://api.github.com/' + API + '/check-runs/' + j.id &&
    Array.isArray(j.steps) && j.steps.every((s) => s.status === 'completed');
}

function jobsDoRun(api, url, esperado) {
  const lista = api(url + '/jobs?per_page=100');
  if (lista?.total_count !== esperado || !Array.isArray(lista.jobs) || lista.jobs.length !== esperado ||
      new Set(lista.jobs.map((j) => j.id)).size !== esperado) return null;
  return lista.jobs;
}

// A versão anterior falhou exclusivamente na suíte (#49797421503), com o pacote staging verde.
// Exige comprovação dos oito grupos que falharam e da conferência final ci-ok.
function suiteOriginal(api, checks) {
  const url = API + '/actions/runs/' + RUN_SUITE;
  const r = api(url);
  if (!origem(r, RUN_SUITE, 425654335, '.github/workflows/producao-liberar.yml', 'main', BASE,
        'workflow_dispatch', 'failure') || r.check_suite_id !== SUITE_LIBERAR ||
      r.head_commit?.id !== BASE || r.head_commit.tree_id !== ARVORE_BASE) return false;
  const jobs = jobsDoRun(api, url, 25);
  if (!jobs) return false;
  for (const [id, [nome, etapa]] of FALHAS) {
    const job = jobs.find((j) => j.id === id);
    if (!checkOficial(checks.get(id), id, PREFIXO + nome, RUN_SUITE, r.check_suite_id, BASE, 'failure') ||
        !jobConfere(job, r, PREFIXO + nome, 'failure') ||
        job.steps.filter((s) => s.conclusion === 'failure').length !== 1 ||
        !job.steps.some((s) => s.name === etapa && s.conclusion === 'failure')) return false;
  }
  return jobs.every((j) => FALHAS.has(j.id) ||
    (jobConfere(j, r, j.name, j.id === JOB_PULADO_LIBERAR ? 'skipped' : 'success') &&
      checkOficial(checks.get(j.id), j.id, j.name, RUN_SUITE, r.check_suite_id, BASE, j.conclusion)));
}

// A API do GitHub não expõe os inputs da execução. Pinagem da execução única,
// do seu commit, de todos os 22 jobs (incl. 7 e2e) e do comprovante da matriz completa.
// Os logs de escopo de 153439270958 registram COMPLETO=true e TURBO_FORCE=true.
function suiteConjunta(api, checks) {
  const url = API + '/actions/runs/' + RUN_CI;
  const r = api(url);
  if (!origem(r, RUN_CI, 425608129, CI, VERIFICACAO, ENSAIO, 'workflow_dispatch', 'success') ||
      r.check_suite_id !== SUITE_CI || r.head_commit?.id !== ENSAIO || r.head_commit.tree_id !== ARVORE ||
      r.actor?.id !== 29822524 || r.triggering_actor?.id !== 29822524) return false;
  const jobs = jobsDoRun(api, url, EXIGIDOS.size);
  if (!jobs) return false;
  for (const [nome, numeros] of EXIGIDOS) {
    const j = jobs.find((t) => t.name === nome);
    if (!jobConfere(j, r, nome, 'success') ||
        !checkOficial(checks.get(j.id), j.id, nome, RUN_CI, r.check_suite_id, ENSAIO, 'success') ||
        !numeros.every((n) => j.steps.some((s) => s.number === n && s.conclusion === 'success')) ||
        j.steps.some((s) => !['success', 'skipped'].includes(s.conclusion)) ||
        new Set(j.steps.map((s) => s.number)).size !== j.steps.length) return false;
    const anterior = [...FALHAS.values()].find(([grupo]) => grupo === nome);
    if (anterior && !j.steps.some((s) => s.name === anterior[1] && s.conclusion === 'success')) return false;
  }
  const arquivos = api(url + '/artifacts');
  const a = arquivos?.artifacts?.[0];
  return arquivos?.total_count === 1 && arquivos.artifacts?.length === 1 && a?.expired === false &&
    a.name === 'ci-verde-completa-' + ARVORE && a.id === ID_COMPROVANTE && a.digest === DIGEST_COMPROVANTE &&
    a.workflow_run?.id === RUN_CI && a.workflow_run.head_sha === ENSAIO && a.workflow_run.head_branch === VERIFICACAO &&
    a.workflow_run.repository_id === REPO_ID && a.workflow_run.head_repository_id === REPO_ID;
}

function retrato(lista) {
  return JSON.stringify(lista.map((c) => [c.id, c.name, c.app?.id, c.head_sha, c.status, c.conclusion,
    c.started_at, c.completed_at, c.check_suite?.id, c.details_url]));
}

// O resultado não se aplica a outro PR nem ao próximo SHA do main. Qualquer
// erro de leitura propaga para o bloqueio normal de consultarPrRest.
export function recuperacaoComprovada(api, contexto, main, { listarChecks, avaliarChecks }) {
  const { pr, p, arquivos, checksPr } = contexto;
  if (!candidato(p) || pr !== p.number || main[0]?.head_sha !== BASE) return false;
  const checks = new Map(main.map((c) => [c.id, c]));
  if (main.some((c) => c.head_sha !== BASE)) return false;
  const demais = main.filter((c) => !FALHAS.has(c.id));
  if (checks.size !== main.length || main.length - demais.length !== FALHAS.size ||
      !avaliarChecks({ total_count: demais.length, check_runs: demais }).verde ||
      !checkOficial(checks.get(153420142386), 153420142386, 'ci-ok', 49797103421, 134602285893, BASE, 'success') ||
      !avaliarChecks(checksPr).verde || !arquivosConferem(api, p, arquivos) || !ciDoPr(api, p, checksPr.check_runs)) return false;
  const ensaio = listarChecks(api, ENSAIO);
  if (!avaliarChecks(ensaio).verde || !suiteOriginal(api, checks) ||
      !suiteConjunta(api, new Map(ensaio.check_runs.map((c) => [c.id, c])))) return false;
  // Falha fechada se base, candidato ou evidências mudaram durante as consultas.
  const depois = api(API + '/pulls/' + pr);
  return candidato(depois) && depois.number === pr && depois.head.sha === p.head.sha &&
    retrato(ensaio.check_runs) === retrato(listarChecks(api, ENSAIO).check_runs) &&
    retrato(checksPr.check_runs) === retrato(listarChecks(api, p.head.sha).check_runs) &&
    retrato(main) === retrato(listarChecks(api, 'main').check_runs);
}
