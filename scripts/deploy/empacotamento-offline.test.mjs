/**
 * Testes automatizados do empacotamento offline (`empacotar-versao.sh`), instalador offline (`instalar-pacote.sh`),
 * CLI `macuxi-setup.sh`, modo standalone do `ambiente-vm.sh`, `compose.yml` e sintaxe `bash -n` de todos os `.sh`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR_DEPLOY = dirname(fileURLToPath(import.meta.url));
const DIR_PRODUCAO = resolve(DIR_DEPLOY, 'producao');
const DIR_REPO = resolve(DIR_DEPLOY, '..', '..');

const tmpBase = mkdtempSync(join(tmpdir(), 'empacotamento-offline-'));
after(() => rmSync(tmpBase, { recursive: true, force: true }));

function criarStubDocker(binDir, logFile) {
  mkdirSync(binDir, { recursive: true });
  const dockerBin = join(binDir, 'docker');
  writeFileSync(
    dockerBin,
    `#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >> "${logFile}"
if [ "\${1:-}" = "save" ]; then
  out=""
  shift
  while [ $# -gt 0 ]; do
    if [ "$1" = "-o" ]; then out="$2"; shift 2; else shift; fi
  done
  printf 'FAKE-DOCKER-IMAGE-TAR\\n' > "$out"
  exit 0
fi
if [ "\${1:-}" = "load" ]; then
  exit 0
fi
if [ "\${1:-}" = "compose" ]; then
  exit 0
fi
exit 0
`,
    { mode: 0o755 },
  );
  chmodSync(dockerBin, 0o755);
}

describe('empacotamento offline, instalador, macuxi-setup e ambiente-vm standalone', () => {
  it('todos os scripts .sh em scripts/deploy/producao passam em bash -n', () => {
    const arquivos = readdirSync(DIR_PRODUCAO).filter((f) => f.endsWith('.sh'));
    assert.ok(arquivos.length >= 10);
    for (const nome of arquivos) {
      const caminho = join(DIR_PRODUCAO, nome);
      const r = spawnSync('bash', ['-n', caminho], { encoding: 'utf8' });
      assert.equal(r.status, 0, `erro de sintaxe em ${nome}: ${r.stderr}`);
    }
  });

  it('instalar-pacote.sh não referencia git, ghcr.io nem PROD_SMTP_* e compose.yml permite boot sem email.env nem rede externa fixa', () => {
    const inst = readFileSync(join(DIR_PRODUCAO, 'instalar-pacote.sh'), 'utf8');
    assert.doesNotMatch(inst, /\bgit\b/);
    assert.doesNotMatch(inst, /ghcr\.io/);
    assert.doesNotMatch(inst, /PROD_SMTP_/);

    const compose = readFileSync(join(DIR_REPO, 'compose.yml'), 'utf8');
    assert.match(compose, /\{path:\s*email\.env,\s*required:\s*false\}/);
    assert.match(compose, /PGHOST:\s*\$\{MACUXI_PG_HOST:-\}/);
    assert.match(compose, /external:\s*\$\{MACUXIERP_REDE_TUNEL_EXTERNA:-false\}/);
  });

  it('ambiente-vm.sh roda limpo em modo standalone quando /opt/macuxi/{banco,admin,segredos}.env estão ausentes', () => {
    const erp = join(tmpBase, 'standalone-erp');
    const fdvAusente = join(tmpBase, 'fdv-que-nao-existe');
    mkdirSync(erp, { recursive: true });
    const r = spawnSync('bash', [join(DIR_PRODUCAO, 'ambiente-vm.sh'), userInfo().username], {
      env: { PATH: process.env.PATH, MACUXIERP_DIR: erp, MACUXI_FDV_DIR: fdvAusente },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.equal(existsSync(join(erp, '.env')), true);
    assert.equal(existsSync(join(erp, 'gerados.env')), true);
    assert.equal(existsSync(join(erp, 'banco.env')), true);
    assert.equal(statSync(join(erp, '.env')).mode & 0o777, 0o600);
    assert.equal(statSync(join(erp, 'gerados.env')).mode & 0o777, 0o600);
    assert.equal(statSync(join(erp, 'banco.env')).mode & 0o777, 0o600);
  });

  it('fluxo completo: empacotar-versao.sh -> SHA256SUMS válido -> instalar-pacote.sh (1ª instalação + atualização) e recusa de pacote corrompido', () => {
    const binDir = join(tmpBase, 'stub-bin');
    const dockerLog = join(tmpBase, 'docker.log');
    criarStubDocker(binDir, dockerLog);
    const pathComStub = `${binDir}:${process.env.PATH}`;

    const saidaPkg = join(tmpBase, 'dist-pkg');
    const emp = spawnSync(
      'bash',
      [
        join(DIR_PRODUCAO, 'empacotar-versao.sh'),
        '--versao',
        'v9.9.9-test',
        '--imagem-api',
        'macuxierp-api:v9.9.9-test',
        '--imagem-web',
        'macuxierp-web:v9.9.9-test',
        '--saida',
        saidaPkg,
        '--repo',
        DIR_REPO,
      ],
      { env: { ...process.env, PATH: pathComStub }, encoding: 'utf8', timeout: 60_000 },
    );
    assert.equal(emp.status, 0, `${emp.stdout}\n${emp.stderr}`);

    const tarball = join(saidaPkg, 'macuxierp-v9.9.9-test.tar.gz');
    const shaFile = join(saidaPkg, 'SHA256SUMS');
    assert.equal(existsSync(tarball), true);
    assert.equal(existsSync(shaFile), true);

    // 1. Instalação nova (sem setup-concluido.json) -> passa SHA256SUMS, docker load, gera chaves 0600 e exibe código único + URL
    const pastaApp = join(tmpBase, 'install-app');
    const configDir = join(tmpBase, 'install-etc');
    const inst1 = spawnSync(
      'bash',
      [
        join(DIR_PRODUCAO, 'instalar-pacote.sh'),
        tarball,
        '--usuario',
        userInfo().username,
        '--pasta',
        pastaApp,
        '--config-dir',
        configDir,
        '--url',
        'https://erp-novo.exemplo.invalid',
      ],
      { env: { ...process.env, PATH: pathComStub }, encoding: 'utf8', timeout: 60_000 },
    );
    const saidaInst1 = `${inst1.stdout}\n${inst1.stderr}`;
    assert.equal(inst1.status, 0, saidaInst1);
    assert.match(saidaInst1, /https:\/\/erp-novo\.exemplo\.invalid\/primeira-configuracao/);
    assert.match(saidaInst1, /Código temporário de primeira configuração \(uso único\): MX-[0-9A-F-]+/);
    assert.equal(statSync(join(configDir, 'erp', 'dbctl-master.key')).mode & 0o777, 0o600);
    assert.equal(statSync(join(configDir, 'erp', 'setup-token.json')).mode & 0o777, 0o600);
    assert.equal(existsSync(join(pastaApp, 'compose.yml')), true);
    assert.equal(existsSync(join(pastaApp, 'db', 'migrations')), true);
    const logDocker = readFileSync(dockerLog, 'utf8');
    assert.match(logDocker, /docker save/);
    assert.match(logDocker, /docker load/);

    // 2. macuxi-setup.sh status --produto erp
    const st = spawnSync(
      'bash',
      [
        join(DIR_PRODUCAO, 'macuxi-setup.sh'),
        'status',
        '--produto',
        'erp',
        '--config-dir',
        configDir,
        '--pasta-app',
        pastaApp,
        '--socket',
        join(tmpBase, 'sem.sock'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(st.status, 0, `${st.stdout}\n${st.stderr}`);
    const parsedSt = JSON.parse(st.stdout);
    assert.equal(parsedSt.produto, 'erp');
    assert.equal(parsedSt.modo, 'primeira_configuracao');
    assert.equal(parsedSt.setup_concluido, false);

    // 3. Atualização após setup-concluido.json -> NÃO reabre setup e NÃO gera código; macuxi-setup codigo retorna erro SETUP_ENCERRADO
    writeFileSync(
      join(configDir, 'erp', 'setup-concluido.json'),
      JSON.stringify({ produto: 'erp', concluido_em_utc: '2026-12-08T05:00:00.000Z' }),
      { mode: 0o640 },
    );
    const inst2 = spawnSync(
      'bash',
      [
        join(DIR_PRODUCAO, 'instalar-pacote.sh'),
        tarball,
        '--usuario',
        userInfo().username,
        '--pasta',
        pastaApp,
        '--config-dir',
        configDir,
      ],
      { env: { ...process.env, PATH: pathComStub }, encoding: 'utf8', timeout: 60_000 },
    );
    const saidaInst2 = `${inst2.stdout}\n${inst2.stderr}`;
    assert.equal(inst2.status, 0, saidaInst2);
    assert.match(saidaInst2, /primeira configuração NÃO reaberta/);
    assert.doesNotMatch(saidaInst2, /Código temporário/);

    const codBloq = spawnSync(
      'bash',
      [
        join(DIR_PRODUCAO, 'macuxi-setup.sh'),
        'codigo',
        '--produto',
        'erp',
        '--config-dir',
        configDir,
        '--pasta-app',
        pastaApp,
        '--socket',
        join(tmpBase, 'sem.sock'),
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(codBloq.status, 0);
    assert.match(codBloq.stderr, /SETUP_ENCERRADO/);

    // 4. SHA256SUMS corrompido -> instalar-pacote.sh DEVE falhar antes de carregar imagens
    const corrompidoDir = join(tmpBase, 'pkg-corrompido');
    mkdirSync(corrompidoDir, { recursive: true });
    const tarCorrompido = join(corrompidoDir, 'macuxierp-v9.9.9-test.tar.gz');
    writeFileSync(tarCorrompido, Buffer.concat([readFileSync(tarball), Buffer.from('BYTE-ADULTERADO')]));
    writeFileSync(join(corrompidoDir, 'SHA256SUMS'), readFileSync(shaFile, 'utf8'));

    const instCorrompido = spawnSync(
      'bash',
      [
        join(DIR_PRODUCAO, 'instalar-pacote.sh'),
        tarCorrompido,
        '--usuario',
        userInfo().username,
        '--pasta',
        join(tmpBase, 'app-corrompido'),
        '--config-dir',
        join(tmpBase, 'etc-corrompido'),
      ],
      { env: { ...process.env, PATH: pathComStub }, encoding: 'utf8', timeout: 30_000 },
    );
    assert.notEqual(instCorrompido.status, 0);
    assert.match(`${instCorrompido.stdout}\n${instCorrompido.stderr}`, /SHA256SUMS/);
  });
});
