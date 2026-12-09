import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  analisarLogVitest,
  compararExecucaoShadow,
  selecionarTestesPorImpacto,
  validarModoSeletor,
} from './seletor-impacto.mjs';

function criarRepoFalso() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'macuxi-seletor-'));
  mkdirSync(path.join(dir, 'tests/fundacao'), { recursive: true });
  mkdirSync(path.join(dir, 'tests/modulos'), { recursive: true });
  mkdirSync(path.join(dir, 'tests/apoio'), { recursive: true });
  writeFileSync(path.join(dir, 'tests/fundacao/estrutura.test.ts'), 'export const ok = true;\n');
  writeFileSync(path.join(dir, 'tests/apoio/helper-fiscal.ts'), "import '@macuxierp/fiscal';\n");
  writeFileSync(
    path.join(dir, 'tests/modulos/fiscal.test.ts'),
    "import { x } from '../apoio/helper-fiscal.js';\n",
  );
  writeFileSync(
    path.join(dir, 'tests/modulos/pedido.test.ts'),
    "import '@macuxierp/pedido';\n",
  );
  return dir;
}

test('validarModoSeletor: shadow é padrão ativo e --modo seletivo fica travado por padrão', () => {
  assert.deepEqual(validarModoSeletor('shadow', {}), { ok: true, modo: 'shadow' });
  assert.deepEqual(validarModoSeletor('', {}), { ok: true, modo: 'shadow' });

  const bloqueado = validarModoSeletor('seletivo', {});
  assert.equal(bloqueado.ok, false);
  assert.match(bloqueado.erro, /travado\/desligado/);

  const autorizado = validarModoSeletor('seletivo', { MACUXI_SELETOR_SELETIVO_AUTORIZADO: '1' });
  assert.deepEqual(autorizado, { ok: true, modo: 'seletivo' });
});

test('selecionarTestesPorImpacto: seleciona modulo afetado transitivamente + fundacao', () => {
  const dir = criarRepoFalso();
  try {
    const res = selecionarTestesPorImpacto({
      raiz: dir,
      alterados: ['modules/fiscal/domain/nfe.ts'],
    });
    assert.equal(res.modo_seletor, 'shadow');
    assert.equal(res.testes_totais, 3);
    assert.equal(res.testes_selecionados, 2);
    assert.deepEqual(res.arquivos_selecionados, [
      'tests/fundacao/estrutura.test.ts',
      'tests/modulos/fiscal.test.ts',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('selecionarTestesPorImpacto: mudanca global (migracao/sdk) faz fallback para 100%', () => {
  const dir = criarRepoFalso();
  try {
    const res = selecionarTestesPorImpacto({
      raiz: dir,
      alterados: ['db/migrations/0099_nova.sql'],
    });
    assert.equal(res.testes_selecionados, 3);
    assert.equal(res.testes_totais, 3);
    assert.match(res.motivo_fallback ?? '', /^global:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('compararExecucaoShadow: calcula tempos e detecta falso negativo quando teste nao selecionado falha', () => {
  const log = [
    ' ✓ tests/fundacao/estrutura.test.ts (2 tests) 400ms',
    ' ✓ tests/modulos/fiscal.test.ts (5 tests) 1.6s',
    ' × tests/modulos/pedido.test.ts (1 test) 2.5s',
    ' FAIL  tests/modulos/pedido.test.ts > cria pedido',
  ].join('\n');

  const parsed = analisarLogVitest(log);
  assert.deepEqual(parsed.falhos, ['tests/modulos/pedido.test.ts']);

  const metricas = compararExecucaoShadow({
    selecao: {
      testes_selecionados: 2,
      testes_totais: 3,
      arquivos_selecionados: ['tests/fundacao/estrutura.test.ts', 'tests/modulos/fiscal.test.ts'],
    },
    conteudoLog: log,
    tempoTotalS: 4.5,
  });

  assert.equal(metricas.testes_selecionados, 2);
  assert.equal(metricas.testes_totais, 3);
  assert.equal(metricas.tempo_selecionado_s, 2.0);
  assert.equal(metricas.tempo_total_s, 4.5);
  assert.equal(metricas.falsos_negativos, 1);
  assert.deepEqual(metricas.arquivos_falso_negativo, ['tests/modulos/pedido.test.ts']);
});
