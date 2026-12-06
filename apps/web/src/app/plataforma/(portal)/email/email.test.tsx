import type { PainelEmailPlataformaResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TelaEmailPlataforma } from './tela-email';

const { redirecionar, lerEu, lerPainel } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  lerEu: vi.fn(),
  lerPainel: vi.fn(),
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
  lerPainelEmail: lerPainel,
}));

import EmailPlataformaPagina from './page';

const PAINEL_MOCK: PainelEmailPlataformaResposta = {
  contas: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      nome: 'João Silva',
      email: 'joao@macuxifdv.com.br',
      totp_status: 'ativo',
      ativa: true,
      deve_trocar_senha: false,
      assinatura_texto: 'João · Macuxi',
      assinatura_html: '',
      ultimo_acesso_em: '2026-12-05T19:00:00.000Z',
      created_at: '2026-12-05T18:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111112',
      nome: 'Camila Nogueira',
      email: 'camila@macuxifdv.com.br',
      totp_status: 'pendente',
      ativa: true,
      deve_trocar_senha: true,
      assinatura_texto: '',
      assinatura_html: '',
      ultimo_acesso_em: null,
      created_at: '2026-12-05T18:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111113',
      nome: 'Lucas Ferreira',
      email: 'lucas@macuxifdv.com.br',
      totp_status: 'desligado',
      ativa: false,
      deve_trocar_senha: false,
      assinatura_texto: '',
      assinatura_html: '',
      ultimo_acesso_em: null,
      created_at: '2026-12-05T18:00:00.000Z',
    },
  ],
  caixas_compartilhadas: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      nome: 'Suporte Macuxi',
      email: 'suporte@macuxifdv.com.br',
      assinatura_nome: 'Suporte Macuxi',
      assinatura_texto: '',
      assinatura_html: '',
      ativa: true,
      membros: [{ conta_id: '11111111-1111-4111-8111-111111111111', nome: 'João Silva', email: 'joao@macuxifdv.com.br', papel: 'envio' }],
    },
  ],
  config: {
    dominio: 'macuxifdv.com.br',
    api_key_configurada: true,
    api_key_mascara: 're_••••••••••••••••••••8f2a',
    webhook_secret_configurado: true,
    webhook_secret_mascara: 'whsec_••••••••••••••••••••3c91',
    aviso_externo_email: 'alertas@macuxifdv.com.br',
    assinatura_padrao_texto: 'Equipe Macuxi',
    assinatura_padrao_html: '',
    limite_diario: 100,
    limite_mensal: 3000,
    dominio_verificado: true,
    mx_ativo: true,
    ultimo_teste_em: '2026-12-05T19:30:00.000Z',
    ultimo_teste_ok: true,
    ultimo_teste_mensagem: 'Conexão confirmada.',
  },
  metricas: { envios_hoje: 42, envios_mes: 684, entregues_30d: 220, bounces_30d: 2 },
  ultimos_eventos: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      resend_email_id: 're_evt_1',
      tipo_evento: 'bounced',
      remetente_email: 'financeiro@macuxifdv.com.br',
      destinatario_email: 'cobranca@exemplo.invalid',
      assunto: 'Boleto dezembro',
      codigo_erro: '550',
      motivo: 'Caixa inexistente',
      ocorrido_em: '2026-12-05T22:15:00.000Z',
    },
  ],
};

beforeEach(() => {
  redirecionar.mockClear();
  lerEu.mockReset();
  lerPainel.mockReset();
});

describe('Plataforma › E-mail (/plataforma/email, Frente E, ADR 0029)', () => {
  it('redireciona perfis não-Master (administrador / consulta_equipe) para Usuários sem carregar o painel', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'administrador' } });
    await expect(EmailPlataformaPagina()).rejects.toThrow('REDIRECT:/plataforma/acesso');
    expect(lerPainel).not.toHaveBeenCalled();
  });

  it('carrega o painel para Master (superadmin) e renderiza as 3 abas, contas, caixas e barra única no rodapé', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'superadmin' } });
    lerPainel.mockResolvedValue(PAINEL_MOCK);

    const elem = await EmailPlataformaPagina();
    const html = renderToStaticMarkup(elem);
    expect(html).toContain('<h1>E-mail</h1>');
    expect(html).toContain('Contas e caixas');
    expect(html).toContain('Domínio e Resend');
    expect(html).toContain('Entregas');
    expect(html).toContain('João Silva');
    expect(html).toContain('joao@macuxifdv.com.br');
    expect(html).toContain('• Pendente');
    expect(html).toContain('• Inativa');
    expect(html).toContain('suporte@macuxifdv.com.br');
    expect(html).toContain('+ Nova conta');
    expect(html).toContain('+ Nova caixa compartilhada');
    expect(html).toContain('Assinatura padrão');
  });

  it('TelaEmailPlataforma nunca renderiza chaves em claro no HTML SSR', () => {
    const html = renderToStaticMarkup(<TelaEmailPlataforma painelInicial={PAINEL_MOCK} />);
    expect(html).toContain('Contas pessoais (@macuxifdv.com.br)');
    expect(html).toContain('3 contas · 2 ativas');
    expect(html).not.toContain('whsec_segredo');
  });
});
