/**
 * TST-0017 (RN-INF-04, RN-INF-14): no erro `filial_codigo_repetido` o monitor diz qual outra filial repete a ordem do CNPJ: as outras
 * filiais ATIVAS do espelho (mesmo `payload.codigo`), com chave e nome, sem CNPJ e sem migração. Contra o PostgreSQL real.
 */
import { type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admSql, criarCredencial, espelho } from './apoio-conector-teste';
import { lerMonitor, listarErrosDoLote } from './monitor';

const filial = (id: string, codigo: string, nome: string, o: Record<string, unknown> = {}) => ({ external_id: id, ativo: true, codigo, nome, cnpj: '12345678000195', ...o });

describe.skipIf(!PG_DISPONIVEL)('TST-0017: filial que repete a ordem do CNPJ', { timeout: 30_000 }, () => {
  let efemero: BancoEfemero;
  let banco: BancoPg;
  let adm: ReturnType<typeof admSql>;

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    adm = admSql(efemero);
    banco = efemero.banco('macuxierp_app', 4);
  });
  afterAll(async () => {
    await efemero?.remover();
  });

  async function cenario(slug: string): Promise<{ t: string; lote: string }> {
    const t = await criarTenant(efemero.admin, slug, ['integracao-fdv']);
    await criarCredencial(efemero.admin, t, { conector: `conector-${slug}` });
    await espelho(efemero.admin, t, 'filial', filial('F-A', '0001', 'Matriz'));
    await espelho(efemero.admin, t, 'filial', filial('F-B', '0001', 'Filial Norte'));
    await espelho(efemero.admin, t, 'filial', filial('F-C', '0001', 'Filial Velha', { ativo: false }), { ativo: false });
    await espelho(efemero.admin, t, 'filial', filial('F-D', '0002', 'Filial Sul'));
    const [lote] = await adm(
      `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, hub_lote_id, concluido_em, contagens)
       SELECT $1, 'filial', c.id, 'delta', repeat('c', 64), 'concluido', gen_random_uuid(), now(), '{}'::jsonb FROM integracao_fdv.credencial c WHERE c.tenant_id = $1 RETURNING id`, [t]);
    await adm("INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo) VALUES ($1, $2, 0, 'erp', 'filial', 'F-A', 'filial_codigo_repetido', 'codigo')", [t, lote!.id]);
    await adm("INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo) VALUES ($1, $2, 1, 'erp', 'filial', 'F-D', 'campo_invalido', 'cnpj')", [t, lote!.id]);
    return { t, lote: lote!.id as string };
  }

  it('RN-INF-04: o erro devolve as outras filiais ativas com a mesma ordem (chave e nome), sem a própria, sem inativa e sem CNPJ', async () => {
    const { t, lote } = await cenario('fr-a');
    const r = await banco.comTenant(t, (tx) => listarErrosDoLote(tx, t, lote, { limite: 10 }));
    const repetido = r.itens.find((x) => x.codigo === 'filial_codigo_repetido')!;
    expect(repetido.filiais_com_mesma_ordem).toEqual([{ chave: 'F-B', nome: 'Filial Norte' }]);
    expect(JSON.stringify(r)).not.toContain('12345678000195');
    expect(r.itens.find((x) => x.codigo === 'campo_invalido')).not.toHaveProperty('filiais_com_mesma_ordem');
  });

  it('RN-INF-04: o monitor traz o mesmo vínculo nos erros abertos', async () => {
    const { t } = await cenario('fr-b');
    const m = await banco.comTenant(t, (tx) => lerMonitor(tx, t));
    expect(m.erros.find((x) => x.codigo === 'filial_codigo_repetido')?.filiais_com_mesma_ordem).toEqual([{ chave: 'F-B', nome: 'Filial Norte' }]);
  });

  it('RN-INF-04: outro tenant com o mesmo código não aparece', async () => {
    const a = await cenario('fr-c1');
    const b = await cenario('fr-c2');
    await adm("UPDATE integracao_fdv.registro_publicado SET ativo = false WHERE tenant_id = $1 AND registro_external_id = 'F-B'", [b.t]);
    const r = await banco.comTenant(a.t, (tx) => listarErrosDoLote(tx, a.t, a.lote, { limite: 10 }));
    expect(r.itens.find((x) => x.codigo === 'filial_codigo_repetido')?.filiais_com_mesma_ordem).toEqual([{ chave: 'F-B', nome: 'Filial Norte' }]);
  });
});
