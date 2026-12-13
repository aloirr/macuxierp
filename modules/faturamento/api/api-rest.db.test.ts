/**
 * Testes de integração contra o PostgreSQL real (migrações 0001..0123, papel `macuxierp_app` com RLS) das rotas
 * REST v1 do módulo faturamento (`/v1/titulos` e `/v1/notas-fiscais`, T-0168 Fase 3B, ADR 0027):
 * - `/v1/titulos`: CRUD, upsert por `external_id`, paginação delta `(updated_at, id)`, `alterado_desde`,
 *   `incluir_inativos`, idempotência HTTP em `plataforma.idempotencia`, baixa controlada pelo domínio + trigger
 *   de saldo, cancelamento lógico sem exclusão física (`DELETE`), eventos na outbox e RLS entre tenants;
 * - `/v1/notas-fiscais`: GET delta (com `RN-INF-19` / `RN-FAT-04` filtrando homologação sem `conta_como_real`),
 *   GET `:id` por UUID e `ext:<external_id>` com `itens[]` e `eventos[]`, `/xml`, `/danfe`, `/eventos`,
 *   bloqueio `405 METODO_NAO_PERMITIDO` + `Allow: GET, HEAD` em todas as escritas e RLS entre tenants.
 */
import {
  auditar,
  autorizarAcessoApiRest,
  CABECALHO_IDEMPOTENCIA,
  chaveDoPedido,
  criarEvento,
  executarIdempotente,
  hashDoPedido,
  type ContextoApiRest,
  type EntradaRota,
  type RespostaRota,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, IdempotenciaPg, OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, itemPedido, pedidoAprovado } from '../domain/fixtures';
import { a1DeTeste, configuracaoFake, depsFake, pedidoNovoNaFila, situacaoAprovadaDeTeste, transporteFake, uuid } from './apoio-teste';
import { criarRotasApiRest } from './api-rest';
import { criarServicoEmissao } from './emissao';
import { criarServicoEventos } from './eventos';
import { criarProcessadorEventos } from './processador-eventos';
import { pedidosAprovadosSql, repositoriosSql } from './sql';
import { criarTransmissor } from './transmissor';

const CRED_A = uuid(9101);
const CRED_B = uuid(9102);

