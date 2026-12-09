import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { montarResumoPosCompactacao } from './pos-compactacao.mjs';

const DIR_HOOKS = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(DIR_HOOKS, '..', '..');
const SCRIPT = join(DIR_HOOKS, 'pos-compactacao.mjs');
const SETTINGS = join(RAIZ_REPO, '.claude', 'settings.json');

test('pos-compactacao: imprime exatamente 4 linhas compactas (~310 bytes) sem repetir CLAUDE.md', () => {
  const saida = montarResumoPosCompactacao({
    raiz: RAIZ_REPO,
    env: { MACUXI_AGENTE: 'gerente-projetos' },
    agora: new Date('2026-12-09T01:30:00Z'),
  });
  const linhas = saida.split('\n');
  assert.equal(linhas.length, 4);
  assert.match(linhas[0], /^\[POS-COMPACTACAO\] Papel: gerente-projetos \| Git: .+@[0-9a-f]{7} \| Manaus: 08\/12\/2026 21h30$/);
  assert.equal(
    linhas[1],
    '1. Estado dinamico: confira node scripts/coord.mjs caixa gerente-projetos, .coord/quadro.md e docs/status/ESTADO-CODEX.md.',
  );
  assert.equal(linhas[2], '2. NAO releia CLAUDE.md/AGENTS.md (ja ativos no contexto fixo).');
  assert.equal(
    linhas[3],
    '3. Travas: Graphify antes de Read/Grep | Simule+3 revisores antes de UI | 1 PR/dono | Decisoes no fim em txt.',
  );
  const bytes = Buffer.byteLength(saida, 'utf8');
  assert.ok(bytes >= 260 && bytes <= 420, `tamanho inesperado: ${bytes} bytes`);
});

test('pos-compactacao: executa via node em modo standalone com exit 0 e rapido', () => {
  const inicio = performance.now();
  const stdout = execFileSync(process.execPath, [SCRIPT], {
    cwd: RAIZ_REPO,
    encoding: 'utf8',
    timeout: 5000,
  });
  const duracaoMs = performance.now() - inicio;
  const linhas = stdout.trim().split('\n');
  assert.equal(linhas.length, 4);
  assert.match(linhas[0], /^\[POS-COMPACTACAO\] Papel: .+ \| Git: .+@.+ \| Manaus: \d{2}\/\d{2}\/\d{4} \d{2}h\d{2}$/);
  assert.ok(duracaoMs < 500, `execucao lenta: ${duracaoMs.toFixed(1)} ms`);
});

test('settings.json registra SessionStart com matcher compact apontando para pos-compactacao.mjs', () => {
  const cfg = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  const lista = cfg?.hooks?.SessionStart;
  assert.ok(Array.isArray(lista), 'hooks.SessionStart deve ser um array');
  const entrada = lista.find((item) => item.matcher === 'compact');
  assert.ok(entrada, 'SessionStart precisa de matcher "compact"');
  assert.ok(
    entrada.hooks?.some((h) => h.type === 'command' && h.command === 'node .claude/hooks/pos-compactacao.mjs'),
    'matcher compact deve apontar para node .claude/hooks/pos-compactacao.mjs',
  );
});
