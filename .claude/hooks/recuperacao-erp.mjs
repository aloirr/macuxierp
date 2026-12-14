// Prova nominal de 14/12/2026. Nunca concede verde ao main de forma geral.
// Somente a integração indivisível das cinco correções de #1791, #1792, #1793 e #1794
// e deste Guardião pode usar a prova. Sem troca de SHA, de lote ou de disparo por similaridade.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const REPO = 'aloirr/macuxierp';
const REPO_ID = 1466065813;
const API = 'repos/' + REPO;
const SHA40 = /^[0-9a-f]{40}$/;
const BASE = '9097341767c119bac791657ed6ae3b5f205109dc';
const ARVORE_BASE = '910e7ef418e574aa3a0af2748384522ae8fd2eec';
const BRANCH = 'alexandre/guardiao-prova-erp-1791-1794';
const ENSAIO = '9943b9f2c094860d49c44a17710577c57ed50dd8';
const ARVORE = '0c3675d69c11142b74cdfb20b628ef29df9b1bdd';
const VERIFICACAO = 'verificacao/erp-1791-1794-90973417';
const RUN_CI = 49285204216;
const SUITE_CI = 133229541836;
const ID_COMPROVANTE = 16751073958;
const DIGEST_COMPROVANTE = 'sha256:1a7fbad2ee6df00be9db984b2ac2a056ce80e837f2ed382c2384e4acb6e78064';
const RUN_SUITE = 49246553398;
const SUITE_LIBERAR = 133126167580;
const JOB_PULADO_LIBERAR = 151515367856;
const ESC = 'escopo (economia e pacotes afetados)';
const GOV = 'governança (coord, guardiões, cache do turbo, donos)';
const CI = '.github/workflows/ci.yml';
const INTEGRACAO = 'testes de tests/';
const TESTES_PACOTES = 'testes';
const PREFIXO = 'suíte completa no SHA da versão / ';

const FALHAS = new Map([
  [151506260017, ['testes de integração (tests/, 1/3)', INTEGRACAO]],
  [151506259906, ['testes de integração (tests/, 2/3)', INTEGRACAO]],
  [151506260077, ['testes dos pacotes (2/6)', TESTES_PACOTES]],
  [151506259979, ['testes dos pacotes (3/6)', TESTES_PACOTES]],
  [151506259967, ['testes dos pacotes (4/6)', TESTES_PACOTES]],
  [151515311263, ['ci-ok', 'todos os jobs como o escopo pediu']],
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

const CORRECOES_SHA256 = '031a18ad71a30877134a2854c4aeef856cadb42d0d1f6b35010133981b99b485';

// git ls-tree do ensaio. A igualdade dos subdiretórios inclui modos, nomes e conteúdo.
const DIRETORIOS = {
  apps: 'ebd9dbbb4466b0299dbe7b70ac27a00d5d444063',
  db: 'c82e604384273356ee1ad7925d8ae01cf8bc30ae',
  tests: 'dca078dc972245060400840d5c19b97c5acb5ef6',
};

function proprio(repo) {
  return repo?.id === REPO_ID && repo.full_name === REPO;
}

function candidato(p) {
  return Number.isSafeInteger(p?.number) && p.number > 0 && p.state === 'open' && p.merged === false &&
    p.draft === false && p.commits === 1 && p.changed_files === 5 + GOVERNANCA.length &&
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
  const corrigidos = arquivos.filter((f) => f.status === 'modified' && /^(apps|db|tests)\//.test(f.filename));
  if (corrigidos.length !== 5) return false;
  const ids = corrigidos.map((f) => [f.filename, f.sha]).sort();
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

// A versão anterior falhou exclusivamente na suíte (#49246553398), com o pacote staging verde.
// Somente os seis resultados nominais da suíte são passíveis de reposição.
function suiteOriginal(api, checks) {
  const url = API + '/actions/runs/' + RUN_SUITE;
  const r = api(url);
  if (!origem(r, RUN_SUITE, 425654335, '.github/workflows/producao-liberar.yml', 'main', BASE,
        'workflow_dispatch', 'failure') || r.check_suite_id !== SUITE_LIBERAR ||
      r.head_commit?.tree_id !== ARVORE_BASE) return false;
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
// Os logs de escopo de 151637960816 registram COMPLETO=true e TURBO_FORCE=true.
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
  const demais = main.filter((c) => !FALHAS.has(c.id));
  if (checks.size !== main.length || main.length - demais.length !== FALHAS.size ||
      !avaliarChecks({ total_count: demais.length, check_runs: demais }).verde ||
      !checkOficial(checks.get(151336604769), 151336604769, 'ci-ok', 49194238090, 132988997773, BASE, 'success') ||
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
