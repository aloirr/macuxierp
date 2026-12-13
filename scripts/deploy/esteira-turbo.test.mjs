/**
 * Testes abrangentes do Lote D da Esteira Turbo Macuxi (ERP — T-0237):
 * - Manifesto Ed25519 (12 campos obrigatórios, assinatura, verificação offline e falha fechada sob adulteração);
 * - Empacotamento .tar.zst (zstd -T0) + .tar.gz, SHA256SUMS interno/externo, inclusão condicional de macuxierp-mail;
 * - 4 provas obrigatórias pós-deploy + rollback automático via aplicar-release-s3.sh;
 * - 6 shards calibrados por duração real (incluindo @macuxierp/db normal e admin sem superusuário);
 * - Prefixo imutável S3 staging/releases e cálculo mail_afetado desde última tag v*.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { calcularMailAfetado, lerWorkspace, mailAfetado } from '../ci/escopo.mjs';
import { conferirPacoteStaging, prefixoReleaseS3, prefixoStagingS3 } from '../ci/producao-conferir.mjs';
import { DURACOES_REAIS_S, SEM_SUPER, dividir, duracaoDoPacote, itensDoWorkspace } from '../ci/shards.mjs';
import {
  assinarManifestoJson,
  gerarParChavesEd25519,
  serializarManifesto,
  verificarManifestoAssinado,
} from './producao/manifesto-pacote.mjs';
import { avaliarQuatroProvas } from './producao/verificar-pos-deploy.mjs';

const DIR_DEPLOY = path.dirname(fileURLToPath(import.meta.url));
const DIR_PROD = path.resolve(DIR_DEPLOY, 'producao');
const DIR_REPO = path.resolve(DIR_DEPLOY, '..', '..');
const SHA40 = 'a'.repeat(40);
const HASH64 = 'b'.repeat(64);
const HASH64_B = 'c'.repeat(64);

const tmpBase = mkdtempSync(path.join(tmpdir(), 'esteira-turbo-erp-'));
after(() => rmSync(tmpBase, { recursive: true, force: true }));

function criarStubDocker(binDir, logFile) {
  mkdirSync(binDir, { recursive: true });
  const dockerBin = path.join(binDir, 'docker');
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
if [ "\${1:-}" = "image" ] && [ "\${2:-}" = "inspect" ]; then
  echo "sha256:${'d'.repeat(64)}"
  exit 0
fi
exit 0
`,
    { mode: 0o755 },
  );
  chmodSync(dockerBin, 0o755);
}

describe('Esteira Turbo Macuxi — Lote D (ERP)', () => {
  it('manifesto Ed25519 amarra os 12 campos, verifica offline e falha fechado se adulterado ou com outra chave', () => {
    const par1 = gerarParChavesEd25519();
    const par2 = gerarParChavesEd25519();
    const dados = {
      produto: 'erp',
      versao: 'v0.3.78',
      sha: SHA40,
      pacote_arquivo: 'macuxierp-v0.3.78.tar.zst',
      pacote_sha256: HASH64,
      sha256sums_interno_sha256: HASH64_B,
      imagens_digests: { api: 'sha256:1', web: 'sha256:2', mail: 'sha256:3' },
      mail_incluido: true,
      migracao_head: '0099_teste.sql',
      issue_numero: 1650,
      aprovado_por: 'aloirr',
      aprovado_em_utc: '2026-12-09T02:00:00.000Z',
    };
    const json = serializarManifesto(dados);
    const sig = assinarManifestoJson(json, par1.privadaPem);

    const ok = verificarManifestoAssinado({
      manifestoJson: json,
      assinaturaB64: sig,
      chavePublicaPem: par1.publicaPem,
      pacoteSha256Esperado: HASH64,
      sha256sumsInternoEsperado: HASH64_B,
      produtoEsperado: 'erp',
    });
    assert.equal(ok.ok, true);

    // Chave pública diferente -> falha fechado
    const chaveErrada = verificarManifestoAssinado({
      manifestoJson: json,
      assinaturaB64: sig,
      chavePublicaPem: par2.publicaPem,
    });
    assert.equal(chaveErrada.ok, false);

    // Adulteração no manifesto -> falha fechado
    const adulterado = verificarManifestoAssinado({
      manifestoJson: json.replace('v0.3.78', 'v0.3.79'),
      assinaturaB64: sig,
      chavePublicaPem: par1.publicaPem,
    });
    assert.equal(adulterado.ok, false);

    // Hash do pacote divergente -> falha fechado
    const hashErrado = verificarManifestoAssinado({
      manifestoJson: json,
      assinaturaB64: sig,
      chavePublicaPem: par1.publicaPem,
      pacoteSha256Esperado: 'f'.repeat(64),
    });
    assert.equal(hashErrado.ok, false);
  });

  it('4 provas pós-deploy: aprova só quando (a) versão/web, (b) modo operacao/banco ok, (c) migrações READ ONLY e (d) worker/mail passam', () => {
    const base = {
      versaoEsperada: 'v0.3.78',
      saudeApi: { status: 200, json: { versao: 'v0.3.78', modo: 'operacao', banco: 'ok' } },
      statusWeb: 200,
      migracaoHeadEsperada: '0099_teste.sql',
      migracaoResultado: { ok: true, headAplicada: true, errosGrantRls: 0 },
      workerEstado: { status: 'running', restarting: false, restartCount: 0, health: 'healthy' },
      mailIncluido: true,
      mailSaude: { status: 200, json: { ok: true, banco: 'ok', servico: 'macuxierp-mail', versao: 'v0.3.78' } },
    };
    assert.equal(avaliarQuatroProvas(base).ok, true);
    assert.equal(avaliarQuatroProvas({ ...base, saudeApi: { status: 200, json: { versao: 'v0.3.77', modo: 'operacao', banco: 'ok' } } }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, statusWeb: 502 }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, saudeApi: { status: 200, json: { versao: 'v0.3.78', modo: 'primeira_configuracao', banco: 'ok' } } }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, saudeApi: { status: 200, json: { versao: 'v0.3.78', modo: 'manutencao_banco', banco: 'erro' } } }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, migracaoResultado: { ok: true, headAplicada: false, errosGrantRls: 0 } }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, migracaoResultado: { ok: true, headAplicada: true, errosGrantRls: 1 } }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, workerEstado: { status: 'running', restarting: true, restartCount: 3, health: 'unhealthy' } }).ok, false);
    assert.equal(avaliarQuatroProvas({ ...base, mailSaude: { status: 503 } }).ok, false);
    // 3A-01: prova (d) do Mail exige JSON válido com ok=true, banco='ok' e versao===versaoEsperada
    assert.equal(avaliarQuatroProvas({ ...base, mailSaude: { status: 200 } }).ok, false);
    const mailVersaoAntiga = avaliarQuatroProvas({
      ...base,
      mailSaude: { status: 200, json: { ok: true, banco: 'ok', servico: 'macuxierp-mail', versao: 'v0.3.81' } },
    });
    assert.equal(mailVersaoAntiga.ok, false);
    assert.match(mailVersaoAntiga.falhas.join('\n'), /v0\.3\.81/);
    const mailBancoErro = avaliarQuatroProvas({
      ...base,
      mailSaude: { status: 200, json: { ok: true, banco: 'indisponivel', servico: 'macuxierp-mail', versao: 'v0.3.78' } },
    });
    assert.equal(mailBancoErro.ok, false);
    assert.match(mailBancoErro.falhas.join('\n'), /banco="indisponivel"/);
    assert.equal(
      avaliarQuatroProvas({
        ...base,
        mailSaude: { status: 200, json: { ok: false, banco: 'ok', servico: 'macuxierp-mail', versao: 'v0.3.78' } },
      }).ok,
      false,
    );
  });

  it('empacotamento .tar.zst com macuxierp-mail + assinatura Ed25519 + rollback automático em aplicar-release-s3.sh sob falha pós-deploy', () => {
    const binDir = path.join(tmpBase, 'bin');
    const dockerLog = path.join(tmpBase, 'docker.log');
    criarStubDocker(binDir, dockerLog);
    const envStub = { ...process.env, PATH: `${binDir}:${process.env.PATH}` };

    const relDir = path.join(tmpBase, 'release-zst');
    const emp = spawnSync(
      'bash',
      [
        path.join(DIR_PROD, 'empacotar-versao.sh'),
        '--versao',
        'v0.3.78',
        '--sha',
        SHA40,
        '--imagem-api',
        'macuxierp-api:v0.3.78',
        '--imagem-web',
        'macuxierp-web:v0.3.78',
        '--imagem-mail',
        'macuxierp-mail:v0.3.78',
        '--formato',
        'zst',
        '--saida',
        relDir,
        '--repo',
        DIR_REPO,
      ],
      { env: envStub, encoding: 'utf8', timeout: 60_000 },
    );
    assert.equal(emp.status, 0, `${emp.stdout}\n${emp.stderr}`);
    const pacoteZst = path.join(relDir, 'macuxierp-v0.3.78.tar.zst');
    assert.equal(existsSync(pacoteZst), true);
    const manBase = JSON.parse(readFileSync(path.join(relDir, 'manifesto-base.json'), 'utf8'));
    assert.equal(manBase.mail_incluido, true);
    assert.equal(manBase.produto, 'erp');

    // Gera chaves Ed25519 e assina o manifesto
    const privArq = path.join(tmpBase, 'priv.pem');
    const pubArq = path.join(tmpBase, 'pub.pem');
    assert.equal(
      spawnSync(process.execPath, [path.join(DIR_PROD, 'manifesto-pacote.mjs'), 'gerar-chaves', '--privada', privArq, '--publica', pubArq]).status,
      0,
    );
    const ass = spawnSync(
      process.execPath,
      [
        path.join(DIR_PROD, 'manifesto-pacote.mjs'),
        'assinar',
        '--manifesto',
        path.join(relDir, 'manifesto-base.json'),
        '--saida-manifesto',
        path.join(relDir, 'manifesto.json'),
        '--saida-sig',
        path.join(relDir, 'manifesto.json.sig'),
        '--chave-privada',
        privArq,
        '--issue-numero',
        '1650',
        '--aprovado-por',
        'aloirr',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(ass.status, 0, `${ass.stdout}\n${ass.stderr}`);

    // Simula instalação existente (v0.3.77) com setup concluído e verificador que falha -> deve fazer rollback para v0.3.77!
    const pastaApp = path.join(tmpBase, 'opt-erp');
    const configDir = path.join(tmpBase, 'etc-macuxi');
    mkdirSync(path.join(pastaApp), { recursive: true });
    mkdirSync(path.join(configDir, 'erp'), { recursive: true });
    writeFileSync(path.join(pastaApp, 'imagens.env'), 'MACUXIERP_VERSAO=v0.3.77\n');
    writeFileSync(path.join(pastaApp, 'compose.yml'), '# compose anterior v0.3.77\n');
    writeFileSync(path.join(pastaApp, '.env'), 'A=1\n');
    writeFileSync(path.join(pastaApp, 'gerados.env'), 'B=1\n');
    writeFileSync(path.join(configDir, 'erp', 'setup-concluido.json'), '{"ok":true}\n');

    const verificadorFalho = path.join(tmpBase, 'verificador-falho.mjs');
    writeFileSync(verificadorFalho, 'console.error("falha simulada na prova (b)"); process.exit(1);\n');

    const rb = spawnSync(
      'bash',
      [
        path.join(DIR_PROD, 'aplicar-release-s3.sh'),
        '--versao',
        'v0.3.78',
        '--sha',
        SHA40,
        '--dir-release',
        relDir,
        '--chave-publica',
        pubArq,
        '--pasta',
        pastaApp,
        '--config-dir',
        configDir,
        '--usuario',
        userInfo().username,
        '--trava',
        path.join(tmpBase, 'deploy.lock'),
        '--tentativas',
        '1',
      ],
      {
        env: { ...envStub, MACUXI_VERIFICADOR_POS_DEPLOY: verificadorFalho, MACUXIERP_INSTALAR_PULAR_UP: '1' },
        encoding: 'utf8',
        timeout: 60_000,
      },
    );
    assert.equal(rb.status, 3, `esperado código 3 de rollback, recebido ${rb.status}: ${rb.stdout}\n${rb.stderr}`);
    assert.match(`${rb.stdout}\n${rb.stderr}`, /ROLLBACK AUTOMÁTICO/);
    // Versão anterior v0.3.77 restaurada!
    assert.match(readFileSync(path.join(pastaApp, 'imagens.env'), 'utf8'), /MACUXIERP_VERSAO=v0\.3\.77/);
  });

  it('6 shards calibrados por duração real equilibram o ERP e isolam @macuxierp/db + admin sem superusuário', () => {
    const ws = lerWorkspace(DIR_REPO);
    const itens = itensDoWorkspace(ws, DIR_REPO, '', true);
    assert.ok(DURACOES_REAIS_S['@macuxierp/db'] >= 280 && DURACOES_REAIS_S['@macuxierp/db'] <= 350);
    assert.ok(DURACOES_REAIS_S[SEM_SUPER] >= 280 && DURACOES_REAIS_S[SEM_SUPER] <= 350);
    const shards6 = dividir(itens, 6);
    assert.equal(shards6.length, 6);
    const maior = Math.max(...shards6.map((s) => s.soma));
    assert.ok(maior <= 340, `shard mais pesado (${maior}s) acima do teto`);
    // Fallback para pacote novo fora da tabela
    assert.ok(duracaoDoPacote('@macuxierp/pacote-futuro', null) >= 10);
  });

  it('S3 staging/releases imutável e cálculo mail_afetado desde última tag v*', () => {
    assert.equal(
      prefixoStagingS3({ produto: 'erp', versao: 'v0.3.78', sha: SHA40 }),
      `s3://macuxi-pacotes-offline-883332786767/staging/erp/v0.3.78/${SHA40}/`,
    );
    assert.equal(
      prefixoReleaseS3({ produto: 'erp', versao: 'v0.3.78', sha: SHA40 }),
      `s3://macuxi-pacotes-offline-883332786767/releases/erp/v0.3.78/${SHA40}/`,
    );
    const okS3 = conferirPacoteStaging(
      { produto: 'erp', versao: 'v0.3.78', sha: SHA40 },
      () => '2026-12-09 macuxierp-v0.3.78.tar.zst\n2026-12-09 SHA256SUMS\n2026-12-09 manifesto-base.json\n',
    );
    assert.equal(okS3.erro, undefined);
    const faltaS3 = conferirPacoteStaging(
      { produto: 'erp', versao: 'v0.3.78', sha: SHA40 },
      () => '2026-12-09 SHA256SUMS\n',
    );
    assert.match(faltaS3.erro, /incompleto/);

    assert.equal(mailAfetado(['apps/web/src/page.tsx']), false);
    assert.equal(mailAfetado(['apps/mail/src/main.ts']), true);
    assert.equal(mailAfetado(['Dockerfile.mail']), true);
    assert.equal(mailAfetado(null), true);

    const semTag = calcularMailAfetado({ shaAlvo: SHA40 }, () => '');
    assert.equal(semTag.mail_afetado, true);
  });

  it('3A-01: empacotar-versao.sh emite MACUXIERP_VERSAO_MAIL e instalar-pacote.sh atualiza Mail com --project-name macuxierp-mail, rm prévio e sem || true', () => {
    const subDir = path.join(tmpBase, 'reg-3a01');
    const binDir = path.join(subDir, 'bin');
    const dockerLog = path.join(subDir, 'docker.log');
    mkdirSync(binDir, { recursive: true });
    const dockerBin = path.join(binDir, 'docker');
    writeFileSync(
      dockerBin,
      `#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >> "${dockerLog}"
if [ "\${1:-}" = "save" ]; then
  out=""
  shift
  while [ $# -gt 0 ]; do
    if [ "$1" = "-o" ]; then out="$2"; shift 2; else shift; fi
  done
  printf 'FAKE-DOCKER-IMAGE-TAR\\n' > "$out"
  exit 0
fi
if [ "\${1:-}" = "image" ] && [ "\${2:-}" = "inspect" ]; then
  echo "sha256:${'e'.repeat(64)}"
  exit 0
fi
if [ "\${FALHAR_MAIL_UP:-0}" = "1" ] && [ "\${1:-}" = "compose" ] && [[ " $* " == *" macuxierp-mail"* ]] && [[ " $* " == *" up "* ]]; then
  echo "Bind for 127.0.0.1:8300 failed: port is already allocated" >&2
  exit 1
fi
exit 0
`,
      { mode: 0o755 },
    );
    chmodSync(dockerBin, 0o755);
    const envStub = { ...process.env, PATH: `${binDir}:${process.env.PATH}` };

    const relDir = path.join(subDir, 'release');
    const emp = spawnSync(
      'bash',
      [
        path.join(DIR_PROD, 'empacotar-versao.sh'),
        '--versao',
        'v0.3.87',
        '--sha',
        SHA40,
        '--imagem-api',
        'macuxierp-api:v0.3.87',
        '--imagem-web',
        'macuxierp-web:v0.3.87',
        '--imagem-mail',
        'macuxierp-mail:v0.3.87',
        '--formato',
        'zst',
        '--saida',
        relDir,
        '--repo',
        DIR_REPO,
      ],
      { env: envStub, encoding: 'utf8', timeout: 60_000 },
    );
    assert.equal(emp.status, 0, `${emp.stdout}\n${emp.stderr}`);

    // 1) Verifica MACUXIERP_VERSAO_MAIL=v0.3.87 gravado no imagens.manifest dentro do pacote
    const pacoteZst = path.join(relDir, 'macuxierp-v0.3.87.tar.zst');
    const extrair = spawnSync('bash', ['-lc', `zstd -dc "${pacoteZst}" | tar -xOf - macuxierp-v0.3.87/imagens/imagens.manifest`], {
      encoding: 'utf8',
    });
    assert.equal(extrair.status, 0, extrair.stderr);
    assert.match(extrair.stdout, /^MACUXIERP_IMAGEM_MAIL=macuxierp-mail:v0\.3\.87$/m);
    assert.match(extrair.stdout, /^MACUXIERP_VERSAO_MAIL=v0\.3\.87$/m);

    // 2) Executa instalar-pacote.sh em cenário de atualização (setup-concluido.json + banco.env presentes, PULAR_UP=0)
    const pastaApp = path.join(subDir, 'opt-erp');
    const configDir = path.join(subDir, 'etc-macuxi');
    mkdirSync(pastaApp, { recursive: true });
    mkdirSync(path.join(configDir, 'erp'), { recursive: true });
    writeFileSync(path.join(configDir, 'erp', 'setup-concluido.json'), '{"ok":true}\n');
    writeFileSync(path.join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST=127.0.0.1\nMACUXI_PG_PORTA=5432\n');

    const instOk = spawnSync(
      'bash',
      [
        path.join(DIR_PROD, 'instalar-pacote.sh'),
        pacoteZst,
        '--usuario',
        userInfo().username,
        '--pasta',
        pastaApp,
        '--config-dir',
        configDir,
      ],
      { env: envStub, encoding: 'utf8', timeout: 60_000 },
    );
    assert.equal(instOk.status, 0, `${instOk.stdout}\n${instOk.stderr}`);

    // imagens.mail.env deve estar atualizado com a nova imagem e versão
    const mailEnv = readFileSync(path.join(pastaApp, 'imagens.mail.env'), 'utf8');
    assert.match(mailEnv, /^MACUXIERP_IMAGEM_MAIL=macuxierp-mail:v0\.3\.87$/m);
    assert.match(mailEnv, /^MACUXIERP_VERSAO_MAIL=v0\.3\.87$/m);

    // docker.log deve mostrar rm dos containers anteriores ANTES de docker compose --project-name macuxierp-mail up
    const linhasLog = readFileSync(dockerLog, 'utf8').trim().split('\n');
    const idxRm = linhasLog.findIndex((l) => l.startsWith('docker rm -f macuxierp-mail '));
    const idxUp = linhasLog.findIndex(
      (l) => l.includes('docker compose --project-name macuxierp-mail') && l.includes('up -d --no-deps --force-recreate macuxierp-mail'),
    );
    assert.ok(idxRm >= 0, `esperado docker rm -f prévio no log:\n${linhasLog.join('\n')}`);
    assert.ok(idxUp > idxRm, `esperado compose up --project-name macuxierp-mail após docker rm:\n${linhasLog.join('\n')}`);

    // 3) Quando docker compose up do Mail falha (ex.: conflito na porta 8300), instalar-pacote.sh NÃO engole com || true
    const instFalha = spawnSync(
      'bash',
      [
        path.join(DIR_PROD, 'instalar-pacote.sh'),
        pacoteZst,
        '--usuario',
        userInfo().username,
        '--pasta',
        pastaApp,
        '--config-dir',
        configDir,
      ],
      { env: { ...envStub, FALHAR_MAIL_UP: '1' }, encoding: 'utf8', timeout: 60_000 },
    );
    assert.notEqual(instFalha.status, 0, 'instalar-pacote.sh não pode engolir falha ao subir macuxierp-mail');
    assert.match(instFalha.stderr, /port is already allocated/);
  });

  it('3A-04: manifesto Ed25519 aceita mail e mail-publicar.yml/implantar-mail.sh exigem ci-ok, trava aloirr, assinatura e rollback', () => {
    const { publicaPem, privadaPem } = gerarParChavesEd25519();
    const sha40 = 'b'.repeat(40);
    const man = serializarManifesto({
      produto: 'mail',
      versao: 'mail-bbbbbbb',
      sha: sha40,
      pacote_arquivo: 'macuxierp-mail-mail-bbbbbbb.tar.zst',
      pacote_sha256: 'c'.repeat(64),
      sha256sums_interno_sha256: 'd'.repeat(64),
      imagens_digests: { 'macuxierp-mail': 'sha256:eee' },
      mail_incluido: true,
      migracao_head: 'mail-sem-migracao',
      issue_numero: 1775,
      aprovado_por: 'aloirr',
      aprovado_em_utc: '2026-12-13T14:00:00.000Z',
    });
    const sig = assinarManifestoJson(man, privadaPem);
    const ok = verificarManifestoAssinado({
      manifestoJson: man,
      assinaturaB64: sig,
      chavePublicaPem: publicaPem,
      pacoteSha256Esperado: 'c'.repeat(64),
      sha256sumsInternoEsperado: 'd'.repeat(64),
      produtoEsperado: 'mail',
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.manifesto.produto, 'mail');

    const erradoProd = verificarManifestoAssinado({
      manifestoJson: man,
      assinaturaB64: sig,
      chavePublicaPem: publicaPem,
      produtoEsperado: 'erp',
    });
    assert.equal(erradoProd.ok, false);

    const adulterado = verificarManifestoAssinado({
      manifestoJson: man.replace('mail-bbbbbbb', 'mail-adulter'),
      assinaturaB64: sig,
      chavePublicaPem: publicaPem,
    });
    assert.equal(adulterado.ok, false);

    const yml = readFileSync(path.join(DIR_REPO, '.github/workflows/mail-publicar.yml'), 'utf8');
    assert.match(yml, /issue_aprovacao:/);
    assert.match(yml, /check-runs.*--paginate --jq '\.check_runs\[\] \| @json'/);
    assert.match(yml, /comments.*--paginate --jq '\.\[\] \| @json'/);
    assert.match(yml, /github-actions\[bot\]/);
    assert.match(yml, /"ci-ok"/);
    assert.match(yml, /"aloirr"/);
    assert.match(yml, /MACUXI_PACOTE_ED25519_PRIV/);
    assert.match(yml, /manifesto-pacote\.mjs"\s+verificar/);
    assert.match(yml, /\/etc\/macuxi\/pacote-ed25519\.pub/);
    const idxVer = yml.indexOf('manifesto-pacote.mjs" verificar');
    const idxLoad = yml.lastIndexOf('docker load');
    assert.ok(idxVer > 0 && idxLoad > idxVer, 'verificação Ed25519 deve preceder docker load');
    assert.match(yml, /flock -w 300 \/var\/lock\/macuxi-producao-vm\.lock/);
    assert.match(yml, /docker exec "\$cid" node -e "fetch\('http:\/\/127\.0\.0\.1:8200\/saude'\)/);
    assert.match(yml, /d\.ok===true&&d\.banco==='ok'&&d\.versao===process\.argv\[1\]/);
    assert.match(yml, /STAGE="\$\(ssh -l "\$USUARIO" prod 'mktemp -d'\)"/);
    assert.match(yml, /imagens\.mail\.env\.bak/);
    assert.match(yml, /rollback_mail/);

    const impMail = readFileSync(path.join(DIR_PROD, 'implantar-mail.sh'), 'utf8');
    assert.match(impMail, /imagens\.mail\.env\.bak/);
    assert.match(impMail, /rollback_mail/);
    assert.match(impMail, /docker image inspect "\$IMAGEM"/);
    assert.match(impMail, /d\.ok===true&&d\.banco==='ok'/);
  });
});

