import { describe, expect, it } from 'vitest';
import {
  AAD_MAIL_RESEND,
  AssinaturaPadraoMailEntrada,
  chaveMailDoAmbiente,
  cifrarCampo,
  CriarContaMailEntrada,
  decifrarCampo,
  derivarSubchave,
  emailSenhaTemporariaMail,
  EnviarEmailEntrada,
  EXTENSOES_PROIBIDAS_MAIL,
  FINALIDADE_MAIL_CONTA_TOTP,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
  mascararSegredoMail,
  PedirSenhaTemporariaMailEntrada,
  PERMISSOES_PLATAFORMA,
  permissoesDoPerfilPlataforma,
  SalvarConfigResendMailEntrada,
  SENHA_INICIAL_CONTA_MAIL,
  TAMANHO_MAXIMO_ANEXO_MAIL,
  TAMANHO_MAXIMO_EMAIL_MAIL,
  URL_MACUXI_MAIL,
  urlEntrarMailPreenchida,
} from './index';

const CHAVE_MESTRA = Buffer.from('a'.repeat(64), 'hex');

describe('platform-sdk/mail (ADR 0029)', () => {
  it('restringe a permissão plataforma.email exclusivamente ao Master', () => {
    expect(PERMISSOES_PLATAFORMA).toContain('plataforma.email');
    expect(permissoesDoPerfilPlataforma('superadmin')).toContain('plataforma.email');
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.email');
    expect(permissoesDoPerfilPlataforma('consulta_equipe')).not.toContain('plataforma.email');
  });

  it('deriva subchaves HKDF distintas por finalidade e isola AES-256-GCM entre si', () => {
    const kApi = derivarSubchave(CHAVE_MESTRA, FINALIDADE_MAIL_RESEND_API_KEY);
    const kWh = derivarSubchave(CHAVE_MESTRA, FINALIDADE_MAIL_RESEND_WEBHOOK);
    const kTotp = derivarSubchave(CHAVE_MESTRA, FINALIDADE_MAIL_CONTA_TOTP);

    expect(kApi.equals(kWh)).toBe(false);
    expect(kApi.equals(kTotp)).toBe(false);
    expect(kWh.equals(kTotp)).toBe(false);

    const cifrado = cifrarCampo({ chave: kApi, tenantId: AAD_MAIL_RESEND, claro: 're_segredo_ficticio_1234' });
    expect(decifrarCampo({ chave: kApi, tenantId: AAD_MAIL_RESEND, cifrado }).toString('utf8')).toBe('re_segredo_ficticio_1234');
    expect(() => decifrarCampo({ chave: kWh, tenantId: AAD_MAIL_RESEND, cifrado })).toThrow();
  });

  it('lê MACUXIERP_CHAVE_MAIL do ambiente sem vazar o valor em erro', () => {
    expect(chaveMailDoAmbiente({})).toBeNull();
    expect(chaveMailDoAmbiente({ MACUXIERP_CHAVE_MAIL: '  ' })).toBeNull();
    expect(chaveMailDoAmbiente({ MACUXIERP_CHAVE_MAIL: 'b'.repeat(64) })).toEqual(Buffer.from('b'.repeat(64), 'hex'));
    expect(() => chaveMailDoAmbiente({ MACUXIERP_CHAVE_MAIL: 'valor-invalido-secreto' })).toThrow(/MACUXIERP_CHAVE_MAIL/);
    expect(() => chaveMailDoAmbiente({ MACUXIERP_CHAVE_MAIL: 'valor-invalido-secreto' })).not.toThrow(/valor-invalido-secreto/);
  });

  it('mascara chaves Resend e Webhook sem expor o conteúdo intermediário', () => {
    expect(mascararSegredoMail('re_1234567890abcdef8f2a')).toBe('re_••••••••••••••••••••8f2a');
    expect(mascararSegredoMail('whsec_abcdef01234567893c91')).toBe('whsec_••••••••••••••••••••3c91');
    expect(mascararSegredoMail('curta')).toBe('••••••••');
  });

  it('valida contratos de entrada, email_secundario, assinatura_html 500 KB e emailSenhaTemporariaMail', () => {
    expect(TAMANHO_MAXIMO_ANEXO_MAIL).toBe(15 * 1024 * 1024);
    expect(TAMANHO_MAXIMO_EMAIL_MAIL).toBe(25 * 1024 * 1024);
    expect(SENHA_INICIAL_CONTA_MAIL).toBe('macuxi@email');
    expect(URL_MACUXI_MAIL).toBe('https://mail.macuxifdv.com.br');
    expect(EXTENSOES_PROIBIDAS_MAIL).toContain('.exe');
    expect(EXTENSOES_PROIBIDAS_MAIL).toContain('.ps1');
    expect(EXTENSOES_PROIBIDAS_MAIL).toContain('.svg');

    const conta = CriarContaMailEntrada.parse({
      nome: 'João Silva',
      email: 'JOAO@macuxifdv.com.br',
      email_secundario: 'JOAO.SEC@exemplo.invalid',
    });
    expect(conta.email).toBe('joao@macuxifdv.com.br');
    expect(conta.email_secundario).toBe('joao.sec@exemplo.invalid');

    const igual = CriarContaMailEntrada.safeParse({
      nome: 'João Silva',
      email: 'joao@macuxifdv.com.br',
      email_secundario: 'JOAO@macuxifdv.com.br',
    });
    expect(igual.success).toBe(false);

    // Assinatura HTML com imagem base64 (~200 KB) aceita até 500 KB
    const assGrande = AssinaturaPadraoMailEntrada.parse({
      texto: 'Equipe Macuxi',
      html: `<p>Equipe</p><img src="data:image/png;base64,${'A'.repeat(200_000)}" />`,
    });
    expect(assGrande.html.length).toBeGreaterThan(200_000);

    expect(PedirSenhaTemporariaMailEntrada.parse({ email: ' ANA@macuxifdv.com.br ' })).toEqual({
      email: 'ana@macuxifdv.com.br',
    });

    const msg = emailSenhaTemporariaMail({
      senha: 'Temp#2026Mail',
      validade_horas: 72,
      email: 'ana@macuxifdv.com.br',
    });
    expect(msg.assunto).toBe('Sua senha temporária do Macuxi Mail');
    expect(msg.texto).toContain('E-mail: ana@macuxifdv.com.br');
    expect(msg.texto).toContain('Senha temporária: Temp#2026Mail');
    expect(msg.texto).toContain('Vale por 72 horas e serve para entrar uma vez só. Ela também desbloqueia a conta.');
    expect(msg.texto).toContain(`Abrir o Macuxi Mail: ${urlEntrarMailPreenchida('ana@macuxifdv.com.br')}`);
    expect(msg.html).toContain('Abrir o Macuxi Mail');
    expect(msg.html).toContain('https://mail.macuxifdv.com.br/#email=ana%40macuxifdv.com.br');
    expect(msg.html).not.toContain('Código da empresa');
    expect(msg.html).not.toContain('Temp#2026Mail#');

    const cfg = SalvarConfigResendMailEntrada.parse({ dominio: 'MACUXIFDV.COM.BR', aviso_externo_email: '' });
    expect(cfg.dominio).toBe('macuxifdv.com.br');

    const envio = EnviarEmailEntrada.parse({
      de_caixa_tipo: 'compartilhada',
      de_caixa_id: '11111111-1111-4111-8111-111111111111',
      para: ['cliente@exemplo.invalid'],
      assunto: 'Teste',
      corpo_texto: 'Olá',
    });
    expect(envio.para).toEqual(['cliente@exemplo.invalid']);
  });
});
