import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { citarShellPosix, executarComGuardiao, interpretarArgumentos, sanitizarAmbienteGuardiao } from './guardiao-exec.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function rodarCapturando(argv, extra = {}) {
  let out = '';
  let err = '';
  const codigo = executarComGuardiao(argv, {
    raiz: RAIZ,
    cwd: RAIZ,
    capturarSaida: true,
    stdout: (s) => { out += s; },
    stderr: (s) => { err += s; },
    ...extra,
  });
  return { codigo, out, err };
}

test('interpretarArgumentos: comando único, lista após "--" e --so-conferir', () => {
  assert.equal(interpretarArgumentos([]).ok, false);
  assert.equal(interpretarArgumentos(['--opcao-invalida']).ok, false);
  assert.equal(interpretarArgumentos(['--help']).ajuda, true);

  const p1 = interpretarArgumentos(['pwd']);
  assert.equal(p1.ok, true);
  assert.equal(p1.comando, 'pwd');
  assert.equal(p1.soConferir, false);

  const p2 = interpretarArgumentos(['--so-conferir', '--', 'gh', 'pr', 'merge', '1720', '--body', 'Agente: modulo-core']);
  assert.equal(p2.ok, true);
  assert.equal(p2.soConferir, true);
  assert.equal(p2.comando, "gh pr merge 1720 --body 'Agente: modulo-core'");
  assert.equal(citarShellPosix("a'b"), "'a'\\''b'");
});

test('guardiao-exec: --so-conferir libera leitura simples (pwd) com hash do guarda-bash', () => {
  const r = rodarCapturando(['--so-conferir', 'pwd'], {
    env: { ...process.env, MACUXI_AGENTE: 'gerente-projetos', MACUXI_GERENTE_UNICO: '1' },
  });
  assert.equal(r.codigo, 0, r.err);
  assert.match(r.out, /\[guardiao-exec\] PreToolUse LIBERADO \(guarda-bash sha256:[0-9a-f]{12}\)/);
});

test('guardiao-exec: intercepta e bloqueia sonda gh pr merge --help sem executar o comando', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'guardiao-exec-'));
  try {
    const sentinela = join(tmp, 'nao-deve-existir.txt');
    const r = rodarCapturando(
      ['--', 'bash', '-c', `touch ${citarShellPosix(sentinela)} && gh pr merge 1 -R aloirr/macuxierp --help`],
      { env: { ...process.env, MACUXI_AGENTE: 'gerente-projetos', MACUXI_GERENTE_UNICO: '1' } },
    );
    assert.equal(r.codigo, 2);
    assert.match(r.err, /guardião Macuxi.*BLOQUEADO/i);
    assert.equal(existsSync(sentinela), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('guardiao-exec: bloqueia escrita fora dos caminhos do agente no PreToolUse', () => {
  const r = rodarCapturando(['--so-conferir', 'echo teste >> CLAUDE.md'], {
    env: { ...process.env, MACUXI_AGENTE: 'testes', MACUXI_GERENTE_UNICO: '' },
  });
  assert.equal(r.codigo, 2);
  assert.match(r.err, /CLAUDE\.md/);
});

test('guardiao-exec: executa comando permitido (PreToolUse + PostToolUse) e ignora tentativa de desligar a guarda', () => {
  const chaveGuarda = ['MACUXI', 'GUARDA'].join('_');
  const limpo = sanitizarAmbienteGuardiao({ [chaveGuarda]: 'OFF', OUTRA: '1' });
  assert.equal(chaveGuarda in limpo, false);
  assert.equal(limpo.OUTRA, '1');

  const r = rodarCapturando(['echo guardiao-ativo-ok'], {
    env: { ...process.env, [chaveGuarda]: 'OFF', MACUXI_AGENTE: 'gerente-projetos', MACUXI_GERENTE_UNICO: '1' },
  });
  assert.equal(r.codigo, 0, r.err);
  assert.match(r.out, /guardiao-ativo-ok/);

  const bloqueado = rodarCapturando(['gh pr merge 1 --help'], {
    env: { ...process.env, [chaveGuarda]: 'OFF', MACUXI_AGENTE: 'gerente-projetos', MACUXI_GERENTE_UNICO: '1' },
  });
  assert.equal(bloqueado.codigo, 2);
});
