/**
 * TST-0017 (RN-INF-14): o `lote_erro` aberto só fechava quando o próprio registro era aceito, e o cadastro seguia "Com erro" com o
 * último lote "Concluído, 0 erros". Agora, ao concluir a carga sem erro (delta sem inválidas nem retidas, ou a última parte da
 * completa), fecha o erro do registro que o ERP reavaliou: aceito, fora do espelho ativo ou válido agora. O inválido firme sem
 * alteração fica aberto. Contra o PostgreSQL real, com dublê do Hub, só dado fictício.
 */
import { OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAgendaConector } from './agenda-conector';
import { mais } from './conector-comum';
import { AGORA, admSql, ciclo, criarCredencial, cursorEntidade, espelho, hubDuble, loteAceito, loteConcluido, ok, payloadProduto } from './apoio-conector-teste';

const agenda = criarAgendaConector({ outbox: new OutboxPg() });
const LOTE_ID = '5d1f7a39-2b84-4c06-9e53-8a0b1c2d3e4f';

describe.skipIf(!PG_DISPONIVEL)('TST-0017: carga concluída sem erro fecha os erros reavaliados', { timeout: 30_000 }, () => {
  let efemero: BancoEfemero;
  let banco: BancoPg;
  let adm: ReturnType<typeof admSql>;

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    adm = admSql(efemero);
    banco = efemero.banco('macuxierp_worker', 6);
  });
  afterAll(async () => {
    await efemero?.remover();
  });

  /** Tenant com produtos no espelho e um erro aberto (`falha_processamento`, origem hub) para cada chave pedida. */
  async function cenario(slug: string, erros: readonly string[]): Promise<{ t: string }> {
    const t = await criarTenant(efemero.admin, slug, ['integracao-fdv']);
    const cred = await criarCredencial(efemero.admin, t, { conector: `conector-${slug}` });
    await cursorEntidade(efemero.admin, t, 'produto', { credencialId: cred, cursor: { em: new Date(AGORA.getTime() - 86_400_000), id: 'ANT' } });
    const [lote] = await adm(
      `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, hub_lote_id, concluido_em, contagens)
       SELECT $1, 'produto', c.id, 'delta', repeat('b', 64), 'concluido_com_erros', gen_random_uuid(), now(), '{}'::jsonb FROM integracao_fdv.credencial c WHERE c.tenant_id = $1 RETURNING id`, [t]);
    for (const [i, chave] of erros.entries()) {
      await adm("INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo) VALUES ($1, $2, $3, 'hub', 'produto', $4, 'falha_processamento')", [t, lote!.id, i, chave]);
    }
    return { t };
  }
  const abertos = async (t: string) =>
    (await adm("SELECT registro_external_id AS k FROM integracao_fdv.lote_erro WHERE tenant_id = $1 AND resolvido_em IS NULL ORDER BY 1", [t])).map((r) => r.k as string);

  it('RN-INF-14: lote delta concluído sem erro fecha o erro de registro aceito, fora do espelho ativo e válido agora; o firme sem alteração fica aberto', async () => {
    const { t } = await cenario('fe-a', ['ACEITO', 'FORA', 'VALIDO', 'FIRME']);
    await espelho(efemero.admin, t, 'produto', payloadProduto('ACEITO'), { confirmado: true, pendente: false });
    await espelho(efemero.admin, t, 'produto', payloadProduto('FORA'), { ativo: false, pendente: false });
    await espelho(efemero.admin, t, 'produto', payloadProduto('VALIDO'), { pendente: true });
    await espelho(efemero.admin, t, 'produto', payloadProduto('FIRME'), { pendente: false }); // recusado firme: não confirmado, fora da fila
    const hub = hubDuble({ 'POST /lotes': [ok(loteAceito({ id: LOTE_ID, entidade: 'produto', recebidos: 1 }))], 'GET /lotes/{id}': [ok(loteConcluido({ id: LOTE_ID, entidade: 'produto' }))] });
    await ciclo(banco, agenda, hub, AGORA, [t]);
    expect(await abertos(t)).toEqual(['ACEITO', 'FIRME', 'FORA', 'VALIDO']); // antes do fim do lote nada fechou
    await ciclo(banco, agenda, hub, mais(AGORA, 6), [t]);
    expect(await abertos(t)).toEqual(['FIRME']);
    const fechados = await adm("SELECT registro_external_id AS k, resolvido_no_lote_envio_id AS l FROM integracao_fdv.lote_erro WHERE tenant_id = $1 AND resolvido_em IS NOT NULL", [t]);
    expect(fechados).toHaveLength(3);
    for (const f of fechados) expect(f.l).not.toBeNull();
  });

  it('RN-INF-14: delta sem nada a enviar (sem pendente, inválida nem retida) também fecha o resíduo do registro fora do espelho ativo', async () => {
    const { t } = await cenario('fe-b', ['FORA', 'FIRME']);
    await espelho(efemero.admin, t, 'produto', payloadProduto('FORA'), { ativo: false, pendente: false });
    await espelho(efemero.admin, t, 'produto', payloadProduto('FIRME'), { pendente: false });
    const hub = hubDuble();
    await ciclo(banco, agenda, hub, AGORA, [t]);
    expect(await abertos(t)).toEqual(['FIRME']);
    expect(hub.chamadas).toHaveLength(0);
  });

  it('RN-INF-14: com linha inválida na carga, o erro do registro aceito segue aberto (a carga não é "sem erro")', async () => {
    const { t } = await cenario('fe-c', ['ACEITO']);
    await espelho(efemero.admin, t, 'produto', payloadProduto('ACEITO'), { confirmado: true, pendente: false });
    await espelho(efemero.admin, t, 'produto', payloadProduto('RUIM', { nome: '' }), { pendente: true }); // inválida: nome vazio
    const hub = hubDuble({ 'POST /lotes': [ok(loteAceito({ id: LOTE_ID, entidade: 'produto', recebidos: 0 }))], 'GET /lotes/{id}': [ok(loteConcluido({ id: LOTE_ID, entidade: 'produto', recebidas: 0 }))] });
    await ciclo(banco, agenda, hub, AGORA, [t]);
    await ciclo(banco, agenda, hub, mais(AGORA, 6), [t]);
    expect(await abertos(t)).toContain('ACEITO');
  });

  it('RN-INF-14: não toca em erro de outro tenant', async () => {
    const a = await cenario('fe-d1', ['FORA']);
    const b = await cenario('fe-d2', ['FORA']);
    await espelho(efemero.admin, a.t, 'produto', payloadProduto('FORA'), { ativo: false, pendente: false });
    await espelho(efemero.admin, b.t, 'produto', payloadProduto('FORA'), { ativo: false, pendente: false });
    await ciclo(banco, agenda, hubDuble(), AGORA, [a.t]);
    expect(await abertos(a.t)).toEqual([]);
    expect(await abertos(b.t)).toEqual(['FORA']);
  });
});
