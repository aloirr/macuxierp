/**
 * Testes de integração em PostgreSQL real (`macuxierp_app` + `macuxierp_worker`, RLS ativo, migrações 0012..0123)
 * das rotas da API REST Central `/v1/pedidos` (T-0168 Fase 3A, ADR 0027):
 * - `GET /v1/pedidos` delta paginado com cursor opaco `(updated_at, id)`, `alterado_desde`, `incluir_inativos`, `status`;
 * - `GET /v1/pedidos/:id` e `/retorno` por UUID e `ext:<external_id>` (`RN-INF-24`, sem fallback silencioso);
 * - `POST /v1/pedidos` idempotente via `IdempotenciaPg` (`RN-INF-17`) e `external_id` (`RN-PED-01`), outbox + auditoria;
 * - `PATCH /v1/pedidos/:id` e `POST /v1/pedidos/:id/cancelar` sob o gatilho real `pedido.validar_status` (`RN-PED-02`);
 * - `DELETE /v1/pedidos/:id` (exclusão lógica `deleted_at`, nunca exclusão física; bloqueia `faturado` com `422 RN-PED-02`);
 * - Isolamento RLS entre tenants, `403 ESCOPO_INSUFICIENTE`, `404`, `422` de domínio e zero regressão nas rotas BKO.
 */
