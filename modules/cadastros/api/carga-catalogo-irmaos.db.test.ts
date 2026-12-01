/**
 * T-0162 (RN-CAD-18): a carga do catálogo no PostgreSQL real: o código é único só entre irmãos (índice da migração 0108,
 * `UNIQUE (tenant_id, pai_id, codigo) NULLS NOT DISTINCT`), o conflito diz o irmão e o filho de pai recusado sai com a mensagem própria.
 * Mesmos auxiliares do `entrada-catalogo.db.test.ts`. Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`).
 */
import { randomBytes } from 'node:crypto';
import { TRABALHO_ENTRADA_LOTE, type ContextoEntrada, type PedidoTrabalho, type RotaEntrada, type Trabalho, type Transacao } from '@macuxierp/platform-sdk';
import { AuditoriaPg, OutboxPg, FilaDeTrabalhosPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { LoteResultado } from '@macuxierp/platform-sdk/hub-v1';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MSG_PAI_RECUSADO } from '../domain';
import { criarExecutorEntradaLote } from './entrada-lote';
import { entradaSql } from './entrada-sql';
import { rotasEntrada } from './entrada-rotas';
import { repositoriosSql } from './sql';

const AGORA = new Date('2026-11-26T16:00:00.000Z');

describe.skipIf(!PG_DISPONIVEL)('carga do catálogo: código único entre irmãos (T-0162, PostgreSQL real)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let A: string;
  let credA: string;
  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
  const executor = criarExecutorEntradaLote({ repositorios: repositoriosSql, entrada: entradaSql, outbox: new OutboxPg(), auditoria: new AuditoriaPg(), fila: new FilaDeTrabalhosPg(), agora: () => AGORA });
  const corpo = (registros: unknown[]) => ({
    versao_contrato: 'v1', entidade: 'catalogo_no', modo: 'delta', enviado_em: '2026-11-26T15:59:00.000Z', cursor: null, registros, linhas_invalidas: [], linhas_invalidas_omitidas: 0,
  });
  const rota = (metodo: 'GET' | 'POST', caminho: string) => rotasEntrada.find((r) => r.metodo === metodo && r.caminho === caminho) as RotaEntrada;
  const chamar = (tenant: string, metodo: 'GET' | 'POST', caminho: string, o: { corpo?: unknown; params?: Record<string, string>; chave?: string } = {}) =>
    app.comTenant(tenant, async (tx: Transacao) => {
      const r = rota(metodo, caminho);
      const pedidos: PedidoTrabalho[] = [];
      const ctx: ContextoEntrada = {
        conector: { tenant_id: tenant, credencial_id: credA, conector_id: 'conector-1' }, tx, request_id: 'req', agora: AGORA,
        enfileirar: async (p) => { pedidos.push({ ...p, tenant_id: tenant }); return { id: 'x' }; },
      };
      const resposta = await r.executar(ctx, {
        corpo: r.corpo ? r.corpo.parse(o.corpo) : undefined, consulta: r.consulta ? r.consulta.parse({}) : undefined, params: o.params ?? {},
        cabecalhos: o.chave ? { 'idempotency-key': o.chave } : {}, arquivos: {}, todosArquivos: {},
      });
      return { resposta, pedidos };
    });
  const trabalho = (tenant: string, loteId: string): Trabalho => ({ id: randomBytes(4).toString('hex'), tipo: TRABALHO_ENTRADA_LOTE, tenant_id: tenant, payload: { lote_id: loteId }, tentativas: 0 });
  let n = 0;
  const enviar = async (registros: unknown[]): Promise<LoteResultado> => {
    n += 1;
    const id = ((await chamar(A, 'POST', '/lotes', { corpo: corpo(registros), chave: `chave-irmaos-db-${n}-xxx` })).resposta.corpo as { lote_id: string }).lote_id;
    await worker.comTenant(A, (tx) => executor.executar(trabalho(A, id), tx));
    return (await chamar(A, 'GET', '/lotes/:id', { params: { id } })).resposta.corpo as LoteResultado;
  };
  const no = (ext: string, codigo: string, nivel: number, pai?: string, extra: Record<string, unknown> = {}) => ({
    external_id: ext, alterado_em: '2026-11-26T10:00:00.000Z', ativo: true, codigo, nome: `Nó ${ext}`, nivel, ordem: 0, ...(pai ? { pai_external_id: pai } : {}), ...extra,
  });
  const DEPOIS = { alterado_em: '2026-11-26T11:00:00.000Z' };
  const DEPOIS2 = { alterado_em: '2026-11-26T12:00:00.000Z' };

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    A = await criarTenant(efemero.admin, 'carga-catalogo-irmaos', ['cadastros']);
    credA = (await admin(
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo) VALUES ($1, 'conector-1', decode($2, 'hex'), 'abcd1234') RETURNING id`,
      [A, 'ab'.repeat(32)],
    ))[0]!.id as string;
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  it('RN-CAD-18: LEVE sob FREIO e sob MOTOR, e ACESSORIOS dentro de ACESSORIOS, são gravados', async () => {
    const r = await enviar([
      no('PECAS', 'PECAS', 1), no('FREIO', 'FREIO', 2, 'PECAS'), no('MOTOR', 'MOTOR', 2, 'PECAS'), no('FREIO-LEVE', 'LEVE', 3, 'FREIO'), no('MOTOR-LEVE', 'LEVE', 3, 'MOTOR'),
      no('ACC', 'ACESSORIOS', 1), no('ACC-ACC', 'ACESSORIOS', 2, 'ACC'),
    ]);
    expect(r).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 7 } });
    expect(await admin("SELECT count(*)::int AS n FROM cadastros.catalogo_no WHERE tenant_id = $1 AND codigo IN ('LEVE', 'ACESSORIOS')", [A])).toEqual([{ n: 4 }]);
  }, 60_000);

  it('RN-CAD-18: o conflito entre irmãos diz o irmão e o filho, o neto e o bisneto saem com "Pai recusado antes no mesmo lote"', async () => {
    const r = await enviar([no('FREIO-LEVE-2', 'LEVE', 3, 'FREIO', DEPOIS), no('N4', 'X', 4, 'FREIO-LEVE-2', DEPOIS), no('N5', 'Y', 5, 'N4', DEPOIS), no('N6', 'Z', 6, 'N5', DEPOIS)]);
    expect(r.erros.map((e) => [e.external_id, e.campo, e.codigo, e.mensagem])).toEqual([
      ['FREIO-LEVE-2', 'codigo', 'regra_invalida', 'O código já é usado pelo nó irmão "Nó FREIO-LEVE" (external_id FREIO-LEVE) debaixo do mesmo pai.'],
      ['N4', 'pai_external_id', 'referencia_ausente', MSG_PAI_RECUSADO],
      ['N5', 'pai_external_id', 'referencia_ausente', MSG_PAI_RECUSADO],
      ['N6', 'pai_external_id', 'referencia_ausente', MSG_PAI_RECUSADO],
    ]);
    expect(await admin("SELECT count(*)::int AS n FROM cadastros.catalogo_no WHERE tenant_id = $1 AND external_id IN ('FREIO-LEVE-2', 'N4', 'N5', 'N6')", [A])).toEqual([{ n: 0 }]);
  }, 60_000);

  it('RN-CAD-18: trocar o código para o de um irmão (e mover para pai com irmão igual) vira CARGA_CONFLITO com o irmão, não 409 genérico', async () => {
    const msg = 'O código já é usado pelo nó irmão "Nó FREIO-LEVE" (external_id FREIO-LEVE) debaixo do mesmo pai.';
    const cria = await enviar([no('FREIO-PESADA', 'PESADA', 3, 'FREIO', DEPOIS)]);
    expect(cria).toMatchObject({ erros: [], contagens: { novas: 1 } });
    const troca = await enviar([no('FREIO-PESADA', 'LEVE', 3, 'FREIO', DEPOIS2)]);
    expect(troca.erros.map((e) => [e.external_id, e.campo, e.codigo, e.mensagem])).toEqual([['FREIO-PESADA', 'codigo', 'regra_invalida', msg]]);
    const move = await enviar([no('MOTOR-LEVE', 'LEVE', 3, 'FREIO', DEPOIS2)]);
    expect(move.erros.map((e) => [e.external_id, e.campo, e.codigo, e.mensagem])).toEqual([['MOTOR-LEVE', 'codigo', 'regra_invalida', msg]]);
    expect(await admin("SELECT codigo FROM cadastros.catalogo_no WHERE tenant_id = $1 AND external_id = 'FREIO-PESADA'", [A])).toEqual([{ codigo: 'PESADA' }]);
  }, 60_000);
});
