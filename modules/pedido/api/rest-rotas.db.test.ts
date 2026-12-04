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
  autorizarAcessoApiRest,
  chaveDoPedido,
  corpoErroApi,
  criarEvento,
  ErroApi,
  executarIdempotente,
  hashDoPedido,
  modulosLicenciados,
  type ContextoApiRest,
  type EscopoApiRest,
  type MetodoHttp,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, IdempotenciaPg, LicencasPg, OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { IDS, pedidoManual, prepararCadastros } from './fixtures-teste';
import { criarPluginPedido, criarRotasApiRest, dependenciasDeProducao } from './index';
import { CadastrosMemoria } from './memoria';
import { repositorioSql } from './sql';

const AGORA = new Date('2026-12-04T12:30:00.000Z');
const CREDENCIAL_A = '44444444-4444-4444-8444-444444444441';
const CREDENCIAL_B = '44444444-4444-4444-8444-444444444442';

interface RespostaPgRest {
  status: number;
  corpo: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  cabecalhos?: Record<string, string>;
  repetida?: boolean;
}

describe.skipIf(!PG_DISPONIVEL)('API REST Central /v1/pedidos em PostgreSQL real (T-0168 Fase 3A, 0012 + 0122 + RLS)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let tenantA: string;
  let tenantB: string;
  let tenantSemLicenca: string;
  const cad = new CadastrosMemoria();
  let notaEmAutorizacao = false;
  const deps = dependenciasDeProducao(cad, {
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

  async function chamarRest(
    tenantId: string,
    metodo: MetodoHttp,
    caminho: string,
    o: {
      credencialId?: string;
      escopos?: readonly EscopoApiRest[];
      corpo?: unknown;
      consulta?: Record<string, unknown>;
      cabecalhos?: Record<string, string>;
    } = {},
  ): Promise<RespostaPgRest> {
    const partes = caminho.split('/').filter(Boolean);
    const rota = rotas.find((r) => {
      if (r.metodo !== metodo) return false;
      const modelo = r.caminho.split('/').filter(Boolean);
      if (modelo.length !== partes.length) return false;
      const ok = modelo.every((m, i) => (m.startsWith(':') ? true : m === partes[i]));
      if (!ok) return false;
      if (modelo.some((m) => m.startsWith(':')) && rotas.some((outra) => outra.metodo === metodo && outra.caminho === caminho)) {
        return false;
      }
      return true;
    });
    if (!rota) return { status: 404, corpo: { codigo: 'NAO_ENCONTRADO' } };

    const params: Record<string, string> = {};
    const modelo = rota.caminho.split('/').filter(Boolean);
    modelo.forEach((m, i) => {
      if (m.startsWith(':')) params[m.slice(1)] = decodeURIComponent(partes[i] as string);
    });

    const escopos = o.escopos ?? (['pedidos:ler', 'pedidos:escrever', 'pedidos:webhook'] as const);
    const credencialId = o.credencialId ?? (tenantId === tenantB ? CREDENCIAL_B : CREDENCIAL_A);
    const cabecalhos = Object.fromEntries(Object.entries(o.cabecalhos ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

    try {
      return await app.comTenant(tenantId, async (tx) => {
        const lics = await licencas.ler(tx, tenantId);
        if (rota.recurso && rota.acao) {
          const auth = autorizarAcessoApiRest({
            situacaoEmpresa: 'ativo',
            modulosLicenciados: modulosLicenciados(lics, AGORA),
            escopos,
            recurso: rota.recurso,
            acao: rota.acao,
          });
          if (!auth.ok) {
            return {
              status: auth.status,
              corpo: {
                codigo: auth.codigo,
                mensagem: auth.codigo,
                ...('escopoRequerido' in auth ? { detalhes: { recurso: rota.recurso, escopo_requerido: auth.escopoRequerido } } : {}),
              },
            };
          }
        }

        const corpoParsed = rota.corpo ? rota.corpo.safeParse(o.corpo) : null;
        if (corpoParsed && !corpoParsed.success) {
          return { status: 400, corpo: { codigo: 'VALIDACAO', campos: corpoParsed.error.flatten().fieldErrors } };
        }
        const consultaParsed = rota.consulta ? rota.consulta.safeParse(o.consulta ?? {}) : null;
        if (consultaParsed && !consultaParsed.success) {
          return { status: 400, corpo: { codigo: 'VALIDACAO', campos: consultaParsed.error.flatten().fieldErrors } };
        }

        const ctx: ContextoApiRest = {
          credencial: { tenant_id: tenantId, credencial_id: credencialId, conector_id: 'pg-rest-conector', escopos },
          tx,
          request_id: 'req-pg-rest',
          agora: AGORA,
          fuso: 'America/Manaus',
          ip_origem: '198.51.100.0/24',
          publicar: async (e) => {
            const ev = criarEvento(
              { nome: e.nome, tenant_id: tenantId, agregado_id: e.agregado_id, ator: credencialId, request_id: 'req-pg-rest', payload: e.payload },
              AGORA,
            );
            return { ...ev, versao: await outbox.gravar(tx, ev) };
          },
          auditar: async (d) => {
            await auditar(auditoria, tx, { tenant_id: tenantId, usuario_id: credencialId, request_id: 'req-pg-rest' }, d, AGORA);
          },
          enfileirar: async () => ({ id: crypto.randomUUID() }),
        };

        const entrada = {
          corpo: corpoParsed?.data,
          consulta: consultaParsed?.data,
          params,
          cabecalhos,
          arquivos: {},
          todosArquivos: {},
        };
        const chave = rota.idempotencia ? chaveDoPedido(cabecalhos, rota.idempotencia) : null;
        if (!chave) {
          const r = await rota.executar(ctx, entrada);
          return { status: r.status ?? 200, corpo: r.corpo, cabecalhos: r.cabecalhos };
        }
        const r = await executarIdempotente(
          idempotencia,
          tx,
          { tenant_id: tenantId, chave, rota: `${rota.metodo} /v1${rota.caminho}`, hash_corpo: hashDoPedido(entrada), agora: AGORA },
          () => rota.executar(ctx, entrada),
        );
        return { status: r.resposta.status ?? 200, corpo: r.resposta.corpo, cabecalhos: r.resposta.cabecalhos, repetida: r.repetida };
      });
    } catch (err) {
      if (err instanceof ErroApi) return { status: err.status, corpo: corpoErroApi(err) };
      throw err;
    }
  }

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

    const rCanc = await chamarRest(T, 'POST', '/pedidos/ext:CICLO-1/cancelar', {
      cabecalhos: { 'idempotency-key': 'ciclo-canc-ok' },
      corpo: { motivo: 'Cancelamento solicitado pelo cliente' },
    });
    expect(rCanc.status).toBe(200);
    expect(rCanc.corpo.status).toBe('cancelado');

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

    // 3) DELETE lógico em pedido aprovado -> nunca apaga fisicamente; grava deleted_at e status=cancelado
    const pDel = await chamarRest(T, 'POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'ciclo-003' },
      corpo: pedidoManual({ external_id: 'CICLO-DEL' }),
    });
    const rDel = await chamarRest(T, 'DELETE', '/pedidos/ext:CICLO-DEL');
    expect(rDel.status).toBe(200);
    expect(rDel.corpo).toMatchObject({ id: pDel.corpo.id, external_id: 'CICLO-DEL' });
    expect(rDel.corpo.deleted_at).toBeTruthy();

    // Linha permanece fisicamente no banco com deleted_at preenchido e status cancelado (RN-INF-18)
    const [linhaBanco] = await admin('SELECT status, deleted_at IS NOT NULL AS deletado FROM pedido.pedido WHERE id = $1', [pDel.corpo.id]);
    expect(linhaBanco).toEqual({ status: 'cancelado', deletado: true });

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
      // BKO enxerga CICLO-1 e CICLO-FAT, mas NÃO o pedido inativado logicamente CICLO-DEL
      const idsBko = listaBko.corpo.itens.map((x: { id: string }) => x.id);
      expect(idsBko).toContain(pAnalise.corpo.id);
      expect(idsBko).toContain(pFat.corpo.id);
      expect(idsBko).not.toContain(pDel.corpo.id);
    });
  });
});
