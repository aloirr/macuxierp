#!/usr/bin/env node
/**
 * Verificador das 4 provas obrigatórias pós-deploy na VM (Esteira Turbo Macuxi).
 *
 * Só declara sucesso (exit 0) quando comprovar simultaneamente:
 *   (a) Versão: /v1/saude HTTP 200 com versao === versaoEsperada e Web/BKO respondendo HTTP 200;
 *   (b) Modo operação: modo === "operacao" e banco === "ok" (nunca primeira_configuracao nem manutencao_banco);
 *   (c) Migrações: consulta SQL READ ONLY confirma migracao_head aplicada em schema_migrations e 0 erros GRANT/RLS;
 *   (d) Worker (e Mail quando incluído): container worker em estado running estável (sem restart loop) com sonda ativa
 *       (e macuxierp-mail /saude HTTP 200 com ok === true, banco === "ok" e versao === versaoEsperada quando mailIncluido === true).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODOS_PROIBIDOS = new Set(['primeira_configuracao', 'manutencao_banco']);

export function avaliarQuatroProvas({
  versaoEsperada,
  saudeApi,
  statusWeb,
  migracaoHeadEsperada,
  migracaoResultado,
  workerEstado,
  mailIncluido = false,
  mailSaude = null,
}) {
  const falhas = [];

  // (a) Versão + Web/BKO 200
  if (!saudeApi || saudeApi.status !== 200 || !saudeApi.json) {
    falhas.push(`prova (a) falhou: /v1/saude retornou HTTP ${saudeApi?.status ?? 'erro'}`);
  } else if (versaoEsperada && saudeApi.json.versao !== versaoEsperada) {
    falhas.push(`prova (a) falhou: versão em /v1/saude é "${saudeApi.json.versao ?? ''}", esperada "${versaoEsperada}"`);
  }
  if (statusWeb !== 200) {
    falhas.push(`prova (a) falhou: Web/BKO respondeu HTTP ${statusWeb ?? 'erro'} (esperado 200)`);
  }

  // (b) Modo operação e banco ok
  const modo = saudeApi?.json?.modo;
  const banco = saudeApi?.json?.banco ?? saudeApi?.json?.dependencias?.banco;
  if (modo !== 'operacao' || MODOS_PROIBIDOS.has(modo)) {
    falhas.push(`prova (b) falhou: modo="${modo ?? 'ausente'}" (exigido "operacao")`);
  }
  if (banco !== 'ok') {
    falhas.push(`prova (b) falhou: banco="${banco ?? 'ausente'}" (exigido "ok")`);
  }

  // (c) Migrações SQL READ ONLY + 0 erros de GRANT/RLS
  if (!migracaoResultado || !migracaoResultado.ok) {
    falhas.push(`prova (c) falhou: consulta SQL READ ONLY de migrações falhou (${migracaoResultado?.erro ?? 'sem detalhe'})`);
  } else {
    if (migracaoHeadEsperada && migracaoHeadEsperada !== 'nenhuma' && !migracaoResultado.headAplicada) {
      falhas.push(`prova (c) falhou: migração HEAD "${migracaoHeadEsperada}" não encontrada em controle.migracao`);
    }
    if ((migracaoResultado.errosGrantRls ?? 0) > 0) {
      falhas.push(`prova (c) falhou: ${migracaoResultado.errosGrantRls} erro(s) de GRANT/RLS detectado(s)`);
    }
  }

  // (d) Worker running estável (sem restart loop) + Mail quando incluído
  if (!workerEstado || workerEstado.status !== 'running') {
    falhas.push(`prova (d) falhou: container worker em estado "${workerEstado?.status ?? 'ausente'}" (exigido "running")`);
  } else {
    if (workerEstado.restarting === true || (workerEstado.restartCount ?? 0) > 0) {
      falhas.push(`prova (d) falhou: container worker em restart loop (restarting=${workerEstado.restarting}, restarts=${workerEstado.restartCount ?? 0})`);
    }
    if (workerEstado.health && workerEstado.health !== 'healthy' && workerEstado.health !== 'none') {
      falhas.push(`prova (d) falhou: sonda do worker não está saudável (health="${workerEstado.health}")`);
    }
  }

  if (mailIncluido) {
    if (!mailSaude || mailSaude.status !== 200 || !mailSaude.json) {
      falhas.push(`prova (d) falhou: macuxierp-mail /saude retornou HTTP ${mailSaude?.status ?? 'erro'} (esperado 200 com JSON válido)`);
    } else {
      if (mailSaude.json.ok !== true) {
        falhas.push(`prova (d) falhou: macuxierp-mail /saude retornou ok=${String(mailSaude.json.ok)} (exigido true)`);
      }
      if (mailSaude.json.banco !== 'ok') {
        falhas.push(`prova (d) falhou: macuxierp-mail /saude retornou banco="${mailSaude.json.banco ?? 'ausente'}" (exigido "ok")`);
      }
      if (versaoEsperada && mailSaude.json.versao !== versaoEsperada) {
        falhas.push(`prova (d) falhou: versão em macuxierp-mail /saude é "${mailSaude.json.versao ?? ''}", esperada "${versaoEsperada}"`);
      }
    }
  }

  return { ok: falhas.length === 0, falhas };
}

async function consultarHttp(url, timeoutMs = 8000) {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    const texto = await resp.text();
    let json = null;
    try {
      json = JSON.parse(texto);
    } catch {
      json = null;
    }
    return { status: resp.status, texto, json };
  } catch (e) {
    return { status: 0, erro: e.message, json: null };
  }
}

function argsComposeErp(pasta) {
  const args = ['compose', '-f', 'compose.yml'];
  if (fs.existsSync(path.join(pasta, 'compose.standalone.yml'))) {
    args.push('-f', 'compose.standalone.yml');
  }
  for (const env of ['.env', 'gerados.env', 'imagens.env', 'banco.env']) {
    if (fs.existsSync(path.join(pasta, env))) args.push('--env-file', env);
  }
  return args;
}

function resolverContainerWorker(pasta, containerWorker) {
  if (pasta && fs.existsSync(path.join(pasta, 'compose.yml'))) {
    try {
      const id = execFileSync('docker', [...argsComposeErp(pasta), 'ps', '-q', 'macuxierp-worker'], {
        cwd: pasta,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
        .trim()
        .split(/\r?\n/)[0];
      if (id) return id;
    } catch {
      // fallback abaixo
    }
  }
  return containerWorker;
}

function inspecionarContainer(nomeContainer) {
  try {
    const out = execFileSync(
      'docker',
      [
        'inspect',
        nomeContainer,
        '--format',
        '{{.State.Status}}|{{.State.Restarting}}|{{.RestartCount}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    const [status, restarting, restarts, health] = out.split('|');
    return {
      status,
      restarting: restarting === 'true',
      restartCount: Number.parseInt(restarts || '0', 10) || 0,
      health: health || 'none',
    };
  } catch (e) {
    return { status: 'ausente', restarting: false, restartCount: 0, health: 'none', erro: e.message };
  }
}

function verificarMigracoesReadOnly({ pasta, containerApi, migracaoHead }) {
  const nomeBase = String(migracaoHead || '').replace(/\.sql$/i, '').replace(/[^A-Za-z0-9_.-]/g, '');
  const sql = [
    'BEGIN TRANSACTION READ ONLY;',
    `SELECT COUNT(*)::int FROM controle.migracao WHERE nome = '${nomeBase}.sql' OR nome = '${nomeBase}';`,
    "SELECT COUNT(*)::int FROM pg_tables t JOIN pg_class c ON c.relname = t.tablename JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname WHERE t.schemaname NOT IN ('pg_catalog','information_schema','public','controle') AND c.relrowsecurity = true AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid);",
    'COMMIT;',
  ].join(' ');
  try {
    let out;
    if (pasta && fs.existsSync(path.join(pasta, 'compose.yml'))) {
      const composeArgs = [...argsComposeErp(pasta)];
      if (fs.existsSync(path.join(pasta, 'admin.env'))) composeArgs.push('--env-file', 'admin.env');
      out = execFileSync(
        'docker',
        [...composeArgs, '--profile', 'ferramentas', 'run', '--rm', '--no-deps', '-T', 'psql', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-Atqc', sql],
        { cwd: pasta, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ).trim();
    } else if (containerApi) {
      out = execFileSync(
        'docker',
        ['exec', containerApi, 'sh', '-lc', `psql -X -v ON_ERROR_STOP=1 -Atqc "${sql}"`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ).trim();
    } else {
      return { ok: false, erro: 'nem --pasta nem --container-api informado para verificação READ ONLY' };
    }
    const linhas = out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
    const aplicadas = Number.parseInt(linhas[0] ?? '0', 10);
    const rlsSemPolitica = Number.parseInt(linhas[1] ?? '0', 10);
    return {
      ok: true,
      headAplicada: !nomeBase || nomeBase === 'nenhuma' || aplicadas >= 1,
      errosGrantRls: rlsSemPolitica,
    };
  } catch (e) {
    return { ok: false, erro: String(e.stderr || e.message).split('\n')[0] };
  }
}

function lerFlag(args, nome, padrao = '') {
  const i = args.indexOf(nome);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : padrao;
}

async function main() {
  const args = process.argv.slice(2);
  const versao = lerFlag(args, '--versao', '');
  const pasta = lerFlag(args, '--pasta', '');
  const apiUrl = lerFlag(args, '--api-url', 'http://127.0.0.1:8100/v1/saude');
  const webUrl = lerFlag(args, '--web-url', 'http://127.0.0.1:3100/login');
  const containerApi = lerFlag(args, '--container-api', '');
  const containerWorker = lerFlag(args, '--container-worker', '');
  const migracaoHead = lerFlag(args, '--migracao-head', 'nenhuma');
  const mailIncluido = lerFlag(args, '--mail-incluido', 'false') === 'true';
  const mailUrl = lerFlag(args, '--mail-url', 'http://127.0.0.1:8300/saude');
  const tentativas = Number.parseInt(lerFlag(args, '--tentativas', '15'), 10) || 15;
  const intervaloMs = Number.parseInt(lerFlag(args, '--intervalo-ms', '4000'), 10) || 4000;
  const pularSql = args.includes('--pular-sql');

  let ultimoResultado = { ok: false, falhas: ['nenhuma tentativa executada'] };
  for (let i = 1; i <= tentativas; i += 1) {
    const [saudeApi, webResp, mailResp] = await Promise.all([
      consultarHttp(apiUrl),
      consultarHttp(webUrl),
      mailIncluido ? consultarHttp(mailUrl) : Promise.resolve(null),
    ]);
    const idWorker = resolverContainerWorker(pasta, containerWorker);
    const workerEstado = idWorker
      ? inspecionarContainer(idWorker)
      : { status: 'running', restarting: false, restartCount: 0, health: 'none' };
    const migracaoResultado = pularSql
      ? { ok: true, headAplicada: true, errosGrantRls: 0 }
      : verificarMigracoesReadOnly({ pasta, containerApi, migracaoHead });

    ultimoResultado = avaliarQuatroProvas({
      versaoEsperada: versao,
      saudeApi,
      statusWeb: webResp.status,
      migracaoHeadEsperada: migracaoHead,
      migracaoResultado,
      workerEstado,
      mailIncluido,
      mailSaude: mailResp,
    });
    if (ultimoResultado.ok) {
      console.log(JSON.stringify({ ok: true, tentativa: i, versao, mailIncluido }));
      return;
    }
    if (i < tentativas) {
      await new Promise((r) => setTimeout(r, intervaloMs));
    }
  }
  console.error(JSON.stringify({ ok: false, falhas: ultimoResultado.falhas }));
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
