import { REPO_OFICIAL } from '../guarda-merge-lib.mjs';

export const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

/** gh simulado (API REST): responde `gh api <caminho>` por um mapa JSON; ou falha/lixo/lentidão conforme GH_SIMULADO_MODO. */
export const GH_FALSO = `import { readFileSync, appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.GH_SIMULADO_LOG) appendFileSync(process.env.GH_SIMULADO_LOG, args.join(' ') + '\\n');
const modo = process.env.GH_SIMULADO_MODO || 'ok';
if (modo === 'fora') { process.stderr.write('error connecting to api.github.com\\n'); process.exit(1); }
if (modo === 'lixo') { process.stdout.write('<html>erro</html>'); process.exit(0); }
if (modo === 'lento') { setTimeout(() => {}, 60000); }
else {
  if (args.length !== 2 || args[0] !== 'api') { process.stderr.write('argumentos inesperados: ' + args.join(' ') + '\\n'); process.exit(1); }
  const respostas = JSON.parse(readFileSync(process.env.GH_SIMULADO_API, 'utf8'));
  if (!(args[1] in respostas)) { process.stderr.write('HTTP 404: Not Found (' + args[1] + ')\\n'); process.exit(1); }
  process.stdout.write(JSON.stringify(respostas[args[1]]));
}
`;
export const R = `repos/${REPO_OFICIAL}`;
export const runs = (...lista) => ({ total_count: lista.length, check_runs: lista.map(([name, conclusion, status = 'completed']) => ({ name, status, conclusion })) });
const VERDES = runs(['lint', 'success'], ['testes', 'success'], ['ci-ok', 'success'], ['build', 'skipped']);

/** Respostas da API para um PR: {pr, head, arquivos: [nome | {filename, previous_filename}], ...}. Pagina de 100 em 100. */
export function respostasDoPr({ pr = 40, head = HEAD, arquivos = ['modules/core/domain/x.ts'], estado = 'open', mesclado = false, ciPr = VERDES, ciMain = VERDES, total } = {}) {
  const lista = arquivos.map((a) => (typeof a === 'string' ? { filename: a, status: 'modified' } : a));
  const r = { [`${R}/pulls/${pr}`]: { number: pr, state: estado, merged: mesclado, head: { sha: head }, base: { ref: 'main' }, changed_files: total ?? lista.length } };
  for (let p = 1; p === 1 || (p - 1) * 100 < lista.length; p++) r[`${R}/pulls/${pr}/files?per_page=100&page=${p}`] = lista.slice((p - 1) * 100, p * 100);
  if (lista.length && lista.length % 100 === 0) r[`${R}/pulls/${pr}/files?per_page=100&page=${lista.length / 100 + 1}`] = [];
  const identificar = (ci, sha) => ({ ...ci, check_runs: ci.check_runs.map((c, i) => ({ id: i + 1, head_sha: sha, ...c })) });
  r[`${R}/commits/${head}/check-runs?per_page=100`] = identificar(ciPr, head);
  r[`${R}/commits/main/check-runs?per_page=100`] = identificar(ciMain, 'b'.repeat(40));
  return r;
}
