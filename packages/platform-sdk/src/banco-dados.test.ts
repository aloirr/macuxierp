import { describe, expect, it } from 'vitest';
import {
  ACOES_BANCO_DADOS_PLATAFORMA,
  ACOES_PLATAFORMA,
  ASSUNTO_DA_ACAO_PLATAFORMA,
  AtivarBancoEntrada,
  CopiarBancoEntrada,
  DestinoBancoEntrada,
  PERMISSOES_PLATAFORMA,
  PrepararBancoEntrada,
  ReverterBancoEntrada,
  TestarBancoEntrada,
  permiteAcaoPlataforma,
  permissoesDoPerfilPlataforma,
  sanitizarTextoSemSegredos,
  validarCaPemBanco,
  validarHostDestinoBanco,
} from './index';

const DESTINO_VALIDO = {
  host: '10.42.0.45',
  porta: 5432,
  banco: 'macuxierp',
  volume_gib: 40,
  admin_usuario: 'macuxi_admin',
  admin_senha: 'senha-ficticia-forte-123',
};

const OPERACAO_ID = '550e8400-e29b-41d4-a716-446655440000';

describe('platform-sdk — Banco de Dados no Superadmin (ADR 0028, RN-BD-01..16)', () => {
  it('RN-BD-01: permissão plataforma.banco_dados e as 7 ações são exclusivas do Master', () => {
    expect(PERMISSOES_PLATAFORMA).toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('superadmin')).toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('consulta_equipe')).not.toContain('plataforma.banco_dados');

    for (const acao of ACOES_BANCO_DADOS_PLATAFORMA) {
      expect(ACOES_PLATAFORMA).toContain(acao);
      expect(ASSUNTO_DA_ACAO_PLATAFORMA[acao]).toBeNull();
      expect(permiteAcaoPlataforma('superadmin', acao)).toBe(true);
      expect(permiteAcaoPlataforma('administrador', acao)).toBe(false);
      expect(permiteAcaoPlataforma('consulta_equipe', acao)).toBe(false);
    }
  });

  it('RN-BD-05: validarHostDestinoBanco bloqueia loopback, link-local/metadata e formatos inválidos', () => {
    for (const valido of ['10.42.0.45', '172.16.10.5', '192.168.1.20', 'pg-privado.vpc.internal']) {
      expect(validarHostDestinoBanco(valido), valido).toEqual({ valido: true, host: valido });
    }
    for (const bloqueado of [
      'localhost',
      'sub.localhost',
      '127.0.0.1',
      '127.10.20.30',
      '::1',
      '0.0.0.0',
      '169.254.169.254',
      'fe80::1',
      'metadata.google.internal',
      '10.0.0.1; rm -rf /',
      '999.0.0.1',
    ]) {
      expect(validarHostDestinoBanco(bloqueado).valido, bloqueado).toBe(false);
    }
  });

  it('RN-BD-05: validarCaPemBanco aceita certificado público e rejeita chave privada ou tamanho > 64 KiB', () => {
    const cert = '-----BEGIN CERTIFICATE-----\nMIIBFAKE\n-----END CERTIFICATE-----';
    expect(validarCaPemBanco(cert)).toEqual({ valido: true, ca_pem: cert });
    expect(validarCaPemBanco('')).toEqual({ valido: true, ca_pem: '' });

    const chavePrivada = '-----BEGIN PRIVATE KEY-----\nMIIFAKE\n-----END PRIVATE KEY-----';
    expect(validarCaPemBanco(chavePrivada).valido).toBe(false);
    expect(validarCaPemBanco('texto qualquer').valido).toBe(false);
    expect(validarCaPemBanco(`-----BEGIN CERTIFICATE-----\n${'A'.repeat(70_000)}\n-----END CERTIFICATE-----`).valido).toBe(false);
  });

  it('RN-BD-05 e RN-BD-14: schemas Zod validam destino, confirmação forte (senha + TOTP 6 dígitos) e modo de preparo', () => {
    expect(DestinoBancoEntrada.parse(DESTINO_VALIDO).porta).toBe(5432);
    expect(DestinoBancoEntrada.safeParse({ ...DESTINO_VALIDO, porta: 80 }).success).toBe(false);
    expect(DestinoBancoEntrada.safeParse({ ...DESTINO_VALIDO, banco: 'Banco-Invalido!' }).success).toBe(false);
    expect(DestinoBancoEntrada.safeParse({ ...DESTINO_VALIDO, volume_gib: 2 }).success).toBe(false);

    expect(TestarBancoEntrada.parse({ destino: DESTINO_VALIDO }).modo_preparo).toBe('completo');

    // Preparar superadmin não exige TOTP, mas completo exige senha + TOTP
    expect(PrepararBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO, modo_preparo: 'superadmin' }).success).toBe(true);
    expect(PrepararBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO, modo_preparo: 'completo' }).success).toBe(false);
    expect(
      PrepararBancoEntrada.safeParse({
        operacao_id: OPERACAO_ID,
        destino: DESTINO_VALIDO,
        modo_preparo: 'completo',
        senha_master: 'minha-senha',
        codigo_totp: '482 917',
      }).success,
    ).toBe(true);

    // Copiar, Ativar e Reverter exigem senha_master + codigo_totp
    const copia = CopiarBancoEntrada.parse({
      operacao_id: OPERACAO_ID,
      destino: DESTINO_VALIDO,
      confirmar_sobrescrita: true,
      senha_master: 'minha-senha',
      codigo_totp: '482 917',
    });
    expect(copia.codigo_totp).toBe('482917');
    expect(copia.confirmar_sobrescrita).toBe(true);
    expect(CopiarBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO }).success).toBe(false);

    expect(AtivarBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO, senha_master: 'x', codigo_totp: '12345' }).success).toBe(false);
    expect(AtivarBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO, senha_master: 'x', codigo_totp: '123456' }).success).toBe(true);
    expect(ReverterBancoEntrada.safeParse({ senha_master: 'x', codigo_totp: '654321' }).success).toBe(true);
  });

  it('RN-BD-13: sanitizarTextoSemSegredos remove senhas, DSNs, PGPASSWORD e PRIVATE KEY', () => {
    const bruto =
      'erro ao conectar postgres://macuxi_admin:SuperSecreta99@10.42.0.45:5432/macuxierp com PGPASSWORD=SuperSecreta99 e senha SuperSecreta99';
    const limpo = sanitizarTextoSemSegredos(bruto, ['SuperSecreta99']);
    expect(limpo).not.toContain('SuperSecreta99');
    expect(limpo).not.toContain('postgres://macuxi_admin');
    expect(limpo).toContain('postgresql://[oculto]');
    expect(limpo).toContain('PGPASSWORD=[oculto]');
  });
});
