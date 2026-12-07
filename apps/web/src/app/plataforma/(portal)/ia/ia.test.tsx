import type { ListarProvedoresIaResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TelaIaPlataforma } from './tela-ia';

const { redirecionar, lerEu, listarIa } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  lerEu: vi.fn(),
  listarIa: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirecionar,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: async () => 'token-teste',
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: lerEu,
  listarProvedoresIa: listarIa,
}));

import IaPlataformaPagina from './page';

const DADOS_MOCK: ListarProvedoresIaResposta = {
  cofre_disponivel: true,
  provedores: [
    {
      id: '11111111-1111-4111-8111-111111111101',
      provedor: 'claude',
      modelo_padrao: 'claude-sonnet-4-5',
      ativo: true,
      tem_chave: true,
      chave_prefixo: 'sk-ant...9f1a',
      testado_em: '2026-12-06T12:00:00.000Z',
      ultimo_teste_ok: true,
      ultimo_teste_mensagem: 'Conexão confirmada com api.anthropic.com.',
      updated_at: '2026-12-06T12:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      provedor: 'chatgpt',
      modelo_padrao: 'gpt-4o-mini',
      ativo: false,
      tem_chave: false,
      chave_prefixo: null,
      testado_em: null,
      ultimo_teste_ok: null,
      ultimo_teste_mensagem: null,
      updated_at: '2026-12-06T12:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111103',
      provedor: 'gemini',
      modelo_padrao: 'gemini-2.5-flash',
      ativo: false,
      tem_chave: true,
      chave_prefixo: 'AIzaSy...8c2b',
      testado_em: null,
      ultimo_teste_ok: null,
      ultimo_teste_mensagem: null,
      updated_at: '2026-12-06T12:00:00.000Z',
    },
  ],
};

beforeEach(() => {
  redirecionar.mockClear();
  lerEu.mockReset();
  listarIa.mockReset();
});

describe('Plataforma › Assistente IA (/plataforma/ia, ADR 0090)', () => {
  it('redireciona perfis não-Master para Usuários sem carregar provedores', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'administrador' } });
    await expect(IaPlataformaPagina()).rejects.toThrow('REDIRECT:/plataforma/acesso');
    expect(listarIa).not.toHaveBeenCalled();
  });

  it('carrega os 3 provedores para o perfil Master (superadmin)', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'superadmin' } });
    listarIa.mockResolvedValue(DADOS_MOCK);
    const el = await IaPlataformaPagina();
    const html = renderToStaticMarkup(el);
    expect(html).toContain('Assistente IA');
    expect(html).toContain('Claude');
    expect(html).toContain('ChatGPT');
    expect(html).toContain('Gemini');
  });

  it('exibe apenas prefixo mascarado e barra única fixa de botões no rodapé com Atualizar (MENOS É MAIS)', () => {
    const html = renderToStaticMarkup(<TelaIaPlataforma inicial={DADOS_MOCK} />);
    expect(html).toContain('sk-ant...9f1a');
    expect(html).toContain('AIzaSy...8c2b');
    expect(html).toContain('rodape-pagina bd-rodape');
    expect(html).toContain('Testar conexão');
    expect(html).toContain('data-botao-atualizar=""');
    expect(html).toContain('>Atualizar</button>');
    expect(html).toContain('Revogar chave');
    expect(html).not.toContain('AES-256-GCM');
    expect(html).not.toContain('Cofre de IA indisponível');
  });

  it('exibe aviso quando o cofre MACUXIERP_CHAVE_IA está indisponível', () => {
    const html = renderToStaticMarkup(<TelaIaPlataforma inicial={{ ...DADOS_MOCK, cofre_disponivel: false }} />);
    expect(html).toContain('Cofre de IA indisponível');
    expect(html).toContain('MACUXIERP_CHAVE_IA');
  });
});
