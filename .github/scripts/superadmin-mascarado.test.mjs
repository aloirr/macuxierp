import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('.', import.meta.url));

function conferir(trecho) {
  const r = spawnSync(
    'python3',
    [
      '-I',
      '-B',
      '-c',
      [
        'import runpy, subprocess, json',
        'from unittest.mock import patch, mock_open',
        'd = runpy.run_path("superadmin_mascarado.py")',
        'consulta = d["consultar"]',
        trecho,
      ].join('\n'),
    ],
    { cwd: scripts, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
}

test('somente o mestre ativo e não excluído, máscara no PostgreSQL, a única escrita é a auditoria', () => {
  const s = readFileSync(new URL('superadmin_mascarado.py', import.meta.url), 'utf8');
  assert.match(s, /WHERE s\.ativo AND s\.deleted_at IS NULL AND s\.perfil = 'superadmin'/);
  assert.match(s, /plataforma\.mascarar_email\(s\.email\)/);
  assert.match(s, /WHEN count\(\*\) = 1 THEN min\(mascara\)/);
  assert.match(s, /HAVING NOT row_security_active\('plataforma\.superadmin'\)/);
  assert.match(
    s,
    /BEGIN;[\s\S]*INSERT INTO plataforma\.auditoria[\s\S]*'plataforma\.superadmin\.listar'[\s\S]*FROM resumo CROSS JOIN registro;[\s\S]*COMMIT;/,
  );
  assert.equal(s.match(/\bINSERT\b/gi).length, 1);
  assert.doesNotMatch(
    s,
    /\b(?:UPDATE|DELETE|TRUNCATE|COPY|ALTER|DROP|CREATE|GRANT|EXECUTE)\b|senha_hash|os\.environ|shell=True/i,
  );
  const auditoria = s.slice(s.indexOf('INSERT INTO'), s.indexOf('RETURNING 1'));
  assert.doesNotMatch(auditoria, /email|mascara|unica|senha/i);
});

test('só permite uma máscara ou situação fechada e mantém o cliente oficial limitado', () => {
  conferir(
    [
      'for valor in ("ab****@exemplo.invalid", "*****@sub.exemplo.invalid", "ausente", "ambiguo", "invalido"):',
      '    with patch.object(subprocess, "check_output", return_value=valor + "\\n") as p:',
      '        chave = "email_mascarado" if "@" in valor else "situacao"',
      '        assert consulta() == {chave: valor}',
      '        argv = p.call_args.args[0]',
      '        assert argv[:2] == ["docker", "compose"] and "--no-deps" in argv and "--rm" in argv',
      '        assert argv[argv.index("--pull")+1] == "never" and "ON_ERROR_STOP=1" in argv',
      '        assert "-X" in argv and "-w" in argv and "statement_timeout" in str(argv)',
      '        assert p.call_args.kwargs["input"] == d["CONSULTA"] and p.call_args.kwargs["stderr"] == subprocess.DEVNULL',
    ].join('\n'),
  );
});

test('recusa saída sem máscara, múltipla, inválida ou vazia, sem repetir conteúdo', () => {
  conferir(
    [
      'for valor in ("", "ab@exemplo.invalid", "origem@exemplo.invalid", "ab****@exemplo.invalid\\ncd****@exemplo.invalid", "ab****@dominio@exemplo.invalid", "ab****@-nao.invalid", "ab****@dominio..invalid", "ab****@exemplo.invalid\\n\\n", "ab****@exemplo.invalid|id", "abc****@exemplo.invalid", "aa****@" + "a." * 150 + "invalid"):',
      '    with patch.object(subprocess, "check_output", return_value=valor):',
      '        try: consulta()',
      '        except ValueError as exc: assert not str(exc)',
      '        else: raise AssertionError()',
    ].join('\n'),
  );
});

test('trava ocupada ou falha no COMMIT não emite máscara nem erro do banco', () => {
  conferir(
    [
      'import fcntl',
      'for ocupado in (True, False):',
      '    erro = subprocess.CalledProcessError(1, "psql", output="ab****@exemplo.invalid", stderr="interno")',
      '    with patch("builtins.open", mock_open()) as arquivo, patch.object(fcntl, "flock", side_effect=BlockingIOError if ocupado else None) as lock, patch.object(subprocess, "check_output", side_effect=erro) as p:',
      '        try: d["main"]()',
      '        except (BlockingIOError, subprocess.CalledProcessError): pass',
      '        else: raise AssertionError()',
      '        arquivo.assert_called_once_with("/var/lock/macuxi-producao-vm.lock", "rb")',
      '        assert lock.call_args.args[1] == fcntl.LOCK_EX | fcntl.LOCK_NB',
      '        assert p.call_count == int(not ocupado)',
    ].join('\n'),
  );
});
