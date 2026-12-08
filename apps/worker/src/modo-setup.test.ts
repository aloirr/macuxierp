import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { aguardarPrimeiraConfiguracao, deveAguardarPrimeiraConfiguracao } from './modo-setup';

const tmp = mkdtempSync(join(tmpdir(), 'worker-modo-setup-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('worker: modo primeira_configuracao (espera limpa sem crash loop)', () => {
  it('entra em espera limpa quando PGHOST/PGPASSWORD ausentes e setup-concluido.json não existe', () => {
    expect(deveAguardarPrimeiraConfiguracao({}, tmp)).toBe(true);
    expect(deveAguardarPrimeiraConfiguracao({ PGHOST: '10.0.0.1' }, tmp)).toBe(true);
    expect(deveAguardarPrimeiraConfiguracao({ MACUXI_MODO_SETUP: '1', PGHOST: '10.0.0.1', PGPASSWORD: 'x' }, tmp)).toBe(true);
  });

  it('não entra em espera limpa quando banco já está configurado e sem MACUXI_MODO_SETUP', () => {
    expect(deveAguardarPrimeiraConfiguracao({ PGHOST: '10.0.0.1', PGPASSWORD: 'seg' }, tmp)).toBe(false);
  });

  it('NUNCA entra em espera de primeira_configuracao quando setup-concluido.json existe', () => {
    const dirConcluido = join(tmp, 'concluido');
    const dir = mkdtempSync(join(tmpdir(), 'worker-concluido-'));
    try {
      writeFileSync(join(dir, 'setup-concluido.json'), JSON.stringify({ produto: 'erp' }));
      expect(deveAguardarPrimeiraConfiguracao({}, dir)).toBe(false);
      expect(deveAguardarPrimeiraConfiguracao({ MACUXI_MODO_SETUP: '1' }, dir)).toBe(false);
      expect(dirConcluido).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('aguardarPrimeiraConfiguracao loga claramente e encerra limpo ao receber abort/SIGTERM', async () => {
    const logs: string[] = [];
    const ac = new AbortController();
    const p = aguardarPrimeiraConfiguracao(
      { info: (_o, msg) => logs.push(msg) },
      { intervaloMs: 50, signal: ac.signal },
    );
    await new Promise((r) => setTimeout(r, 70));
    ac.abort();
    await p;
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs[0]).toContain('espera limpa');
  });
});
