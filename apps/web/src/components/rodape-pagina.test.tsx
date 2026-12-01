import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/server', () => ({ connection: async () => undefined }));

import { RodapePagina } from './rodape-pagina';

const html = async () => renderToStaticMarkup(await RodapePagina());

describe('T-0153 (RN-CORE-51): rodapé legal em toda página', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('com os dois endereços da configuração: Termos de uso, Política de privacidade, © ano Macuxi e a versão do build', async () => {
    vi.stubEnv('MACUXI_URL_TERMOS_USO', 'https://exemplo.invalid/termos');
    vi.stubEnv('MACUXI_URL_PRIVACIDADE', 'https://exemplo.invalid/privacidade');
    vi.stubEnv('NEXT_PUBLIC_VERSAO', '0.3.38');
    const h = await html();
    expect(h).toContain('Termos de uso');
    expect(h).toContain('Política de privacidade');
    expect(h).toContain('href="https://exemplo.invalid/termos"');
    expect(h).toContain('© ');
    expect(h).toContain('Macuxi ERP');
    expect(h).toContain('v0.3.38');
    expect((h.match(/role="contentinfo"/g) ?? []).length).toBe(1);
  });

  it('sem as variáveis: os links padrão apontam para /termos e /privacidade (T-0154)', async () => {
    vi.stubEnv('MACUXI_URL_TERMOS_USO', '');
    vi.stubEnv('MACUXI_URL_PRIVACIDADE', '');
    vi.stubEnv('NEXT_PUBLIC_VERSAO', '0.3.38');
    const h = await html();
    expect(h).toContain('href="/termos"');
    expect(h).toContain('href="/privacidade"');
    expect(h).toContain('Termos de uso');
    expect(h).toContain('Política de privacidade');
    expect(h).toContain('v0.3.38');
  });

  it('sem versão (dev local): só "Macuxi ERP", sem "vdev" nem "v" solto; versão com "v" na entrada sai sem duplicar', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERSAO', '');
    let h = await html();
    expect(h).toContain('Macuxi ERP');
    expect(h).not.toMatch(/vdev|ERP v|dev/);
    expect(h).toContain('role="contentinfo"');
    vi.stubEnv('NEXT_PUBLIC_VERSAO', 'v0.3.38');
    h = await html();
    expect(h).toContain('Macuxi ERP v0.3.38');
    expect(h).not.toContain('vv0');
  });

  it('endereço inválido (http) cai no padrão, sem sumir o link', async () => {
    vi.stubEnv('MACUXI_URL_TERMOS_USO', 'https://exemplo.invalid/termos');
    vi.stubEnv('MACUXI_URL_PRIVACIDADE', 'http://inseguro.invalid/p');
    vi.stubEnv('NEXT_PUBLIC_VERSAO', '0.3.38');
    const h = await html();
    expect(h).toContain('href="https://exemplo.invalid/termos"');
    expect(h).toContain('href="/privacidade"');
  });
});
