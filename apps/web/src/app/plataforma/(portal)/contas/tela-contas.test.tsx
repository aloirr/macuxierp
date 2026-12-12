/**
 * T-0238 — Regressão de UI do Painel Unificado `Plataforma › Contas` e `Plataforma › E-mail`:
 * - MENOS É MAIS (grade 12 colunas: Buscar 4, Empresa 3, Sistema 3, Situação 2)
 * - Botões sempre embaixo e juntos (barra única no rodapé)
 * - Zero código da empresa nas telas e zero marca comercial de terceiros nos textos visíveis.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PainelContasUnificadasResposta, PainelEmailPlataformaResposta } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('./acoes', () => ({
  recarregarPainelContasAcao: vi.fn(),
  atualizarContaUnificadaAcao: vi.fn(),
  inativarContaUnificadaAcao: vi.fn(),
}));

vi.mock('../email/acoes', () => ({
  recarregarPainelEmailAcao: vi.fn(),
  listarUsuariosElegiveisEmailAcao: vi.fn(),
  ativarContaEmailComHashAcao: vi.fn(),
  salvarConfigDnsEmailAcao: vi.fn(),
  provisionarSubdominioEmailAcao: vi.fn(),
  revalidarSubdominioEmailAcao: vi.fn(),
  criarContaEmailAcao: vi.fn(),
  atualizarContaEmailAcao: vi.fn(),
  redefinirSenhaContaEmailAcao: vi.fn(),
  criarCaixaEmailAcao: vi.fn(),
  atualizarCaixaEmailAcao: vi.fn(),
  definirMembrosCaixaEmailAcao: vi.fn(),
  salvarAssinaturaPadraoEmailAcao: vi.fn(),
  salvarConfigResendEmailAcao: vi.fn(),
  testarConexaoResendEmailAcao: vi.fn(),
  revogarChavesResendEmailAcao: vi.fn(),
  listarEntregasEmailAcao: vi.fn(),
}));

import { TelaContasUnificadas } from './tela-contas';
import { TelaEmailPlataforma } from '../email/tela-email';

const PAINEL_CONTAS_MOCK: PainelContasUnificadasResposta = {
  contas: [
    {
      email: 'alexandre.guerreiro@thathyany.macuxifdv.com.br',
      nome: 'Alexandre Guerreiro',
      empresa_nome: 'Thathyany Autopeças',
      slug_subdominio: 'thathyany',
      erp_ativo: true,
      erp_perfil: 'administrador',
      erp_modulos: ['core', 'cadastros', 'pedido', 'fiscal'],
      fdv_ativo: true,
      fdv_perfil: 'vendedor',
      fdv_modulos: ['core', 'catalogo', 'vendedor'],
      email_corporativo_ativo: true,
      mail_conta_id: '11111111-1111-4111-8111-111111111111',
      mail_totp_status: 'ativo',
      mail_cargo: 'Diretor Comercial',
      mail_email_secundario: null,
      ativa: true,
    },
    {
      email: 'maria.vendas@thathyany.macuxifdv.com.br',
      nome: 'Maria Vendas',
      empresa_nome: 'Thathyany Autopeças',
      slug_subdominio: 'thathyany',
      erp_ativo: false,
      erp_perfil: null,
      erp_modulos: [],
      fdv_ativo: true,
      fdv_perfil: 'promotor',
      fdv_modulos: ['core', 'promotor'],
      email_corporativo_ativo: false,
      mail_conta_id: null,
      mail_totp_status: 'desligado',
      mail_cargo: '',
      mail_email_secundario: null,
      ativa: true,
    },
  ],
  empresas: [
    {
      nome: 'Thathyany Autopeças',
      slug_subdominio: 'thathyany',
      modulos_erp: ['core', 'cadastros', 'pedido', 'fiscal'],
      modulos_fdv: ['core', 'catalogo', 'vendedor', 'promotor'],
    },
  ],
};

const PAINEL_EMAIL_MOCK: PainelEmailPlataformaResposta = {
  contas: [],
  caixas_compartilhadas: [],
  config: {
    dominio: 'macuxifdv.com.br',
    api_key_configurada: true,
    api_key_mascara: 're_••••••••••••••••••••1234',
    webhook_secret_configurado: true,
    webhook_secret_mascara: 'whsec_••••••••••••••••••••5678',
    dns_api_token_configurado: true,
    dns_api_token_mascara: '••••••••••••••••••••9999',
    dns_zone_id: 'zona-teste',
    aviso_externo_email: null,
    assinatura_padrao_texto: '',
    assinatura_padrao_html: '',
    limite_diario: 100,
    limite_mensal: 3000,
    dominio_verificado: true,
    mx_ativo: true,
    ultimo_teste_em: null,
    ultimo_teste_ok: null,
    ultimo_teste_mensagem: null,
  },
  subdominios: [
    {
      dominio: 'thathyany.macuxifdv.com.br',
      escopo_nome: 'Thathyany Autopeças',
      slug_subdominio: 'thathyany',
      regiao: 'sa-east-1',
      envio_habilitado: true,
      recebimento_habilitado: true,
      registros_dns: [],
      situacao: 'pendente',
    },
  ],
  metricas: { envios_hoje: 0, envios_mes: 0, entregues_30d: 0, bounces_30d: 0 },
  ultimos_eventos: [],
};

describe('T-0238: Painel Unificado Contas e Plataforma › E-mail', () => {
  it('renderiza Plataforma › Contas com grade 12 colunas, sem Código da empresa e sem marca de terceiros', () => {
    const html = renderToStaticMarkup(<TelaContasUnificadas painelInicial={PAINEL_CONTAS_MOCK} />);
    expect(html).toContain('bd-grade-12');
    expect(html).toContain('bd-col-4');
    expect(html).toContain('bd-col-3');
    expect(html).toContain('bd-col-2');
    expect(html).toContain('alexandre.guerreiro@thathyany.macuxifdv.com.br');
    expect(html).toContain('Thathyany Autopeças');
    expect(html).toContain('• Sem acesso');
    expect(html).toContain('• Inativo');
    expect(html).toContain('rodape-pagina bd-rodape');
    expect(html).toContain('cabeca-acoes-so-leitor');
    expect(html.match(/class="mx-acoes-gatilho/g)).toHaveLength(PAINEL_CONTAS_MOCK.contas.length);
    expect(html).not.toContain('>Editar</button>');
    expect(html.toLowerCase()).not.toContain('código da empresa');
    expect(html.toLowerCase()).not.toContain('resend');
    expect(html.toLowerCase()).not.toContain('cloudflare');
  });

  it('renderiza Plataforma › E-mail sem marcas de terceiros nos rótulos visíveis e lista usuários elegíveis', () => {
    const html = renderToStaticMarkup(
      <TelaEmailPlataforma
        painelInicial={PAINEL_EMAIL_MOCK}
        usuariosElegiveisInicial={[
          {
            nome: 'Maria Vendas',
            email: 'maria.vendas@thathyany.macuxifdv.com.br',
            empresa_nome: 'Thathyany Autopeças',
            slug_subdominio: 'thathyany',
            origem: 'fdv',
            cargo: 'Promotora',
            totp_status: 'desligado',
            caixa_ativa: false,
            mail_conta_id: null,
            email_secundario: null,
          },
        ]}
      />,
    );
    expect(html).toContain('Domínio e DNS');
    expect(html).toContain('Usuários elegíveis (ERP e FDV)');
    expect(html).toContain('maria.vendas@thathyany.macuxifdv.com.br');
    expect(html).toContain('Thathyany Autopeças · FDV');
    expect(html).toContain('Ativar');
    expect(html).not.toContain('Domínio e Resend');
    expect(html).not.toContain('Chave API Resend');
    expect(html.toLowerCase()).not.toContain('cloudflare');
    expect(html.toLowerCase()).not.toContain('código da empresa');
  });
});
