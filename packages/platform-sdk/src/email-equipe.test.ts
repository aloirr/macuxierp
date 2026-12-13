import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { FINALIDADE_AUDITORIA_EMAIL, hmacEmailAuditoria } from './cifra';
import { CAMPO_SENHA_CONFIRMACAO, separarSenhaConfirmacao } from './confirmar-senha';
import { dataHoraManausEmail, emailBoasVindas, emailEmailAlterado, emailSenhaTemporariaEquipe, VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS } from './email-equipe';
import { ErroApi } from './erros';
import { urlEntrarPreenchida } from './esqueci-senha';

const EMAIL = 'pessoa@exemplo.com';
const SENHA = 'Abc234Def567Ghk89M';

describe('e-mails da equipe (T-0165, RN-CORE-56 a 58)', () => {
  it('RN-CORE-57: "Sua senha temporária" com os textos do design, 24 h e o link do Esqueci (sem a senha no link)', () => {
    const m = emailSenhaTemporariaEquipe({ senha: SENHA, email: EMAIL });
    expect(VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS).toBe(24);
    expect(m.assunto).toBe('Sua senha temporária do Macuxi ERP');
    expect(m.texto).toContain('O administrador criou uma senha temporária para você entrar no Macuxi ERP. Se não esperava este e-mail, fale com ele.');
    expect(m.texto).toContain(`Senha temporária: ${SENHA}`);
    expect(m.texto).toContain('Vale por 24 horas e serve para entrar uma vez só. No primeiro acesso, você troca por uma senha sua.');
    expect(m.texto).toContain(`Abrir o Macuxi ERP: ${urlEntrarPreenchida(EMAIL)}`);
    expect(urlEntrarPreenchida(EMAIL)).not.toContain(SENHA);
    expect(m.html).toContain(SENHA);
    expect(m.html).not.toMatch(/\{\{[a-z_]+\}\}/);
  });

  it('RN-CORE-58: "Boas-vindas" leva a temporária de 24 h; o HTML escapa os campos', () => {
    const m = emailBoasVindas({ senha: SENHA, email: 'a<b>@exemplo.com' });
    expect(m.assunto).toBe('Boas-vindas ao Macuxi ERP');
    expect(m.texto.split('\n')[0]).toBe('Boas-vindas ao Macuxi ERP');
    expect(m.texto).toContain('Seu acesso está pronto. Use a senha temporária abaixo para entrar.');
    expect(m.html).toContain('a&lt;b&gt;@<wbr>exemplo.com');
    expect(m.html).not.toContain('a<b>@');
    expect(() => emailBoasVindas({ senha: ' ', email: EMAIL })).toThrow(RangeError);
    expect(() => emailBoasVindas({ senha: 'a\nb', email: EMAIL })).toThrow(RangeError);
    expect(() => emailSenhaTemporariaEquipe({ senha: SENHA, email: '' })).toThrow(RangeError);
  });

  it('ACH-3B-09: modelos HTML da equipe usam system-ui (zero Archivo/IBM Plex), peso 600, caixa branca da senha e dica para copiar', () => {
    const eq = emailSenhaTemporariaEquipe({ senha: SENHA, email: EMAIL });
    const bv = emailBoasVindas({ senha: SENHA, email: EMAIL });
    const alt = emailEmailAlterado({ quando: new Date('2026-12-01T12:30:00Z') });
    for (const h of [eq.html, bv.html, alt.html]) {
      expect(h).toContain('system-ui');
      expect(h).not.toMatch(/Archivo|IBM Plex/i);
      expect(h).not.toContain('Código da empresa');
    }
    for (const h of [eq.html, bv.html]) {
      expect(h).toContain('mx-valor mx-campo');
      expect(h).toContain('font-weight:600;letter-spacing:2px');
      expect(h).toContain('Toque e segure para copiar');
      expect(h).toContain('pessoa@<wbr>exemplo.com');
    }
  });

  it('RN-CORE-56: o aviso ao e-mail antigo tem só a data e a hora de Manaus (UTC−4), sem e-mail, nome ou link', () => {
    expect(dataHoraManausEmail(new Date('2026-12-01T03:05:00Z'))).toEqual({ data: '30/11/2026', hora: '23h05' });
    const m = emailEmailAlterado({ quando: new Date('2026-12-01T12:30:00Z') });
    expect(m.assunto).toBe('Seu e-mail de acesso foi alterado');
    expect(m.texto).toContain('O e-mail de acesso da sua conta Macuxi ERP foi alterado em 01/12/2026 às 08h30 (Manaus). Se você não reconhece a mudança, fale com o administrador.');
    expect(m.texto).not.toMatch(/@|https?:/);
    expect(m.html).toContain('01/12/2026 às 08h30');
    expect(m.html).not.toMatch(/\{\{[a-z_]+\}\}/);
    expect(() => emailEmailAlterado({ quando: new Date('x') })).toThrow(RangeError);
  });
});

describe('hmacEmailAuditoria (D4 A, subchave auditoria-email)', () => {
  const chave = randomBytes(32);
  it('hex minúsculo de 32, determinístico, do e-mail normalizado; outra chave dá outro HMAC', () => {
    expect(FINALIDADE_AUDITORIA_EMAIL).toBe('auditoria-email');
    const h = hmacEmailAuditoria(chave, EMAIL);
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(hmacEmailAuditoria(chave, ' Pessoa@Exemplo.COM ')).toBe(h);
    expect(hmacEmailAuditoria(chave, 'outra@exemplo.com')).not.toBe(h);
    expect(hmacEmailAuditoria(randomBytes(32), EMAIL)).not.toBe(h);
    expect(h).not.toContain('pessoa');
  });

  it('e-mail vazio ou chave inválida: erro de mensagem fixa, sem o e-mail', () => {
    expect(() => hmacEmailAuditoria(chave, '  ')).toThrow('cifra: e-mail vazio no HMAC da auditoria');
    expect(() => hmacEmailAuditoria(Buffer.alloc(8), EMAIL)).toThrow('cifra: chave inválida');
  });
});

describe('separarSenhaConfirmacao (RN-CORE-56)', () => {
  it('com e-mail, a senha é obrigatória e sai do corpo; sem e-mail, o campo é descartado', () => {
    expect(separarSenhaConfirmacao({ email: EMAIL, senha_confirmacao: 'minha senha', nome: 'X' })).toEqual({ senha: 'minha senha', corpo: { email: EMAIL, nome: 'X' } });
    expect(separarSenhaConfirmacao({ nome: 'X', senha_confirmacao: 'qualquer' })).toEqual({ senha: null, corpo: { nome: 'X' } });
    expect(separarSenhaConfirmacao('texto')).toEqual({ senha: null, corpo: 'texto' });
    for (const corpo of [{ email: EMAIL }, { email: EMAIL, senha_confirmacao: '' }, { email: EMAIL, senha_confirmacao: 7 }]) {
      try {
        separarSenhaConfirmacao(corpo);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ErroApi);
        expect((e as ErroApi).status).toBe(400);
        expect((e as ErroApi).campos).toHaveProperty(CAMPO_SENHA_CONFIRMACAO);
      }
    }
  });
});
