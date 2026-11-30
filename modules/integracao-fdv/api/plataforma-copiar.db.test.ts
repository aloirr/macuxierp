/**
 * "Copiar chave" do FDV contra o PostgreSQL real com a 0095 (T-0143, ADR 0024, RN-CORE-42, critério 8): grava a credencial cifrada
 * pela rota de troca, copia pela rota nova e confere que a chave devolvida é igual à original; a cópia fica na auditoria sem o valor.
 * Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`; a 0095 vem do `MACUXI_DB_MIGRACOES` enquanto não está no main).
 */
import { randomUUID } from 'node:crypto';
import { CAMINHOS_INTEGRACAO_FDV_PLATAFORMA as C, ErroApi, MENSAGEM_SEM_CREDENCIAL_FDV, type Transacao } from '@macuxierp/platform-sdk';
import { comoConfigTx, criarBancoEfemero, criarTenant, semearSessaoSuperadmin, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAMINHO_COPIAR_CREDENCIAL_FDV as COPIAR, criarPluginPlataformaIntegracaoFdv } from './plataforma';

const MESTRA = Buffer.alloc(32, 11);
const CHAVE = 'chave-do-conector-copiar-0123456789abcdef-NAO-VAZAR';
const CHAVE_2 = 'segunda-chave-do-conector-copiar-0123456789abcdef-NAO-VAZAR';
const ENTRADA = { conector_id: 'erp-copiar', chave: CHAVE, ambiente: 'teste' };

describe.skipIf(!PG_DISPONIVEL)('copiar a chave do FDV no PostgreSQL real (0095, RN-CORE-42)', () => {
  let b: BancoEfemero;
  let sessao: string;
  let SA: string;
  let A: string;
  let SEM_CRED: string;
  let SEM_MODULO: string;
  const plugin = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, chaveVersao: 1 });

  const chamar = (metodo: string, caminho: string, id: string, corpo?: unknown) => {
    const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`rota ${metodo} ${caminho}`);
    return comoConfigTx(b.admin, sessao, (tx: Transacao) =>
      // hora-fixa-ok: o instante só alimenta a rota
      r.executar({ sessao: { superadmin_id: SA, sessao_id: sessao }, tx, request_id: randomUUID(), agora: new Date(), auditar: async () => {} }, {
        corpo: r.corpo ? r.corpo.parse(corpo) : undefined,
        params: { id },
      } as never));
  };

  beforeAll(async () => {
    b = await criarBancoEfemero();
    A = await criarTenant(b.admin, 'copiar-ifdv-a', ['integracao-fdv']);
    SEM_CRED = await criarTenant(b.admin, 'copiar-ifdv-sem-cred', ['integracao-fdv']);
    SEM_MODULO = await criarTenant(b.admin, 'copiar-ifdv-sem-modulo', []);
    ({ superadmin_id: SA, sessao_id: sessao } = await semearSessaoSuperadmin(b.admin));
  }, 120_000);
  afterAll(async () => {
    await b?.remover();
  });

  it('critério 8: grava cifrada, copia e a chave devolvida é igual à original; a auditoria da cópia não traz o valor', async () => {
    await chamar('PUT', C.credencial, A, ENTRADA);
    const r = await chamar('POST', COPIAR, A, {});
    expect(r.corpo).toEqual({ chave: CHAVE });
    const aud = (await b.admin.query("SELECT acao, superadmin_id FROM plataforma.auditoria WHERE tenant_id = $1 AND acao = 'integracao-fdv.credencial.copiar'", [A])).rows;
    expect(aud).toEqual([{ acao: 'integracao-fdv.credencial.copiar', superadmin_id: SA }]);
    const tudo = (await b.admin.query('SELECT to_jsonb(a)::text AS t FROM plataforma.auditoria a WHERE tenant_id = $1', [A])).rows.map((x) => x.t).join('\n');
    expect(tudo).not.toContain(CHAVE);
    expect(tudo).not.toContain(CHAVE.slice(0, 8));
  });

  it('trocar a chave: a cópia devolve a nova', async () => {
    await chamar('PUT', C.credencial, A, { ...ENTRADA, chave: CHAVE_2 });
    expect((await chamar('POST', COPIAR, A, {})).corpo).toEqual({ chave: CHAVE_2 });
  });

  it('sem credencial ativa = 409; módulo não licenciado = 422 RN-CORE-02; nenhuma das duas audita', async () => {
    await expect(chamar('POST', COPIAR, SEM_CRED, {})).rejects.toMatchObject({ status: 409, message: MENSAGEM_SEM_CREDENCIAL_FDV });
    await expect(chamar('POST', COPIAR, SEM_MODULO, {})).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02' });
    const n = (await b.admin.query("SELECT count(*)::int AS n FROM plataforma.auditoria WHERE tenant_id = ANY($1) AND acao = 'integracao-fdv.credencial.copiar'", [[SEM_CRED, SEM_MODULO]])).rows[0].n;
    expect(n).toBe(0);
  });

  it('ADR §2.8: o :id em maiúsculas cifra e abre igual (AAD em minúsculas)', async () => {
    const MAI = await criarTenant(b.admin, 'copiar-ifdv-maiusc', ['integracao-fdv']);
    await chamar('PUT', C.credencial, MAI.toUpperCase(), ENTRADA);
    expect((await chamar('POST', COPIAR, MAI, {})).corpo).toEqual({ chave: CHAVE });
    expect((await chamar('POST', COPIAR, MAI.toUpperCase(), {})).corpo).toEqual({ chave: CHAVE });
  });

  it('o erro de cópia nunca cita a chave', async () => {
    const e = await chamar('POST', COPIAR, SEM_CRED, {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroApi);
    expect(JSON.stringify(e)).not.toContain(CHAVE);
  });
});
