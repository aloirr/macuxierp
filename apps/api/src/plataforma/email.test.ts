import { describe, expect, it, vi } from 'vitest';
import {
  AAD_MAIL_RESEND,
  decifrarCampo,
  derivarSubchave,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
  permiteAcaoPlataforma,
  type ContextoPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { pluginEmailPlataforma, verificarDominioResendHttp } from './email';

const CHAVE_MAIL = Buffer.from('f'.repeat(64), 'hex');
const ID_CONTA = '11111111-1111-4111-8111-111111111111';
const ID_CAIXA = '22222222-2222-4222-8222-222222222222';

const PAINEL_BASE = {
  contas: [
    {
      id: ID_CONTA,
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
  ],
  caixas_compartilhadas: [
    {
      id: ID_CAIXA,
      nome: 'Suporte Macuxi',
      email: 'suporte@macuxifdv.com.br',
      assinatura_nome: 'Suporte Macuxi',
      assinatura_texto: '',
      assinatura_html: '',
      ativa: true,
      membros: [{ conta_id: ID_CONTA, nome: 'João Silva', email: 'joao@macuxifdv.com.br', papel: 'envio' }],
    },
  ],
  config: {
    dominio: 'macuxifdv.com.br',
    api_key_configurada: true,
    api_key_mascara: 're_••••••••••••••••••••8f2a',
    webhook_secret_configurado: true,
    webhook_secret_mascara: 'whsec_••••••••••••••••••••3c91',
    aviso_externo_email: 'alertas@macuxifdv.com.br',
    assinatura_padrao_texto: 'Macuxi ERP',
    assinatura_padrao_html: '',
    limite_diario: 100,
    limite_mensal: 3000,
    dominio_verificado: true,
    mx_ativo: true,
    ultimo_teste_em: '2026-12-05T20:00:00.000Z',
    ultimo_teste_ok: true,
    ultimo_teste_mensagem: 'Conexão confirmada.',
  },
  metricas: { envios_hoje: 42, envios_mes: 684, entregues_30d: 220, bounces_30d: 2 },
  ultimos_eventos: [],
};

function contexto(consultar: (sql: string, params?: readonly unknown[]) => Promise<unknown[]>): ContextoPlataforma {
  const tx = { consultar } as unknown as Transacao;
  return {
    sessao: { superadmin_id: '5a000000-0000-4000-8000-000000000001', sessao_id: '5a000000-0000-4000-8000-000000000002' },
    tx,
    request_id: 'req-email-test',
    agora: new Date('2026-12-05T20:05:00.000Z'),
    auditar: vi.fn(),
  };
}

describe('pluginEmailPlataforma (/v1/plataforma/email/*, ADR 0029)', () => {
  it('todas as rotas são exclusivas do Master (superadmin)', () => {
    const plugin = pluginEmailPlataforma({ chaveMail: CHAVE_MAIL });
    expect(plugin.rotas.length).toBe(17);
    for (const r of plugin.rotas) {
      expect(permiteAcaoPlataforma('superadmin', r.acao)).toBe(true);
      expect(permiteAcaoPlataforma('administrador', r.acao)).toBe(false);
      expect(permiteAcaoPlataforma('consulta_equipe', r.acao)).toBe(false);
    }
  });

  it('PUT /email/config cifra API Key e Webhook Secret com HKDF + AES-256-GCM sem vazar segredos na resposta', async () => {
    const chamadas: Array<{ sql: string; params: readonly unknown[] }> = [];
    const plugin = pluginEmailPlataforma({ chaveMail: CHAVE_MAIL });
    const rota = plugin.rotas.find((r) => r.metodo === 'PUT' && r.caminho === '/email/config')!;

    const segredoApi = 're_segredo_super_confidencial_8f2a';
    const segredoWh = 'whsec_segredo_super_confidencial_3c91';

    const res = await rota.executar(
      contexto(async (sql, params = []) => {
        chamadas.push({ sql, params });
        if (sql.includes('mail_painel')) return [{ p: PAINEL_BASE }];
        return [{}];
      }),
      {
        corpo: {
          dominio: 'macuxifdv.com.br',
          api_key: segredoApi,
          webhook_secret: segredoWh,
          aviso_externo_email: 'alertas@macuxifdv.com.br',
          limite_diario: 100,
          limite_mensal: 3000,
        },
        consulta: undefined,
        params: {},
        cabecalhos: {},
      },
    );

    expect(res.status).toBe(200);
    expect(res.cabecalhos?.['cache-control']).toContain('no-store');
    expect(JSON.stringify(res.corpo)).not.toContain(segredoApi);
    expect(JSON.stringify(res.corpo)).not.toContain(segredoWh);

    const salvar = chamadas.find((c) => c.sql.includes('mail_config_salvar'))!;
    const apiBuf = salvar.params[1] as Buffer;
    const whBuf = salvar.params[3] as Buffer;
    expect(Buffer.isBuffer(apiBuf)).toBe(true);
    expect(Buffer.isBuffer(whBuf)).toBe(true);

    // Decifra usando as subchaves corretas
    expect(
      decifrarCampo({
        chave: derivarSubchave(CHAVE_MAIL, FINALIDADE_MAIL_RESEND_API_KEY),
        tenantId: AAD_MAIL_RESEND,
        cifrado: apiBuf,
      }).toString('utf8'),
    ).toBe(segredoApi);
    expect(
      decifrarCampo({
        chave: derivarSubchave(CHAVE_MAIL, FINALIDADE_MAIL_RESEND_WEBHOOK),
        tenantId: AAD_MAIL_RESEND,
        cifrado: whBuf,
      }).toString('utf8'),
    ).toBe(segredoWh);
    expect(salvar.params[2]).toBe('re_••••••••••••••••••••8f2a');
    expect(salvar.params[4]).toBe('whsec_••••••••••••••••••••3c91');
  });

  it('sem MACUXIERP_CHAVE_MAIL, salvar chaves ou testar conexão responde 503 COFRE_MAIL_INDISPONIVEL', async () => {
    const plugin = pluginEmailPlataforma({ chaveMail: null });
    const rotaSalvar = plugin.rotas.find((r) => r.metodo === 'PUT' && r.caminho === '/email/config')!;
    await expect(
      rotaSalvar.executar(contexto(async () => []), {
        corpo: { dominio: 'macuxifdv.com.br', api_key: 're_teste_12345678', limite_diario: 100, limite_mensal: 3000 },
        consulta: undefined,
        params: {},
        cabecalhos: {},
      }),
    ).rejects.toMatchObject({ status: 503, codigo: 'COFRE_MAIL_INDISPONIVEL' });
  });

  it('POST /email/config/testar decifra em memória, consulta Resend via dublê e registra status sem vazar a chave', async () => {
    const segredoApi = 're_teste_mock_9999';
    const cifrada = Buffer.from(
      (await import('@macuxierp/platform-sdk')).cifrarCampo({
        chave: derivarSubchave(CHAVE_MAIL, FINALIDADE_MAIL_RESEND_API_KEY),
        tenantId: AAD_MAIL_RESEND,
        claro: segredoApi,
      }),
    );
    const verificar = vi.fn().mockResolvedValue({
      ok: true,
      dominio_verificado: true,
      mx_ativo: true,
      mensagem: 'Conexão confirmada. Domínio macuxifdv.com.br verificado no Resend.',
    });
    const plugin = pluginEmailPlataforma({ chaveMail: CHAVE_MAIL, verificarDominioResend: verificar });
    const rota = plugin.rotas.find((r) => r.metodo === 'POST' && r.caminho === '/email/config/testar')!;

    const res = await rota.executar(
      contexto(async (sql) => {
        if (sql.includes('mail_config_ler_cifrada')) {
          return [{ dominio: 'macuxifdv.com.br', api_key_cifrada: cifrada }];
        }
        return [{}];
      }),
      { corpo: undefined, consulta: undefined, params: {}, cabecalhos: {} },
    );

    expect(verificar).toHaveBeenCalledWith({ apiKey: segredoApi, dominio: 'macuxifdv.com.br' });
    expect(res.status).toBe(200);
    expect(res.corpo).toMatchObject({ ok: true, dominio_verificado: true, mx_ativo: true });
    expect(JSON.stringify(res.corpo)).not.toContain(segredoApi);
  });

  it('verificarDominioResendHttp interpreta resposta do Resend com dublê de fetch (sem rede)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            name: 'macuxifdv.com.br',
            status: 'verified',
            records: [{ type: 'MX', status: 'verified' }],
          },
        ],
      }),
    });
    const r = await verificarDominioResendHttp(
      { apiKey: 're_ficticia_1234', dominio: 'macuxifdv.com.br' },
      fetchMock as unknown as typeof fetch,
    );
    expect(r).toMatchObject({ ok: true, dominio_verificado: true, mx_ativo: true });

    const fetch401 = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    const r401 = await verificarDominioResendHttp(
      { apiKey: 're_invalida_0000', dominio: 'macuxifdv.com.br' },
      fetch401 as unknown as typeof fetch,
    );
    expect(r401.ok).toBe(false);
    expect(r401.mensagem).not.toContain('re_invalida_0000');
  });

  it('POST /email/contas usa primeira senha padrão macuxi@email e grava email_secundario com no-store', async () => {
    const hashSenha = vi.fn().mockResolvedValue('$argon2id$v=19$m=19456,t=2,p=1$sal$hashficticio');
    const chamadas: Array<{ sql: string; params: readonly unknown[] }> = [];
    const plugin = pluginEmailPlataforma({
      chaveMail: CHAVE_MAIL,
      hashSenha,
    });
    const rota = plugin.rotas.find((r) => r.metodo === 'POST' && r.caminho === '/email/contas')!;

    const res = await rota.executar(
      contexto(async (sql, params = []) => {
        chamadas.push({ sql, params });
        return [{ id: ID_CONTA }];
      }),
      {
        corpo: {
          nome: 'Camila Nogueira',
          email: 'camila@macuxifdv.com.br',
          email_secundario: 'camila.pessoal@exemplo.invalid',
          assinatura_texto: '',
          assinatura_html: '',
        },
        consulta: undefined,
        params: {},
        cabecalhos: {},
      },
    );

    expect(hashSenha).toHaveBeenCalledWith('macuxi@email');
    expect(res.status).toBe(201);
    expect(res.cabecalhos?.['cache-control']).toContain('no-store');
    expect(res.corpo).toEqual({
      id: ID_CONTA,
      email: 'camila@macuxifdv.com.br',
      senha_temporaria: 'macuxi@email',
    });
    expect(chamadas[0]?.params[6]).toBe('camila.pessoal@exemplo.invalid');
  });

  it('PATCH /email/contas/:id atualiza ou limpa email_secundario corretamente', async () => {
    const chamadas: Array<{ sql: string; params: readonly unknown[] }> = [];
    const plugin = pluginEmailPlataforma({ chaveMail: CHAVE_MAIL });
    const rota = plugin.rotas.find((r) => r.metodo === 'PATCH' && r.caminho === '/email/contas/:id')!;

    await rota.executar(
      contexto(async (sql, params = []) => {
        chamadas.push({ sql, params });
        return [{}];
      }),
      {
        corpo: { email_secundario: 'novo.sec@exemplo.invalid' },
        consulta: undefined,
        params: { id: ID_CONTA },
        cabecalhos: {},
      },
    );
    expect(chamadas[0]?.params[6]).toBe('novo.sec@exemplo.invalid');
    expect(chamadas[0]?.params[7]).toBe(false);

    await rota.executar(
      contexto(async (sql, params = []) => {
        chamadas.push({ sql, params });
        return [{}];
      }),
      {
        corpo: { email_secundario: '' },
        consulta: undefined,
        params: { id: ID_CONTA },
        cabecalhos: {},
      },
    );
    expect(chamadas[1]?.params[6]).toBeNull();
    expect(chamadas[1]?.params[7]).toBe(true);
  });
});
