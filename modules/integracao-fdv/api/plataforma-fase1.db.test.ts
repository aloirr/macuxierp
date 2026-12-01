/**
 * T-0166 fase 1 contra o PostgreSQL real (0109 e 0111): o Envio parado separado do Com erro (`envio_parado_motivo` do `portal_ler`),
 * o nome editável da integração e o Revogar do FDV (que vale sem a licença do módulo). Cada chamada roda no `comoConfigTx`.
 */
import { randomUUID } from 'node:crypto';
import { CAMINHOS_INTEGRACAO_FDV_PLATAFORMA as C, ErroApi, type Transacao } from '@macuxierp/platform-sdk';
import { comoConfigTx, criarBancoEfemero, criarTenant, semearSessaoSuperadmin, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarPluginPlataformaIntegracaoFdv, repositorioPortalSql } from './plataforma';

const MESTRA = Buffer.alloc(32, 13);
const ENTRADA = { conector_id: 'erp-fase1', chave: 'chave-fase1-0123456789abcdef-NAO-VAZAR', ambiente: 'teste' };

describe.skipIf(!PG_DISPONIVEL)('T-0166 fase 1: envio parado, nome e Revogar do FDV no PostgreSQL real', () => {
  let b: BancoEfemero;
  let sessao: string;
  let SA: string;
  const plugin = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, chaveVersao: 1 });

  const chamar = async (metodo: string, caminho: string, e: { corpo?: unknown; params: Record<string, string> }) => {
    const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`rota ${metodo} ${caminho}`);
    return comoConfigTx(b.admin, sessao, (tx: Transacao) =>
      // hora-fixa-ok: o instante do contexto só alimenta a rota
      r.executar({ sessao: { superadmin_id: SA, sessao_id: sessao }, tx, request_id: randomUUID(), agora: new Date(), auditar: async () => {} }, { corpo: r.corpo ? r.corpo.parse(e.corpo) : undefined, params: e.params } as never));
  };
  type Ler = { credencial_id: string | null; nome: string | null; cadastros: { entidade: string; envio_parado_motivo: string | null }[] };
  const ler = async (t: string) => (await chamar('GET', C.ler, { params: { id: t } })).corpo as Ler;
  // O GET público do SDK não traz o envio_parado_motivo (vem no /cadastros): aqui lê-se o portal_ler cru, que o alimenta.
  const lerCru = (t: string) => comoConfigTx(b.admin, sessao, (tx: Transacao) => repositorioPortalSql.ler(tx, t));
  const nova = async (slug: string, modulos = ['integracao-fdv']) => {
    const t = await criarTenant(b.admin, slug, modulos);
    await chamar('PUT', C.credencial, { params: { id: t }, corpo: ENTRADA });
    return t;
  };

  beforeAll(async () => {
    b = await criarBancoEfemero();
    ({ superadmin_id: SA, sessao_id: sessao } = await semearSessaoSuperadmin(b.admin));
  }, 120_000);
  afterAll(async () => {
    await b?.remover();
  });

  it('RN-INF-14 (EP1): a pausa e o lote recusado/falhou viram envio_parado_motivo; erro por linha sozinho NÃO é Envio parado', async () => {
    const t = await nova('f1-ep');
    await b.admin.query("INSERT INTO integracao_fdv.cursor_entidade (tenant_id, entidade, pausada_motivo, pausada_em, proximo_em) VALUES ($1, 'filial', 'versao', now(), now())", [t]);
    await b.admin.query("INSERT INTO integracao_fdv.cursor_entidade (tenant_id, entidade, proximo_em) VALUES ($1, 'vendedor', now())", [t]);
    await b.admin.query(
      `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, ultimo_erro_codigo, concluido_em)
       SELECT $1, 'vendedor', c.id, 'delta', repeat('d', 64), 'recusado', 'regra_invalida', now() FROM integracao_fdv.credencial c WHERE c.tenant_id = $1 AND c.substituida_em IS NULL`, [t]);
    const lote = (await b.admin.query(
      `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, hub_lote_id, concluido_em)
       SELECT $1, 'produto', c.id, 'delta', repeat('e', 64), 'concluido_com_erros', gen_random_uuid(), now() FROM integracao_fdv.credencial c WHERE c.tenant_id = $1 AND c.substituida_em IS NULL RETURNING id`, [t])).rows[0]!.id;
    await b.admin.query("INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo) VALUES ($1, $2, 0, 'hub', 'produto', 'P1', 'campo_invalido')", [t, lote]);
    const por = new Map((await lerCru(t)).cadastros.map((c) => [c.entidade, c.envio_parado_motivo]));
    expect(por.get('filial')).toBe('versao');
    expect(por.get('vendedor')).toBe('lote_recusado');
    expect(por.get('produto')).toBeNull(); // só erro por linha: é "Com erro", não "Envio parado"
    expect(por.get('preco')).toBeNull();
  });

  it('RN-INF-05: renomear grava o nome, aparece no GET e a troca de chave o mantém; nome inválido é recusado pelo Zod do SDK e outra credencial é 409', async () => {
    const t = await nova('f1-nome');
    const antes = await ler(t);
    expect(antes.nome).toBeNull();
    const r = await chamar('PUT', C.nome, { params: { id: t }, corpo: { credencial_id: antes.credencial_id, nome: '  FDV da matriz ' } });
    expect(r.corpo).toEqual({ id: antes.credencial_id, nome: 'FDV da matriz' });
    expect((await ler(t)).nome).toBe('FDV da matriz');
    await chamar('PUT', C.credencial, { params: { id: t }, corpo: { ...ENTRADA, chave: 'outra-chave-fase1-0123456789abcdef-NAO-VAZAR' } });
    expect((await ler(t)).nome).toBe('FDV da matriz'); // herdado na troca (0111)
    await expect(chamar('PUT', C.nome, { params: { id: t }, corpo: { credencial_id: randomUUID(), nome: 'X' } })).rejects.toMatchObject({ code: 'MXI02' });
    await expect(chamar('PUT', C.nome, { params: { id: t }, corpo: { credencial_id: antes.credencial_id, nome: '   ' } })).rejects.toThrow();
    const aud = (await b.admin.query("SELECT acao FROM plataforma.auditoria WHERE tenant_id = $1 AND acao = 'integracao-fdv.credencial.renomear'", [t])).rows;
    expect(aud).toHaveLength(1);
  });

  it('RN-INF-05: revogar tira a credencial ativa, audita, não mexe no espelho e a segunda chamada é 409; vale sem a licença do módulo', async () => {
    const t = await nova('f1-rev');
    const c = await ler(t);
    const r = (await chamar('POST', C.revogar, { params: { id: t }, corpo: { credencial_id: c.credencial_id } })).corpo as { id: string; revogada_em: string };
    expect(r.id).toBe(c.credencial_id);
    expect((await ler(t)).credencial_id).toBeNull();
    const linha = (await b.admin.query('SELECT revogada_em, substituida_em, chave_cifrada FROM integracao_fdv.credencial WHERE id = $1', [c.credencial_id])).rows[0]!;
    expect(linha.revogada_em).not.toBeNull();
    expect(linha.chave_cifrada).toBeNull();
    await expect(chamar('POST', C.revogar, { params: { id: t }, corpo: { credencial_id: c.credencial_id } })).rejects.toMatchObject({ status: 409 });

    // sem a licença do módulo (desligado depois de ter credencial): renomear é 422, revogar passa
    const s = await nova('f1-rev-sem');
    const cs = await ler(s);
    await b.admin.query("UPDATE plataforma.tenant_modulo SET ativo = false WHERE tenant_id = $1 AND modulo = 'integracao-fdv'", [s]);
    await expect(chamar('PUT', C.nome, { params: { id: s }, corpo: { credencial_id: cs.credencial_id, nome: 'A' } })).rejects.toBeInstanceOf(ErroApi);
    await expect(chamar('POST', C.revogar, { params: { id: s }, corpo: { credencial_id: cs.credencial_id } })).resolves.toMatchObject({ corpo: { id: cs.credencial_id } });
    const aud = (await b.admin.query("SELECT acao FROM plataforma.auditoria WHERE tenant_id = $1 AND acao = 'integracao-fdv.credencial.revogar'", [s])).rows;
    expect(aud).toHaveLength(1);
  });
});
