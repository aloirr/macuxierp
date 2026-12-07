import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { redirecionar, lerEu, iniciarCadastroApi } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  lerEu: vi.fn(),
  iniciarCadastroApi: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirecionar,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: async () => 'token-teste',
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
  ROTA_SENHA: '/plataforma/senha',
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: lerEu,
  iniciarCadastroTotp: iniciarCadastroApi,
}));
vi.mock('@/lib/acoes-cliente', () => ({
  iniciarCadastroTotpAcao: vi.fn(),
  ativarTotpAcao: vi.fn(),
  confirmarSegundoFatorAcao: vi.fn(),
}));

import AutenticadorPagina from '../(portal)/autenticador/page';
import { FormularioSegundoFator, formatarChaveBase32 } from './formulario';
import PaginaSegundoFator from './page';
import { gerarMatrizQr, gerarPathQr, gerarQrCodeSvg } from './qr-svg';

const URI_TOTP_EXEMPLO =
  'otpauth://totp/Macuxi%20ERP?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Macuxi%20ERP';

describe('ERP-04: QR Code SVG 100% local (ISO/IEC 18004, sem rede nem serviço externo)', () => {
  it('gera matriz válida para URIs otpauth:// (70–150 bytes) com finder patterns nos 3 cantos, timing patterns e dark module', () => {
    const uriLonga =
      'otpauth://totp/Macuxi%20ERP:Superadmin?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Macuxi%20ERP&digits=6&period=30';
    expect(uriLonga.length).toBeGreaterThan(90);

    const qr = gerarMatrizQr(uriLonga);
    expect(qr.versao).toBeGreaterThanOrEqual(4);
    expect(qr.versao).toBeLessThanOrEqual(10);
    expect(qr.tamanho).toBe(17 + 4 * qr.versao);
    expect(qr.modulos).toHaveLength(qr.tamanho);

    // Finder pattern 7×7 nos 3 cantos: borda externa escura, anel interno branco, miolo 3×3 escuro
    const checarFinder = (r0: number, c0: number) => {
      for (let dr = 0; dr < 7; dr += 1) {
        for (let dc = 0; dc < 7; dc += 1) {
          const borda = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const miolo = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          expect(qr.modulos[r0 + dr]![c0 + dc]).toBe(borda || miolo);
        }
      }
    };
    checarFinder(0, 0);
    checarFinder(0, qr.tamanho - 7);
    checarFinder(qr.tamanho - 7, 0);

    // Timing patterns alternados na linha 6 e coluna 6
    for (let i = 8; i < qr.tamanho - 8; i += 1) {
      expect(qr.modulos[6]![i]).toBe(i % 2 === 0);
      expect(qr.modulos[i]![6]).toBe(i % 2 === 0);
    }

    // Dark module fixo em (4*v + 9, 8)
    expect(qr.modulos[4 * qr.versao + 9]![8]).toBe(true);
  });

  it('suporta versão 7+ com version info (BCH 18,6) e renderiza SVG limpo sem nenhuma URL externa', () => {
    const textoLongo = `otpauth://totp/Macuxi%20ERP?secret=${'A'.repeat(64)}&issuer=Macuxi%20ERP&extra=${'B'.repeat(40)}`;
    const qr = gerarMatrizQr(textoLongo);
    expect(qr.versao).toBeGreaterThanOrEqual(7);
    expect(gerarPathQr(qr.modulos, 4)).toContain('M4 4h7v1h-7z');

    const svg = gerarQrCodeSvg(URI_TOTP_EXEMPLO);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('<path d="M4 4h7v1h-7z');
    const semXmlns = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
    expect(semXmlns).not.toContain('http://');
    expect(semXmlns).not.toContain('https://');
    expect(semXmlns).not.toContain('otpauth://');
  });
});

