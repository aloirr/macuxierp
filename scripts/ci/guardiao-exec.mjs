#!/usr/bin/env node
/**
 * Executor oficial do Guardião em Node puro para sessões da nuvem (Codex Web, ChatGPT Agent, runners).
 * Sem dependência externa: apenas node:child_process, node:crypto, node:fs, node:path e node:url.
 *
 * Elimina a necessidade de subir um segundo `codex` CLI aninhado ou abrir Desktop compartilhado para login OAuth:
 * roda `.claude/hooks/guarda-bash.mjs` (`PreToolUse` -> comando Bash -> `PostToolUse` / `PostToolUseFailure`)
 * diretamente no Bash nativo do container (que já possui `gh` autenticado via `GH_TOKEN` e AWS via OIDC).
 *
 * Uso:
 *   node scripts/ci/guardiao-exec.mjs -- gh pr merge <N> -R aloirr/<repo> --squash --match-head-commit <sha40> --body "Agente: <dono>"
 *   node scripts/ci/guardiao-exec.mjs "<comando bash>"
 *   node scripts/ci/guardiao-exec.mjs --so-conferir -- <comando...>
 *
 * Saída:
 *   0 = PreToolUse liberado (e comando + PostToolUse concluídos sem violação);
 *   2 = bloqueado pelo Guardião (nenhum comando é executado quando bloqueado no PreToolUse), ou erro de uso/hook ausente;
 *   N = código de saída real do comando quando o Guardião não acusa violação.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ_PADRAO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Escapa argumento individual para shell POSIX quando invocado com `-- cmd arg1 arg2`. */
export function citarShellPosix(arg) {
  const s = String(arg ?? '');
  if (/^[A-Za-z0-9_./:@=-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Interpreta os argumentos da linha de comando (função pura). */
export function interpretarArgumentos(argv = []) {
  let soConferir = false;
  let sessaoId = '';
  let i = 0;
  while (i < argv.length) {
    const a = argv[i];
    if (a === '--') {
      i += 1;
      break;
    }
    if (a === '--so-conferir') {
      soConferir = true;
      i += 1;
      continue;
    }
    if (a === '--sessao') {
      const v = argv[i + 1];
      if (!v) return { ok: false, erro: 'faltou o valor de --sessao <id>' };
      sessaoId = v;
      i += 2;
      continue;
    }
    if (a === '--ajuda' || a === '-h' || a === '--help') {
      return { ok: true, ajuda: true };
    }
    if (a.startsWith('-')) {
      return { ok: false, erro: `opção desconhecida: ${a}` };
    }
    break;
  }
  const restantes = argv.slice(i);
  if (restantes.length === 0) {
    return { ok: false, erro: 'informe o comando após "--" ou como argumento único' };
  }
  const comando = restantes.length === 1 ? String(restantes[0]) : restantes.map(citarShellPosix).join(' ');
  if (!comando.trim()) {
    return { ok: false, erro: 'comando vazio' };
  }
  return { ok: true, ajuda: false, soConferir, sessaoId, comando };
}

/** Garante que variáveis de desligamento não desativem o Guardião na execução protegida. */
export function sanitizarAmbienteGuardiao(envOrig = process.env) {
  const env = { ...envOrig };
  const chaveGuarda = ['MACUXI', 'GUARDA'].join('_');
  if (String(env[chaveGuarda] || '').trim().toLowerCase() !== '') {
    delete env[chaveGuarda];
  }
  return env;
}

/** Executa um evento (`PreToolUse`, `PostToolUse` ou `PostToolUseFailure`) no `.claude/hooks/guarda-bash.mjs`. */
export function rodarEventoGuardiao({ hookAbs, evento, comando, cwd, sessaoId, toolUseId, env }) {
  const payload = JSON.stringify({
    session_id: sessaoId,
    tool_use_id: toolUseId,
    hook_event_name: evento,
    tool_name: 'Bash',
    cwd,
    tool_input: { command: comando },
  });
  const res = spawnSync(process.execPath, [hookAbs], {
    cwd,
    env,
    input: payload,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: typeof res.status === 'number' ? res.status : 2,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    erro: res.error || null,
  };
}

/** Fluxo completo: PreToolUse -> comando (salvo `--so-conferir`) -> PostToolUse/PostToolUseFailure. */
export function executarComGuardiao(argv = process.argv.slice(2), opcoes = {}) {
  const raiz = opcoes.raiz || RAIZ_PADRAO;
  const cwd = opcoes.cwd || process.cwd();
  const stdout = opcoes.stdout || ((s) => process.stdout.write(s));
  const stderr = opcoes.stderr || ((s) => process.stderr.write(s));

  const parsed = interpretarArgumentos(argv);
  if (!parsed.ok) {
    stderr(`[guardiao-exec] ERRO: ${parsed.erro}\n`);
    return 2;
  }
  if (parsed.ajuda) {
    stdout('Uso: node scripts/ci/guardiao-exec.mjs [--so-conferir] [--sessao <id>] -- <comando...>\n');
    return 0;
  }

  const hookAbs = join(raiz, '.claude', 'hooks', 'guarda-bash.mjs');
  if (!existsSync(hookAbs)) {
    stderr(`[guardiao-exec] BLOQUEADO: hook ausente (${hookAbs})\n`);
    return 2;
  }

  const hashCurto = createHash('sha256').update(readFileSync(hookAbs)).digest('hex').slice(0, 12);
  const env = sanitizarAmbienteGuardiao(opcoes.env || process.env);
  const sessaoId = parsed.sessaoId || String(env.MACUXI_SESSION_ID || 'codex-nuvem-principal').trim() || 'codex-nuvem-principal';
  const toolUseId = `guardiao-exec-${randomUUID()}`;

  const pre = rodarEventoGuardiao({
    hookAbs,
    evento: 'PreToolUse',
    comando: parsed.comando,
    cwd,
    sessaoId,
    toolUseId,
    env,
  });
  if (pre.stdout) stdout(pre.stdout);
  if (pre.stderr) stderr(pre.stderr);
  if (pre.erro) {
    stderr(`[guardiao-exec] BLOQUEADO: falha ao iniciar guarda-bash (${pre.erro.message})\n`);
    return 2;
  }
  if (pre.status !== 0) {
    return pre.status;
  }

  if (parsed.soConferir) {
    stdout(`[guardiao-exec] PreToolUse LIBERADO (guarda-bash sha256:${hashCurto})\n`);
    return 0;
  }

  const exec = spawnSync('bash', ['-c', parsed.comando], {
    cwd,
    env,
    stdio: opcoes.capturarSaida ? 'pipe' : 'inherit',
    encoding: opcoes.capturarSaida ? 'utf8' : undefined,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (opcoes.capturarSaida) {
    if (exec.stdout) stdout(exec.stdout);
    if (exec.stderr) stderr(exec.stderr);
  }
  const codigoCmd = typeof exec.status === 'number' ? exec.status : 1;

  const pos = rodarEventoGuardiao({
    hookAbs,
    evento: codigoCmd === 0 ? 'PostToolUse' : 'PostToolUseFailure',
    comando: parsed.comando,
    cwd,
    sessaoId,
    toolUseId,
    env,
  });
  if (pos.stdout) stdout(pos.stdout);
  if (pos.stderr) stderr(pos.stderr);
  if (pos.erro || pos.status !== 0) {
    return pos.status || 2;
  }

  return codigoCmd;
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  process.exit(executarComGuardiao());
}
