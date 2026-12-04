/**
 * Portal `/config` da API REST Central (`/v1/plataforma/empresas/:id/integracoes/*`; T-0168 Fase 3C,
 * ADR 0027 §§6, 7 e 9.2, migrações 0122 e 0123; RF-INF-06..11, RN-INF-15..25, RN-CORE-42) contra PostgreSQL real.
 *
 * Prova todas as 14 rotas consumindo as 12 funções `SECURITY DEFINER` da 0123 (`macuxierp_config`), o teste
 * `plataforma.webhook.teste@v1`, a autenticação da chave `mk_live_` gerada, a preservação das rotas legadas
 * de Hub FDV e a ausência absoluta de segredos em logs e auditoria.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  CABECALHO_CSRF_CONFIG,
  CAMINHOS_API_REST_PLATAFORMA as C,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  COOKIE_CONFIG,
  PREFIXO_CHAVE_API_REST,
  PREFIXO_PLATAFORMA,
  PREFIXO_SEGREDO_WEBHOOK,
  RN_COPIAR_CHAVE,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs } from '../apoio-teste';
import { gerarHashSenha } from '../auth/senha';
import { hmacChaveEntrada } from '../autenticacao-maquina';

const SENHA_SA = 'senha-sa-api-rest-3c';
const EMAIL_SA = 'sa-api-rest-3c@exemplo.invalid';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const MESTRA = randomBytes(32);
const PEPPER = randomBytes(32);

const rota = (caminho: string, params: Record<string, string>) => {
  let u = `${PREFIXO_PLATAFORMA}${caminho}`;
  for (const [k, v] of Object.entries(params)) u = u.replace(`:${k}`, v);
  return u;
};

describe.skipIf(!PG_DISPONIVEL)('Portal /config da API REST Central e webhooks (T-0168 Fase 3C, 0122 + 0123)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let token: string;
  let T1: string;
  let T2: string;
  const logs: string[] = [];
  const segredosGerados: string[] = [];

  const pedir = async (
    metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    corpo?: unknown,
  ) =>
    app.inject({
      method: metodo,
      url,
      cookies: { [COOKIE_CONFIG]: token },
      headers: CSRF,
      ...(corpo !== undefined ? { payload: corpo as Record<string, unknown> } : {}),
    });

  beforeAll(async () => {
    b = await criarBancoEfemero();
    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo)
       VALUES ($1, 'Admin API REST', $2, false, true)`,
      [EMAIL_SA, await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO)],
    );
    T1 = await criarTenant(b.admin, 'api-rest-f3c-t1', ['core', 'cadastros', 'pedido', 'integracao-fdv']);
    T2 = await criarTenant(b.admin, 'api-rest-f3c-t2', ['core', 'cadastros']);
    ({ app } = await appPgDeTeste({
      b,
      modulos: 'producao',
      chaveIntegracao: MESTRA,
      pepperEntrada: PEPPER,
      logger: { level: 'debug', stream: destinoDeLogs(logs) },
    }));
    const login = await app.inject({
      method: 'POST',
      url: '/v1/plataforma/auth/entrar',
      remoteAddress: '10.9.3.1',
      headers: CSRF,
      payload: { email: EMAIL_SA, senha: SENHA_SA },
    });
    expect(login.statusCode).toBe(200);
    token = login.cookies.find((x) => x.name === COOKIE_CONFIG)!.value;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('ciclo completo de credencial: criar (mk_live_, no-store), listar, conflitos 409, editar, copiar com senha, rotacionar e revogar', async () => {
    // 1. Criar credencial
    const rCriar = await pedir('POST', rota(C.credenciais, { id: T1 }), {
      conector_id: 'conector-f3c-01',
      nome: 'ERP Integrador Principal',
      escopos: ['produtos:ler', 'pedidos:ler', 'pedidos:webhook'],
    });
    expect(rCriar.statusCode).toBe(201);
    expect(rCriar.headers['cache-control']).toBe('no-store');
    const criada = rCriar.json<{ id: string; chave: string; chave_prefixo: string; pode_copiar: boolean; escopos: string[] }>();
    expect(criada.chave.startsWith(PREFIXO_CHAVE_API_REST)).toBe(true);
    expect(criada.chave).toHaveLength(51);
    expect(criada.pode_copiar).toBe(true);
    segredosGerados.push(criada.chave);

    // Chave gerada bate com plataforma.api_autenticar (HMAC-SHA256)
    const auth = await b.banco('macuxierp_app').semTenant((tx) =>
      tx.consultar<{ tenant_id: string; credencial_id: string; chave_hmac: string; escopos: string[] }>(
        'SELECT tenant_id, credencial_id, chave_hmac, escopos FROM plataforma.api_autenticar($1)',
        ['conector-f3c-01'],
      ),
    );
    expect(auth).toHaveLength(1);
    expect(auth[0]!.chave_hmac).toBe(hmacChaveEntrada(PEPPER, criada.chave));

    // 2. Conflitos 409 (conector ativo duplicado, nome duplicado no tenant, conector preso em outro tenant)
    const rDupConector = await pedir('POST', rota(C.credenciais, { id: T1 }), {
      conector_id: 'conector-f3c-01',
      nome: 'Outro Nome',
      escopos: ['produtos:ler'],
    });
    expect(rDupConector.statusCode).toBe(409);
    expect(rDupConector.json().detalhes?.codigo).toBe('conector_ativo_existente');

    const rDupNome = await pedir('POST', rota(C.credenciais, { id: T1 }), {
      conector_id: 'conector-f3c-02',
      nome: 'erp integrador principal',
      escopos: ['produtos:ler'],
    });
    expect(rDupNome.statusCode).toBe(409);
    expect(rDupNome.json().detalhes?.codigo).toBe('nome_em_uso');

    const rOutroTenant = await pedir('POST', rota(C.credenciais, { id: T2 }), {
      conector_id: 'conector-f3c-01',
      nome: 'Tentativa Cruzada',
      escopos: ['produtos:ler'],
    });
    expect(rOutroTenant.statusCode).toBe(409);
    expect(rOutroTenant.json().detalhes?.codigo).toBe('conector_em_uso');

    // 3. Editar credencial (nome + escopos)
    const rEditar = await pedir('PATCH', rota(C.credencial, { id: T1, credencialId: criada.id }), {
      nome: 'ERP Integrador Editado',
      escopos: ['produtos:ler', 'pedidos:ler', 'pedidos:webhook', 'notas-fiscais:webhook'],
    });
    expect(rEditar.statusCode).toBe(200);
    expect(rEditar.json()).toMatchObject({
      id: criada.id,
      nome: 'ERP Integrador Editado',
      escopos: ['produtos:ler', 'pedidos:ler', 'pedidos:webhook', 'notas-fiscais:webhook'],
    });

    // 4. Copiar chave exige senha correta (RN-CORE-42) e devolve a mesma chave com no-store
    const rCopiarErrada = await pedir('POST', rota(C.credencialCopiar, { id: T1, credencialId: criada.id }), {
      senha: 'senha-errada-qualquer',
    });
    expect(rCopiarErrada.statusCode).toBe(400);

    const rCopiar = await pedir('POST', rota(C.credencialCopiar, { id: T1, credencialId: criada.id }), {
      senha: SENHA_SA,
    });
    expect(rCopiar.statusCode).toBe(200);
    expect(rCopiar.headers['cache-control']).toMatch(/no-store/i);
    expect(rCopiar.json()).toEqual({ chave: criada.chave });

    // 5. Criar webhook vinculado antes de rotacionar para provar religação automática
    const rWh = await pedir('POST', rota(C.webhooks, { id: T1 }), {
      credencial_id: criada.id,
      url: 'https://hooks.parceiro.exemplo.com/macuxi',
      eventos: ['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1'],
    });
    expect(rWh.statusCode).toBe(201);
    expect(rWh.headers['cache-control']).toBe('no-store');
    const wh = rWh.json<{ id: string; segredo: string; rotacao_ativa: boolean; credencial_id: string }>();
    expect(wh.segredo.startsWith(PREFIXO_SEGREDO_WEBHOOK)).toBe(true);
    expect(wh.rotacao_ativa).toBe(false);
    segredosGerados.push(wh.segredo);

    // 6. Rotacionar credencial: devolve nova chave 1 vez e religa o webhook à nova credencial
    const rRot = await pedir('POST', rota(C.credencialRotacionar, { id: T1, credencialId: criada.id }));
    expect(rRot.statusCode).toBe(200);
    expect(rRot.headers['cache-control']).toBe('no-store');
    const rotacionada = rRot.json<{ id: string; chave: string }>();
    expect(rotacionada.id).not.toBe(criada.id);
    expect(rotacionada.chave).not.toBe(criada.chave);
    segredosGerados.push(rotacionada.chave);

    // 7. Listagem traz a credencial ativa já com o webhook religado
    const rListar = await pedir('GET', rota(C.credenciais, { id: T1 }));
    expect(rListar.statusCode).toBe(200);
    const itens = rListar.json<{ itens: Array<{ id: string; webhooks: Array<{ id: string; credencial_id: string }> }> }>().itens;
    expect(itens).toHaveLength(1);
    expect(itens[0]!.id).toBe(rotacionada.id);
    expect(itens[0]!.webhooks.map((w) => w.id)).toEqual([wh.id]);
    expect(itens[0]!.webhooks[0]!.credencial_id).toBe(rotacionada.id);

    // 8. Editar webhook + rotacionar segredo (janela dupla 24 h) + testar webhook (202)
    const rWhEdit = await pedir('PUT', rota(C.webhook, { id: T1, webhookId: wh.id }), {
      url: 'https://hooks.parceiro.exemplo.com/macuxi-v2',
      eventos: ['pedido.pedido.faturado@v1'],
      ativo: true,
    });
    expect(rWhEdit.statusCode).toBe(200);
    expect(rWhEdit.json().url).toBe('https://hooks.parceiro.exemplo.com/macuxi-v2');

    const rWhRot = await pedir('POST', rota(C.webhookRotacionarSegredo, { id: T1, webhookId: wh.id }));
    expect(rWhRot.statusCode).toBe(200);
    expect(rWhRot.headers['cache-control']).toBe('no-store');
    const whRot = rWhRot.json<{ segredo: string; rotacao_ativa: boolean; rotacao_ate: string }>();
    expect(whRot.segredo.startsWith(PREFIXO_SEGREDO_WEBHOOK)).toBe(true);
    expect(whRot.segredo).not.toBe(wh.segredo);
    expect(whRot.rotacao_ativa).toBe(true);
    expect(whRot.rotacao_ate).toBeTruthy();
    segredosGerados.push(whRot.segredo);

    const rWhList = await pedir('GET', `${rota(C.webhooks, { id: T1 })}?credencial_id=${rotacionada.id}`);
    expect(rWhList.statusCode).toBe(200);
    expect(rWhList.json().itens).toHaveLength(1);

    const rTestar = await pedir('POST', rota(C.webhookTestar, { id: T1, webhookId: wh.id }));
    expect(rTestar.statusCode).toBe(202);
    const teste = rTestar.json<{ enfileirado: boolean; entrega_id: string; evento: string }>();
    expect(teste).toMatchObject({ enfileirado: true, evento: 'plataforma.webhook.teste@v1' });

    // Confere que a entrega de teste foi gravada na tabela do tenant
    const { rows: entregas } = await b.admin.query(
      'SELECT evento_nome, estado FROM plataforma.api_webhook_entrega WHERE id = $1',
      [teste.entrega_id],
    );
    expect(entregas).toEqual([{ evento_nome: 'plataforma.webhook.teste@v1', estado: 'pendente' }]);

    // 9. DLQ listar (sem payload, LGPD) + reprocessar DLQ (despausa webhook pausado)
    await b.admin.query(
      `UPDATE plataforma.api_webhook SET falhas_consecutivas = 50, pausado_em = now() WHERE id = $1`,
      [wh.id],
    );
    const entregaDlqId = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_webhook_entrega (
         id, tenant_id, webhook_id, evento_id, evento_nome, payload, estado, tentativas, ultimo_http, ultimo_erro_codigo
       ) VALUES ($1, $2, $3, $4, 'pedido.pedido.faturado@v1', '{"pedido_id":"segredo-nao-sai"}'::jsonb, 'dlq', 10, 502, 'HTTP_502')`,
      [entregaDlqId, T1, wh.id, randomUUID()],
    );

    // Webhook pausado não pode receber teste até ser reativado ou reprocessado
    const rTestarPausado = await pedir('POST', rota(C.webhookTestar, { id: T1, webhookId: wh.id }));
    expect(rTestarPausado.statusCode).toBe(422);
    expect(rTestarPausado.json().detalhes?.codigo).toBe('webhook_pausado');

    const rDlq = await pedir('GET', `${rota(C.webhookDlq, { id: T1 })}?webhook_id=${wh.id}&limite=10`);
    expect(rDlq.statusCode).toBe(200);
    const dlqItens = rDlq.json<{ itens: Array<Record<string, unknown>> }>().itens;
    expect(dlqItens).toHaveLength(1);
    expect(dlqItens[0]).toMatchObject({ id: entregaDlqId, estado: 'dlq', tentativas: 10, ultimo_http: 502, ultimo_erro_codigo: 'HTTP_502' });
    expect(dlqItens[0]).not.toHaveProperty('payload');

    const rReproc = await pedir('POST', rota(C.webhookDlqReprocessar, { id: T1, entregaId: entregaDlqId }));
    expect(rReproc.statusCode).toBe(200);
    expect(rReproc.json()).toMatchObject({ id: entregaDlqId, estado: 'pendente', tentativas: 0, ultimo_http: null, ultimo_erro_codigo: null });

    // Reprocessar novamente fora de DLQ → 409
    const rReprocDup = await pedir('POST', rota(C.webhookDlqReprocessar, { id: T1, entregaId: entregaDlqId }));
    expect(rReprocDup.statusCode).toBe(409);
    expect(rReprocDup.json().detalhes?.codigo).toBe('entrega_fora_de_dlq');

    // Webhook foi despausado pelo reprocessamento da DLQ
    const { rows: whApos } = await b.admin.query('SELECT falhas_consecutivas, pausado_em FROM plataforma.api_webhook WHERE id = $1', [wh.id]);
    expect(whApos).toEqual([{ falhas_consecutivas: 0, pausado_em: null }]);

    // 10. Revogar credencial
    const rRev = await pedir('POST', rota(C.credencialRevogar, { id: T1, credencialId: rotacionada.id }));
    expect(rRev.statusCode).toBe(200);
    expect(rRev.json()).toMatchObject({ id: rotacionada.id, ativo: false, pode_copiar: false });
    expect(rRev.json().revogada_em).toBeTruthy();

    // 11. Credencial sem cópia cifrada (ex.: backfill) devolve 422 RN-CORE-42 ao copiar
    const semCopiaId = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_credencial (
         id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, escopos
       ) VALUES ($1, $2, 'conector-backfill', 'Backfill Legado', decode($3, 'hex'), 'abcd1234', NULL, NULL, ARRAY['produtos:ler'])`,
      [semCopiaId, T1, 'aa'.repeat(32)],
    );
    const rCopiarSem = await pedir('POST', rota(C.credencialCopiar, { id: T1, credencialId: semCopiaId }), { senha: SENHA_SA });
    expect(rCopiarSem.statusCode).toBe(422);
    expect(rCopiarSem.json().codigo).toBe(RN_COPIAR_CHAVE);
  });

  it('RN-INF-22: confirma inativação de carga completa acima de 30%, recusa segunda confirmação (412) e preserva rotas legadas de Hub FDV', async () => {
    // Cria credencial legada de entrada + lote em aguardando_confirmacao
    const credEntradaId = (
      await b.admin.query<{ id: string }>(
        `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
         VALUES ($1, 'conector-carga-30', decode($2, 'hex'), '12345678') RETURNING id`,
        [T1, 'bb'.repeat(32)],
      )
    ).rows[0]!.id;

    const loteId = randomUUID();
    const tokenHash = createHash('sha256').update('token-confirmacao-unico').digest('hex');
    await b.admin.query(
      `INSERT INTO cadastros.entrada_lote (
         id, tenant_id, credencial_id, conector_id, entidade, modo, idempotency_key, hash_corpo, corpo,
         recebidos, estado, sessao_id, sessao_parte, sessao_ultimo,
         confirmacao_token_hash, confirmacao_expira_em, inativacao_resumo
       ) VALUES (
         $1, $2, $3, 'conector-carga-30', 'produto', 'completo', 'idem-carga-30', $4, NULL,
         10, 'aguardando_confirmacao', $5, 1, true,
         $6, now() + interval '7 days', '{"situacao":"aguardando_confirmacao","candidatos":40,"total_ativos":100,"percentual":40,"confirmacao_requerida":true}'::jsonb
       )`,
      [loteId, T1, credEntradaId, 'cc'.repeat(32), randomUUID(), tokenHash],
    );

    const rConf = await pedir('POST', rota(C.loteConfirmarInativacao, { id: T1, loteId }));
    expect(rConf.statusCode).toBe(200);
    expect(rConf.json()).toMatchObject({
      lote_id: loteId,
      conector_id: 'conector-carga-30',
      entidade: 'produto',
      inativacao_resumo: expect.objectContaining({ situacao: 'confirmada', confirmada_via: 'config', confirmacao_requerida: false }),
    });

    // Segunda confirmação → 412 PRECONDICAO_FALHOU
    const rConfDup = await pedir('POST', rota(C.loteConfirmarInativacao, { id: T1, loteId }));
    expect(rConfDup.statusCode).toBe(412);
    expect(rConfDup.json().detalhes?.codigo).toBe('lote_nao_aguardando_confirmacao');

    // Lote com confirmação expirada → 412 confirmacao_expirada
    const loteExpId = randomUUID();
    await b.admin.query(
      `INSERT INTO cadastros.entrada_lote (
         id, tenant_id, credencial_id, conector_id, entidade, modo, idempotency_key, hash_corpo, corpo,
         recebidos, estado, sessao_id, sessao_parte, sessao_ultimo,
         confirmacao_token_hash, confirmacao_expira_em, inativacao_resumo
       ) VALUES (
         $1, $2, $3, 'conector-carga-30', 'produto', 'completo', 'idem-carga-exp', $4, NULL,
         10, 'aguardando_confirmacao', $5, 1, true,
         $6, now() - interval '1 minute', '{"situacao":"aguardando_confirmacao","confirmacao_requerida":true}'::jsonb
       )`,
      [loteExpId, T1, credEntradaId, 'dd'.repeat(32), randomUUID(), tokenHash],
    );
    const rConfExp = await pedir('POST', rota(C.loteConfirmarInativacao, { id: T1, loteId: loteExpId }));
    expect(rConfExp.statusCode).toBe(412);
    expect(rConfExp.json().detalhes?.codigo).toBe('confirmacao_expirada');

    // Rotas legadas de Hub FDV permanecem 100% separadas e operacionais
    const rLegado = await pedir('GET', rota(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.ler, { id: T1 }));
    expect(rLegado.statusCode).toBe(200);
  });

  it('Regras 8 e 9: nenhum segredo, chave mk_live_ ou whsec_ aparece nos logs ou na auditoria', async () => {
    expect(segredosGerados.length).toBeGreaterThanOrEqual(4);
    const todosLogs = logs.join('\n');
    const { rows: aud } = await b.admin.query<{ linha: string }>(
      "SELECT to_jsonb(a)::text AS linha FROM plataforma.auditoria a WHERE tenant_id = $1 AND acao LIKE 'plataforma.api.%'",
      [T1],
    );
    expect(aud.length).toBeGreaterThanOrEqual(7);
    const todaAuditoria = aud.map((x) => x.linha).join('\n');
    for (const segredo of segredosGerados) {
      expect(todosLogs).not.toContain(segredo);
      expect(todaAuditoria).not.toContain(segredo);
    }
  });
});
