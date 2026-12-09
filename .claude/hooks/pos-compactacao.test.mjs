import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(DIR, 'pos-compactacao.mjs');
const SETTINGS = resolve(DIR, '..', 'settings.json');

test('pos-compactacao.mjs executa limpo (exit 0, sem stderr) e imprime todas as regras fixas e rotina pós-compactação', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  const out = r.stdout;
  for (const trecho of [
    'MENOS É MAIS',
    'Botões sempre embaixo e juntos',
    'Popup sobre a origem',
    'Paridade 1:1',
    'Zero redundância',
    'mínimo 8 caracteres',
    'Graphify',
    'Sem Docker',
    'Caminho 2 offline',
    'docs/status/ESTADO-CODEX.md',
    '.coord/quadro.md',
    'node scripts/coord.mjs caixa gerente-projetos',
  ]) {
    assert.ok(out.includes(trecho), `stdout deveria conter: ${trecho}`);
  }
});

test('settings.json registra SessionStart com matcher compact preservando PreToolUse, PostToolUse e PostToolUseFailure', () => {
  const cfg = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  const sessionStart = cfg.hooks?.SessionStart ?? [];
  const compact = sessionStart.find((e) => e.matcher === 'compact');
  assert.ok(compact, 'SessionStart precisa conter matcher "compact"');
  assert.ok(
    (compact.hooks ?? []).some((h) => h.command === 'node .claude/hooks/pos-compactacao.mjs'),
    'matcher compact deve chamar node .claude/hooks/pos-compactacao.mjs',
  );
  assert.ok(Array.isArray(cfg.hooks?.PreToolUse) && cfg.hooks.PreToolUse.length >= 4);
  assert.ok(Array.isArray(cfg.hooks?.PostToolUse) && cfg.hooks.PostToolUse.length >= 1);
  assert.ok(Array.isArray(cfg.hooks?.PostToolUseFailure) && cfg.hooks.PostToolUseFailure.length >= 1);
});
