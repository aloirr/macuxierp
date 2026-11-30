/**
 * Worker montado como no `main.ts` (T-0035, T-0040), no PostgreSQL migrado com o papel `macuxierp_worker` (RLS):
 * o alerta do A1 grava o aviso e, na segunda rodada do dia, não duplica; a exportação LGPD fecha com o catálogo real.
 * Sem Postgres o teste pula (falha com `MACUXI_PG_EXIGIR=1`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { TRABALHO_EXPORTAR } from '@macuxierp/core/contracts';
import { ArmazenamentoMemoria, TRABALHO_ENTRADA_LOTE } from '@macuxierp/platform-sdk';
import { CatalogoArquivosPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montarExecutores, montarRotinas } from './modulos';
import { DIA_MS } from './rotinas';

const log = pino({ level: 'silent' });

describe.skipIf(!PG_DISPONIVEL)('worker montado com os adaptadores do core (PostgreSQL, papel macuxierp_worker)', () => {
  let b: BancoEfemero;
  let worker: BancoPg;
  let T: string;
  const filial = randomUUID();
  const agora = new Date();
  agora.setUTCHours(11, 0, 0, 0);

  beforeAll(async () => {
    b = await criarBancoEfemero();
    worker = b.banco('macuxierp_worker');
    T = await criarTenant(b.admin, 'worker-a1');
    await b.admin.query(
      `INSERT INTO core.certificado (id, tenant_id, filial_id, titular, cnpj, valido_de, valido_ate, impressao_digital, pfx_cifrado, pfx_nonce, senha_cifrada, senha_nonce, ativo)
       VALUES ($1, $2, $3, 'Titular Teste', '11222333000181', $4, $5, $6, $7, $8, $7, $9, true)`,
      [randomUUID(), T, filial, new Date(agora.getTime() - 300 * DIA_MS), new Date(agora.getTime() + 12 * DIA_MS), 'ef'.repeat(32), Buffer.from('PFX-CIFRADO'), Buffer.alloc(12, 1), Buffer.alloc(12, 2)],
    );
  }, 120_000);
  afterAll(async () => {
    await b?.remover();
  });

  it('RF-CORE-04: a rotina montada grava o aviso do A1 e não duplica na segunda rodada do dia', async () => {
    const [alerta] = montarRotinas({ banco: worker, log });
    expect(await alerta!.executar(agora)).toMatchObject({ avisos: 1, repetidos: 0, falhas: 0 });
    expect(await alerta!.executar(agora)).toMatchObject({ avisos: 0, repetidos: 1, falhas: 0 });
    const { rows } = await b.admin.query('SELECT filial_id, dias, dia::text AS dia FROM core.aviso_a1 WHERE tenant_id = $1', [T]);
    expect(rows).toEqual([{ filial_id: filial, dias: 12, dia: agora.toISOString().slice(0, 10) }]);
  });

  it('RF-CORE-06: a exportação LGPD fica pronta, com o arquivo no catálogo', async () => {
    const id = randomUUID();
    await b.admin.query('INSERT INTO core.exportacao (id, tenant_id, pedido_por) VALUES ($1, $2, $3)', [id, T, randomUUID()]);
    const armazenamento = new ArmazenamentoMemoria();
    const [exportar] = montarExecutores({ banco: worker, log, armazenamento, catalogo: new CatalogoArquivosPg(), agora: () => agora });
    const r = await worker.comTenant(T, (tx) => exportar!.executar({ id: randomUUID(), tipo: TRABALHO_EXPORTAR, tenant_id: T, payload: { exportacao_id: id }, tentativas: 0 }, tx));
    expect(r).toMatchObject({ exportacao_id: id, estado: 'pronta' });
    const { rows } = await b.admin.query<{ estado: string; chave_s3: string }>(
      'SELECT e.estado, a.chave_s3 FROM core.exportacao e JOIN plataforma.arquivo a ON a.id = e.arquivo_id WHERE e.id = $1',
      [id],
    );
    expect(rows).toEqual([{ estado: 'pronta', chave_s3: `macuxierp/${T}/exportacoes/${id}.zip` }]);
    const zip = Buffer.from(armazenamento.objetos.get(rows[0]!.chave_s3)!.corpo).toString('latin1');
    expect(zip).toContain('core.json');
    expect(zip).toContain('pedido.json'); // T-0016: o exportador do pedido roda com o papel do worker
  });

  it('RN-CORE-46 (ADR 0025 §5.3): o vendedor da /entrada/v1 vira usuário sem acesso com o mesmo UUID, sem repetir no reenvio', async () => {
    const E = await criarTenant(b.admin, 'worker-entrada', ['cadastros']);
    await b.admin.query(
      `INSERT INTO cadastros.filial (tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao)
       VALUES ($1, '12345678000195', 'Filial', '3', 'Rua A', '1', 'Centro', '1302603', 'AM', '69000000', true)`,
      [E],
    );
    const credencial = (await b.admin.query<{ id: string }>(
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo) VALUES ($1, 'conector-w', decode($2, 'hex'), 'abcd1234') RETURNING id`,
      [E, 'ab'.repeat(32)],
    )).rows[0]!.id;
    const entrada = montarExecutores({ banco: worker, log, armazenamento: new ArmazenamentoMemoria(), catalogo: new CatalogoArquivosPg(), agora: () => agora })
      .find((e) => e.tipo === TRABALHO_ENTRADA_LOTE)!;
    const enviar = async (chave: string, alterado_em: string, nome: string) => {
      const corpo = {
        versao_contrato: 'v1', entidade: 'vendedor', modo: 'delta', enviado_em: alterado_em, cursor: null,
        registros: [{ external_id: 'VW1', alterado_em, ativo: true, nome }], linhas_invalidas: [], linhas_invalidas_omitidas: 0,
      };
      const lote = (await b.admin.query<{ id: string }>(
        `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, modo, idempotency_key, hash_corpo, corpo, recebidos)
         VALUES ($1, $2, 'conector-w', 'vendedor', 'delta', $3, $4, $5::jsonb, 1) RETURNING id`,
        [E, credencial, chave, createHash('sha256').update(JSON.stringify(corpo)).digest('hex'), JSON.stringify(corpo)],
      )).rows[0]!.id;
      const trabalho = { id: randomUUID(), tipo: TRABALHO_ENTRADA_LOTE, tenant_id: E, payload: { lote_id: lote }, tentativas: 0 };
      expect(await worker.comTenant(E, (tx) => entrada.executar(trabalho, tx))).toEqual({ processados: 1 });
    };
    const usuarios = async () => (await b.admin.query(
      `SELECT u.id, u.perfil, u.acessa_sistema, u.email, u.external_id, v.id AS vendedor_id
         FROM plataforma.usuario u JOIN cadastros.vendedor v ON v.usuario_id = u.id WHERE u.tenant_id = $1`,
      [E],
    )).rows;

    await enviar('chave-w-0001', new Date(agora.getTime() - 2 * DIA_MS).toISOString(), 'Vendedor Ficticio');
    const [u] = await usuarios();
    expect(u).toMatchObject({ perfil: 'vendedor', acessa_sistema: false, email: null, external_id: 'VW1' });
    expect(u!.vendedor_id).toBe(u!.id);

    await enviar('chave-w-0002', new Date(agora.getTime() - DIA_MS).toISOString(), 'Vendedor Ficticio Dois');
    expect(await usuarios()).toEqual([u]);
  });
});
