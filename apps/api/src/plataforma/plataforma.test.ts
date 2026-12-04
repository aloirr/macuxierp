/** Peças puras do portal `/config` na API (T-0050, ADR 0012 §4 e §6; cargas da T-0058): SQLSTATE → HTTP e limite de login por IP. */
import { CODIGO_EMAIL_EM_USO, CODIGO_EMAIL_EQUIPE_EM_USO, CODIGO_ULTIMO_ADMIN_EQUIPE, CODIGOS_ESTADO_MUDOU_ZERAR, ErroApi, MENSAGEM_EMAIL_EM_USO, MENSAGEM_EMAIL_EQUIPE_EM_USO, MENSAGEM_ULTIMO_ADMIN_EQUIPE, MENSAGEM_SEM_CREDENCIAL_FDV, MENSAGENS_CARGA_PORTAL } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { MSG_SEM_LICENCA } from '@macuxierp/integracao-fdv/contracts';
import { erroDaPlataforma, SQLSTATES_EQUIPE } from './erros';
import { chaveEmail, LimitePorChave, novosLimitesEsqueci } from './limite-ip';

const pg = (code: string, message = 'empresa "Fulano de Tal" não encontrada') => Object.assign(new Error(message), { code });

describe('erroDaPlataforma (ADR 0012 §4)', () => {
  it.each([
    ['MXS01', 401, 'NAO_AUTENTICADO'],
    ['P0002', 404, 'NAO_ENCONTRADO'],
    ['23505', 409, 'CONFLITO'],
    ['23514', 422, 'REGRA_PLATAFORMA'],
  ])('%s vira %i %s com mensagem fixa, sem o texto do banco', (code, status, codigo) => {
    const e = erroDaPlataforma(pg(code));
    expect(e).toBeInstanceOf(ErroApi);
    expect(e).toMatchObject({ status, codigo });
    expect((e as ErroApi).message).not.toContain('Fulano');
  });

  it('ADR 0021 §1: o 23505 do e-mail já usado (exigir_email_livre da 0079 ou o índice usuario_email_global_uq) vira o email_em_uso do SDK', () => {
    const esperado = { status: 409, codigo: 'CONFLITO', message: MENSAGEM_EMAIL_EM_USO, campos: { email: MENSAGEM_EMAIL_EM_USO }, detalhes: { codigo: CODIGO_EMAIL_EM_USO } };
    expect(erroDaPlataforma(pg('23505', 'email_em_uso'))).toMatchObject(esperado);
    expect(erroDaPlataforma(Object.assign(pg('23505', 'duplicate key value violates unique constraint'), { constraint: 'usuario_email_global_uq' }))).toMatchObject(esperado);
    // outro 23505 (slug, administrador já existente) segue o conflito genérico
    expect(erroDaPlataforma(Object.assign(pg('23505'), { constraint: 'tenant_slug_key' }))).toMatchObject({ status: 409, codigo: 'CONFLITO', message: 'Conflito com um registro existente' });
  });

  it('T-0140-B (0093): último administrador é 409 ULTIMO_ADMIN_EQUIPE, e-mail repetido na equipe é 409 com o código do e-mail, ator sem perfil é 403; nunca o texto do banco', () => {
    expect(erroDaPlataforma(pg(SQLSTATES_EQUIPE.ultimoAdmin))).toMatchObject({ status: 409, codigo: CODIGO_ULTIMO_ADMIN_EQUIPE, message: MENSAGEM_ULTIMO_ADMIN_EQUIPE });
    const email = { status: 409, codigo: 'CONFLITO', message: MENSAGEM_EMAIL_EQUIPE_EM_USO, detalhes: { codigo: CODIGO_EMAIL_EQUIPE_EM_USO } };
    expect(erroDaPlataforma(pg(SQLSTATES_EQUIPE.emailEmUso))).toMatchObject(email);
    expect(erroDaPlataforma(Object.assign(pg('23505'), { constraint: 'superadmin_email_uq' }))).toMatchObject(email);
    expect(erroDaPlataforma(pg(SQLSTATES_EQUIPE.semPermissao))).toMatchObject({ status: 403, codigo: 'PERFIL_SEM_PERMISSAO' });
    for (const c of Object.values(SQLSTATES_EQUIPE)) expect((erroDaPlataforma(pg(c)) as ErroApi).message).not.toContain('Fulano');
  });

  it.each([
    ['MXI01', MENSAGEM_SEM_CREDENCIAL_FDV],
    ['MXI02', 'A credencial mudou; recarregue a página.'],
    ['MXI03', 'O estado mudou; recarregue a página.'],
  ])('%s (0038, ADR 0013 §2) vira 409 CONFLITO com mensagem fixa', (code, mensagem) => {
    const e = erroDaPlataforma(pg(code));
    expect(e).toBeInstanceOf(ErroApi);
    expect(e).toMatchObject({ status: 409, codigo: 'CONFLITO', message: mensagem });
    expect((e as ErroApi).detalhes).toBeUndefined();
  });

  it.each(['entidade_desabilitada', 'lote_em_voo', 'sem_pausa'])('MXI03 com DETAIL %s leva só o código do domain em detalhes.codigo', (detail) => {
    const e = erroDaPlataforma(Object.assign(pg('MXI03'), { detail }));
    expect(e).toMatchObject({ status: 409, codigo: 'CONFLITO', detalhes: { codigo: detail } });
  });

  it('MXI03 com DETAIL fora da lista não ecoa o texto do banco', () => {
    expect((erroDaPlataforma(Object.assign(pg('MXI03'), { detail: 'entidade_ligada' })) as ErroApi).detalhes).toBeUndefined();
    const e = erroDaPlataforma(Object.assign(pg('MXI03'), { detail: 'cliente Fulano de Tal' })) as ErroApi;
    expect(e.detalhes).toBeUndefined();
    expect(JSON.stringify({ m: e.message, d: e.detalhes })).not.toContain('Fulano');
  });

  it.each([
    ['empresa_inativa', 'A empresa precisa estar ativa.'],
    ['modulo_desligado', MSG_SEM_LICENCA],
  ])('MXI04 (0039) com DETAIL %s vira 422 RN-CORE-02 com o motivo em detalhes.codigo e o texto do motivo (RD-2324)', (detail, message) => {
    const e = erroDaPlataforma(Object.assign(pg('MXI04'), { detail }));
    expect(e).toBeInstanceOf(ErroApi);
    expect(e).toMatchObject({ status: 422, codigo: 'RN-CORE-02', message, detalhes: { codigo: detail } });
  });

  it('RD-2340: o texto do MXI04 sem licença é o do catálogo da integração (MSG_SEM_LICENCA), sem cópia na API', async () => {
    const { readFileSync } = await import('node:fs');
    expect(erroDaPlataforma(Object.assign(pg('MXI04'), { detail: 'modulo_desligado' }))).toMatchObject({ message: MSG_SEM_LICENCA });
    expect(readFileSync(new URL('./erros.ts', import.meta.url), 'utf8')).not.toContain('Integração FDV sem licença');
  });

  it('MXI04 com DETAIL fora da lista não ecoa o texto do banco', () => {
    const e = erroDaPlataforma(Object.assign(pg('MXI04'), { detail: 'cliente Fulano de Tal' })) as ErroApi;
    expect(e).toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: MSG_SEM_LICENCA });
    expect(e.detalhes).toBeUndefined();
    expect(JSON.stringify({ m: e.message, d: e.detalhes })).not.toContain('Fulano');
  });

  it('23514 da 0038 (empresa fora de ativo, módulo desligado) segue 422 REGRA_PLATAFORMA', () => {
    for (const m of ['empresa fora de ativo', 'módulo integracao-fdv desligado na empresa']) {
      expect(erroDaPlataforma(pg('23514', m))).toMatchObject({ status: 422, codigo: 'REGRA_PLATAFORMA', message: 'Pedido recusado pelas regras da plataforma' });
    }
  });

  it('MXC01 (carga do portal, T-0058) vira 409 CONFLITO com mensagem e código fixos, sem o DETAIL do banco', () => {
    const e = erroDaPlataforma(Object.assign(pg('MXC01'), { detail: 'cliente Fulano de Tal' })) as ErroApi;
    expect(e).toBeInstanceOf(ErroApi);
    expect(e).toMatchObject({
      status: 409,
      codigo: 'CONFLITO',
      message: 'Já há uma carga em andamento nesta empresa.',
      detalhes: { codigo: 'carga_em_andamento' },
    });
    expect(JSON.stringify({ m: e.message, d: e.detalhes })).not.toContain('Fulano');
  });

  it.each(CODIGOS_ESTADO_MUDOU_ZERAR)('MXC03 do zerar (0043, RN-CAD-10) com DETAIL %s vira 409 "os dados mudaram" com o DETAIL em detalhes.codigo', (detail) => {
    const e = erroDaPlataforma(Object.assign(pg('MXC03'), { detail, hint: 'cliente' })) as ErroApi;
    expect(e).toMatchObject({ status: 409, codigo: 'CONFLITO', message: MENSAGENS_CARGA_PORTAL.estadoMudouZerar, detalhes: { codigo: detail } });
  });

  it('MXC03 com DETAIL fora da lista fechada vira 409 sem código', () => {
    for (const detail of ['cliente Fulano de Tal', undefined]) {
      const e = erroDaPlataforma(Object.assign(pg('MXC03'), { detail })) as ErroApi;
      expect(e).toMatchObject({ status: 409, codigo: 'CONFLITO', message: MENSAGENS_CARGA_PORTAL.estadoMudouZerar });
      expect(e.detalhes).toBeUndefined();
    }
  });

  it.each(['empresa_inativa', 'modulo_desligado'])('MXC04 (carga do portal) com DETAIL %s vira 422 RN-CORE-02 com o motivo em detalhes.codigo', (detail) => {
    const e = erroDaPlataforma(Object.assign(pg('MXC04'), { detail }));
    expect(e).toBeInstanceOf(ErroApi);
    expect(e).toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: 'A empresa precisa estar ativa e com o módulo Cadastros licenciado.', detalhes: { codigo: detail } });
  });

  it('MXC04 com DETAIL fora da lista fechada não ecoa o texto do banco', () => {
    for (const detail of ['cliente Fulano de Tal', 'carga_em_andamento', undefined]) {
      const e = erroDaPlataforma(Object.assign(pg('MXC04'), { detail })) as ErroApi;
      expect(e).toMatchObject({ status: 422, codigo: 'RN-CORE-02' });
      expect(e.detalhes).toBeUndefined();
      expect(e.message).not.toContain('Fulano');
    }
  });

  it('o resto segue como está (ErroApi do plugin, erro de programação → 500)', () => {
    const api = new ErroApi(422, 'RN-CORE-02', 'x');
    expect(erroDaPlataforma(api)).toBe(api);
    const outro = pg('42501');
    expect(erroDaPlataforma(outro)).toBe(outro);
  });
});