describe.skipIf(!PG_DISPONIVEL)('API REST v1 — /v1/titulos e /v1/notas-fiscais (PostgreSQL real, T-0168 Fase 3B)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let tenantA: string;
  let tenantB: string;
  let tenantProd: string;

  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, unknown>[]> =>
    (await efemero.admin.query(sql, p)).rows as Record<string, unknown>[];

  const outbox = new OutboxPg();
  const auditoria = new AuditoriaPg();
  const idempotencia = new IdempotenciaPg();
  const repos = repositoriosSql({ outbox, agora: () => new Date('2026-12-04T12:00:00.000Z') });
  const rotas = criarRotasApiRest();

  const f = depsFake({ ambiente: 'homologacao' });
  Object.assign(f.deps, { notas: repos.notas, pedidos: repos.pedidos, ambiente: repos.ambiente });
  const emissaoHom = criarServicoEmissao(f.deps);
  const emissaoHomReal = criarServicoEmissao({
    ...f.deps,
    sorteio: () => 551122,
    configuracao: configuracaoFake({ [IDS.filial]: true }).repo,
  });
  const emissaoProd = criarServicoEmissao({ ...f.deps, sorteio: () => 662233 });
  let seqIdem = 0;

  const pedidoCartao = () => {
    const p = pedidoAprovado([itemPedido(1, 20_000, 1000), itemPedido(2, 10_000, 2500)], { pedido_id: uuid(8000 + ++seqIdem) });
    p.pedido.condicao_pagamento_id = uuid(77);
    p.pedido.forma_tpag = '03'; // cartão não gera título automático (permite testar POST /v1/titulos em nota autorizada limpa)
    return p;
  };

  const pedidoBoleto = () => {
    const p = pedidoAprovado([itemPedido(1, 20_000, 1000), itemPedido(2, 10_000, 2500)], { pedido_id: uuid(8000 + ++seqIdem) });
    p.pedido.condicao_pagamento_id = uuid(77);
    p.pedido.forma_tpag = '15';
    return p;
  };

  async function emitirEAutorizar(
    tenant: string,
    modelo: ReturnType<typeof pedidoAprovado>,
    emissao: ReturnType<typeof criarServicoEmissao>,
    opcoes: { agoraIso?: string; externalId?: string } = {},
  ) {
    const agoraIso = opcoes.agoraIso ?? '2026-12-04T12:01:00.000Z';
    const r = await app.comTenant(tenant, async (tx) =>
      emissao.emitirNota(tx, tenant, {
        pedido_id: await pedidoNovoNaFila(tx, pedidosAprovadosSql.gravar, modelo),
        idempotencia: `idem-rest-f3b-${++seqIdem}`,
      }),
    );
    if (!r.ok) throw new Error(JSON.stringify(r.violacoes));
    if (opcoes.externalId) {
      await admin('UPDATE faturamento.nota SET external_id = $2 WHERE id = $1', [r.nota.id, opcoes.externalId]);
    }
    const tr = criarTransmissor({
      log: () => undefined,
      banco: worker,
      notas: repos.notas,
      titulos: repos.titulos,
      emissor: f.emissor,
      ambiente: repos.ambiente,
      situacao: situacaoAprovadaDeTeste,
      lerA1: async () => a1DeTeste(),
      sefaz: () => transporteFake().transporte,
      agora: () => new Date(agoraIso),
    });
    expect((await tr.transmitirNota(tenant, r.nota.id)).resultado).toBe('autorizada');
    return (await app.comTenant(tenant, (tx) => repos.notas.obter(tx, r.nota.id)))!;
  }

  function acharRota(metodo: string, caminho: string): RotaApiRest {
    const r = rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`Rota REST não encontrada: ${metodo} ${caminho}`);
    return r;
  }

  /** Executa uma `RotaApiRest` na transação real do tenant (`macuxierp_app`, RLS), com validação Zod e idempotência real. */
  async function chamar(
    tenant: string,
    metodo: string,
    caminho: string,
    opcoes: {
      params?: Record<string, string>;
      consulta?: Record<string, unknown>;
      corpo?: unknown;
      cabecalhos?: Record<string, string>;
      agora?: Date;
      credencialId?: string;
    } = {},
  ): Promise<{ resposta: RespostaRota; repetida: boolean }> {
    const rota = acharRota(metodo, caminho);
    const agora = opcoes.agora ?? new Date('2026-12-04T15:00:00.000Z');
    const credId = opcoes.credencialId ?? (tenant === tenantB ? CRED_B : CRED_A);
    const cabecalhos = Object.fromEntries(
      Object.entries(opcoes.cabecalhos ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const entrada: EntradaRota<unknown, unknown> = {
      corpo: rota.corpo ? rota.corpo.parse(opcoes.corpo) : undefined,
      consulta: rota.consulta ? rota.consulta.parse(opcoes.consulta ?? {}) : undefined,
      params: opcoes.params ?? {},
      cabecalhos,
      arquivos: {},
      todosArquivos: {},
    };

    return app.comTenant(tenant, async (tx) => {
      const ctx: ContextoApiRest = {
        credencial: {
          tenant_id: tenant,
          credencial_id: credId,
          conector_id: tenant === tenantB ? 'conector-b' : 'conector-a',
          escopos: ['titulos:ler', 'titulos:escrever', 'notas-fiscais:ler'],
        },
        tx,
        request_id: `req-${++seqIdem}`,
        agora,
        fuso: 'America/Manaus',
        ip_origem: '127.0.0.0/24',
        publicar: async (e) => {
          const ev = criarEvento({ ...e, tenant_id: tenant, ator: credId, request_id: `req-${seqIdem}` }, agora);
          return { ...ev, versao: await outbox.gravar(tx, ev) };
        },
        auditar: async (dados) => {
          await auditar(auditoria, tx, { tenant_id: tenant, usuario_id: credId, request_id: `req-${seqIdem}` }, dados, agora);
        },
        enfileirar: async () => ({ id: uuid(9999) }),
      };

      if (rota.idempotencia) {
        const chave = chaveDoPedido(entrada.cabecalhos, rota.idempotencia);
        if (chave) {
          return executarIdempotente(
            idempotencia,
            tx,
            {
              tenant_id: tenant,
              chave,
              rota: `${rota.metodo} /v1${rota.caminho}`,
              hash_corpo: hashDoPedido(entrada),
              agora,
            },
            () => rota.executar(ctx, entrada),
          );
        }
      }
      return { resposta: await rota.executar(ctx, entrada), repetida: false };
    });
  }

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    tenantA = await criarTenant(efemero.admin, 'fat-rest-a', ['faturamento']);
    tenantB = await criarTenant(efemero.admin, 'fat-rest-b', ['faturamento']);
    tenantProd = await criarTenant(efemero.admin, 'fat-rest-prod', ['faturamento']);
    await admin(
      "INSERT INTO core.ambiente_fiscal (tenant_id, filial_id, ambiente, recado_aprovacao) VALUES ($1, $2, 'producao', 'R-20261204-000000-alexandre')",
      [tenantProd, IDS.filial],
    );
  }, 120_000);

  afterAll(async () => {
    await efemero?.remover();
  });

  // ===================================================================================================================
  // /v1/titulos — CRUD, upsert, paginação delta, idempotência, baixa controlada, cancelamento lógico e RLS
  // ===================================================================================================================
  it('RN-FAT-03 / RN-FAT-06 / RN-INF-17 / RN-INF-20: POST /v1/titulos cria com idempotência HTTP, faz upsert por external_id e recusa conflitos e nota não autorizada', async () => {
    // 1. Nota autorizada limpa (cartão -> sem títulos gerados automaticamente)
    const notaAut = await emitirEAutorizar(tenantA, pedidoCartao(), emissaoHom);

    // 2. Nota ainda em rascunho -> recusa 422 RN-FAT-03
    const notaRasc = await app.comTenant(tenantA, async (tx) => {
      const r = await emissaoHom.emitirNota(tx, tenantA, {
        pedido_id: await pedidoNovoNaFila(tx, pedidosAprovadosSql.gravar, pedidoCartao()),
        idempotencia: `idem-rasc-${++seqIdem}`,
      });
      if (!r.ok) throw new Error('falha emitir rascunho');
      return r.nota;
    });

    await expect(
      chamar(tenantA, 'POST', '/titulos', {
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-tit-rasc-0001' },
        corpo: { nota_id: notaRasc.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 10000 },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-FAT-03' });

    // 3. Sem Idempotency-Key -> 400 VALIDACAO (RN-INF-17)
    await expect(
      chamar(tenantA, 'POST', '/titulos', {
        corpo: { nota_id: notaAut.id, parcela: 1, total_parcelas: 2, vencimento: '2026-12-30', valor_cents: 22500, external_id: 'TIT-EXT-01' },
      }),
    ).rejects.toMatchObject({ status: 400, codigo: 'VALIDACAO' });

    // 4. Criação 201 Created + Location + evento na outbox
    const corpoCriacao = {
      nota_id: notaAut.id,
      parcela: 1,
      total_parcelas: 2,
      vencimento: '2026-12-30',
      valor_cents: 22500,
      external_id: 'TIT-EXT-01',
    };
    const r1 = await chamar(tenantA, 'POST', '/titulos', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-tit-create-0001' },
      corpo: corpoCriacao,
    });
    expect(r1.repetida).toBe(false);
    expect(r1.resposta.status).toBe(201);
    const tit1 = r1.resposta.corpo as Record<string, unknown>;
    expect(r1.resposta.cabecalhos?.location).toBe(`/v1/titulos/${tit1.id}`);
    expect(tit1).toMatchObject({
      external_id: 'TIT-EXT-01',
      ativo: true,
      nota_id: notaAut.id,
      cliente_id: notaAut.cliente_id,
      parcela: 1,
      total_parcelas: 2,
      vencimento: '2026-12-30',
      valor_cents: 22500,
      saldo_cents: 22500,
      status: 'aberto',
      deleted_at: null,
    });

    // Evento faturamento.titulo.gerado@1 gravado na outbox
    const evs = await admin(
      "SELECT agregado_id, payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'faturamento.titulo.gerado@1' AND agregado_id = $2",
      [tenantA, tit1.id],
    );
    expect(evs).toHaveLength(1);

    // 5. Replay idempotente pela mesma Idempotency-Key -> mesma resposta sem reexecutar
    const replay = await chamar(tenantA, 'POST', '/titulos', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-tit-create-0001' },
      corpo: corpoCriacao,
    });
    expect(replay.repetida).toBe(true);
    expect(replay.resposta.status).toBe(201);
    expect((replay.resposta.corpo as { id: string }).id).toBe(tit1.id);

    // 6. Upsert por external_id com nova Idempotency-Key atualizando vencimento -> 200 OK
    const upsert = await chamar(tenantA, 'POST', '/titulos', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-tit-upsert-0002' },
      corpo: { ...corpoCriacao, vencimento: '2027-01-10' },
    });
    expect(upsert.resposta.status).toBe(200);
    expect(upsert.resposta.corpo).toMatchObject({ id: tit1.id, vencimento: '2027-01-10', saldo_cents: 22500 });

    // 7. Upsert por external_id com valor, cliente_id, filial_id, ambiente ou conta_como_real divergente -> 409 CONFLITO
    for (const [idx, mut] of [
      { valor_cents: 99999 },
      { cliente_id: uuid(77001) },
      { filial_id: uuid(77002) },
      { ambiente: 'producao' as const },
      { conta_como_real: true },
    ].entries()) {
      await expect(
        chamar(tenantA, 'POST', '/titulos', {
          cabecalhos: { [CABECALHO_IDEMPOTENCIA]: `idem-tit-conflito-0003-${idx}` },
          corpo: { ...corpoCriacao, ...mut },
        }),
      ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });
    }

    // 7b. RN-FAT-04: nota de homologação comum (conta_como_real=false) recusa criação com conta_como_real=true
    await expect(
      chamar(tenantA, 'POST', '/titulos', {
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-tit-rnfat04-0001' },
        corpo: { nota_id: notaAut.id, parcela: 2, total_parcelas: 2, vencimento: '2027-01-30', valor_cents: 22500, conta_como_real: true },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-FAT-04' });

    // 8. Chave natural (nota_id, parcela) duplicada com outro external_id -> 409 CONFLITO
    await expect(
      chamar(tenantA, 'POST', '/titulos', {
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-tit-conflito-0004' },
        corpo: { ...corpoCriacao, external_id: 'TIT-EXT-OUTRO' },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });
  });

  it('RN-FAT-06 / RN-INF-18 / RN-INF-24: GET :id (UUID e ext:), PATCH (vencimento e baixa controlada), POST :id/baixas, DELETE lógico e RLS', async () => {
    const notaAut = await emitirEAutorizar(tenantA, pedidoCartao(), emissaoHom);

    // Cria 2 parcelas via POST /v1/titulos
    const p1 = (
      await chamar(tenantA, 'POST', '/titulos', {
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-patch-p1-0001' },
        corpo: { nota_id: notaAut.id, parcela: 1, total_parcelas: 2, vencimento: '2026-12-20', valor_cents: 20000, external_id: 'TIT-PATCH-1' },
      })
    ).resposta.corpo as { id: string; external_id: string };

    const p2 = (
      await chamar(tenantA, 'POST', '/titulos', {
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-patch-p2-0002' },
        corpo: { nota_id: notaAut.id, parcela: 2, total_parcelas: 2, vencimento: '2027-01-20', valor_cents: 25000, external_id: 'TIT-PATCH-2' },
      })
    ).resposta.corpo as { id: string; external_id: string };

    // GET por ext:<external_id>
    const detExt = await chamar(tenantA, 'GET', '/titulos/:id', { params: { id: 'ext:TIT-PATCH-1' } });
    expect(detExt.resposta.status).toBe(200);
    expect(detExt.resposta.corpo).toMatchObject({ id: p1.id, external_id: 'TIT-PATCH-1', baixas: [] });

    // RN-INF-24: UUID sem ext: nunca cai em external_id (404 se UUID não for PK)
    await expect(
      chamar(tenantA, 'GET', '/titulos/:id', { params: { id: uuid(77777) } }),
    ).rejects.toMatchObject({ status: 404, codigo: 'NAO_ENCONTRADO' });

    // PATCH: altera vencimento + registra baixa parcial controlada pelo domínio
    const patchParcial = await chamar(tenantA, 'PATCH', '/titulos/:id', {
      params: { id: p1.id },
      corpo: {
        vencimento: '2026-12-28',
        baixa: { valor_cents: 8000, pago_em: '2026-12-04T14:00:00.000Z', forma: 'pix', external_id: 'BX-EXT-1' },
      },
    });
    expect(patchParcial.resposta.status).toBe(200);
    expect(patchParcial.resposta.corpo).toMatchObject({
      id: p1.id,
      vencimento: '2026-12-28',
      valor_cents: 20000,
      saldo_cents: 12000,
      status: 'aberto',
    });
    expect((patchParcial.resposta.corpo as { baixas: unknown[] }).baixas).toHaveLength(1);

    // DELETE em título com baixa parcial -> 422 RN-FAT-06
    await expect(
      chamar(tenantA, 'DELETE', '/titulos/:id', { params: { id: p1.id } }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-FAT-06' });

    // POST /v1/titulos/:id/baixas quita o saldo restante -> status='baixado', saldo_cents=0, evento titulo.baixado@1
    const baixaTotal = await chamar(tenantA, 'POST', '/titulos/:id/baixas', {
      params: { id: `ext:${p1.external_id}` },
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-baixa-total-001' },
      corpo: { valor_cents: 12000, pago_em: '2026-12-04T14:30:00.000Z', forma: 'boleto', external_id: 'BX-EXT-2' },
    });
    expect(baixaTotal.resposta.status).toBe(201);
    expect(baixaTotal.resposta.corpo).toMatchObject({ id: p1.id, status: 'baixado', saldo_cents: 0 });

    // Baixa acima do saldo / título já baixado -> 422 RN-FAT-06
    await expect(
      chamar(tenantA, 'POST', '/titulos/:id/baixas', {
        params: { id: p1.id },
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-baixa-extra-002' },
        corpo: { valor_cents: 100, pago_em: '2026-12-04T14:40:00.000Z' },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-FAT-06' });

    const evBaixado = await admin(
      "SELECT count(*)::int AS n FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'faturamento.titulo.baixado@1' AND agregado_id = $2",
      [tenantA, p1.id],
    );
    expect(evBaixado[0]?.n).toBe(2);

    // DELETE /v1/titulos/:id em p2 (aberto sem baixa): cancelamento lógico, nunca exclusão física!
    const delP2 = await chamar(tenantA, 'DELETE', '/titulos/:id', { params: { id: `ext:${p2.external_id}` } });
    expect(delP2.resposta.status).toBe(200);
    expect(delP2.resposta.corpo).toMatchObject({ id: p2.id, external_id: p2.external_id, deleted_at: expect.any(String) });

    // Confirma que a linha continua existindo no banco (zero exclusão física!) com status = 'cancelado'
    const noBanco = await admin('SELECT status FROM faturamento.titulo WHERE id = $1', [p2.id]);
    expect(noBanco).toEqual([{ status: 'cancelado' }]);

    // DELETE repetido com Prefer: return=minimal -> idempotente 204
    const delMin = await chamar(tenantA, 'DELETE', '/titulos/:id', {
      params: { id: p2.id },
      cabecalhos: { prefer: 'return=minimal' },
    });
    expect(delMin.resposta.status).toBe(204);

    // Isolamento RLS: tenant B não enxerga nem cancela título do tenant A
    await expect(chamar(tenantB, 'GET', '/titulos/:id', { params: { id: p1.id } })).rejects.toMatchObject({ status: 404 });
    await expect(chamar(tenantB, 'DELETE', '/titulos/:id', { params: { id: p2.id } })).rejects.toMatchObject({ status: 404 });
    const listaB = (await chamar(tenantB, 'GET', '/titulos', { consulta: { incluir_inativos: 'true' } })).resposta.corpo as {
      itens: unknown[];
    };
    expect(listaB.itens).toEqual([]);
  });

  it('RN-INF-18 / ADR 0027 §4: GET /v1/titulos pagina delta por (updated_at, id) sem duplicar nem pular e respeita incluir_inativos e alterado_desde', async () => {
    const notaAut = await emitirEAutorizar(tenantA, pedidoBoleto(), emissaoHom);
    const notaAut2 = await emitirEAutorizar(tenantA, pedidoBoleto(), emissaoHom);
    expect(notaAut.id).not.toBe(notaAut2.id);

    // Percorre todas as páginas ativas com limite=2
    const coletadosAtivos: { id: string; updated_at: string; status: string; ativo: boolean }[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 20; guard++) {
      const r = await chamar(tenantA, 'GET', '/titulos', {
        consulta: { limite: '2', ...(cursor ? { cursor } : {}) },
      });
      expect(r.resposta.status).toBe(200);
      const pag = r.resposta.corpo as {
        itens: { id: string; updated_at: string; status: string; ativo: boolean }[];
        proximo_cursor: string | null;
        tem_mais: boolean;
        servidor_em: string;
      };
      expect(pag.servidor_em).toMatch(/Z$/);
      coletadosAtivos.push(...pag.itens);
      if (!pag.tem_mais) {
        expect(pag.proximo_cursor).toBeNull();
        break;
      }
      expect(pag.proximo_cursor).not.toBeNull();
      cursor = pag.proximo_cursor!;
    }

    // Sem duplicatas e sem cancelados quando incluir_inativos=false
    const idsAtivos = coletadosAtivos.map((x) => x.id);
    expect(new Set(idsAtivos).size).toBe(idsAtivos.length);
    expect(coletadosAtivos.length).toBeGreaterThanOrEqual(4);
    expect(coletadosAtivos.every((x) => x.ativo && x.status !== 'cancelado')).toBe(true);

    // Com incluir_inativos=true, inclui o título cancelado no teste anterior (com ativo=false e deleted_at preenchido)
    const comInativos = (
      await chamar(tenantA, 'GET', '/titulos', { consulta: { incluir_inativos: 'true', limite: '100' } })
    ).resposta.corpo as { itens: { status: string; ativo: boolean; deleted_at: string | null }[] };
    const cancelados = comInativos.itens.filter((x) => x.status === 'cancelado');
    expect(cancelados.length).toBeGreaterThanOrEqual(1);
    expect(cancelados.every((x) => x.ativo === false && x.deleted_at !== null)).toBe(true);

    // alterado_desde futuro -> lista vazia
    const futuro = (
      await chamar(tenantA, 'GET', '/titulos', { consulta: { alterado_desde: '2099-01-01T00:00:00.000Z' } })
    ).resposta.corpo as { itens: unknown[]; tem_mais: boolean; proximo_cursor: string | null };
    expect(futuro.itens).toEqual([]);
    expect(futuro.tem_mais).toBe(false);
    expect(futuro.proximo_cursor).toBeNull();
  });

  // ===================================================================================================================
  // /v1/notas-fiscais — RN-INF-19 (SOMENTE LEITURA + WEBHOOK), delta, :id com itens e eventos, XML, DANFE e 405
  // ===================================================================================================================
  it('RN-INF-19 / RN-FAT-04 / RN-INF-24: GET /v1/notas-fiscais delta (ambiente padrão vs homologacao), GET :id (UUID e ext:) com itens e eventos, /xml, /danfe e /eventos', async () => {
    // Tenant A: 1 nota homologação comum + 1 nota homologação com conta_como_real=true (com external_id gravado em rascunho, RN-FAT-02)
    const notaHomComum = await emitirEAutorizar(tenantA, pedidoCartao(), emissaoHom);
    const notaHomReal = await emitirEAutorizar(tenantA, pedidoCartao(), emissaoHomReal, {
      externalId: 'NF-EXT-REAL-1',
    });
    // Tenant Prod: 1 nota em produção
    const notaProd = await emitirEAutorizar(tenantProd, pedidoCartao(), emissaoProd);

    // Registra uma CC-e real na notaHomReal para verificar eventos[] em GET /v1/notas-fiscais/:id
    const svcEv = criarServicoEventos({
      eventos: repos.eventos,
      cadastros: f.deps.cadastros,
      ambiente: repos.ambiente,
      certificado: f.deps.certificado,
      agora: () => new Date('2026-12-04T12:10:00.000Z'),
    });
    const pedidoCce = await app.comTenant(tenantA, (tx) =>
      svcEv.pedirCartaCorrecao(tx, notaHomReal, { texto: 'Correção de observação complementar da nota fiscal.' }),
    );
    if (!pedidoCce.ok) throw new Error(JSON.stringify(pedidoCce.violacoes));
    const emissorCce = {
      ...f.emissor,
      async cartaCorrecao(p: { chNFe: string; nSeqEvento: number }) {
        return {
          tpAmb: 2 as const,
          verAplic: 'S',
          cStat: '128',
          xMotivo: 'Lote de evento processado',
          cOrgao: 13,
          idLote: '1',
          xml: '<retEnvEvento/>',
          eventos: [
            {
              tpAmb: 2 as const,
              verAplic: 'S',
              cStat: '135',
              xMotivo: 'Evento registrado e vinculado a NF-e',
              chNFe: p.chNFe,
              tpEvento: '110110' as const,
              nSeqEvento: p.nSeqEvento,
              dhRegEvento: '2026-12-04T08:11:00-04:00',
              nProt: '113260000000999',
              xml: '<retEvento versao="1.00"/>',
            },
          ],
          assinado: {
            xml: `<evento versao="1.00"><infEvento Id="ID${p.nSeqEvento}"><tpEvento>110110</tpEvento></infEvento></evento>`,
            digVal: 'ZGln',
          },
        };
      },
    };
    const procEv = criarProcessadorEventos({
      banco: worker,
      notas: repos.notas,
      eventos: repos.eventos,
      titulos: repos.titulos,
      cadastros: f.deps.cadastros,
      ambiente: repos.ambiente,
      emissor: emissorCce,
      lerA1: async () => a1DeTeste(),
      sefaz: () => transporteFake().transporte,
      log: () => undefined,
      agora: () => new Date('2026-12-04T12:11:00.000Z'),
    });
    expect((await procEv.processarEvento(tenantA, pedidoCce.evento.id)).resultado).toBe('registrado');

    // 1. Listagem padrão (producao_e_simuladas_reais): homologação comum fica FORA; homologação conta_como_real ENTRA
    const listaPadraoA = (await chamar(tenantA, 'GET', '/notas-fiscais')).resposta.corpo as {
      itens: Record<string, unknown>[];
      tem_mais: boolean;
      proximo_cursor: string | null;
      servidor_em: string;
    };
    expect(listaPadraoA.itens.map((n) => n.id)).toContain(notaHomReal.id);
    expect(listaPadraoA.itens.map((n) => n.id)).not.toContain(notaHomComum.id);
    const itemReal = listaPadraoA.itens.find((n) => n.id === notaHomReal.id)!;
    expect(itemReal).toMatchObject({
      id: notaHomReal.id,
      external_id: 'NF-EXT-REAL-1',
      pedido_id: notaHomReal.pedido_id,
      cliente_id: notaHomReal.cliente_id,
      serie: notaHomReal.serie,
      numero: notaHomReal.numero,
      chave: notaHomReal.chave_acesso,
      status: 'autorizada',
      ambiente: 'homologacao',
      conta_como_real: true,
      valor_total_cents: notaHomReal.total_centavos,
    });
    // Nunca vaza segredos ou retrato bruto do destinatário/emitente
    expect(itemReal).not.toHaveProperty('certificado');
    expect(itemReal).not.toHaveProperty('destinatario_retrato');
    expect(itemReal).not.toHaveProperty('emitente_retrato');

    // 2. Listagem explícita ambiente=homologacao devolve ambas e pagina por cursor (limite=1)
    const pag1 = (await chamar(tenantA, 'GET', '/notas-fiscais', { consulta: { ambiente: 'homologacao', limite: '1' } })).resposta
      .corpo as { itens: { id: string }[]; tem_mais: boolean; proximo_cursor: string | null };
    expect(pag1.itens).toHaveLength(1);
    expect(pag1.tem_mais).toBe(true);
    expect(pag1.proximo_cursor).not.toBeNull();

    const pag2 = (
      await chamar(tenantA, 'GET', '/notas-fiscais', {
        consulta: { ambiente: 'homologacao', limite: '1', cursor: pag1.proximo_cursor! },
      })
    ).resposta.corpo as { itens: { id: string }[] };
    expect(pag2.itens).toHaveLength(1);
    expect(pag2.itens[0]!.id).not.toBe(pag1.itens[0]!.id);

    // 3. Tenant de produção vê sua nota de produção no filtro padrão
    const listaProd = (await chamar(tenantProd, 'GET', '/notas-fiscais')).resposta.corpo as {
      itens: { id: string; ambiente: string; conta_como_real: boolean }[];
    };
    expect(listaProd.itens).toHaveLength(1);
    expect(listaProd.itens[0]).toMatchObject({ id: notaProd.id, ambiente: 'producao', conta_como_real: false });

    // 4. GET /v1/notas-fiscais/:id por ext:<external_id> e por UUID com itens[] e eventos[]
    const detExt = (await chamar(tenantA, 'GET', '/notas-fiscais/:id', { params: { id: 'ext:NF-EXT-REAL-1' } })).resposta
      .corpo as { id: string; itens: unknown[]; eventos: { tipo: string; status: string }[] };
    expect(detExt.id).toBe(notaHomReal.id);
    expect(detExt.itens).toHaveLength(2);
    expect(detExt.eventos).toHaveLength(1);
    expect(detExt.eventos[0]).toMatchObject({ tipo: 'cce', status: 'registrado' });

    // 5. GET /v1/notas-fiscais/:id/eventos, /xml e /danfe
    const evResp = (await chamar(tenantA, 'GET', '/notas-fiscais/:id/eventos', { params: { id: notaHomReal.id } })).resposta
      .corpo as { itens: unknown[] };
    expect(evResp.itens).toHaveLength(1);

    const xmlResp = await chamar(tenantA, 'GET', '/notas-fiscais/:id/xml', { params: { id: notaHomReal.id } });
    expect(xmlResp.resposta.status).toBe(200);
    expect(xmlResp.resposta.cabecalhos?.['content-type']).toBe('application/xml; charset=utf-8');
    expect(String(xmlResp.resposta.corpo)).toContain('<nfeProc');

    const danfeResp = await chamar(tenantA, 'GET', '/notas-fiscais/:id/danfe', { params: { id: notaHomReal.id } });
    expect(danfeResp.resposta.status).toBe(200);
    expect(danfeResp.resposta.cabecalhos?.['content-type']).toBe('application/pdf');
    expect(Buffer.isBuffer(danfeResp.resposta.corpo)).toBe(true);
    expect((danfeResp.resposta.corpo as Buffer).subarray(0, 4).toString('ascii')).toBe('%PDF');

    // 6. RLS: tenant B não vê nenhuma nota do tenant A
    const listaB = (await chamar(tenantB, 'GET', '/notas-fiscais', { consulta: { ambiente: 'todos' } })).resposta.corpo as {
      itens: unknown[];
    };
    expect(listaB.itens).toEqual([]);
    await expect(chamar(tenantB, 'GET', '/notas-fiscais/:id', { params: { id: notaHomReal.id } })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('RN-PED-01 / RN-INF-20 / 2B-06: notas preservam chaves externas do cliente, do vendedor, do pedido e do produto no delta e no detalhe', async () => {
    const tenant = await criarTenant(efemero.admin, 'fat-rest-referencias', ['faturamento']);
    const vendedorUsuarioId = uuid(9152);
    const vendedorId = uuid(9153);
    const pedidoFdv = pedidoCartao();
    pedidoFdv.vendedor_id = vendedorId;
    const pedidoBko = pedidoCartao();
    const uuidFdv = uuid(9151);
    await admin(
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil)
       VALUES ($1, $2, 'vendedor.rest@exemplo.teste', 'Vendedor REST', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv', 'vendedor')`,
      [vendedorUsuarioId, tenant],
    );
    await admin(
      `INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep)
       VALUES ($1, $2, '45723174000110', 'Filial de teste', '1', 'Rua A', '1', 'Centro', '1302603', 'AM', '69000000')`,
      [IDS.filial, tenant],
    );
    await admin(
      `INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id, usuario_id, external_id)
       VALUES ($1, $2, 'V1', 'Vendedor REST', $3, $4, 'VEND-EXT')`,
      [vendedorId, tenant, IDS.filial, vendedorUsuarioId],
    );
    await admin(
      `INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id, external_id)
       VALUES ($1, $2, 'PF', '12345678909', '9', 'Cliente de teste', $3, 'CLI-EXT')`,
      [IDS.cliente, tenant, IDS.filial],
    );
    await admin(
      `INSERT INTO cadastros.produto (id, tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao, external_id)
       VALUES ($1, $2, 'P1', 'Produto de teste', '22021000', 'UN', 'UN', 'PADRAO', 'PROD-EXT')`,
      [pedidoFdv.pedido.itens[0]!.produto_id, tenant],
    );

    const notaFdv = await emitirEAutorizar(tenant, pedidoFdv, emissaoHomReal);
    const notaBko = await emitirEAutorizar(tenant, pedidoBko, emissaoHomReal);
    await admin(
      `INSERT INTO pedido.pedido (id, tenant_id, numero, origem, filial_id, cliente_id, cliente_retrato, emitido_em, total_centavos, external_id)
       VALUES ($1, $2, 1, 'fdv', $3, $4, $5::jsonb, $6, $7, $8),
              ($9, $2, 2, 'bko', $3, $4, $5::jsonb, $6, $7, 'PV-EXT')`,
      [notaFdv.pedido_id, tenant, IDS.filial, IDS.cliente, JSON.stringify(pedidoFdv.pedido.cliente_retrato),
        pedidoFdv.pedido.emitido_em, pedidoFdv.total_centavos, uuidFdv, notaBko.pedido_id],
    );

    const lista = (await chamar(tenant, 'GET', '/notas-fiscais', { consulta: { incluir_itens: 'true' } })).resposta.corpo as {
      itens: { id: string }[];
    };
    const dadosFdv = {
      id: notaFdv.id,
      pedido_id: notaFdv.pedido_id,
      pedido_external_id: uuidFdv,
      pedido_uuid: uuidFdv,
      cliente_id: IDS.cliente,
      cliente_external_id: 'CLI-EXT',
      vendedor_id: vendedorId,
      vendedor_external_id: 'VEND-EXT',
      chave: notaFdv.chave_acesso,
      valor_total_cents: notaFdv.total_centavos,
      itens: [
        expect.objectContaining({ produto_external_id: 'PROD-EXT', quantidade_escala4: 20_000 }),
        expect.objectContaining({ produto_external_id: null, quantidade_escala4: 10_000 }),
      ],
    };
    expect(lista.itens).toHaveLength(2);
    expect(lista.itens.find((n) => n.id === notaFdv.id)).toMatchObject(dadosFdv);
    expect(lista.itens.find((n) => n.id === notaBko.id)).toMatchObject({
      pedido_external_id: 'PV-EXT',
      pedido_uuid: null,
      vendedor_id: null,
      vendedor_external_id: null,
    });
    const detalhe = await chamar(tenant, 'GET', '/notas-fiscais/:id', { params: { id: notaFdv.id } });
    expect(detalhe.resposta.corpo).toMatchObject(dadosFdv);
    await expect(chamar(tenantB, 'GET', '/notas-fiscais/:id', { params: { id: notaFdv.id } })).rejects.toMatchObject({ status: 404 });
  });

  it('RN-INF-19 (Regra 7): escritas em /v1/notas-fiscais (inclusive sub-rotas) devolvem 405 + Allow: GET, HEAD e PUT /v1/titulos/:id devolve 405 + Allow: GET, HEAD, PATCH, DELETE', async () => {
    const casos: [string, string, 'escrever' | 'lote'][] = [
      ['POST', '/notas-fiscais', 'escrever'],
      ['PUT', '/notas-fiscais/:id', 'escrever'],
      ['PATCH', '/notas-fiscais/:id', 'escrever'],
      ['DELETE', '/notas-fiscais/:id', 'escrever'],
      ['POST', '/notas-fiscais/lotes', 'lote'],
      ...['/notas-fiscais/:id/eventos', '/notas-fiscais/:id/xml', '/notas-fiscais/:id/danfe'].flatMap(
        (caminho): [string, string, 'escrever'][] => [
          ['POST', caminho, 'escrever'],
          ['PUT', caminho, 'escrever'],
          ['PATCH', caminho, 'escrever'],
          ['DELETE', caminho, 'escrever'],
        ],
      ),
    ];

    for (const [metodo, caminho, acao] of casos) {
      const rota = acharRota(metodo, caminho);
      // 1. A matriz de autorização oficial bloqueia com 405 METODO_NAO_PERMITIDO
      expect(
        autorizarAcessoApiRest({
          situacaoEmpresa: 'ativo',
          modulosLicenciados: ['faturamento'],
          escopos: ['notas-fiscais:ler', 'notas-fiscais:escrever', 'notas-fiscais:lote'],
          recurso: rota.recurso!,
          acao: rota.acao!,
        }),
      ).toMatchObject({ ok: false, status: 405, codigo: 'METODO_NAO_PERMITIDO', recurso: 'notas-fiscais', acao });

      // 2. O handler da rota também lança 405 METODO_NAO_PERMITIDO com Allow: GET, HEAD
      await expect(
        chamar(tenantA, metodo, caminho, {
          params: caminho.includes(':id') ? { id: uuid(12345) } : {},
          corpo: {},
        }),
      ).rejects.toMatchObject({
        status: 405,
        codigo: 'METODO_NAO_PERMITIDO',
        detalhes: { recurso: 'notas-fiscais', acao, allow: 'GET, HEAD' },
      });
    }

    // 3. PUT /v1/titulos/:id -> 405 METODO_NAO_PERMITIDO + Allow: GET, HEAD, PATCH, DELETE
    await expect(
      chamar(tenantA, 'PUT', '/titulos/:id', { params: { id: uuid(12345) }, corpo: {} }),
    ).rejects.toMatchObject({
      status: 405,
      codigo: 'METODO_NAO_PERMITIDO',
      detalhes: { recurso: 'titulos', acao: 'escrever', allow: 'GET, HEAD, PATCH, DELETE' },
    });
  });
});
