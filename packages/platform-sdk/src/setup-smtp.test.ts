import { describe, expect, it } from 'vitest';
import {
  ACOES_PLATAFORMA,
  ACOES_SMTP_PLATAFORMA,
  AutorizarSetupEntradaSchema,
  ConcluirSetupEntradaSchema,
  ConfigSmtpEntradaSchema,
  EnviarTesteSmtpEntradaSchema,
  EnviarTesteSmtpRespostaSchema,
  EstadoSetupSchema,
  MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
  ModoServidorSchema,
  StatusSmtpSchema,
  TestarConexaoSmtpEntradaSchema,
  TestarConexaoSmtpRespostaSchema,
  permiteAcaoPlataforma,
} from './index';

describe('contratos setup e painel SMTP (platform-sdk)', () => {
  it('valida ModoServidorSchema e EstadoSetupSchema para produto erp', () => {
    expect(ModoServidorSchema.parse('primeira_configuracao')).toBe('primeira_configuracao');
    expect(ModoServidorSchema.parse('operacao')).toBe('operacao');
    expect(ModoServidorSchema.parse('manutencao_banco')).toBe('manutencao_banco');
    expect(ModoServidorSchema.safeParse('outro').success).toBe(false);

    const estado = EstadoSetupSchema.parse({
      modo: 'primeira_configuracao',
      sessao_autenticada: true,
      produto: 'erp',
      etapas: { banco: 'pendente', smtp: 'ativo', superadmin: 'pendente' },
      smtp_resumo: {
        status: 'ativo',
        host: 'smtp.exemplo.invalid',
        porta: 587,
        tls: 'starttls',
        usuario: 'envio@exemplo.invalid',
        tem_senha: true,
        remetente: 'Macuxi ERP <nao-responder@exemplo.invalid>',
        escopo: 'produto',
      },
    });
    expect(estado.produto).toBe('erp');
    expect(estado.smtp_resumo?.tem_senha).toBe(true);
  });

  it('valida AutorizarSetupEntradaSchema e ConcluirSetupEntradaSchema (senha >= 8 chars com letras e especial)', () => {
    expect(AutorizarSetupEntradaSchema.parse({ codigo: '  MX-1234-ABCD  ' }).codigo).toBe('MX-1234-ABCD');
    expect(AutorizarSetupEntradaSchema.safeParse({ codigo: '123' }).success).toBe(false);

    for (const invalida of ['curta', 'abcdefgh', '1234567!']) {
      expect(
        ConcluirSetupEntradaSchema.safeParse({
          nome: 'Admin Master',
          email: 'master@exemplo.invalid',
          senha: invalida,
        }).success,
      ).toBe(false);
    }

    const ok = ConcluirSetupEntradaSchema.parse({
      nome: 'Admin Master',
      email: 'MASTER@Exemplo.Invalid',
      senha: 'Macuxi!@',
    });
    expect(ok.email).toBe('master@exemplo.invalid');
  });

  it('ConfigSmtpEntradaSchema preserva senha opcional/vazia na edição e valida porta 1..65535', () => {
    const semSenha = ConfigSmtpEntradaSchema.parse({
      host: 'smtp.exemplo.invalid',
      porta: '587',
      tls: 'starttls',
      usuario: 'smtp@exemplo.invalid',
      senha: '',
      remetente: 'nao-responder@exemplo.invalid',
      escopo: 'ambos',
    });
    expect(semSenha.porta).toBe(587);
    expect(semSenha.senha).toBeUndefined();
    expect(semSenha.escopo).toBe('ambos');

    expect(
      ConfigSmtpEntradaSchema.safeParse({
        host: 'smtp.exemplo.invalid',
        porta: 0,
        tls: 'tls',
        usuario: 'u',
        remetente: 'a@b.com',
      }).success,
    ).toBe(false);

    expect(
      ConfigSmtpEntradaSchema.safeParse({
        host: 'smtp.exemplo.invalid',
        porta: 70000,
        tls: 'tls',
        usuario: 'u',
        remetente: 'a@b.com',
      }).success,
    ).toBe(false);
  });

  it('TestarConexaoSmtp e EnviarTesteSmtp respeitam categorias e mensagem de aceite', () => {
    expect(
      TestarConexaoSmtpEntradaSchema.safeParse({
        host: 'smtp.exemplo.invalid',
        porta: 465,
        tls: 'tls',
        usuario: 'u',
        remetente: 'Equipe <noreply@exemplo.invalid>',
      }).success,
    ).toBe(true);

    const resCon = TestarConexaoSmtpRespostaSchema.parse({
      ok: false,
      categoria: 'autenticacao',
      mensagem: 'Credenciais recusadas pelo servidor SMTP.',
      latencia_ms: 42,
    });
    expect(resCon.categoria).toBe('autenticacao');

    const envIn = EnviarTesteSmtpEntradaSchema.parse({
      host: 'smtp.exemplo.invalid',
      porta: 587,
      tls: 'starttls',
      usuario: 'u',
      remetente: 'noreply@exemplo.invalid',
      destinatario: 'DEST@Exemplo.Invalid',
      escopo: 'produto',
    });
    expect(envIn.destinatario).toBe('dest@exemplo.invalid');

    const resEnv = EnviarTesteSmtpRespostaSchema.parse({
      ok: true,
      categoria: 'ok',
      mensagem: MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
      aceita_pelo_servidor: true,
      latencia_ms: 85,
    });
    expect(resEnv.aceita_pelo_servidor).toBe(true);
    expect(resEnv.mensagem).toContain('Mensagem aceita pelo servidor SMTP');
  });

  it('StatusSmtpSchema rejeita estritamente qualquer campo senha (zero vazamento)', () => {
    const comSenha = StatusSmtpSchema.safeParse({
      status: 'ativo',
      host: 'smtp.exemplo.invalid',
      porta: 587,
      tls: 'starttls',
      usuario: 'u',
      senha: 'segredo-nao-pode-passar',
      tem_senha: true,
      remetente: 'noreply@exemplo.invalid',
      escopo: 'produto',
    });
    expect(comSenha.success).toBe(false);
  });

  it('ações de plataforma SMTP existem em ACOES_PLATAFORMA e são exclusivas do Master', () => {
    for (const acao of ACOES_SMTP_PLATAFORMA) {
      expect(ACOES_PLATAFORMA).toContain(acao);
      expect(permiteAcaoPlataforma('superadmin', acao)).toBe(true);
      expect(permiteAcaoPlataforma('administrador', acao)).toBe(false);
      expect(permiteAcaoPlataforma('consulta_equipe', acao)).toBe(false);
    }
  });
});