import {
  auditar,
  criarEvento,
  modulosLicenciados,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, IdempotenciaPg, LicencasPg, OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { criarExecutorRest } from './apoio-teste-rest';
import { IDS, pedidoManual, prepararCadastros } from './fixtures-teste';
import { criarPluginPedido, criarRotasApiRest, dependenciasDeProducao } from './index';
import { CadastrosMemoria, ResolvedorChavesMemoria } from './memoria';
import { repositorioSql } from './sql';

const AGORA = new Date('2026-12-04T12:30:00.000Z');
const CREDENCIAL_A = '44444444-4444-4444-8444-444444444441';
const CREDENCIAL_B = '44444444-4444-4444-8444-444444444442';

describe.skipIf(!PG_DISPONIVEL)('API REST Central /v1/pedidos em PostgreSQL real (T-0168 Fase 3A, 0012 + 0122 + RLS)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let tenantA: string;
  let tenantB: string;
  let tenantSemLicenca: string;
  const cad = new CadastrosMemoria();
  const resolvedorChaves = new ResolvedorChavesMemoria();
  let notaEmAutorizacao = false;
  const deps = dependenciasDeProducao(cad, {
    resolvedorChaves,
    notas: {
      temNotaEmAutorizacao: async () => notaEmAutorizacao,
      notasAutorizadas: async () => [],
    },
  });
  const rotas: readonly RotaApiRest[] = criarRotasApiRest(deps);
  const outbox = new OutboxPg();
  const auditoria = new AuditoriaPg();
  const idempotencia = new IdempotenciaPg();
  const licencas = new LicencasPg();

  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any

  const chamarRest = criarExecutorRest({
    rotas,
    idempotencia,
    conectorId: 'pg-rest-conector',
    requestId: 'req-pg-rest',
    agora: () => AGORA,
    credencialPadrao: (tenantId) => (tenantId === tenantB ? CREDENCIAL_B : CREDENCIAL_A),
    executarNaTransacao: (tenantId, fn) => app.comTenant(tenantId, fn),
    resolverLicencas: async (tx, tenantId) => modulosLicenciados(await licencas.ler(tx, tenantId), AGORA),
    montarEfeitos: (tx, info) => ({
      publicar: async (e) => {
        const ev = criarEvento(
          { nome: e.nome, tenant_id: info.tenantId, agregado_id: e.agregado_id, ator: info.credencialId, request_id: info.requestId, payload: e.payload },
          info.agora,
        );
        return { ...ev, versao: await outbox.gravar(tx, ev) };
      },
      auditar: async (d) => {
        await auditar(auditoria, tx, { tenant_id: info.tenantId, usuario_id: info.credencialId, request_id: info.requestId }, d, info.agora);
      },
    }),
  });

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    tenantA = await criarTenant(efemero.admin, 'rest-pedido-a', ['core', 'cadastros', 'pedido']);
    tenantB = await criarTenant(efemero.admin, 'rest-pedido-b', ['core', 'cadastros', 'pedido']);
    tenantSemLicenca = await criarTenant(efemero.admin, 'rest-pedido-sem', ['core', 'cadastros']);
    prepararCadastros(cad, { saldo: 1_000_000_000 });
  }, 120_000);

  afterAll(async () => {
    await efemero?.remover();
  });

  it('POST /v1/pedidos persiste em Postgres com IdempotenciaPg, outbox, auditoria, desconto_liquido_centavos e external_id idempotente', async () => {
    const corpo = pedidoManual({
      external_id: 'PG-EXT-001',
      observacao: 'Pedido externo Postgres',
      desconto_valor_centavos: 40,
      ajuste_em: 'valor',
      itens: [
        { produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 0 },
        { produto_id: IDS.produto2, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 0 },
      ],
    });
    const r1 = await chamarRest(tenantA, 'POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'pg-idem-001' }, corpo });
    expect(r1.status).toBe(201);
    expect(r1.cabecalhos?.location).toBe(`/v1/pedidos/${r1.corpo.id}`);
    expect(r1.corpo).toMatchObject({
      external_id: 'PG-EXT-001',
      status: 'aprovado',
      total_centavos: 1960,
      total_cents: 1960,
      faturamento: { status: 'nao_faturado', saldo_a_faturar_cents: 1960 },
    });
    expect(r1.corpo.itens.reduce((s: number, i: { desconto_liquido_centavos: number }) => s + i.desconto_liquido_centavos, 0)).toBe(40);

    // Outbox e auditoria gravados no banco real
    expect(await admin('SELECT nome FROM plataforma.evento WHERE agregado_id = $1 ORDER BY versao', [r1.corpo.id])).toEqual([
      { nome: 'pedido.pedido.recebido@1' },
      { nome: 'pedido.pedido.aprovado@1' },
    ]);
    expect(await admin('SELECT acao FROM plataforma.auditoria WHERE entidade_id = $1', [r1.corpo.id])).toEqual([
      { acao: 'pedido.lancar' },
    ]);

    // Replay da Idempotency-Key real em plataforma.idempotencia
    const replay = await chamarRest(tenantA, 'POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'pg-idem-001' }, corpo });
    expect(replay.status).toBe(201);
    expect(replay.repetida).toBe(true);
    expect(replay.corpo.id).toBe(r1.corpo.id);

    // Nova Idempotency-Key com mesmo external_id -> 200 OK (mesmo conteúdo) e 409 (outro conteúdo)
    const mesmoExt = await chamarRest(tenantA, 'POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'pg-idem-002' }, corpo });
    expect(mesmoExt.status).toBe(200);
    expect(mesmoExt.corpo.id).toBe(r1.corpo.id);

    const outroConteudo = await chamarRest(tenantA, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'pg-idem-003' },
      corpo: { ...corpo, observacao: 'Divergente' },
    });
    expect(outroConteudo.status).toBe(409);
  });

  it('GET /v1/pedidos delta paginado (cursor opaco, alterado_desde, status), GET /:id UUID e ext:, isolamento RLS e 403 ESCOPO_INSUFICIENTE', async () => {
    const T = await criarTenant(efemero.admin, 'rest-pedido-delta', ['core', 'cadastros', 'pedido']);
    const p1 = await chamarRest(T, 'POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'delta-k1' }, corpo: pedidoManual({ external_id: 'D-01' }) });
    const p2 = await chamarRest(T, 'POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'delta-k2' }, corpo: pedidoManual({ external_id: IDS.pedidoFdv }) });
    const p3 = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'delta-k3' },
      corpo: pedidoManual({ external_id: 'D-03', condicao_pagamento_id: null }),
    });
    expect([p1.status, p2.status, p3.status]).toEqual([201, 201, 201]);

    // Percorre todas as páginas com limite=2 sem duplicar nem perder linhas
    const pag1 = await chamarRest(T, 'GET', '/pedidos', { consulta: { limite: 2 } });
    expect(pag1.status).toBe(200);
    expect(pag1.corpo.itens).toHaveLength(2);
    expect(pag1.corpo.tem_mais).toBe(true);
    expect(pag1.corpo.proximo_cursor).toBeTruthy();

    const pag2 = await chamarRest(T, 'GET', '/pedidos', { consulta: { limite: 2, cursor: pag1.corpo.proximo_cursor } });
    expect(pag2.status).toBe(200);
    expect(pag2.corpo.itens).toHaveLength(1);
    expect(pag2.corpo.tem_mais).toBe(false);
    expect(pag2.corpo.proximo_cursor).toBeNull();

    const todosIds = [...pag1.corpo.itens, ...pag2.corpo.itens].map((x: { id: string }) => x.id);
    expect(new Set(todosIds)).toEqual(new Set([p1.corpo.id, p2.corpo.id, p3.corpo.id]));

    // Filtro status=em_analise e alterado_desde
    const soAnalise = await chamarRest(T, 'GET', '/pedidos', { consulta: { status: 'em_analise' } });
    expect(soAnalise.corpo.itens.map((x: { id: string }) => x.id)).toEqual([p3.corpo.id]);

    const desde = await chamarRest(T, 'GET', '/pedidos', { consulta: { alterado_desde: p3.corpo.updated_at } });
    expect(desde.corpo.itens.some((x: { id: string }) => x.id === p3.corpo.id)).toBe(true);

    // GET /:id por UUID e ext:<uuid> sem fallback silencioso (RN-INF-24)
    expect((await chamarRest(T, 'GET', `/pedidos/${p2.corpo.id}`)).status).toBe(200);
    expect((await chamarRest(T, 'GET', `/pedidos/ext:${IDS.pedidoFdv}`)).corpo.id).toBe(p2.corpo.id);
    expect((await chamarRest(T, 'GET', `/pedidos/${IDS.pedidoFdv}`)).status).toBe(404);
    expect((await chamarRest(T, 'GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`)).corpo).toMatchObject({
      id: p2.corpo.id,
      status: 'aprovado',
      faturamento: { status: 'nao_faturado' },
    });

    // Isolamento RLS: tenantB nunca enxerga pedidos de T
    expect((await chamarRest(tenantB, 'GET', `/pedidos/${p1.corpo.id}`)).status).toBe(404);
    expect((await chamarRest(tenantB, 'GET', '/pedidos/ext:D-01')).status).toBe(404);
    expect((await chamarRest(tenantB, 'GET', '/pedidos')).corpo.itens).toEqual([]);

    // 403 ESCOPO_INSUFICIENTE e 403 MODULO_INATIVO
    const semEscopo = await chamarRest(T, 'POST', '/pedidos', {
      escopos: ['pedidos:ler'],
      cabecalhos: { 'idempotency-key': 'sem-escopo-1' },
      corpo: pedidoManual(),
    });
    expect(semEscopo.status).toBe(403);
    expect(semEscopo.corpo.codigo).toBe('ESCOPO_INSUFICIENTE');

    const semLic = await chamarRest(tenantSemLicenca, 'GET', '/pedidos');
    expect(semLic.status).toBe(403);
    expect(semLic.corpo.codigo).toBe('MODULO_INATIVO');
  });

  it('PATCH, POST /cancelar e DELETE lógico em Postgres real: respeitam gatilho validar_status, bloqueiam faturado e preservam rotas BKO', async () => {
    const T = await criarTenant(efemero.admin, 'rest-pedido-ciclo', ['core', 'cadastros', 'pedido']);

    // 1) Pedido em_analise -> PATCH observação -> PATCH aprovar com justificativa -> POST /cancelar
    const pAnalise = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'ciclo-001' },
      corpo: pedidoManual({
        external_id: 'CICLO-1',
        itens: [{ produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 200 }],
      }),
    });
    expect(pAnalise.corpo.status).toBe('em_analise');

    const rObs = await chamarRest(T, 'PATCH', '/pedidos/ext:CICLO-1', { corpo: { observacao: 'Ajustado via REST' } });
    expect(rObs.status).toBe(200);
    expect(rObs.corpo.observacao).toBe('Ajustado via REST');

    const rAprov = await chamarRest(T, 'PATCH', '/pedidos/ext:CICLO-1', {
      corpo: { status: 'aprovado', justificativa: 'Desconto comercial autorizado' },
    });
    expect(rAprov.status).toBe(200);
    expect(rAprov.corpo.status).toBe('aprovado');

    // Nota em autorização bloqueia cancelamento (RN-PED-02)
    notaEmAutorizacao = true;
    try {
      const bloqueadoNota = await chamarRest(T, 'POST', '/pedidos/ext:CICLO-1/cancelar', {
        cabecalhos: { 'idempotency-key': 'ciclo-canc-bloq' },
        corpo: { motivo: 'Tentativa durante emissão' },
      });
      expect(bloqueadoNota.status).toBe(422);
      expect(bloqueadoNota.corpo.codigo).toBe('RN-PED-02');
    } finally {
      notaEmAutorizacao = false;
    }

    const separacao = await chamarRest(T, 'POST', '/pedidos/ext:CICLO-1/retorno', {
      corpo: { posicao_operacional: 'em_separacao' },
    });
    expect(separacao.corpo.posicao_operacional).toBe('em_separacao');

    const rCanc = await chamarRest(T, 'POST', '/pedidos/ext:CICLO-1/cancelar', {
      cabecalhos: { 'idempotency-key': 'ciclo-canc-ok' },
      corpo: { motivo: 'Cancelamento solicitado pelo cliente' },
    });
    expect(rCanc.status).toBe(200);
    expect(rCanc.corpo.status).toBe('cancelado');
    for (const caminho of ['/pedidos/ext:CICLO-1', '/pedidos/ext:CICLO-1/retorno']) {
      const releitura = await chamarRest(T, 'GET', caminho);
      expect(releitura.corpo).toMatchObject({ status: 'cancelado', posicao_operacional: 'cancelado' });
    }

    // PATCH em pedido cancelado -> 422 RN-PED-02
    expect((await chamarRest(T, 'PATCH', '/pedidos/ext:CICLO-1', { corpo: { observacao: 'Proibido' } })).status).toBe(422);

    // 2) Pedido aprovado -> faturado pelo papel macuxierp_worker -> PATCH e DELETE bloqueados com 422 RN-PED-02
    const pFat = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'ciclo-002' },
      corpo: pedidoManual({ external_id: 'CICLO-FAT' }),
    });
    await worker.comTenant(T, (tx) =>
      repositorioSql(tx).aplicarFaturamento(pFat.corpo.id, [{ sequencia: 1, quantidade_faturada: 10_000 }], 1000, 'faturado'),
    );

    const patchFat = await chamarRest(T, 'PATCH', '/pedidos/ext:CICLO-FAT', { corpo: { status: 'cancelado', motivo: 'Tentativa indevida' } });
    expect(patchFat.status).toBe(422);
    expect(patchFat.corpo.codigo).toBe('RN-PED-02');

    const delFat = await chamarRest(T, 'DELETE', '/pedidos/ext:CICLO-FAT');
    expect(delFat.status).toBe(422);
    expect(delFat.corpo.codigo).toBe('RN-PED-02');

    const retFat = await chamarRest(T, 'GET', '/pedidos/ext:CICLO-FAT/retorno');
    expect(retFat.status).toBe(200);
    expect(retFat.corpo.faturamento).toMatchObject({
      status: 'faturado',
      valor_faturado_cents: 1000,
      saldo_a_faturar_cents: 0,
      percentual_faturado_bp: 10_000,
    });

    // 2B) Pedido faturado_parcial (e mesmo após cancelamento do saldo) nunca pode ser inativado via DELETE (422 RN-PED-02)
    const pParc = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'ciclo-002b' },
      corpo: pedidoManual({
        external_id: 'CICLO-PARC',
        itens: [{ produto_id: IDS.produto1, quantidade: 20_000, preco_unitario_centavos: 1000, desconto_centavos: 0 }],
      }),
    });
    await worker.comTenant(T, (tx) =>
      repositorioSql(tx).aplicarFaturamento(pParc.corpo.id, [{ sequencia: 1, quantidade_faturada: 10_000 }], 1000, 'faturado_parcial'),
    );
    const delParc = await chamarRest(T, 'DELETE', '/pedidos/ext:CICLO-PARC');
    expect(delParc.status).toBe(422);
    expect(delParc.corpo.codigo).toBe('RN-PED-02');
    // Mesmo cancelando o saldo remanescente via POST /cancelar, valor_faturado_centavos > 0 continua bloqueando DELETE
    const cancParc = await chamarRest(T, 'POST', '/pedidos/ext:CICLO-PARC/cancelar', {
      cabecalhos: { 'idempotency-key': 'ciclo-parc-canc' },
      corpo: { motivo: 'Cancelamento de saldo remanescente' },
    });
    expect(cancParc.status).toBe(200);
    const delParcCanc = await chamarRest(T, 'DELETE', '/pedidos/ext:CICLO-PARC');
    expect(delParcCanc.status).toBe(422);
    expect(delParcCanc.corpo.codigo).toBe('RN-PED-02');
    const [linhaParc] = await admin('SELECT status, valor_faturado_centavos::float8 AS vf, deleted_at IS NOT NULL AS deletado FROM pedido.pedido WHERE id = $1', [pParc.corpo.id]);
    expect(linhaParc).toEqual({ status: 'cancelado', vf: 1000, deletado: false });

    // 3) DELETE lógico em pedido aprovado -> nunca apaga fisicamente; grava deleted_at, status=cancelado e motivo honesto
    const pDel = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'ciclo-003' },
      corpo: pedidoManual({ external_id: 'CICLO-DEL' }),
    });
    const rDel = await chamarRest(T, 'DELETE', '/pedidos/ext:CICLO-DEL');
    expect(rDel.status).toBe(200);
    expect(rDel.corpo).toMatchObject({ id: pDel.corpo.id, external_id: 'CICLO-DEL' });
    expect(rDel.corpo.deleted_at).toBeTruthy();

    // Linha permanece fisicamente no banco com deleted_at preenchido, status cancelado e motivo 'outro' / 'Inativado via API REST' (RN-INF-18)
    const [linhaBanco] = await admin('SELECT status, deleted_at IS NOT NULL AS deletado FROM pedido.pedido WHERE id = $1', [pDel.corpo.id]);
    expect(linhaBanco).toEqual({ status: 'cancelado', deletado: true });
    const retDel = await chamarRest(T, 'GET', `/pedidos/${pDel.corpo.id}/retorno`);
    expect(retDel.corpo).toMatchObject({ motivo_codigo: 'outro', motivo_texto: 'Inativado via API REST' });

    // Reutilizar external_id de pedido inativado em POST devolve 409 CONFLITO explícito
    const reusoInativo = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'ciclo-reuso-inativo' },
      corpo: pedidoManual({ external_id: 'CICLO-DEL' }),
    });
    expect(reusoInativo.status).toBe(409);
    expect(reusoInativo.corpo.codigo).toBe('CONFLITO');
    expect(reusoInativo.corpo.mensagem).toContain('inativado');

    // Delta padrão oculta o inativo; incluir_inativos=true devolve ativo=false + deleted_at
    const listaAtivos = await chamarRest(T, 'GET', '/pedidos');
    expect(listaAtivos.corpo.itens.some((x: { id: string }) => x.id === pDel.corpo.id)).toBe(false);
    const listaInativos = await chamarRest(T, 'GET', '/pedidos', { consulta: { incluir_inativos: true } });
    expect(listaInativos.corpo.itens.find((x: { id: string }) => x.id === pDel.corpo.id)).toMatchObject({
      id: pDel.corpo.id,
      ativo: false,
      status: 'cancelado',
    });

    // 4) Zero regressão nas rotas BKO existentes sobre o mesmo banco
    const pluginBko = criarPluginPedido(deps);
    await app.comTenant(T, async (tx) => {
      const bko = criarAmbiente(pluginBko, AGORA, tx);
      const listaBko = await bko.chamar('GET', '/pedidos', { sessao: sessaoDe('administrador') });
      expect(listaBko.status).toBe(200);
      // BKO enxerga CICLO-1, CICLO-FAT e CICLO-PARC, mas NÃO o pedido inativado logicamente CICLO-DEL
      const idsBko = listaBko.corpo.itens.map((x: { id: string }) => x.id);
      expect(idsBko).toContain(pAnalise.corpo.id);
      expect(idsBko).toContain(pFat.corpo.id);
      expect(idsBko).toContain(pParc.corpo.id);
      expect(idsBko).not.toContain(pDel.corpo.id);
    });
  });

  it('T-0220: POST e GET /v1/pedidos/:id/retorno em Postgres real persistem posicao_operacional, criticas e itens_cortados com macuxierp_app + RLS', async () => {
    const T = await criarTenant(efemero.admin, 'rest-pedido-t0220', ['core', 'cadastros', 'pedido']);
    const criado = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 't0220-pg-001' },
      corpo: pedidoManual({ external_id: 'PG-RET-OP-1' }),
    });
    expect(criado.status).toBe(201);

    const criticas = [
      {
        codigo: 'BLOQ_CREDITO',
        severidade: 'erro',
        mensagem: 'Título vencido há 15 dias',
        registrado_em: AGORA.toISOString(),
      },
    ];
    const itensCortados = [
      {
        sequencia: 1,
        produto_external_id: 'PROD-PG-01',
        quantidade_pedida: 5,
        quantidade_atendida: 3,
        quantidade_cortada: 2,
        motivo: 'Corte parcial de separação',
      },
    ];

    const gravado = await chamarRest(T, 'POST', '/pedidos/ext:PG-RET-OP-1/retorno', {
      corpo: {
        posicao_operacional: 'bloqueado_credito',
        criticas,
        itens_cortados: itensCortados,
      },
    });
    expect(gravado.status).toBe(200);
    expect(gravado.corpo).toMatchObject({
      posicao_operacional: 'bloqueado_credito',
      criticas,
      itens_cortados: itensCortados,
    });

    const lido = await chamarRest(T, 'GET', '/pedidos/ext:PG-RET-OP-1/retorno');
    expect(lido.status).toBe(200);
    expect(lido.corpo).toMatchObject({
      posicao_operacional: 'bloqueado_credito',
      criticas,
      itens_cortados: itensCortados,
    });

    // Verifica persistência física no PostgreSQL (colunas da migração 0132)
    const [row] = await admin('SELECT posicao_operacional, criticas, itens_cortados FROM pedido.pedido WHERE id = $1', [criado.corpo.id]);
    expect(row).toEqual({
      posicao_operacional: 'bloqueado_credito',
      criticas,
      itens_cortados: itensCortados,
    });

    // Regressão 2B-05: POST /v1/pedidos/:id/retorno publica evento na outbox (plataforma.evento) na mesma transação
    const eventosRetorno = await admin(
      "SELECT nome, payload FROM plataforma.evento WHERE agregado_id = $1 AND nome = 'pedido.pedido.retorno_operacional@1' ORDER BY versao",
      [criado.corpo.id],
    );
    expect(eventosRetorno).toHaveLength(1);
    expect(eventosRetorno[0]?.payload?.payload).toMatchObject({
      pedido_id: criado.corpo.id,
      status: 'aprovado',
      posicao_operacional: 'bloqueado_credito',
      posicao_operacional_anterior: null,
      criticas,
      itens_cortados: itensCortados,
    });

    // Segunda atualização operacional publica novo evento preservando posicao_operacional_anterior e listas gravadas
    const segunda = await chamarRest(T, 'POST', '/pedidos/ext:PG-RET-OP-1/retorno', {
      corpo: { posicao_operacional: 'em_separacao' },
    });
    expect(segunda.status).toBe(200);
    const eventosAposSegunda = await admin(
      "SELECT nome, payload FROM plataforma.evento WHERE agregado_id = $1 AND nome = 'pedido.pedido.retorno_operacional@1' ORDER BY versao",
      [criado.corpo.id],
    );
    expect(eventosAposSegunda).toHaveLength(2);
    expect(eventosAposSegunda[1]?.payload?.payload).toMatchObject({
      pedido_id: criado.corpo.id,
      posicao_operacional: 'em_separacao',
      posicao_operacional_anterior: 'bloqueado_credito',
      criticas,
      itens_cortados: itensCortados,
    });

    // T-0224: POST /v1/pedidos/simular-impostos sobre o mesmo ambiente autenticado
    const sim = await chamarRest(T, 'POST', '/pedidos/simular-impostos', {
      corpo: {
        uf_destino: 'AM',
        suframa_ativo: true,
        itens: [
          {
            sequencia: 1,
            codigo: 'FIL-0192',
            quantidade_escala4: 100_000,
            valor_unitario_cents: 10_000,
            mva_bp: 4000,
            aliquota_icms_proprio_bp: 1200,
            aliquota_icms_st_bp: 2000,
            aliquota_ipi_bp: 300,
            desconto_suframa_bp: 700,
          },
        ],
      },
    });
    expect(sim.status).toBe(200);
    expect(sim.corpo).toMatchObject({
      subtotal_cents: 100_000,
      icms_st_cents: 16_840,
      ipi_cents: 3_000,
      desconto_suframa_cents: 7_000,
      total_com_impostos_cents: 112_840,
    });
  });

  it('2B-00 (RN-PED-10/11): POST /v1/pedidos FDV em Postgres real fecha com divergencia 0 (formato limpo e legado já rateado, desconto e acréscimo)', async () => {
    const T = await criarTenant(efemero.admin, 'rest-pedido-2b00', ['core', 'cadastros', 'pedido']);
    resolvedorChaves.registrar('cliente', 'CLI-2B00', IDS.cliente);
    resolvedorChaves.registrar('vendedor', 'VEN-2B00', IDS.vendedor);
    resolvedorChaves.registrar('filial', 'FIL-2B00', IDS.filial);
    resolvedorChaves.registrar('prazo_pagamento', 'COND-2B00', IDS.condicao30);
    resolvedorChaves.registrar('produto', 'PROD-2B00-1', IDS.produto1);
    resolvedorChaves.registrar('produto', 'PROD-2B00-2', IDS.produto2);

    // 1) Formato limpo: 3% de desconto no item 1 (900) + 2% de desconto no cabeçalho (782) -> total = 38317, divergência = null (0)
    const uuidLimpo = '11111111-1111-4111-8111-2b0000000001';
    const rLimpo = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': '2b00-limpo-desc' },
      corpo: {
        external_id: uuidLimpo,
        pedido_uuid: uuidLimpo,
        cliente_external_id: 'CLI-2B00',
        vendedor_external_id: 'VEN-2B00',
        condicao_pagamento_erp: 'COND-2B00',
        filial: { external_id: 'FIL-2B00' },
        desconto_pct: 2,
        total_cents: 38_317,
        itens: [
          { sequencia: 1, produto_external_id: 'PROD-2B00-1', quantidade: 2, preco_unitario_cents: 15_000, desconto_cents: 900, total_cents: 28_518 },
          { sequencia: 2, produto_external_id: 'PROD-2B00-2', quantidade: 3, preco_unitario_cents: 3333, desconto_cents: 0, total_cents: 9799 },
        ],
      },
    });
    expect(rLimpo.status).toBe(201);
    expect(rLimpo.corpo).toMatchObject({
      total_centavos: 38_317,
      total_informado_centavos: 38_317,
      divergencia_total_centavos: null,
    });
    expect(rLimpo.corpo.itens.map((i: { total_centavos: number; desconto_liquido_centavos: number }) => [i.total_centavos, i.desconto_liquido_centavos])).toEqual([
      [28_518, 1482],
      [9799, 200],
    ]);

    // 2) Payload legado do FDV (cabeçalho de 2% já embutido em itens[].desconto_cents: 1482 e 200) -> não reaplica os 2%
    const uuidLegado = '11111111-1111-4111-8111-2b0000000002';
    const rLegado = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': '2b00-legado-desc' },
      corpo: {
        external_id: uuidLegado,
        pedido_uuid: uuidLegado,
        cliente_external_id: 'CLI-2B00',
        vendedor_external_id: 'VEN-2B00',
        condicao_pagamento_erp: 'COND-2B00',
        filial: { external_id: 'FIL-2B00' },
        desconto_pct: 2,
        desconto_total_cents: 1682,
        total_cents: 38_317,
        itens: [
          { sequencia: 1, produto_external_id: 'PROD-2B00-1', quantidade: 2, preco_unitario_cents: 15_000, desconto_cents: 1482, total_cents: 28_518 },
          { sequencia: 2, produto_external_id: 'PROD-2B00-2', quantidade: 3, preco_unitario_cents: 3333, desconto_cents: 200, total_cents: 9799 },
        ],
      },
    });
    expect(rLegado.status).toBe(201);
    expect(rLegado.corpo).toMatchObject({
      total_centavos: 38_317,
      total_informado_centavos: 38_317,
      divergencia_total_centavos: null,
    });
    expect(rLegado.corpo.itens.map((i: { total_centavos: number; desconto_liquido_centavos: number }) => [i.total_centavos, i.desconto_liquido_centavos])).toEqual([
      [28_518, 1482],
      [9799, 200],
    ]);

    // 3) Formato limpo com acréscimo de 2% no cabeçalho + 3% de desconto no item 1 -> total = 39881, divergência = null (0)
    const uuidAcresc = '11111111-1111-4111-8111-2b0000000003';
    const rAcresc = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': '2b00-limpo-acresc' },
      corpo: {
        external_id: uuidAcresc,
        pedido_uuid: uuidAcresc,
        cliente_external_id: 'CLI-2B00',
        vendedor_external_id: 'VEN-2B00',
        condicao_pagamento_erp: 'COND-2B00',
        filial: { external_id: 'FIL-2B00' },
        acrescimo_pct: 2,
        total_cents: 39_881,
        itens: [
          { sequencia: 1, produto_external_id: 'PROD-2B00-1', quantidade: 2, preco_unitario_cents: 15_000, desconto_cents: 900, total_cents: 29_682 },
          { sequencia: 2, produto_external_id: 'PROD-2B00-2', quantidade: 3, preco_unitario_cents: 3333, desconto_cents: 0, total_cents: 10_199 },
        ],
      },
    });
    expect(rAcresc.status).toBe(201);
    expect(rAcresc.corpo).toMatchObject({
      total_centavos: 39_881,
      total_informado_centavos: 39_881,
      divergencia_total_centavos: null,
    });
    expect(rAcresc.corpo.itens.map((i: { total_centavos: number }) => i.total_centavos)).toEqual([29_682, 10_199]);
  });

  it('2B-07 (RN-PED-02): cancelamento grava posicao_operacional = cancelado no PostgreSQL bruto e recusa retorno posterior com 422 RN-PED-02', async () => {
    const T = await criarTenant(efemero.admin, 'rest-pedido-2b07', ['core', 'cadastros', 'pedido']);
    const criado = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': '2b07-pg-001' },
      corpo: pedidoManual({ external_id: 'PG-2B07-CANC' }),
    });
    expect(criado.status).toBe(201);

    const sep = await chamarRest(T, 'POST', '/pedidos/ext:PG-2B07-CANC/retorno', {
      corpo: { posicao_operacional: 'em_separacao' },
    });
    expect(sep.status).toBe(200);
    expect(sep.corpo.posicao_operacional).toBe('em_separacao');

    const canc = await chamarRest(T, 'POST', '/pedidos/ext:PG-2B07-CANC/cancelar', {
      cabecalhos: { 'idempotency-key': '2b07-pg-canc' },
      corpo: { motivo: 'Cliente desistiu' },
    });
    expect(canc.status).toBe(200);

    const [aposCanc] = await admin('SELECT status, posicao_operacional FROM pedido.pedido WHERE id = $1', [criado.corpo.id]);
    expect(aposCanc).toEqual({ status: 'cancelado', posicao_operacional: 'cancelado' });

    const retornoAtrasado = await chamarRest(T, 'POST', '/pedidos/ext:PG-2B07-CANC/retorno', {
      corpo: { posicao_operacional: 'em_separacao' },
    });
    expect(retornoAtrasado.status).toBe(422);
    expect(retornoAtrasado.corpo.codigo).toBe('RN-PED-02');

    const [aposRetorno] = await admin('SELECT status, posicao_operacional FROM pedido.pedido WHERE id = $1', [criado.corpo.id]);
    expect(aposRetorno).toEqual({ status: 'cancelado', posicao_operacional: 'cancelado' });
  });
});

