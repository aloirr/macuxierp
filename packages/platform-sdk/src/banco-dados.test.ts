import { describe, expect, it } from 'vitest';
import {
  ACOES_BANCO_DADOS_PLATAFORMA,
  ACOES_PLATAFORMA,
  ASSUNTO_DA_ACAO_PLATAFORMA,
  AtivarBancoEntrada,
  CAMINHOS_BANCO_DADOS_PLATAFORMA,
  CopiarBancoEntrada,
  DestinoBancoEntrada,
  InspecionarBancoEntrada,
  InspecionarBancoResposta,
  PERMISSOES_PLATAFORMA,
  PrepararBancoEntrada,
  ReverterBancoEntrada,
  TestarBancoEntrada,
  TestarBancoResposta,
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
  it('RN-BD-01: permissão plataforma.banco_dados e as 8 ações são exclusivas do Master', () => {
    expect(PERMISSOES_PLATAFORMA).toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('superadmin')).toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('consulta_equipe')).not.toContain('plataforma.banco_dados');
    expect(CAMINHOS_BANCO_DADOS_PLATAFORMA.inspecionar).toBe('/banco/inspecionar');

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

  it('RN-BD-05 e RN-BD-14: schemas Zod validam destino, confirmação forte (senha + TOTP 6 dígitos), banco_origem e multibanco', () => {
    expect(DestinoBancoEntrada.parse(DESTINO_VALIDO).porta).toBe(5432);
    expect(DestinoBancoEntrada.safeParse({ ...DESTINO_VALIDO, porta: 80 }).success).toBe(false);
    expect(DestinoBancoEntrada.safeParse({ ...DESTINO_VALIDO, banco: 'Banco-Invalido!' }).success).toBe(false);
    expect(DestinoBancoEntrada.safeParse({ ...DESTINO_VALIDO, volume_gib: 2 }).success).toBe(false);

    expect(TestarBancoEntrada.parse({ destino: DESTINO_VALIDO }).modo_preparo).toBe('completo');

    // Inspecionar valida destino e banco_alvo opcional (sem exigir senha do Master)
    expect(InspecionarBancoEntrada.safeParse({ destino: DESTINO_VALIDO }).success).toBe(true);
    expect(InspecionarBancoEntrada.parse({ destino: DESTINO_VALIDO, banco_alvo: 'macuxierp_hml' }).banco_alvo).toBe('macuxierp_hml');
    expect(InspecionarBancoEntrada.safeParse({ destino: DESTINO_VALIDO, banco_alvo: 'INVALIDO!' }).success).toBe(false);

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

    // Copiar, Ativar e Reverter exigem senha_master + codigo_totp; Copiar aceita banco_origem opcional
    const copia = CopiarBancoEntrada.parse({
      operacao_id: OPERACAO_ID,
      destino: DESTINO_VALIDO,
      banco_origem: 'macuxierp_prod',
      confirmar_sobrescrita: true,
      senha_master: 'minha-senha',
      codigo_totp: '482 917',
    });
    expect(copia.codigo_totp).toBe('482917');
    expect(copia.confirmar_sobrescrita).toBe(true);
    expect(copia.banco_origem).toBe('macuxierp_prod');
    expect(
      CopiarBancoEntrada.safeParse({
        operacao_id: OPERACAO_ID,
        destino: DESTINO_VALIDO,
        banco_origem: 'Banco-Ruim!',
        senha_master: 'minha-senha',
        codigo_totp: '482917',
      }).success,
    ).toBe(false);
    expect(CopiarBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO }).success).toBe(false);

    expect(AtivarBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO, senha_master: 'x', codigo_totp: '12345' }).success).toBe(false);
    expect(AtivarBancoEntrada.safeParse({ operacao_id: OPERACAO_ID, destino: DESTINO_VALIDO, senha_master: 'x', codigo_totp: '123456' }).success).toBe(true);
    expect(ReverterBancoEntrada.safeParse({ senha_master: 'x', codigo_totp: '654321' }).success).toBe(true);

    // Respostas multibanco (retrocompatível no TestarBancoResposta e completo em InspecionarBancoResposta)
    const insp = InspecionarBancoResposta.parse({
      ok: true,
      host: DESTINO_VALIDO.host,
      porta: 5432,
      banco_selecionado: 'macuxierp',
      versao_pg: '16.6',
      tls: true,
      tls_verificado: false,
      latencia_ms: 8,
      bancos_destino: [
        {
          nome: 'macuxierp',
          tamanho_bytes: 1024 * 1024,
          tabelas_qtd: 42,
          ultima_migracao: '0140_ia.sql',
          rls_violacoes: 0,
          situacao: 'pronto',
        },
      ],
      bancos_origem: ['macuxierp', 'macuxierp_hml'],
      maiores_tabelas: [{ schema: 'fiscal', tabela: 'nfe_xml', tamanho_bytes: 512000, linhas_estimadas: 1200 }],
      atualizado_em_utc: '2026-12-07T10:00:00.000Z',
    });
    expect(insp.bancos_destino).toHaveLength(1);
    expect(
      TestarBancoResposta.safeParse({
        ok: true,
        operacao_id: OPERACAO_ID,
        expira_em_utc: '2026-12-07T10:30:00.000Z',
        diagnostico: {
          versao_pg: '16.6',
          tls: true,
          tls_verificado: false,
          latencia_ms: 8,
          createdb: true,
          createrole: true,
          rota_dev: 'eth0',
          banco_existe: true,
          destino_tem_dados: true,
          tabelas_existentes: 42,
          espaco_livre_bytes: 40 * 1024 ** 3,
          tamanho_origem_bytes: 1024 ** 3,
          espaco_suficiente: true,
        },
        bancos_destino: insp.bancos_destino,
        bancos_origem: insp.bancos_origem,
      }).success,
    ).toBe(true);
  });

  it('BD-04 e BD-05: ProgressoOperacaoBanco aceita erro_worker e SituacaoBancoInspecionado cobre todas as situações reais', async () => {
    const { ProgressoOperacaoBanco, SituacaoBancoInspecionado } = await import('./index');
    for (const sit of ['vazio', 'incompleto', 'preparado', 'com_dados', 'outro_sistema', 'historico_ilegivel', 'rls_pendente', 'inacessivel']) {
      expect(SituacaoBancoInspecionado.parse(sit)).toBe(sit);
    }
    const prog = ProgressoOperacaoBanco.parse({
      operacao_id: OPERACAO_ID,
      tipo: 'copiar',
      status: 'falhou',
      etapa_atual: 3,
      total_etapas: 4,
      etapas: [
        { numero: 1, titulo: 'Validar destino', status: 'concluida' },
        { numero: 2, titulo: 'Pausar workers', status: 'concluida' },
        { numero: 3, titulo: 'Papéis e cópia', status: 'falhou', detalhe: 'pg_restore interrompido' },
        { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente' },
      ],
      pronto_para_ativar: false,
      worker_retomado: false,
      erro_codigo: 'FALHA_COPIA',
      erro_mensagem: 'pg_restore interrompido',
      erro_worker: 'Serviço macuxierp-worker não atingiu estado running.',
      atualizado_em_utc: '2026-12-07T12:00:00.000Z',
    });
    expect(prog.erro_worker).toBe('Serviço macuxierp-worker não atingiu estado running.');
    expect(prog.worker_retomado).toBe(false);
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

  it('virada resiliente: UltimaViradaBanco valida resultados e StatusBancoResposta aceita campos novos opcionalmente', async () => {
    const { StatusBancoResposta, UltimaViradaBanco } = await import('./index');
    const viradaOk = UltimaViradaBanco.parse({
      tipo: 'ativar',
      resultado: 'ok',
      host: '10.42.0.45',
      porta: 5432,
      banco: 'macuxierp',
      motivo: null,
      concluida_em_utc: '2026-12-07T18:00:00.000Z',
    });
    expect(viradaOk.resultado).toBe('ok');

    const viradaRollback = UltimaViradaBanco.parse({
      tipo: 'ativar',
      resultado: 'rollback_executado',
      host: '10.42.0.45',
      porta: 5432,
      banco: 'macuxierp',
      motivo: 'Validação de /v1/saude excedeu 30 s.',
      concluida_em_utc: '2026-12-07T18:01:00.000Z',
    });
    expect(viradaRollback.resultado).toBe('rollback_executado');

    expect(
      UltimaViradaBanco.safeParse({
        tipo: 'reverter',
        resultado: 'falhou',
        host: '10.42.0.18',
        porta: 5432,
        banco: 'macuxierp',
        motivo: 'Banco anterior indisponível',
        concluida_em_utc: '2026-12-07T18:02:00.000Z',
      }).success,
    ).toBe(true);

    const statusBase = {
      conexao: { conectado: true, latencia_ms: 4, pool_app: 10, pool_worker: 5 },
      servidor: {
        origem: 'superadmin' as const,
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp',
        versao_pg: '16.6',
        tls_ativo: true,
        tls_modo: 'require' as const,
        tls_versao: 'TLSv1.3',
      },
      uso: {
        tamanho_bytes: 1024,
        volume_gib: 20,
        percentual_uso: 0.1,
        conexoes_ativas: 2,
        conexoes_totais: 6,
        conexoes_maximas: 100,
      },
      migracoes: { ultima_migracao: '0145.sql', aplicada_em_utc: '2026-12-07T10:00:00.000Z' },
      backup: { ultimo_em_utc: null, situacao: 'indisponivel' as const },
      maiores_tabelas: [],
      papeis: [],
      pg_auth_members_ok: true,
      controlador_disponivel: true,
      reversao_disponivel: true,
      banco_anterior: null,
      atualizado_em_utc: '2026-12-07T18:05:00.000Z',
    };

    // Retrocompatível sem os novos campos (inclusive sem admin_usuario)
    expect(StatusBancoResposta.safeParse(statusBase).success).toBe(true);
    expect(StatusBancoResposta.parse(statusBase).servidor.admin_usuario).toBeUndefined();
    // Com admin_usuario opcional preenchido e com string vazia recusada
    const comAdminUsuario = StatusBancoResposta.parse({
      ...statusBase,
      servidor: { ...statusBase.servidor, admin_usuario: 'macuxi_admin' },
    });
    expect(comAdminUsuario.servidor.admin_usuario).toBe('macuxi_admin');
    expect(
      StatusBancoResposta.safeParse({
        ...statusBase,
        servidor: { ...statusBase.servidor, admin_usuario: '' },
      }).success,
    ).toBe(false);
    // Com os novos campos preenchidos e com ultima_virada null
    const parsed = StatusBancoResposta.parse({
      ...statusBase,
      operacao_vm_em_andamento: true,
      ultima_virada: viradaRollback,
    });
    expect(parsed.operacao_vm_em_andamento).toBe(true);
    expect(parsed.ultima_virada).toEqual(viradaRollback);
    expect(StatusBancoResposta.parse({ ...statusBase, operacao_vm_em_andamento: false, ultima_virada: null }).ultima_virada).toBeNull();
  });
});
