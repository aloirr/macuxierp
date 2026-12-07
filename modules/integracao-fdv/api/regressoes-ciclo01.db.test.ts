/**
 * Regressões permanentes CICLO-01 / ERP-01 contra o PostgreSQL real (papel macuxierp_worker, RLS) e dublê do Hub:
 * (a) ordem inversa (`Suporte-` antes de `Suporte+`) em `catalogo_no` e `produto.arvore_catalogo`;
 * (b) carga delta incremental de cliente (`tabela_preco_id` troca -> `null` -> revinculação) e produto (`Suporte+`/`Suporte-`) sem duplicação;
 * (c) reenvio isolado e reimportação de cliente antigo (`THA-CLI-000001` -> `THA-TAB-AM1` / `AUDSUP1` R$ 102,49 / `AUDSUP2` R$ 386,12),
 *     incluindo recomposição via `fonte_refs.tabela_preco_id` quando a tabela chega depois do cliente.
 */
import type { EnvelopeEvento } from '@macuxierp/platform-sdk';
import { OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENTIDADES_HUB_F2 } from '../contracts';
import { hashRegistro } from '../domain';
import { criarAgendaConector } from './agenda-conector';
import {
  AGORA,
  TEMPO_PREPARO_MS,
  U,
  admSql,
  cadCliente,
  cadFilial,
  cadPreco,
  cadProduto,
  cadTabela,
  cadVendedor,
  ciclo,
  criarCredencial,
  evento,
  hubDuble,
  licenciadas,
  ok,
} from './apoio-conector-teste';
import { mais } from './conector-comum';
import { criarConsumidorPublicarCadastros } from './consumidor-cadastros';

const agenda = criarAgendaConector({ outbox: new OutboxPg() });
const consumidor = criarConsumidorPublicarCadastros({ licencas: licenciadas('integracao-fdv'), agora: () => AGORA });
const TS = (minuto: number, segundo = 0) =>
  `2026-12-07T08:${String(minuto).padStart(2, '0')}:${String(segundo).padStart(2, '0')}.000Z`;

interface LoteEnviado {
  entidade: string;
  modo: string;
  registros: Array<Record<string, unknown>>;
}

