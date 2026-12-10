/**
 * Teste ponta-a-ponta da API REST Central (`/v1/...`) em PostgreSQL real (T-0168 Fase 3F, ADR 0027 §§1–9,
 * migrações 0122, 0123 e 0124, papel `macuxierp_app` com RLS ativo):
 *
 * - Sobe a API completa com `appPgDeTeste({ modulos: 'producao' })` (sem rotas dublês: todos os 4 módulos reais
 *   conectados via `montarDependenciasProducao`);
 * - Cria credencial `mk_live_` pelo portal `/config` (`POST /v1/plataforma/empresas/:id/integracoes/credenciais`,
 *   `plataforma.config_api_credencial_criar` da migração 0123);
 * - Autentica com a credencial real e opera ponta-a-ponta em:
 *   - `/v1/filiais`, `/v1/vendedores`, `/v1/formas-pagamento`, `/v1/prazos-pagamento`, `/v1/produtos` (Caixa Master),
 *     `/v1/precos`, `/v1/estoque`, `/v1/clientes`;
 *   - `/v1/filiais/lotes` (provando a FK `cadastros.entrada_lote → plataforma.api_credencial` da migração 0124),
 *     `/v1/lotes/:id`, `/v1/cursores/filiais` e `/v1/sinal`;
 *   - `/v1/pedidos` (`POST`, `GET` delta, `GET /:id`, `GET /:id/retorno`, `POST /:id/cancelar`, `DELETE /:id`);
 *   - `/v1/titulos` (`GET` delta, `405` em `PUT /:id` e `POST /lotes`) e `/v1/notas-fiscais` (`GET` delta e `405`
 *     estrito em escrita/lotes, `RN-INF-19`);
 *   - `/v1/pre-cadastros` (`POST`, `GET`, `PATCH` decisão + thin event na outbox, `DELETE` lógico; grants da 0124);
 * - Verifica isolamento RLS entre tenants e ausência de vazamento da chave `mk_live_` nos logs.
 *
 * Dados 100% fictícios.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  CABECALHO_CSRF_CONFIG,
  CABECALHO_IDEMPOTENCIA,
  CABECALHOS_API_REST,
  CAMINHOS_API_REST_PLATAFORMA,
  COOKIE_CONFIG,
  ESCOPOS_API_REST_VALIDOS,
  LoteAceitoRest,
  PREFIXO_CHAVE_API_REST,
  PREFIXO_PLATAFORMA,
  RespostaListaDelta,
  RespostaLoteRest,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';
import { CACHE_CONTROL_OPENAPI_V1, CAMINHO_OPENAPI_V1 } from './api-rest';

const SENHA_SA = 'senha-sa-f3f-integracao';
const EMAIL_SA = 'sa-f3f-integracao@exemplo.invalid';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const MESTRA = randomBytes(32);
const PEPPER = randomBytes(32);

const rotaConfig = (caminho: string, params: Record<string, string>) => {
  let u = `${PREFIXO_PLATAFORMA}${caminho}`;
  for (const [k, v] of Object.entries(params)) u = u.replace(`:${k}`, v);
  return u;
};

describe.skipIf(!PG_DISPONIVEL)('T-0168 Fase 3F — Integração ponta-a-ponta da API REST Central (/v1/*) em PostgreSQL real', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let tokenSa: string;
  let tenantA: string;
  let tenantB: string;
  let credA: { id: string; chave: string; conectorId: string };
  let credB: { id: string; chave: string; conectorId: string };
  const logs: string[] = [];

  const criarCredencialPeloConfig = async (tenantId: string, conectorId: string, nome: string) => {
    const r = await app.inject({
      method: 'POST',
      url: rotaConfig(CAMINHOS_API_REST_PLATAFORMA.credenciais, { id: tenantId }),
      cookies: { [COOKIE_CONFIG]: tokenSa },
      headers: CSRF,
      payload: {
        conector_id: conectorId,
        nome,
        escopos: [...ESCOPOS_API_REST_VALIDOS],
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    const corpo = r.json<{ id: string; chave: string }>();
    expect(corpo.chave.startsWith(PREFIXO_CHAVE_API_REST)).toBe(true);
    return { id: corpo.id, chave: corpo.chave, conectorId };
  };

  const cabRest = (
    cred: { chave: string; conectorId: string },
    idempotencia?: string,
  ): Record<string, string> => ({
    authorization: `Bearer ${cred.chave}`,
    [CABECALHOS_API_REST.conectorId]: cred.conectorId,
    ...(idempotencia ? { [CABECALHO_IDEMPOTENCIA]: idempotencia } : {}),
  });

  beforeAll(async () => {
    b = await criarBancoEfemero();
    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo)
       VALUES ($1, 'Admin Integracao F3F', $2, false, true)`,
      [EMAIL_SA, await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO)],
    );
    tenantA = await criarTenant(b.admin, 'api-rest-f3f-a', [
      'core',
      'cadastros',
      'pedido',
      'faturamento',
      'fiscal',
      'integracao-fdv',
    ]);
    tenantB = await criarTenant(b.admin, 'api-rest-f3f-b', [
      'core',
      'cadastros',
      'pedido',
      'faturamento',
      'integracao-fdv',
    ]);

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
      remoteAddress: '10.9.3.10',
      headers: CSRF,
      payload: { email: EMAIL_SA, senha: SENHA_SA },
    });
    expect(login.statusCode, login.body).toBe(200);
    tokenSa = login.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;

    credA = await criarCredencialPeloConfig(tenantA, 'f3f-conector-a', 'Integrador F3F A');
    credB = await criarCredencialPeloConfig(tenantB, 'f3f-conector-b', 'Integrador F3F B');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('opera ponta-a-ponta com credencial mk_live_ (0123 + 0124) nos 4 módulos, lotes, OpenAPI, 405 e isolamento RLS', async () => {
    // 1. OpenAPI 3.1 público com ETag e 304 Not Modified
    const rSpec = await app.inject({ method: 'GET', url: CAMINHO_OPENAPI_V1 });
    expect(rSpec.statusCode).toBe(200);
    expect(rSpec.headers['cache-control']).toBe(CACHE_CONTROL_OPENAPI_V1);
    const etag = String(rSpec.headers.etag ?? '');
    expect(etag).toMatch(/^"sha256-[0-9a-f]{64}"$/);
    const r304 = await app.inject({ method: 'GET', url: CAMINHO_OPENAPI_V1, headers: { 'if-none-match': etag } });
    expect(r304.statusCode).toBe(304);

    // 2. Cadastros reais via API REST: filiais, vendedores, formas, prazos, produtos (+ unidades), precos, estoque, clientes
    const rFil = await app.inject({
      method: 'POST',
      url: '/v1/filiais',
      headers: cabRest(credA, 'f3f-filial-01'),
      payload: {
        external_id: 'FIL-F3F-01',
        codigo: '01',
        nome: 'Matriz Manaus F3F',
        cnpj: '11222333000181',
        crt: '3',
        regime_pis_cofins: 'nao_cumulativo',
        logradouro: 'Av. Djalma Batista',
        numero: '100',
        bairro: 'Chapada',
        cidade: 'Manaus',
        uf: 'AM',
        cep: '69050010',
        ativo: true,
      },
    });
    expect(rFil.statusCode, rFil.body).toBe(201);
    const filial = rFil.json<{ id: string; external_id: string }>();
    expect(rFil.headers.location).toBe(`/v1/filiais/${filial.id}`);
    // Habilita emissão fiscal no banco (como feito no BKO) para liberar aprovação/cancelamento pela RN-PED-03
    await b.admin.query(
      'UPDATE cadastros.filial SET emissora = true, nfe_serie = 1, nfe_numero_inicial = 1 WHERE id = $1',
      [filial.id],
    );

    const rFilGet = await app.inject({
      method: 'GET',
      url: '/v1/filiais/ext:FIL-F3F-01',
      headers: cabRest(credA),
    });
    expect(rFilGet.statusCode, rFilGet.body).toBe(200);
    expect(rFilGet.json().id).toBe(filial.id);

    const rVend = await app.inject({
      method: 'POST',
      url: '/v1/vendedores',
      headers: cabRest(credA, 'f3f-vendedor-01'),
      payload: { external_id: 'VEND-F3F-01', nome: 'Vendedor Piloto', filial_external_id: 'FIL-F3F-01', ativo: true },
    });
    expect(rVend.statusCode, rVend.body).toBe(201);
    const vendedorId = rVend.json<{ id: string }>().id;

    const rForma = await app.inject({
      method: 'POST',
      url: '/v1/formas-pagamento',
      headers: cabRest(credA, 'f3f-forma-01'),
      payload: { external_id: 'FP-F3F-01', codigo: 'BOLETO', nome: 'Boleto Bancário', ativo: true },
    });
    expect(rForma.statusCode, rForma.body).toBe(201);

    const rPrazo = await app.inject({
      method: 'POST',
      url: '/v1/prazos-pagamento',
      headers: cabRest(credA, 'f3f-prazo-01'),
      payload: {
        external_id: 'PZ-F3F-01',
        forma_external_id: 'FP-F3F-01',
        codigo: 'AV-30',
        descricao: 'Boleto 30 dias',
        parcelas_dias: [30],
        ativo: true,
      },
    });
    expect(rPrazo.statusCode, rPrazo.body).toBe(201);
    const prazoId = rPrazo.json<{ id: string }>().id;

    const rProd = await app.inject({
      method: 'POST',
      url: '/v1/produtos',
      headers: cabRest(credA, 'f3f-produto-01'),
      payload: {
        external_id: 'PRD-F3F-01',
        sku: 'SKU-F3F-01',
        nome: 'Filtro de Óleo Sintético',
        unidade: 'UN',
        caixa_master_unidade: 'CX',
        caixa_master_quantidade: 10,
        ncm: '2202.10.00',
        cest: '03.007.00',
        ativo: true,
      },
    });
    expect(rProd.statusCode, rProd.body).toBe(201);
    const produtoId = rProd.json<{ id: string }>().id;

    const rPreco = await app.inject({
      method: 'POST',
      url: '/v1/precos',
      headers: cabRest(credA, 'f3f-preco-01'),
      payload: {
        external_id: 'PRC-F3F-01',
        tabela_external_id: 'TAB-F3F-01',
        tabela_nome: 'Tabela F3F',
        vigencia_inicio: '2026-01-01',
        produto_external_id: 'PRD-F3F-01',
        filial_external_id: 'FIL-F3F-01',
        preco_cents: 15990,
        ativo: true,
      },
    });
    expect(rPreco.statusCode, rPreco.body).toBe(201);
    const tabelaPrecoId = rPreco.json<{ tabela_preco_id: string }>().tabela_preco_id;

    const rEst = await app.inject({
      method: 'POST',
      url: '/v1/estoque',
      headers: cabRest(credA, 'f3f-estoque-01'),
      payload: {
        external_id: 'EST-F3F-01',
        deposito_external_id: 'PRINCIPAL',
        filial_external_id: 'FIL-F3F-01',
        produto_external_id: 'PRD-F3F-01',
        saldo: 50,
        ativo: true,
      },
    });
    expect(rEst.statusCode, rEst.body).toBe(201);

    const rCli = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: cabRest(credA, 'f3f-cliente-01'),
      payload: {
        external_id: 'CLI-F3F-01',
        razao_social: 'Oficina Modelo Amazonas Ltda',
        nome_fantasia: 'Oficina Modelo',
        documento: '19131243000197',
        filial_external_id: 'FIL-F3F-01',
        vendedor_external_id: 'VEND-F3F-01',
        limite_credito_cents: 500000,
        prazo_medio_max_dias: 45,
        endereco: {
          logradouro: 'Rua da Oficina',
          numero: '50',
          bairro: 'Centro',
          cidade: 'Manaus',
          uf: 'AM',
          cep: '69005010',
        },
        ativo: true,
      },
    });
    expect(rCli.statusCode, rCli.body).toBe(201);
    const clienteId = rCli.json<{ id: string }>().id;

    // 3. Lote assíncrono /v1/filiais/lotes (prova FK 0124 cadastros.entrada_lote -> plataforma.api_credencial) + /lotes/:id + /cursores + /sinal
    const rLote = await app.inject({
      method: 'POST',
      url: '/v1/filiais/lotes',
      headers: cabRest(credA, 'f3f-lote-filiais-01'),
      payload: {
        versao_contrato: 'v1',
        modo: 'delta',
        enviado_em: '2026-12-04T15:00:00.000Z',
        registros: [
          {
            external_id: 'FIL-F3F-LOTE-01',
            alterado_em: '2026-12-04T14:59:00.000Z',
            ativo: true,
            codigo: '02',
            nome: 'Filial Lote F3F',
            cnpj: '19131243000197',
            crt: '3',
            regime_pis_cofins: 'nao_cumulativo',
            logradouro: 'Av. Constantino Nery',
            numero: '200',
            bairro: 'São Geraldo',
            cidade: 'Manaus',
            uf: 'AM',
            cep: '69050000',
          },
        ],
      },
    });
    expect(rLote.statusCode, rLote.body).toBe(202);
    const loteAceito = LoteAceitoRest.parse(rLote.json());
    expect(loteAceito.recurso).toBe('filiais');

    const rLoteGet = await app.inject({ method: 'GET', url: loteAceito.consulta, headers: cabRest(credA) });
    expect(rLoteGet.statusCode, rLoteGet.body).toBe(200);
    expect(RespostaLoteRest.parse(rLoteGet.json())).toMatchObject({
      lote_id: loteAceito.lote_id,
      recurso: 'filiais',
      status: 'recebido',
    });

    const rCursor = await app.inject({ method: 'GET', url: '/v1/cursores/filiais', headers: cabRest(credA) });
    expect(rCursor.statusCode, rCursor.body).toBe(200);
    expect(rCursor.json()).toMatchObject({
      entidade: 'filial',
      recurso: 'filiais',
      estatisticas: { total_lotes: 1, ultimo_lote_id: loteAceito.lote_id },
    });

    const rSinal = await app.inject({
      method: 'POST',
      url: '/v1/sinal',
      headers: cabRest(credA),
      payload: {
        versao_contrato: 'v1',
        conector_id: credA.conectorId,
        versao_conector: '1.0.0',
        em: '2026-12-04T15:00:00.000Z',
        fila: [],
        entidades: [],
        parado_por_versao: false,
      },
    });
    expect(rSinal.statusCode, rSinal.body).toBe(200);
    expect(rSinal.json().conector_id).toBe(credA.conectorId);

    // 4. Pedidos (/v1/pedidos): POST, GET delta, GET/:id, GET/:id/retorno, POST/:id/cancelar, DELETE/:id
    const rPed = await app.inject({
      method: 'POST',
      url: '/v1/pedidos',
      headers: cabRest(credA, 'f3f-pedido-01'),
      payload: {
        external_id: 'PED-F3F-01',
        filial_id: filial.id,
        cliente_id: clienteId,
        vendedor_id: vendedorId,
        condicao_pagamento_id: prazoId,
        tabela_preco_id: tabelaPrecoId,
        itens: [{ produto_id: produtoId, quantidade: 10_000, preco_unitario_centavos: 15990 }],
      },
    });
    expect(rPed.statusCode, rPed.body).toBe(201);
    const pedidoId = rPed.json<{ id: string }>().id;

    const rPedLista = await app.inject({ method: 'GET', url: '/v1/pedidos', headers: cabRest(credA) });
    expect(rPedLista.statusCode, rPedLista.body).toBe(200);
    expect(RespostaListaDelta.parse(rPedLista.json()).itens.map((x) => x.id)).toContain(pedidoId);

    const rPedRetorno = await app.inject({
      method: 'GET',
      url: '/v1/pedidos/ext:PED-F3F-01/retorno',
      headers: cabRest(credA),
    });
    expect(rPedRetorno.statusCode, rPedRetorno.body).toBe(200);
    expect(rPedRetorno.json().id).toBe(pedidoId);

    const rPedAprovar = await app.inject({
      method: 'PATCH',
      url: '/v1/pedidos/ext:PED-F3F-01',
      headers: cabRest(credA, 'f3f-pedido-aprovar-01'),
      payload: { status: 'aprovado' },
    });
    expect(rPedAprovar.statusCode, rPedAprovar.body).toBe(200);
    expect(rPedAprovar.json().status).toBe('aprovado');

    const rPedCancel = await app.inject({
      method: 'POST',
      url: '/v1/pedidos/ext:PED-F3F-01/cancelar',
      headers: cabRest(credA, 'f3f-pedido-cancel-01'),
      payload: { motivo: 'Cancelamento de teste ponta-a-ponta F3F' },
    });
    expect(rPedCancel.statusCode, rPedCancel.body).toBe(200);
    expect(rPedCancel.json().status).toBe('cancelado');

    const rPedDel = await app.inject({
      method: 'DELETE',
      url: '/v1/pedidos/ext:PED-F3F-01',
      headers: cabRest(credA),
    });
    expect(rPedDel.statusCode, rPedDel.body).toBe(200);
    expect(rPedDel.json().deleted_at).toBeTruthy();

    // 4b. Consumidor ERP REST do Macuxi FDV (POST /v1/pedidos só com *_external_id e quantidade decimal, sem UUIDs internos)
    const pedidoFdvUuid = randomUUID();
    const rPedFdvRest = await app.inject({
      method: 'POST',
      url: '/v1/pedidos',
      headers: cabRest(credA, `pedido:${pedidoFdvUuid}`),
      payload: {
        external_id: pedidoFdvUuid,
        pedido_uuid: pedidoFdvUuid,
        cliente_external_id: 'CLI-F3F-01',
        vendedor_external_id: 'VEND-F3F-01',
        condicao_pagamento_erp: 'PZ-F3F-01',
        criado_em: '2026-12-09T12:00:00-04:00',
        aprovado_em: '2026-12-09T12:01:00-04:00',
        observacao: 'Pedido enviado pelo Consumidor ERP REST em Postgres real',
        desconto_total_cents: 0,
        acrescimo_total_cents: 0,
        total_cents: 31980,
        frete: { modalidade: 'CIF' },
        endereco_entrega: { logradouro: 'Av. Djalma Batista', numero: '100', municipio: 'Manaus', uf: 'AM', origem: 'digitado' },
        pagamento: { prazo_codigo: 'AV-30', prazo_external_id: 'PZ-F3F-01', parcelas_dias: [30], prazo_medio_dias: 30 },
        filial: { codigo: '01', external_id: 'FIL-F3F-01', nome: 'Matriz Manaus F3F', padrao: true },
        itens: [
          {
            sequencia: 1,
            produto_external_id: 'PRD-F3F-01',
            quantidade: 2,
            unidade: 'UN',
            fator: 1,
            quantidade_venda: 2,
            preco_unitario_cents: 15990,
            desconto_cents: 0,
            total_cents: 31980,
          },
        ],
      },
    });
    expect(rPedFdvRest.statusCode, rPedFdvRest.body).toBe(201);
    expect(rPedFdvRest.json()).toMatchObject({
      origem: 'fdv',
      external_id: pedidoFdvUuid,
      filial_id: filial.id,
      cliente_id: clienteId,
      vendedor_id: vendedorId,
      condicao_pagamento_id: prazoId,
      total_centavos: 31980,
      total_cents: 31980,
    });
    expect(rPedFdvRest.json().itens[0]).toMatchObject({
      produto_id: produtoId,
      quantidade: 20_000,
    });

    const rPedFdvRetorno = await app.inject({
      method: 'GET',
      url: `/v1/pedidos/ext:${pedidoFdvUuid}/retorno`,
      headers: cabRest(credA),
    });
    expect(rPedFdvRetorno.statusCode, rPedFdvRetorno.body).toBe(200);
    expect(rPedFdvRetorno.json()).toMatchObject({
      external_id: pedidoFdvUuid,
      total_cents: 31980,
    });

    const rPedFdvInvalido = await app.inject({
      method: 'POST',
      url: '/v1/pedidos',
      headers: cabRest(credA, `pedido:invalido-${randomUUID()}`),
      payload: {
        external_id: randomUUID(),
        pedido_uuid: randomUUID(),
        cliente_external_id: 'CLI-F3F-01',
        itens: [{ produto_external_id: 'PRD-NAO-EXISTE', quantidade: 1, preco_unitario_cents: 1000 }],
      },
    });
    expect(rPedFdvInvalido.statusCode, rPedFdvInvalido.body).toBe(400);

    const uuidDesconhecido = randomUUID();
    const rPedFdvProdutoInexistente = await app.inject({
      method: 'POST',
      url: '/v1/pedidos',
      headers: cabRest(credA, `pedido:${uuidDesconhecido}`),
      payload: {
        external_id: uuidDesconhecido,
        pedido_uuid: uuidDesconhecido,
        cliente_external_id: 'CLI-F3F-01',
        itens: [{ produto_external_id: 'PRD-NAO-EXISTE', quantidade: 1, preco_unitario_cents: 1000 }],
      },
    });
    expect(rPedFdvProdutoInexistente.statusCode, rPedFdvProdutoInexistente.body).toBe(422);
    expect(rPedFdvProdutoInexistente.json()).toMatchObject({
      codigo: 'RN-PED-01',
      detalhes: { codigo_recusa: 'produto_inexistente' },
    });

    // 5. Faturamento (/v1/titulos e /v1/notas-fiscais): leitura delta + 405 estrito (RN-INF-19)
    const rTitulos = await app.inject({ method: 'GET', url: '/v1/titulos', headers: cabRest(credA) });
    expect(rTitulos.statusCode, rTitulos.body).toBe(200);
    expect(RespostaListaDelta.parse(rTitulos.json()).itens).toEqual([]);

    const rTitLote = await app.inject({
      method: 'POST',
      url: '/v1/titulos/lotes',
      headers: cabRest(credA, 'f3f-tit-lote-405'),
      payload: {},
    });
    expect(rTitLote.statusCode).toBe(405);
    expect(rTitLote.headers.allow).toBe('GET, HEAD, POST');

    const rTitPut = await app.inject({
      method: 'PUT',
      url: `/v1/titulos/${randomUUID()}`,
      headers: cabRest(credA),
      payload: {},
    });
    expect(rTitPut.statusCode).toBe(405);
    expect(rTitPut.headers.allow).toBe('GET, HEAD, PATCH, DELETE');

    const rNotas = await app.inject({ method: 'GET', url: '/v1/notas-fiscais', headers: cabRest(credA) });
    expect(rNotas.statusCode, rNotas.body).toBe(200);
    expect(RespostaListaDelta.parse(rNotas.json()).itens).toEqual([]);

    for (const [method, url] of [
      ['POST', '/v1/notas-fiscais'],
      ['POST', '/v1/notas-fiscais/lotes'],
      ['PATCH', `/v1/notas-fiscais/${randomUUID()}`],
      ['DELETE', `/v1/notas-fiscais/${randomUUID()}`],
    ] as const) {
      const r405 = await app.inject({
        method,
        url,
        headers: cabRest(credA),
        ...(method === 'DELETE' ? {} : { payload: {} }),
      });
      expect(r405.statusCode, `${method} ${url}`).toBe(405);
      expect(r405.headers.allow).toBe('GET, HEAD');
      expect(r405.json().codigo).toBe('METODO_NAO_PERMITIDO');
    }

    // 6. Pré-cadastros (/v1/pre-cadastros, grants da 0124 + LGPD + thin event na outbox)
    const rPre = await app.inject({
      method: 'POST',
      url: '/v1/pre-cadastros',
      headers: cabRest(credA, 'f3f-pre-01'),
      payload: {
        external_id: 'PRE-F3F-01',
        razao_social: 'Auto Elétrica Sol Nascente Ltda',
        documento: '11222333000181',
        cidade: 'Manaus',
        uf: 'AM',
      },
    });
    expect(rPre.statusCode, rPre.body).toBe(201);
    const pre = rPre.json<{ id: string; documento_mascarado: string }>();
    expect(pre.documento_mascarado).toBeTruthy();
    expect(rPre.body).not.toContain('11222333000181');

    const rPrePatch = await app.inject({
      method: 'PATCH',
      url: '/v1/pre-cadastros/ext:PRE-F3F-01',
      headers: cabRest(credA),
      payload: { status: 'vinculado', cliente_id: clienteId },
    });
    expect(rPrePatch.statusCode, rPrePatch.body).toBe(200);
    expect(rPrePatch.json()).toMatchObject({ id: pre.id, status: 'vinculado', cliente_id: clienteId });

    const rPreDel = await app.inject({
      method: 'DELETE',
      url: '/v1/pre-cadastros/ext:PRE-F3F-01',
      headers: cabRest(credA),
    });
    expect(rPreDel.statusCode, rPreDel.body).toBe(200);
    expect(rPreDel.json().deleted_at).toBeTruthy();

    // Confere evento thin event na outbox de tenantA
    const { rows: evs } = await b.admin.query<{ nome: string }>(
      `SELECT nome FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2`,
      [tenantA, pre.id],
    );
    expect(evs.map((x) => x.nome)).toContain('cadastros.pre_cadastro.decidido@1');

    // 7. Isolamento RLS: credB (tenantB) não enxerga nada de tenantA
    expect((await app.inject({ method: 'GET', url: `/v1/filiais/${filial.id}`, headers: cabRest(credB) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/v1/pedidos/${pedidoId}`, headers: cabRest(credB) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/v1/pre-cadastros/${pre.id}`, headers: cabRest(credB) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/v1/filiais', headers: cabRest(credB) })).json().itens).toEqual([]);

    // 8. Zero vazamento das chaves mk_live_ em logs
    for (const linha of logs) {
      expect(linha).not.toContain(credA.chave);
      expect(linha).not.toContain(credB.chave);
    }
  });
});
