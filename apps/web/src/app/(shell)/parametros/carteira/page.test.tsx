import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ perfil: 'administrador' as string, modulos: [{ id: 'core' }, { id: 'cadastros' }] as { id: string }[] }));
class NaoEncontrado extends Error {}
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }), notFound: () => { throw new NaoEncontrado('404'); } }));
vi.mock('@/lib/acoes-cliente', () => ({
  lerVendedores: vi.fn(), lerClientesDaCarteira: vi.fn(), lerClientesParaAcrescentar: vi.fn(), lerResumoDaCarteira: vi.fn(), lerHistoricoDaCarteira: vi.fn(), mexerNaCarteira: vi.fn(), lerClienteParaEdicaoNaCarteira: vi.fn(), escrever: vi.fn(),
}));
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: async () => ({ eu: { empresa: { fuso: 'America/Manaus' }, usuario: { perfil: m.perfil }, modulos: m.modulos }, filial: null }),
}));

import Carteira from './page';

const abrir = async () => renderToStaticMarkup(await Carteira());

beforeEach(() => {
  m.perfil = 'administrador';
  m.modulos = [{ id: 'core' }, { id: 'cadastros' }];
});

describe('T-0152 PR 10b: /parametros/carteira', () => {
  it('administrador: título, busca de vendedor e a barra do bloco já no primeiro quadro (sem vendedor, a barra só aparece com a tabela)', async () => {
    const h = await abrir();
    expect(h).toContain('<h1>Carteira</h1>');
    expect(h).toContain('role="combobox"');
    expect(h).toContain('Escolha um vendedor');
  });

  it('gerente e supervisor entram (a API limita à equipe); vendedor entra só para ver a própria', async () => {
    for (const perfil of ['gerente', 'supervisor', 'vendedor']) {
      m.perfil = perfil;
      expect(await abrir(), perfil).toContain('<h1>Carteira</h1>');
    }
  });

  it('sem a licença do cadastros: 404 (RN-CORE-02)', async () => {
    m.modulos = [{ id: 'core' }];
    await expect(abrir()).rejects.toBeInstanceOf(NaoEncontrado);
  });
});
