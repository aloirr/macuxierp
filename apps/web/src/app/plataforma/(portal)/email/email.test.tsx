import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SENHA_INICIAL_CONTA_MAIL, type PainelEmailPlataformaResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CampoAssinaturaEmail,
  extrairImagemAssinaturaHtml,
  montarAssinaturaHtml,
  TAMANHO_MAXIMO_IMAGEM_ASSINATURA,
  validarArquivoImagemAssinatura,
} from './campo-assinatura';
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
  lerStatusSmtp: async () => ({ status: 'pendente', tem_senha: false, escopo: 'produto' }),
  listarUsuariosElegiveisEmail: async () => ({ usuarios: [] }),
}));

import EmailPlataformaPagina from './page';

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const DATA_URL_PNG = `data:image/png;base64,${PNG_BASE64}`;

const PAINEL_MOCK: PainelEmailPlataformaResposta = {
  contas: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      nome: 'João Silva',
      email: 'joao@macuxifdv.com.br',
      email_secundario: 'joao.pessoal@exemplo.invalid',
      totp_status: 'ativo',
      ativa: true,
      deve_trocar_senha: false,
      assinatura_texto: 'João · Macuxi',
      assinatura_html: `<p>João · Macuxi</p><img src="${DATA_URL_PNG}" alt="Imagem da assinatura" style="max-width:360px;height:auto" />`,
      ultimo_acesso_em: '2026-12-05T19:00:00.000Z',
      created_at: '2026-12-05T18:00:00.000Z',
    },
    {
      id: '11111111-1111-4111-8111-111111111112',
      nome: 'Camila Nogueira',
      email: 'camila@macuxifdv.com.br',
      email_secundario: null,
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
      email_secundario: null,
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
    assinatura_padrao_html: `<p>Equipe Macuxi</p><img src="${DATA_URL_PNG}" alt="Imagem da assinatura" style="max-width:360px;height:auto" />`,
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

describe('Plataforma › E-mail (/plataforma/email, Frente E, ADR 0029 + T-0242)', () => {
  it('redireciona perfis não-Master (administrador / consulta_equipe) para Usuários sem carregar o painel', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'administrador' } });
    await expect(EmailPlataformaPagina()).rejects.toThrow('REDIRECT:/plataforma/acesso');
    expect(lerPainel).not.toHaveBeenCalled();
  });

  it('carrega o painel unificado para Master (superadmin) com 4 abas (incluindo Servidor SMTP), Data de nascimento, E-mail de recuperação, selo Permanente e botões da marca', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'superadmin' } });
    lerPainel.mockResolvedValue({
      ...PAINEL_MOCK,
      contas: [
        { ...PAINEL_MOCK.contas[0]!, permanente: true, data_nascimento: '1988-05-14' },
        ...PAINEL_MOCK.contas.slice(1),
      ],
    });

    const elem = await EmailPlataformaPagina();
    const html = renderToStaticMarkup(elem);
    expect(html).toContain('<h1>E-mail</h1>');
    expect(html).toContain('Contas e caixas');
    expect(html).toContain('Domínio e DNS');
    expect(html).toContain('Servidor SMTP');
    expect(html).toContain('Entregas');
    expect(html).toContain('Data de nascimento');
    expect(html).toContain('14/05/1988');
    expect(html).toContain('E-mail de recuperação');
    expect(html).toContain('Permanente');
    expect(html).toContain('joao.pessoal@exemplo.invalid');
    expect(html).toContain('—');
    expect(html).toContain('João Silva');
    expect(html).toContain('joao@macuxifdv.com.br');
    expect(html).toContain('• Pendente');
    expect(html).toContain('• Inativa');
    expect(html).toContain('suporte@macuxifdv.com.br');
    expect(html).toContain('+ Nova conta');
    expect(html).toContain('+ Nova caixa compartilhada');
    expect(html).toContain('Assinatura padrão');
    expect(html).toContain('mx-botao-primario');
    expect(html).toContain('mx-botao-secundario');
    expect(html).not.toMatch(/class="botao"/);
    expect(html).not.toMatch(/class="botao-secundario"/);
  });

  it('abre diretamente a aba Servidor SMTP quando recebe ?aba=smtp (redirect da rota legada /plataforma/smtp)', async () => {
    lerEu.mockResolvedValue({ superadmin: { perfil: 'superadmin' } });
    lerPainel.mockResolvedValue(PAINEL_MOCK);

    const elem = await EmailPlataformaPagina({ searchParams: Promise.resolve({ aba: 'smtp' }) });
    const html = renderToStaticMarkup(elem);
    expect(html).toContain('Parâmetros de envio');
    expect(html).toContain('Status do envio');
    expect(html).toContain('Último teste');
    expect(html).toContain('mx-obrigatorio-ast');
  });

  it('TelaEmailPlataforma nunca renderiza chaves em claro no HTML SSR e não exibe Inativar extensão para conta permanente', () => {
    const html = renderToStaticMarkup(
      <TelaEmailPlataforma
        painelInicial={PAINEL_MOCK}
        usuariosElegiveisInicial={[
          {
            origem: 'equipe',
            slug_subdominio: null,
            empresa_nome: 'Plataforma',
            nome: 'Superadmin Macuxi',
            email: 'superadmin@macuxifdv.com.br',
            cargo: 'Master',
            caixa_ativa: true,
            mail_conta_id: '11111111-1111-4111-8111-111111111111',
            totp_status: 'ativo',
            email_secundario: 'sa.pessoal@exemplo.invalid',
            email_recuperacao: 'sa.pessoal@exemplo.invalid',
            data_nascimento: '1985-03-10',
            permanente: true,
          },
        ]}
      />,
    );
    expect(html).toContain('Contas pessoais (@macuxifdv.com.br)');
    expect(html).toContain('3 contas · 2 ativas');
    expect(html).toContain('10/03/1985');
    expect(html).toContain('Permanente');
    expect(html).not.toContain('email.elegivel-acao.superadmin@macuxifdv.com.br');
    expect(html).not.toContain('whsec_segredo');
  });

  it('CampoAssinaturaEmail suporta anexo de imagem até 350 KB, pré-visualização, remoção e extração de HTML', () => {
    // Validação de tipo e teto de 350 KB
    expect(validarArquivoImagemAssinatura({ type: 'image/png', size: 120_000 })).toBeNull();
    expect(validarArquivoImagemAssinatura({ type: 'image/webp', size: TAMANHO_MAXIMO_IMAGEM_ASSINATURA })).toBeNull();
    expect(validarArquivoImagemAssinatura({ type: 'image/svg+xml', size: 1024 })).toContain('PNG, JPG, WEBP ou GIF');
    expect(validarArquivoImagemAssinatura({ type: 'image/png', size: TAMANHO_MAXIMO_IMAGEM_ASSINATURA + 1 })).toContain('350 KB');

    // Montagem e extração round-trip
    const htmlGerado = montarAssinaturaHtml('Equipe Macuxi\nManaus - AM', DATA_URL_PNG);
    expect(htmlGerado).toContain('<p>Equipe Macuxi<br>Manaus - AM</p>');
    expect(htmlGerado).toContain(`src="${DATA_URL_PNG}"`);
    expect(htmlGerado).toContain('style="max-width:360px;height:auto"');
    expect(extrairImagemAssinaturaHtml(htmlGerado)).toBe(DATA_URL_PNG);
    expect(extrairImagemAssinaturaHtml('<p>Sem imagem</p>')).toBeNull();

    // Render sem imagem: mostra Anexar imagem, não mostra Remover imagem nem pré-visualização
    const semImg = renderToStaticMarkup(
      <CampoAssinaturaEmail
        id="ass-teste"
        rotulo="Assinatura institucional"
        texto="Equipe Macuxi"
        aoMudarTexto={() => {}}
        imagemDataUrl={null}
        aoMudarImagem={() => {}}
      />,
    );
    expect(semImg).toContain('accept="image/png,image/jpeg,image/webp,image/gif"');
    expect(semImg).toContain('Anexar imagem');
    expect(semImg).toContain('mx-botao-secundario');
    expect(semImg).not.toContain('Remover imagem');

    // Render com imagem: mostra pré-visualização e botão Remover imagem
    const comImg = renderToStaticMarkup(
      <CampoAssinaturaEmail
        id="ass-teste-2"
        rotulo="Assinatura institucional"
        texto="Equipe Macuxi"
        aoMudarTexto={() => {}}
        imagemDataUrl={DATA_URL_PNG}
        aoMudarImagem={() => {}}
      />,
    );
    expect(comImg).toContain('Remover imagem');
    expect(comImg).toContain(`src="${DATA_URL_PNG}"`);
    expect(comImg).toContain('Pré-visualização da imagem da assinatura');
  });

  it('modais de tela-email.tsx e globals.css seguem padrão de marca (botões mx-botao*, primeira senha macuxi@email, E-mail secundário e espaçamento de label)', () => {
    const fonteTela = readFileSync(fileURLToPath(new URL('./tela-email.tsx', import.meta.url)), 'utf8');
    const fonteCss = readFileSync(fileURLToPath(new URL('../../../globals.css', import.meta.url)), 'utf8');

    // Zero className="botao" ou className="botao-secundario" cru em tela-email.tsx
    expect(fonteTela).not.toMatch(/className="botao"/);
    expect(fonteTela).not.toMatch(/className="botao-secundario"/);
    expect(fonteTela).toContain('mx-botao-primario');
    expect(fonteTela).toContain('mx-botao-secundario');

    // Campos de e-mail secundário, nota de primeira senha padrão e bloco de assinatura com imagem nos 5 modais
    expect(fonteTela).toContain('nova-conta-email-secundario');
    expect(fonteTela).toContain('edit-conta-email-secundario');
    expect(fonteTela).toContain('SENHA_INICIAL_CONTA_MAIL');
    expect(SENHA_INICIAL_CONTA_MAIL).toBe('macuxi@email');
    expect(fonteTela).toContain('Primeira senha padrão:');
    expect(fonteTela).toContain('Copiar senha');
    expect((fonteTela.match(/<CampoAssinaturaEmail/g) ?? []).length).toBe(5);

    // Espaçamento de label e campos em modais no globals.css
    expect(fonteCss).toContain('.campo > label { display: block;');
    expect(fonteCss).toContain('.bd-modal-corpo .campo { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }');
  });
});