describe('LimitePorChave do login por IP (ADR 0012 §6)', () => {
  it('10 tentativas por IP em 15 min; a 11ª é recusada; a janela vence; IPs são independentes', () => {
    const l = new LimitePorChave(10, 15 * 60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(l.registrar('1.1.1.1', t0 + i).permitido).toBe(true);
    expect(l.registrar('1.1.1.1', t0 + 11).permitido).toBe(false);
    expect(l.registrar('2.2.2.2', t0 + 11).permitido).toBe(true);
    expect(l.registrar('1.1.1.1', t0 + 15 * 60_000).permitido).toBe(true);
  });

  it('não cresce sem fim: a limpeza tira as janelas vencidas', () => {
    const l = new LimitePorChave(10, 1000, 100);
    for (let i = 0; i < 150; i++) l.registrar(`ip-${i}`, 0);
    l.registrar('novo', 5000);
    expect(l.tamanho).toBeLessThanOrEqual(51);
  });
});

describe('LimitePorChave do pedido de senha temporária (T-0076)', () => {
  const t0 = 5_000_000;

  it('20 pedidos por IP a cada 15 min: o 21º é recusado com retry_after_s até a janela vencer', () => {
    const l = novosLimitesEsqueci().ip;
    for (let i = 0; i < 20; i++) expect(l.registrar('10.0.0.1', t0 + i * 1000).permitido).toBe(true);
    expect(l.registrar('10.0.0.1', t0 + 60_000)).toEqual({ permitido: false, retry_after_s: 14 * 60 });
    expect(l.registrar('10.0.0.1', t0 + 15 * 60_000 - 1500)).toEqual({ permitido: false, retry_after_s: 2 });
    expect(l.registrar('10.0.0.2', t0 + 60_000).permitido).toBe(true);
    expect(l.registrar('10.0.0.1', t0 + 15 * 60_000).permitido).toBe(true);
  });

  it('a chave é o SHA-256 (hex): o e-mail em claro nunca fica no Map', () => {
    const l = new LimitePorChave(3, 60_000);
    l.registrar(chaveEmail('Pessoa@Exemplo.com'), t0);
    const [chave] = l.chaves();
    expect(chave).toMatch(/^[0-9a-f]{64}$/);
    expect(l.chaves().join()).not.toMatch(/exemplo|pessoa|@/i);
    expect(chaveEmail(' pessoa@exemplo.com')).toBe(chave);
  });

  it('excedido consulta sem contar (o login da tela única conta só as falhas)', () => {
    const l = new LimitePorChave(2, 60_000);
    expect(l.excedido('1.1.1.1', t0)).toEqual({ permitido: true, retry_after_s: 0 });
    l.registrar('1.1.1.1', t0);
    expect(l.excedido('1.1.1.1', t0 + 1000).permitido).toBe(true);
    l.registrar('1.1.1.1', t0 + 1000);
    expect(l.excedido('1.1.1.1', t0 + 2000)).toEqual({ permitido: false, retry_after_s: 58 });
    expect(l.excedido('1.1.1.1', t0 + 60_000).permitido).toBe(true);
  });
});

describe('criarPluginPlataformaApiRest (T-0168 Fase 3C): constraint nome_ativo_uq, empresa suspensa e auditoria no testar webhook', () => {
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';
  const CRED_ID = '22222222-2222-4222-8222-222222222222';
  const WEBHOOK_ID = '33333333-3333-4333-8333-333333333333';
  const ENTREGA_ID = '44444444-4444-4444-8444-444444444444';
  const SA_ID = '55555555-5555-4555-8555-555555555555';
  const SESSAO_ID = '66666666-6666-4666-8666-666666666666';
  const AGORA = new Date('2026-12-04T12:00:00.000Z');
  const ISO = '2026-12-04T12:00:00.000Z';

  it('traduz 23505 da constraint api_credencial_tenant_nome_ativo_uq para 409 CONFLITO nome_em_uso', async () => {
    const { criarPluginPlataformaApiRest } = await import('./api-rest');
    const plugin = criarPluginPlataformaApiRest({ pepper: Buffer.alloc(32, 1), chaveIntegracao: Buffer.alloc(32, 2) });
    const rotaCriar = plugin.rotas.find((r) => r.metodo === 'POST' && r.acao === 'plataforma.api.credencial.criar')!;
    const tx = {
      consultar: async () => {
        throw Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'api_credencial_tenant_nome_ativo_uq',
        });
      },
    };
    if (rotaCriar.transacoes === 'por_etapa') throw new Error('esperava rota comum');
    await expect(
      rotaCriar.executar(
        {
          sessao: { superadmin_id: SA_ID, sessao_id: SESSAO_ID },
          tx: tx as never,
          request_id: 'req-1',
          agora: AGORA,
          auditar: async () => undefined,
        },
        {
          params: { id: TENANT_ID },
          corpo: { conector_id: 'con-1', nome: 'ERP Principal', escopos: ['produtos:ler'] },
          consulta: undefined,
          cabecalhos: {},
          arquivos: {},
        },
      ),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO', detalhes: { codigo: 'nome_em_uso' } });
  });

  it('POST .../webhooks/:webhookId/testar recusa empresa suspensa (422 RN-CORE-02 empresa_inativa) e audita sucesso sem vazar URL ou segredo', async () => {
    const { criarPluginPlataformaApiRest } = await import('./api-rest');
    const plugin = criarPluginPlataformaApiRest({ pepper: Buffer.alloc(32, 1), chaveIntegracao: Buffer.alloc(32, 2) });
    const rotaTestar = plugin.rotas.find((r) => r.metodo === 'POST' && r.acao === 'plataforma.api.webhook.testar')!;
    if (rotaTestar.transacoes !== 'por_etapa') throw new Error('esperava rota por_etapa');

    const urlInterna = 'https://segredo.interno.exemplo.com/hook-privado?token=abc';
    const webhookResumo = {
      id: WEBHOOK_ID,
      tenant_id: TENANT_ID,
      credencial_id: CRED_ID,
      url: urlInterna,
      eventos: ['pedido.pedido.faturado@v1'],
      ativo: true,
      chave_mestra_versao: 1,
      rotacao_ativa: false,
      rotacao_ate: null,
      falhas_consecutivas: 0,
      pausado_em: null,
      ultimo_envio_em: null,
      ultimo_http: null,
      ultima_latencia_ms: null,
      criado_em: ISO,
      atualizado_em: ISO,
    };
    const credResumo = {
      id: CRED_ID,
      tenant_id: TENANT_ID,
      conector_id: 'con-teste',
      nome: 'ERP Teste',
      chave_prefixo: 'abcd1234',
      escopos: ['pedidos:webhook'],
      ativo: true,
      pode_copiar: true,
      substituida_em: null,
      revogada_em: null,
      ultimo_uso_em: null,
      criada_em: ISO,
      atualizada_em: ISO,
    };

    const rodar = async (situacaoTenant: string) => {
      const insertsEntrega: unknown[][] = [];
      const insertsAuditoria: unknown[][] = [];
      const ctx = {
        sessao: { superadmin_id: SA_ID, sessao_id: SESSAO_ID },
        request_id: 'req-testar-1',
        agora: AGORA,
        comPlataforma: async <R,>(fn: (tx: never) => Promise<R>) =>
          fn({
            consultar: async (sql: string) => {
              if (sql.includes('config_api_webhook_listar')) return [{ r: { itens: [webhookResumo] } }];
              if (sql.includes('config_api_credencial_listar')) return [{ r: { itens: [credResumo] } }];
              return [];
            },
          } as never),
        comTenant: async <R,>(_tenantId: string, fn: (tx: never) => Promise<R>) =>
          fn({
            consultar: async (sql: string, params: unknown[] = []) => {
              if (sql.includes('FROM plataforma.tenant')) return [{ situacao: situacaoTenant, deleted_at: null }];
              if (sql.includes('INSERT INTO plataforma.api_webhook_entrega')) {
                insertsEntrega.push(params);
                return [{ id: ENTREGA_ID }];
              }
              if (sql.includes('INSERT INTO plataforma.auditoria')) {
                insertsAuditoria.push(params);
                return [];
              }
              return [];
            },
          } as never),
      };
      const resposta = await rotaTestar.executar(ctx as never, {
        params: { id: TENANT_ID, webhookId: WEBHOOK_ID },
        corpo: undefined,
        consulta: undefined,
        cabecalhos: {},
        arquivos: {},
      });
      return { resposta, insertsEntrega, insertsAuditoria };
    };

    // Empresa suspensa → 422 RN-CORE-02 empresa_inativa, sem enfileirar nem auditar
    await expect(rodar('suspenso')).rejects.toMatchObject({
      status: 422,
      codigo: 'RN-CORE-02',
      detalhes: { codigo: 'empresa_inativa' },
    });

    // Empresa ativa → 202 + auditoria sem vazar URL ou segredo
    const ok = await rodar('ativo');
    expect(ok.resposta.status).toBe(202);
    expect(ok.insertsEntrega).toHaveLength(1);
    expect(ok.insertsAuditoria).toHaveLength(1);
    const audParams = ok.insertsAuditoria[0]!;
    expect(audParams[0]).toBe(TENANT_ID);
    expect(audParams[2]).toBe('plataforma.api.webhook.testar');
    expect(audParams[3]).toBe('api_webhook');
    expect(audParams[4]).toBe(WEBHOOK_ID);
    const depoisSerializado = String(audParams[6]);
    expect(depoisSerializado).toContain(ENTREGA_ID);
    expect(depoisSerializado).toContain(SA_ID);
    expect(depoisSerializado).not.toContain(urlInterna);
    expect(depoisSerializado).not.toContain('hook-privado');
    expect(depoisSerializado).not.toContain('whsec_');
  });
});
