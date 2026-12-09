/**
 * Testes unitários puros de subdomínio único, e-mail corporativo por subdomínio,
 * regra anti-duplicidade ERP ↔ FDV e assinatura/verificação HMAC (T-0238).
 */
import { describe, expect, it } from 'vitest';
import {
  assinarRequisicaoIdentidadeHmac,
  CABECALHOS_IDENTIDADE_HMAC,
  comporEmailCorporativoEmpresa,
  dominioDoEmail,
  emailPertenceAoSubdominio,
  mensagemContaExistenteOutroSistema,
  normalizarSlugSubdominio,
  SlugSubdominioEmpresa,
  SUBDOMINIOS_RESERVADOS,
  verificarRequisicaoIdentidadeHmac,
} from './index';

describe('identidade-unificada (T-0238)', () => {
  it('normaliza nome fantasia em slug_subdominio válido e rejeita reservados', () => {
    expect(normalizarSlugSubdominio('Thathyany Auto Peças Ltda!')).toBe('thathyany-auto-pecas-ltda');
    expect(normalizarSlugSubdominio('  São João Distribuidora  ')).toBe('sao-joao-distribuidora');
    expect(normalizarSlugSubdominio('a')).toBeNull();

    expect(SlugSubdominioEmpresa.safeParse('thathyany').success).toBe(true);
    expect(SlugSubdominioEmpresa.safeParse('distribuidora-01').success).toBe(true);
    expect(SlugSubdominioEmpresa.safeParse('-invalido').success).toBe(false);
    expect(SlugSubdominioEmpresa.safeParse('invalido-').success).toBe(false);

    for (const reservado of SUBDOMINIOS_RESERVADOS) {
      expect(SlugSubdominioEmpresa.safeParse(reservado).success, reservado).toBe(false);
    }
  });

  it('compõe e valida e-mail corporativo exclusivamente sob <slug>.macuxifdv.com.br', () => {
    const email = comporEmailCorporativoEmpresa('Alexandre.Guerreiro', 'thathyany');
    expect(email).toBe('alexandre.guerreiro@thathyany.macuxifdv.com.br');
    expect(comporEmailCorporativoEmpresa(email, 'thathyany')).toBe(email);
    expect(emailPertenceAoSubdominio(email, 'thathyany')).toBe(true);
    expect(emailPertenceAoSubdominio(email, 'outra')).toBe(false);
    expect(emailPertenceAoSubdominio('alexandre@macuxifdv.com.br', 'thathyany')).toBe(false);
    expect(dominioDoEmail(email)).toBe('thathyany.macuxifdv.com.br');
    expect(dominioDoEmail('master@macuxifdv.com.br')).toBe('macuxifdv.com.br');
  });

  it('gera mensagem objetiva de conta existente no outro sistema', () => {
    expect(mensagemContaExistenteOutroSistema('erp', 'Alexandre Guerreiro')).toBe(
      'Conta já cadastrada no Macuxi ERP (Alexandre Guerreiro). Selecione perfil e módulos para liberar o acesso.',
    );
    expect(mensagemContaExistenteOutroSistema('fdv', 'Maria Souza')).toBe(
      'Conta já cadastrada no Macuxi FDV (Maria Souza). Selecione perfil e módulos para liberar o acesso.',
    );
  });

  it('assina e valida requisições HMAC-SHA256 com proteção anti-replay e anti-adulteração', () => {
    const segredo = 'segredo-hmac-identidade-super-seguro-32bytes';
    const agora = 1_765_000_000;
    const { corpoUtf8, cabecalhos } = assinarRequisicaoIdentidadeHmac({
      segredo,
      corpo: { email: 'alexandre@thathyany.macuxifdv.com.br' },
      timestampS: agora,
    });

    expect(
      verificarRequisicaoIdentidadeHmac({
        segredo,
        timestampCabecalho: cabecalhos[CABECALHOS_IDENTIDADE_HMAC.timestamp],
        assinaturaCabecalho: cabecalhos[CABECALHOS_IDENTIDADE_HMAC.assinatura],
        corpoUtf8,
        agoraS: agora + 10,
      }),
    ).toBe(true);

    // Adulteração do corpo é recusada
    expect(
      verificarRequisicaoIdentidadeHmac({
        segredo,
        timestampCabecalho: cabecalhos[CABECALHOS_IDENTIDADE_HMAC.timestamp],
        assinaturaCabecalho: cabecalhos[CABECALHOS_IDENTIDADE_HMAC.assinatura],
        corpoUtf8: '{"email":"outro@thathyany.macuxifdv.com.br"}',
        agoraS: agora + 10,
      }),
    ).toBe(false);

    // Replay fora da janela (300s) é recusado
    expect(
      verificarRequisicaoIdentidadeHmac({
        segredo,
        timestampCabecalho: cabecalhos[CABECALHOS_IDENTIDADE_HMAC.timestamp],
        assinaturaCabecalho: cabecalhos[CABECALHOS_IDENTIDADE_HMAC.assinatura],
        corpoUtf8,
        agoraS: agora + 400,
      }),
    ).toBe(false);
  });
});