describe.skipIf(!PG_DISPONIVEL)('CICLO-01 / ERP-01: regressões permanentes de árvore, delta, reenvio isolado e tabela_preco', { timeout: 90_000 }, () => {
  let efemero: BancoEfemero;
  let banco: BancoPg;
  let adm: ReturnType<typeof admSql>;

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    adm = admSql(efemero);
    banco = efemero.banco('macuxierp_worker', 6);
  }, TEMPO_PREPARO_MS);

  afterAll(async () => {
    await efemero?.remover();
  }, TEMPO_PREPARO_MS);

  const tratar = (t: string, e: EnvelopeEvento) => banco.comTenant(t, (tx) => consumidor.tratar(e, tx));

  const espelhoEntidade = (t: string, entidade: string) =>
    adm(
      `SELECT registro_external_id AS external_id, payload, hash, hash_confirmado, pendente, ativo, fonte_refs
         FROM integracao_fdv.registro_publicado
        WHERE tenant_id = $1 AND entidade = $2 AND deleted_at IS NULL
        ORDER BY registro_external_id COLLATE "C"`,
      [t, entidade],
    );

  function hubGravador(enviados: LoteEnviado[]) {
    const porLote = new Map<string, LoteEnviado>();
    return hubDuble({
      ...Object.fromEntries(ENTIDADES_HUB_F2.map((e) => [`GET /cursores/${e}`, [ok({ entidade: e, cursor: null, atualizado_em: null }, false, 200)]])),
      'POST /sinal': [ok({}, false, 200)],
      'GET /pedidos/pendentes': [ok({ pedidos: [] }, false, 200)],
      'POST /lotes': [
        (p) => {
          const corpo = p.corpo as LoteEnviado;
          const id = U();
          const registrado: LoteEnviado = { entidade: corpo.entidade, modo: corpo.modo, registros: corpo.registros };
          porLote.set(id, registrado);
          enviados.push(registrado);
          return ok({
            lote_id: id,
            status: 'recebido',
            entidade: corpo.entidade,
            modo: corpo.modo,
            recebidos: corpo.registros.length,
            repetido: false,
            consulta: `/integracao/v1/lotes/${id}`,
          });
        },
      ],
      'GET /lotes/{id}': [
        (p) => {
          const id = p.caminho.split('/').pop()!;
          const c = porLote.get(id)!;
          const n = c.registros.length;
          return ok(
            {
              lote_id: id,
              entidade: c.entidade,
              modo: c.modo,
              status: 'concluido',
              contagens: { recebidas: n, com_erro: 0, novas: n },
              erros: [],
            },
            false,
            200,
          );
        },
      ],
    });
  }

  async function montarTenant(slug: string): Promise<string> {
    const t = await criarTenant(efemero.admin, slug, ['integracao-fdv']);
    await criarCredencial(efemero.admin, t);
    return t;
  }

  async function drenar(t: string, hub: ReturnType<typeof hubGravador>, inicioS: number, passos = 16): Promise<number> {
    for (let i = 0; i < passos; i++) {
      await ciclo(banco, agenda, hub, mais(AGORA, inicioS + i * 10), [t]);
    }
    return inicioS + passos * 10;
  }

  it('ERP-01 / RN-CAD-18 / RN-INF-02: ordem inversa (Suporte- antes de Suporte+) preserva nós e arvore_catalogo distintos e idênticos à ordem direta', async () => {
    const rodarOrdem = async (slug: string, ordem: readonly ['Suporte-' | 'Suporte+', 'Suporte-' | 'Suporte+']) => {
      const t = await montarTenant(slug);
      const raizId = U();
      const noMenosId = U();
      const noMaisId = U();
      const prodMaisId = U();
      const prodMenosId = U();

      const defs = {
        'Suporte-': {
          no: { id: noMenosId, external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C', codigo: 'SUPORTE-F8FDD90C', nome: 'Suporte-', pai_id: raizId, pai_external_id: 'ARV:SUSPENSAO', nivel: 2, ordem: 1, inativo: false },
          prod: cadProduto(prodMenosId, [], {
            codigo: 'AUDSUP2',
            descricao: 'Suporte Traseiro Negativo',
            external_id: 'AUDSUP2',
            catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
            arvore_catalogo: ['Suspensão', 'Suporte-'],
          }),
          prodId: prodMenosId,
        },
        'Suporte+': {
          no: { id: noMaisId, external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6', codigo: 'SUPORTE-F6FDD5E6', nome: 'Suporte+', pai_id: raizId, pai_external_id: 'ARV:SUSPENSAO', nivel: 2, ordem: 2, inativo: false },
          prod: cadProduto(prodMaisId, [], {
            codigo: 'AUDSUP1',
            descricao: 'Suporte Dianteiro Positivo',
            external_id: 'AUDSUP1',
            catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
            arvore_catalogo: ['Suspensão', 'Suporte+'],
          }),
          prodId: prodMaisId,
        },
      } as const;

      await tratar(
        t,
        evento(
          t,
          'cadastros.catalogo_no.alterado@1',
          raizId,
          { id: raizId, external_id: 'ARV:SUSPENSAO', codigo: 'SUSPENSAO', nome: 'Suspensão', pai_id: null, pai_external_id: null, nivel: 1, ordem: 0, inativo: false },
          TS(1, 0),
        ),
      );

      for (const [idx, seg] of ordem.entries()) {
        const d = defs[seg];
        await tratar(t, evento(t, 'cadastros.catalogo_no.alterado@1', d.no.id, d.no, TS(1, idx + 1)));
        await tratar(t, evento(t, 'cadastros.produto.alterado@1', d.prodId, d.prod, TS(2, idx + 1)));
      }

      const enviados: LoteEnviado[] = [];
      const hub = hubGravador(enviados);
      await drenar(t, hub, 0, 14);

      const nos = await espelhoEntidade(t, 'catalogo_no');
      const prods = await espelhoEntidade(t, 'produto');
      return { nos, prods, enviados };
    };

    const inverso = await rodarOrdem('ciclo01-ord-inv', ['Suporte-', 'Suporte+']);
    const direto = await rodarOrdem('ciclo01-ord-dir', ['Suporte+', 'Suporte-']);

    for (const res of [inverso, direto]) {
      expect(res.nos.map((n) => [n.external_id, n.payload.codigo, n.payload.nome])).toEqual([
        ['ARV:SUSPENSAO', 'SUSPENSAO', 'Suspensão'],
        ['ARV:SUSPENSAO/SUPORTE-F6FDD5E6', 'SUPORTE-F6FDD5E6', 'Suporte+'],
        ['ARV:SUSPENSAO/SUPORTE-F8FDD90C', 'SUPORTE-F8FDD90C', 'Suporte-'],
      ]);
      expect(res.nos.every((n) => !n.pendente && n.hash_confirmado === n.hash)).toBe(true);

      expect(res.prods.map((p) => [p.external_id, p.payload.catalogo_no_external_id, p.payload.arvore_catalogo])).toEqual([
        ['AUDSUP1', 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6', ['Suspensão', 'Suporte+']],
        ['AUDSUP2', 'ARV:SUSPENSAO/SUPORTE-F8FDD90C', ['Suspensão', 'Suporte-']],
      ]);
      expect(res.prods.every((p) => !p.pendente && p.hash_confirmado === p.hash)).toBe(true);

      const enviadosProduto = res.enviados.filter((l) => l.entidade === 'produto').flatMap((l) => l.registros);
      expect(enviadosProduto.map((r) => [r.external_id, r.arvore_catalogo]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
        ['AUDSUP1', ['Suspensão', 'Suporte+']],
        ['AUDSUP2', ['Suspensão', 'Suporte-']],
      ]);
    }

    // Determinismo independente da ordem de chegada: hashes idênticos entre ordem inversa e ordem direta
    expect(inverso.nos.map((n) => [n.external_id, n.hash])).toEqual(direto.nos.map((n) => [n.external_id, n.hash]));
    expect(inverso.prods.map((p) => [p.external_id, p.hash])).toEqual(direto.prods.map((p) => [p.external_id, p.hash]));
  });

  it('CICLO-01 / RN-INF-02 / RN-INF-03: carga delta incremental de cliente (troca -> null -> revinculação) e produto (Suporte+/Suporte-) sem duplicação', async () => {
    const t = await montarTenant('ciclo01-delta');
    const filId = U();
    const venId = U();
    const tab1Id = U();
    const tab2Id = U();
    const cliId = U();
    const endId = U();
    const prod1Id = U();
    const prod2Id = U();

    const endereco = { id: endId, tipo: 'principal', ...cadFilial(filId).endereco };
    await tratar(t, evento(t, 'cadastros.filial.alterada@1', filId, cadFilial(filId, { external_id: 'THA-FIL-1' }), TS(1)));
    await tratar(t, evento(t, 'cadastros.vendedor.alterado@1', venId, cadVendedor(venId, filId, { external_id: 'THA-VEN-1' }), TS(2)));
    await tratar(t, evento(t, 'cadastros.tabela_preco.alterada@1', tab1Id, cadTabela(tab1Id, { external_id: 'THA-TAB-AM1', nome: 'Tabela AM 1' }), TS(3)));
    await tratar(t, evento(t, 'cadastros.tabela_preco.alterada@1', tab2Id, cadTabela(tab2Id, { external_id: 'THA-TAB-AM2', nome: 'Tabela AM 2', padrao: false }), TS(4)));
    await tratar(
      t,
      evento(
        t,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: tab1Id, enderecos: [endereco] }),
        TS(5),
      ),
    );
    await tratar(
      t,
      evento(
        t,
        'cadastros.produto.alterado@1',
        prod2Id,
        cadProduto(prod2Id, [], { codigo: 'AUDSUP2', descricao: 'Suporte Negativo', external_id: 'AUDSUP2', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
        TS(6),
      ),
    );
    await tratar(
      t,
      evento(
        t,
        'cadastros.produto.alterado@1',
        prod1Id,
        cadProduto(prod1Id, [], { codigo: 'AUDSUP1', descricao: 'Suporte Positivo', external_id: 'AUDSUP1', arvore_catalogo: ['Suspensão', 'Suporte+'] }),
        TS(7),
      ),
    );

    const enviados: LoteEnviado[] = [];
    const hub = hubGravador(enviados);
    let relogio = await drenar(t, hub, 0, 18);

    expect((await espelhoEntidade(t, 'cliente')).map((r) => [r.external_id, r.payload.tabela_preco_external_id, r.pendente])).toEqual([
      ['THA-CLI-000001', 'THA-TAB-AM1', false],
    ]);

    // Delta 1: troca de tabela de preço (THA-TAB-AM1 -> THA-TAB-AM2)
    enviados.length = 0;
    await tratar(
      t,
      evento(
        t,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: tab2Id, enderecos: [endereco] }),
        TS(10),
      ),
    );
    relogio = await drenar(t, hub, relogio, 6);
    const lotesCliTroca = enviados.filter((l) => l.entidade === 'cliente');
    expect(lotesCliTroca).toHaveLength(1);
    expect(lotesCliTroca[0]!.modo).toBe('delta');
    expect(lotesCliTroca[0]!.registros).toMatchObject([{ external_id: 'THA-CLI-000001', tabela_preco_external_id: 'THA-TAB-AM2' }]);

    // Delta 2: desvinculação (tabela_preco_id: null -> tabela_preco_external_id: null explícito no payload delta)
    enviados.length = 0;
    await tratar(
      t,
      evento(
        t,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: null, enderecos: [endereco] }),
        TS(12),
      ),
    );
    relogio = await drenar(t, hub, relogio, 6);
    const lotesCliNull = enviados.filter((l) => l.entidade === 'cliente');
    expect(lotesCliNull).toHaveLength(1);
    expect(lotesCliNull[0]!.modo).toBe('delta');
    expect(lotesCliNull[0]!.registros[0]!.tabela_preco_external_id).toBeNull();
    expect('tabela_preco_external_id' in lotesCliNull[0]!.registros[0]!).toBe(true);
    expect((await espelhoEntidade(t, 'cliente'))[0]!.fonte_refs).not.toHaveProperty('tabela_preco_id');

    // Delta 3: revinculação (null -> THA-TAB-AM1) e delta de produtos (Suporte+/Suporte-)
    enviados.length = 0;
    await tratar(
      t,
      evento(
        t,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: tab1Id, enderecos: [endereco] }),
        TS(14),
      ),
    );
    await tratar(
      t,
      evento(
        t,
        'cadastros.produto.alterado@1',
        prod2Id,
        cadProduto(prod2Id, [], { codigo: 'AUDSUP2', descricao: 'Suporte Negativo Delta', external_id: 'AUDSUP2', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
        TS(15),
      ),
    );
    await tratar(
      t,
      evento(
        t,
        'cadastros.produto.alterado@1',
        prod1Id,
        cadProduto(prod1Id, [], { codigo: 'AUDSUP1', descricao: 'Suporte Positivo Delta', external_id: 'AUDSUP1', arvore_catalogo: ['Suspensão', 'Suporte+'] }),
        TS(16),
      ),
    );
    relogio = await drenar(t, hub, relogio, 10);

    const lotesCliRevinc = enviados.filter((l) => l.entidade === 'cliente');
    expect(lotesCliRevinc).toHaveLength(1);
    expect(lotesCliRevinc[0]!.modo).toBe('delta');
    expect(lotesCliRevinc[0]!.registros).toMatchObject([{ external_id: 'THA-CLI-000001', tabela_preco_external_id: 'THA-TAB-AM1' }]);

    const lotesProdDelta = enviados.filter((l) => l.entidade === 'produto');
    expect(lotesProdDelta).toHaveLength(1);
    expect(lotesProdDelta[0]!.modo).toBe('delta');
    expect(lotesProdDelta[0]!.registros.map((r) => [r.external_id, r.nome, r.arvore_catalogo])).toEqual([
      ['AUDSUP2', 'Suporte Negativo Delta', ['Suspensão', 'Suporte-']],
      ['AUDSUP1', 'Suporte Positivo Delta', ['Suspensão', 'Suporte+']],
    ]);

    // Sem duplicação no espelho: exatamente 1 cliente e 2 produtos
    const clientesFinais = await espelhoEntidade(t, 'cliente');
    const produtosFinais = await espelhoEntidade(t, 'produto');
    expect(clientesFinais).toHaveLength(1);
    expect(clientesFinais[0]).toMatchObject({ external_id: 'THA-CLI-000001', pendente: false, payload: { tabela_preco_external_id: 'THA-TAB-AM1' } });
    expect(produtosFinais).toHaveLength(2);
    expect(produtosFinais.every((p) => !p.pendente && p.hash_confirmado === p.hash)).toBe(true);

    // Reenvio delta sem mudança real (RN-INF-03): não reabre pendência nem gera novo lote ao Hub
    enviados.length = 0;
    await tratar(
      t,
      evento(
        t,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: tab1Id, enderecos: [endereco] }),
        TS(20),
      ),
    );
    await tratar(
      t,
      evento(
        t,
        'cadastros.produto.alterado@1',
        prod2Id,
        cadProduto(prod2Id, [], { codigo: 'AUDSUP2', descricao: 'Suporte Negativo Delta', external_id: 'AUDSUP2', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
        TS(21),
      ),
    );
    await drenar(t, hub, relogio, 4);
    expect(enviados).toHaveLength(0);
    expect((await espelhoEntidade(t, 'cliente'))[0]!.pendente).toBe(false);
    expect((await espelhoEntidade(t, 'produto')).every((p) => !p.pendente)).toBe(true);
  });

  it('CICLO-01 / RN-INF-02 / RN-INF-03: reenvio isolado de cliente antigo após THA-TAB-AM1 e recomposição quando a tabela chega depois (AUDSUP1 R$ 102,49 / AUDSUP2 R$ 386,12)', async () => {
    // Subcaso 1: cliente antigo já confirmado no espelho sem tabela_preco_external_id reenviado isoladamente após tabela cadastrada
    const tAntigo = await montarTenant('ciclo01-antigo');
    const filId = U();
    const venId = U();
    const tabAm1Id = U();
    const prod1Id = U();
    const prod2Id = U();
    const preco1Id = U();
    const preco2Id = U();
    const cliId = U();
    const endId = U();
    const endereco = { id: endId, tipo: 'principal', ...cadFilial(filId).endereco };

    await tratar(tAntigo, evento(tAntigo, 'cadastros.filial.alterada@1', filId, cadFilial(filId, { external_id: 'THA-FIL-1' }), TS(1)));
    await tratar(tAntigo, evento(tAntigo, 'cadastros.vendedor.alterado@1', venId, cadVendedor(venId, filId, { external_id: 'THA-VEN-1' }), TS(2)));
    await tratar(tAntigo, evento(tAntigo, 'cadastros.tabela_preco.alterada@1', tabAm1Id, cadTabela(tabAm1Id, { external_id: 'THA-TAB-AM1', nome: 'Tabela AM 1' }), TS(3)));
    await tratar(
      tAntigo,
      evento(
        tAntigo,
        'cadastros.produto.alterado@1',
        prod2Id,
        cadProduto(prod2Id, [], { codigo: 'AUDSUP2', descricao: 'Suporte Negativo', external_id: 'AUDSUP2', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
        TS(4),
      ),
    );
    await tratar(
      tAntigo,
      evento(
        tAntigo,
        'cadastros.produto.alterado@1',
        prod1Id,
        cadProduto(prod1Id, [], { codigo: 'AUDSUP1', descricao: 'Suporte Positivo', external_id: 'AUDSUP1', arvore_catalogo: ['Suspensão', 'Suporte+'] }),
        TS(5),
      ),
    );
    await tratar(
      tAntigo,
      evento(tAntigo, 'cadastros.preco.alterado@1', preco1Id, cadPreco(tabAm1Id, filId, prod1Id, { external_id: 'THA-PRC-AUDSUP1-AM1', preco_centavos: 10_249 }), TS(6)),
    );
    await tratar(
      tAntigo,
      evento(tAntigo, 'cadastros.preco.alterado@1', preco2Id, cadPreco(tabAm1Id, filId, prod2Id, { external_id: 'THA-PRC-AUDSUP2-AM1', preco_centavos: 38_612 }), TS(7)),
    );
    await tratar(
      tAntigo,
      evento(
        tAntigo,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: null, enderecos: [endereco] }),
        TS(8),
      ),
    );

    // Simula estado legado confirmado no Hub antes da CICLO-01 (payload sem a chave tabela_preco_external_id)
    const [cliAntes] = await espelhoEntidade(tAntigo, 'cliente');
    const { tabela_preco_external_id: _removido, ...payloadLegado } = cliAntes!.payload as Record<string, unknown>;
    const hashLegado = hashRegistro(payloadLegado);
    await adm(
      `UPDATE integracao_fdv.registro_publicado
          SET payload = $2::jsonb, hash = $3, hash_confirmado = $3, confirmado_em = $4, pendente = false, fonte_refs = $5::jsonb
        WHERE tenant_id = $1 AND entidade = 'cliente' AND registro_external_id = 'THA-CLI-000001'`,
      [tAntigo, JSON.stringify(payloadLegado), hashLegado, AGORA, JSON.stringify({ filial_id: filId, vendedor_id: venId })],
    );

    const enviadosAntigo: LoteEnviado[] = [];
    const hubAntigo = hubGravador(enviadosAntigo);
    let relogioAntigo = await drenar(tAntigo, hubAntigo, 0, 18);

    // Confirma que os preços de AUDSUP1 (R$ 102,49) e AUDSUP2 (R$ 386,12) já saíram na THA-TAB-AM1
    const precosEnviados = enviadosAntigo.filter((l) => l.entidade === 'preco').flatMap((l) => l.registros);
    expect(
      precosEnviados
        .map((r) => ({ id: r.external_id, tab: r.tabela_external_id, prod: r.produto_external_id, cents: r.preco_cents }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id))),
    ).toEqual([
      { id: 'THA-PRC-AUDSUP1-AM1', tab: 'THA-TAB-AM1', prod: 'AUDSUP1', cents: 10_249 },
      { id: 'THA-PRC-AUDSUP2-AM1', tab: 'THA-TAB-AM1', prod: 'AUDSUP2', cents: 38_612 },
    ]);

    // Reenvio isolado do cliente antigo agora com tabela_preco_id = tabAm1Id
    enviadosAntigo.length = 0;
    await tratar(
      tAntigo,
      evento(
        tAntigo,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: tabAm1Id, enderecos: [endereco] }),
        TS(15),
      ),
    );
    const [cliReimportado] = await espelhoEntidade(tAntigo, 'cliente');
    expect(cliReimportado!.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
    expect(cliReimportado!.fonte_refs).toMatchObject({ tabela_preco_id: tabAm1Id });
    expect(cliReimportado!.pendente).toBe(true);

    relogioAntigo = await drenar(tAntigo, hubAntigo, relogioAntigo, 8);
    const lotesCliReenvio = enviadosAntigo.filter((l) => l.entidade === 'cliente');
    expect(lotesCliReenvio).toHaveLength(1);
    expect(lotesCliReenvio[0]!.registros).toMatchObject([{ external_id: 'THA-CLI-000001', tabela_preco_external_id: 'THA-TAB-AM1' }]);
    const [cliConfirmado] = await espelhoEntidade(tAntigo, 'cliente');
    expect(cliConfirmado!.pendente).toBe(false);
    expect(cliConfirmado!.hash_confirmado).toBe(cliConfirmado!.hash);

    // Segundo reenvio isolado idêntico: idempotente (não gera novo lote nem muda hash)
    enviadosAntigo.length = 0;
    await tratar(
      tAntigo,
      evento(
        tAntigo,
        'cadastros.cliente.alterado@1',
        cliId,
        cadCliente(cliId, filId, { external_id: 'THA-CLI-000001', vendedor_id: venId, tabela_preco_id: tabAm1Id, enderecos: [endereco] }),
        TS(16),
      ),
    );
    await drenar(tAntigo, hubAntigo, relogioAntigo, 4);
    expect(enviadosAntigo).toHaveLength(0);
    expect((await espelhoEntidade(tAntigo, 'cliente'))[0]!.hash).toBe(cliConfirmado!.hash);

    // Subcaso 2: cliente e preços chegam ANTES da tabela de preço -> recomposição via fonte_refs.tabela_preco_id
    const tRecomp = await montarTenant('ciclo01-recomp');
    const f2 = U();
    const v2 = U();
    const tab2 = U();
    const p1 = U();
    const p2 = U();
    const pr1 = U();
    const pr2 = U();
    const c2 = U();
    const e2 = U();
    const end2 = { id: e2, tipo: 'principal', ...cadFilial(f2).endereco };

    await tratar(tRecomp, evento(tRecomp, 'cadastros.filial.alterada@1', f2, cadFilial(f2, { external_id: 'THA-FIL-1' }), TS(1)));
    await tratar(tRecomp, evento(tRecomp, 'cadastros.vendedor.alterado@1', v2, cadVendedor(v2, f2, { external_id: 'THA-VEN-1' }), TS(2)));
    await tratar(
      tRecomp,
      evento(
        tRecomp,
        'cadastros.produto.alterado@1',
        p2,
        cadProduto(p2, [], { codigo: 'AUDSUP2', descricao: 'Suporte Negativo', external_id: 'AUDSUP2', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
        TS(3),
      ),
    );
    await tratar(
      tRecomp,
      evento(
        tRecomp,
        'cadastros.produto.alterado@1',
        p1,
        cadProduto(p1, [], { codigo: 'AUDSUP1', descricao: 'Suporte Positivo', external_id: 'AUDSUP1', arvore_catalogo: ['Suspensão', 'Suporte+'] }),
        TS(4),
      ),
    );
    // Cliente e preços chegam ANTES da tabela THA-TAB-AM1
    await tratar(
      tRecomp,
      evento(
        tRecomp,
        'cadastros.cliente.alterado@1',
        c2,
        cadCliente(c2, f2, { external_id: 'THA-CLI-000001', vendedor_id: v2, tabela_preco_id: tab2, enderecos: [end2] }),
        TS(5),
      ),
    );
    await tratar(
      tRecomp,
      evento(tRecomp, 'cadastros.preco.alterado@1', pr1, cadPreco(tab2, f2, p1, { external_id: 'THA-PRC-AUDSUP1-AM1', preco_centavos: 10_249 }), TS(6)),
    );
    await tratar(
      tRecomp,
      evento(tRecomp, 'cadastros.preco.alterado@1', pr2, cadPreco(tab2, f2, p2, { external_id: 'THA-PRC-AUDSUP2-AM1', preco_centavos: 38_612 }), TS(7)),
    );

    const [cliAntesTab] = await espelhoEntidade(tRecomp, 'cliente');
    expect(cliAntesTab!.fonte_refs).toMatchObject({ tabela_preco_id: tab2 });
    expect('tabela_preco_external_id' in cliAntesTab!.payload).toBe(false);

    // Agora a tabela THA-TAB-AM1 chega: recomposição preenche o cliente e os dois preços
    await tratar(tRecomp, evento(tRecomp, 'cadastros.tabela_preco.alterada@1', tab2, cadTabela(tab2, { external_id: 'THA-TAB-AM1', nome: 'Tabela AM 1' }), TS(8)));

    const [cliAposTab] = await espelhoEntidade(tRecomp, 'cliente');
    expect(cliAposTab!.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
    expect(cliAposTab!.pendente).toBe(true);
    expect(
      (await espelhoEntidade(tRecomp, 'preco')).map((r) => [r.external_id, r.payload.tabela_external_id, r.payload.produto_external_id, r.payload.preco_cents]),
    ).toEqual([
      ['THA-PRC-AUDSUP1-AM1', 'THA-TAB-AM1', 'AUDSUP1', 10_249],
      ['THA-PRC-AUDSUP2-AM1', 'THA-TAB-AM1', 'AUDSUP2', 38_612],
    ]);

    const enviadosRecomp: LoteEnviado[] = [];
    const hubRecomp = hubGravador(enviadosRecomp);
    const relogioRecomp = await drenar(tRecomp, hubRecomp, 0, 18);

    const cliEnviadoRecomp = enviadosRecomp.filter((l) => l.entidade === 'cliente').flatMap((l) => l.registros);
    expect(cliEnviadoRecomp).toMatchObject([{ external_id: 'THA-CLI-000001', tabela_preco_external_id: 'THA-TAB-AM1' }]);
    const [cliFinalRecomp] = await espelhoEntidade(tRecomp, 'cliente');
    expect(cliFinalRecomp!.pendente).toBe(false);
    expect(cliFinalRecomp!.hash_confirmado).toBe(cliFinalRecomp!.hash);

    // Repetir evento da tabela sem alteração é idempotente: não dispara reenvio do cliente nem dos preços
    enviadosRecomp.length = 0;
    await tratar(tRecomp, evento(tRecomp, 'cadastros.tabela_preco.alterada@1', tab2, cadTabela(tab2, { external_id: 'THA-TAB-AM1', nome: 'Tabela AM 1' }), TS(12)));
    await drenar(tRecomp, hubRecomp, relogioRecomp, 4);
    expect(enviadosRecomp).toHaveLength(0);
  });
});