describe('T-0090 / ERP-04: formulário e páginas de 2FA do /plataforma (ADR 0012 §7-A; Regras 11 e 12)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('modo cadastrar exibe QR Code SVG local + chave Base32 formatada + link otpauth:// sem e-mail e única barra no rodapé', () => {
    const html = renderToStaticMarkup(
      <FormularioSegundoFator
        modo="cadastrar"
        cadastroInicial={{
          chave_base32: 'JBSWY3DPEHPK3PXP',
          otpauth_uri: 'otpauth://totp/Macuxi%20ERP:Operador?secret=JBSWY3DPEHPK3PXP&issuer=Macuxi%20ERP',
        }}
      />,
    );
    expect(formatarChaveBase32('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(html).toContain('aria-label="QR Code do autenticador Macuxi ERP"');
    expect(html).toContain('<svg ');
    expect(html).toContain('JBSW Y3DP EHPK 3PXP');
    expect(html).toContain('otpauth://totp/Macuxi%20ERP:Operador');
    expect(html).not.toContain('@');
    expect(html).not.toContain('mx-botao-primario');
    expect(html.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
    expect(html).toContain('Ativar autenticador');
    expect(html).toContain('Copiar chave');
  });

  it('etapa pós-ativação exibe 10 códigos de recuperação e botões juntos no rodapé (portal e login)', () => {
    const codigos = Array.from({ length: 10 }, (_, i) => `RECUPERA${String(i).padStart(2, '0')}ABCDEFGH`);
    const htmlPortal = renderToStaticMarkup(
      <FormularioSegundoFator
        modo="cadastrar"
        emPortal
        rotaRetorno="/plataforma/banco-dados"
        rotuloRetorno="Ir para Banco de Dados"
        codigosRecuperacaoInicial={codigos}
      />,
    );
    expect(htmlPortal).toContain('Guarde estes 10 códigos de recuperação');
    for (const c of codigos) expect(htmlPortal).toContain(`<code>${c}</code>`);
    expect(htmlPortal).toContain('Ir para Banco de Dados');
    expect(htmlPortal).toContain('Copiar todos');
    expect(htmlPortal.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
  });

  it('modo verificar exibe campo de 6 dígitos e botões juntos no rodapé', () => {
    const html = renderToStaticMarkup(<FormularioSegundoFator modo="verificar" />);
    expect(html).toContain('Código de 6 dígitos');
    expect(html).toContain('Usar código de recuperação');
    expect(html).toContain('Confirmar');
    expect(html.match(/class="barra-acoes barra-bloco"/g)).toHaveLength(1);
  });

  it('/plataforma/segundo-fator permite cadastro ao Master já conectado quando totp_ativo é false e redireciona só quando totp_ativo é true', async () => {
    // Master já conectado SEM totp_ativo -> NÃO redireciona; gera segredo e renderiza QR Code + chave manual
    lerEu.mockResolvedValueOnce({
      superadmin: { id: '1', nome: 'Master', perfil: 'superadmin' },
      deve_trocar_senha: false,
      segundo_fator_pendente: false,
      totp_ativo: false,
      proximo_passo: undefined,
    });
    iniciarCadastroApi.mockResolvedValueOnce({
      chave_base32: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      otpauth_uri: URI_TOTP_EXEMPLO,
    });
    const htmlCadastro = renderToStaticMarkup((await PaginaSegundoFator()) as never);
    expect(htmlCadastro).toContain('<h1>Cadastrar autenticador</h1>');
    expect(htmlCadastro).toContain('aria-label="QR Code do autenticador Macuxi ERP"');
    expect(htmlCadastro).toContain('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');

    // Fluxo com 2FA obrigatório desde o login (totp_ativo: true, segundo_fator_pendente: true) -> modo verificar
    lerEu.mockResolvedValueOnce({
      superadmin: { id: '1', nome: 'Master', perfil: 'superadmin' },
      deve_trocar_senha: false,
      segundo_fator_pendente: true,
      totp_ativo: true,
      proximo_passo: 'segundo_fator',
    });
    const htmlVerificar = renderToStaticMarkup((await PaginaSegundoFator()) as never);
    expect(htmlVerificar).toContain('<h1>Código de verificação</h1>');
    expect(htmlVerificar).toContain('Confirmar');

    // Master já conectado COM totp_ativo: true e sem pendência -> redireciona para /plataforma
    lerEu.mockResolvedValueOnce({
      superadmin: { id: '1', nome: 'Master', perfil: 'superadmin' },
      deve_trocar_senha: false,
      segundo_fator_pendente: false,
      totp_ativo: true,
      proximo_passo: undefined,
    });
    await expect(PaginaSegundoFator()).rejects.toThrow('REDIRECT:/plataforma');
  });

  it('/plataforma/autenticador renderiza cadastro completo quando !totp_ativo e confirmação com botão para Banco de Dados quando totp_ativo', async () => {
    lerEu.mockResolvedValueOnce({
      superadmin: { id: '1', nome: 'Master', perfil: 'superadmin' },
      totp_ativo: false,
    });
    iniciarCadastroApi.mockResolvedValueOnce({
      chave_base32: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      otpauth_uri: URI_TOTP_EXEMPLO,
    });
    const htmlSemTotp = renderToStaticMarkup((await AutenticadorPagina()) as never);
    expect(htmlSemTotp).toContain('<h1>Meu autenticador (2FA)</h1>');
    expect(htmlSemTotp).toContain('aria-label="QR Code do autenticador Macuxi ERP"');
    expect(htmlSemTotp).toContain('Ativar autenticador');
    expect(htmlSemTotp).toContain('href="/plataforma/banco-dados"');
    expect(htmlSemTotp).not.toContain('mx-botao-primario');

    lerEu.mockResolvedValueOnce({
      superadmin: { id: '1', nome: 'Master', perfil: 'superadmin' },
      totp_ativo: true,
    });
    const htmlAtivo = renderToStaticMarkup((await AutenticadorPagina()) as never);
    expect(htmlAtivo).toContain('Verificação em duas etapas ativa');
    expect(htmlAtivo).toContain('Autenticador ativo');
    expect(htmlAtivo).toContain('Ir para Banco de Dados');
    expect(htmlAtivo).toContain('href="/plataforma/banco-dados"');
  });
});
