import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SemPermissao } from '@/lib/api';

let resposta: () => unknown = () => ({ itens: [] });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'token' }) }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  alterarModulosAcao: vi.fn(),
  trocarPlanoAcao: vi.fn(),
  alterarAssinaturaBkoAcao: vi.fn(),
}));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), getValidado: async () => resposta() }));
// A Fiscal venceu: `eu.modulos` traz só as vigentes, então ela não está na lista.
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: async () => ({
    eu: {
      empresa: { fuso: 'America/Manaus' },
      usuario: { perfil: 'administrador' },
      modulos: [{ id: 'core' }, { id: 'cadastros' }, { id: 'pedido' }],
    },
    filial: null,
  }),
}));

import Licencas from './page';

const linhas = (h: string) => [...h.matchAll(/<tr[^>]*>(?:(?!<\/tr>).)*<\/tr>/g)].map((m) => m[0]);
const linhaFiscal = (h: string) => h.match(/<tr[^>]*>(?:(?!<\/tr>).)*Fiscal(?:(?!<\/tr>).)*<\/tr>/)?.[0] ?? '';

describe('/licencas: situação da licença igual à do core (RN-CORE-02, Modelo 1, SYS-07)', () => {
  it('com core.licenca.ver, a licença vencida aparece como Vencida com selo-aviso', async () => {
    resposta = () => ({ itens: [{ modulo: 'fiscal', ativo: true, valido_ate: '2020-01-01T00:00:00.000Z' }] });
    const h = linhaFiscal(renderToStaticMarkup(await Licencas()));
    expect(h).toContain('>Vencida<');
    expect(h).not.toContain('>Inativa<');
    expect(h).toContain('selo-aviso'); // âmbar, igual ao core
    expect(h).not.toContain('Plataforma:'); // sem coluna de descrição técnica
  });
  it('sem core.licenca.ver (403), cai no eu.modulos: só as vigentes, como Regular (texto limpo), sem Core e sem linha de módulo sem licença', async () => {
    resposta = () => { throw new SemPermissao(); };
    const h = renderToStaticMarkup(await Licencas());
    expect(linhas(h)).toHaveLength(3); // cabeçalho + Cadastros + Pedidos
    expect(h).toContain('Cadastros');
    expect(h).toContain('Pedidos');
    expect(linhaFiscal(h)).toBe('');
    expect(h).not.toContain('>Inativa<');
    expect(h).not.toContain('>Empresa<'); // o core não é módulo licenciável
  });
  it('com a resposta da API, lista só os módulos com registro de licença, sem a linha do core, sem Inativa para quem não tem licença', async () => {
    resposta = () => ({ itens: [
      { modulo: 'core', ativo: true, valido_ate: null },
      { modulo: 'cadastros', ativo: true, valido_ate: null },
      { modulo: 'pedido', ativo: true, valido_ate: null },
      { modulo: 'faturamento', ativo: true, valido_ate: null },
    ] });
    const h = renderToStaticMarkup(await Licencas());
    expect(linhas(h)).toHaveLength(4); // cabeçalho + 3 módulos
    for (const n of ['Cadastros', 'Pedidos', 'Faturamento']) expect(h).toContain(n);
    expect(h).not.toContain('Fiscal');
    expect(h).not.toContain('Integração');
    expect(h).not.toContain('>Inativa<');
    expect(h.match(/<span class="situacao-ativa-texto">Regular<\/span>/g)).toHaveLength(3);
  });
});
