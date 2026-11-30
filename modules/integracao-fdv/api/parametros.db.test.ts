/**
 * Parâmetros do integracao-fdv por seção (T-0152; ADR 0026) contra o PostgreSQL real, no papel macuxierp_app e com RLS, na mesma ordem de
 * checagem da API (`executarAutorizado`: sessão, perfil, tenant, licença). Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`).
 */
import {
  ErroApi, auditar, corpoErroApi, criarEvento, eventoDoModulo, executarAutorizado,
  PERFIS, pode, type Perfil, type RespostaRota, type Sessao, type PluginModulo,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, FilaDeTrabalhosPg, LicencasPg, OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { PG_DISPONIVEL, criarBancoEfemero, criarTenant, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { U, admSql, criarCredencial } from './apoio-conector-teste';
import { lerEnviaStIpi, lerFrequenciaBuscaPedidosS } from './parametros';
import { criarPluginIntegracaoFdv } from './index';

const AGORA = new Date('2026-11-30T20:00:00.000Z');

describe.skipIf(!PG_DISPONIVEL)('parâmetros /v1/integracao-fdv/parametros no PostgreSQL real (T-0152)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let adm: ReturnType<typeof admSql>;
  let plugin: PluginModulo;
  let A: string; // com credencial
  let B: string; // com credencial, outro tenant
  let C: string; // sem a licença do módulo
  let D: string; // licenciado, sem credencial do Hub

  const sessao = (tenant: string, perfil: Perfil): Sessao => ({ usuario_id: U(), tenant_id: tenant, perfil, filial_ids: [] });

  async function chamar(tenant: string, metodo: 'GET' | 'PUT', caminho: string, o: { perfil?: Perfil; corpo?: unknown; semSessao?: boolean } = {}) {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`sem rota ${metodo} ${caminho}`);
    try {
      const r = await executarAutorizado<{ resposta: RespostaRota }>({
        sessao: o.semSessao ? null : sessao(tenant, o.perfil ?? 'administrador'),
        acao: rota.acao,
        agora: AGORA,
        banco: app,
        licencas: new LicencasPg(),
        executar: async (tx, s) => {
          const corpo = rota.corpo ? rota.corpo.safeParse(o.corpo) : null;
          if (corpo && !corpo.success) throw new ErroApi(400, 'VALIDACAO', 'Dados inválidos', Object.fromEntries(corpo.error.issues.map((i) => [i.path.join('.') || 'corpo', 'inválido'])));
          const ctx = {
            sessao: s, tx, request_id: 'req-teste', agora: AGORA,
            publicar: async (e: { nome: string; agregado_id: string; payload: Record<string, unknown> }) => {
              if (!eventoDoModulo('integracao-fdv', e.nome)) throw new Error('evento de outro módulo');
              const ev = criarEvento({ ...e, tenant_id: s.tenant_id, ator: s.usuario_id, request_id: 'req-teste' }, AGORA);
              return { ...ev, versao: await new OutboxPg().gravar(tx, ev) };
            },
            auditar: async (d: Parameters<typeof auditar>[3]) => void (await auditar(new AuditoriaPg(), tx, { tenant_id: s.tenant_id, usuario_id: s.usuario_id, request_id: 'req-teste' }, d, AGORA)),
            enfileirar: async (p: { tipo: string; payload: Record<string, unknown> }) => new FilaDeTrabalhosPg().enfileirar(tx, { ...p, tenant_id: s.tenant_id }),
          };
          return { resposta: await rota.executar(ctx, { corpo: corpo?.data, consulta: undefined, params: {}, cabecalhos: {}, arquivos: {}, todosArquivos: {} }) };
        },
      });
      return { status: r.resposta.status ?? 200, corpo: r.resposta.corpo as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    } catch (e) {
      if (e instanceof ErroApi) return { status: e.status, corpo: corpoErroApi(e) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
      throw e;
    }
  }

  const credencial = async (t: string) => (await adm('SELECT entidades_habilitadas::text[] AS ent, limite_registros_lote AS lim FROM integracao_fdv.credencial WHERE tenant_id = $1 AND substituida_em IS NULL', [t]))[0];
  const eventosCarga = (t: string) => adm("SELECT payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'integracao-fdv.carga_inicial.solicitada@1' ORDER BY created_at, id", [t]);
  const auditorias = (t: string) => adm("SELECT antes, depois FROM plataforma.auditoria WHERE tenant_id = $1 AND acao = 'integracao-fdv.parametro.alterado' ORDER BY created_at, id", [t]);

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    adm = admSql(efemero);
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    A = await criarTenant(efemero.admin, 'par-a', ['integracao-fdv']);
    B = await criarTenant(efemero.admin, 'par-b', ['integracao-fdv']);
    C = await criarTenant(efemero.admin, 'par-c', []);
    D = await criarTenant(efemero.admin, 'par-d', ['integracao-fdv']);
    await criarCredencial(efemero.admin, A, { entidades: [] });
    await criarCredencial(efemero.admin, B, { entidades: ['filial'] });
    plugin = criarPluginIntegracaoFdv();
  });
  afterAll(async () => {
    await efemero?.remover();
  });

  describe('perfil, tenant e licença (regra 6, RN-CORE-02)', () => {
    it('RN-CORE-02: sem sessão é 401', async () => {
      expect((await chamar(A, 'GET', '/parametros/integracao', { semSessao: true })).status).toBe(401);
    });
    it('RN-CORE-01: só o administrador vê e grava os parâmetros (integracao-fdv.parametro.gerir); os demais perfis levam 403 e nada é gravado', async () => {
      for (const perfil of PERFIS) {
        const esperado = pode(perfil, 'integracao-fdv.parametro.gerir');
        expect((await chamar(A, 'GET', '/parametros/integracao', { perfil })).status, `${perfil} GET integração`).toBe(esperado ? 200 : 403);
        expect((await chamar(A, 'GET', '/parametros/fiscal', { perfil })).status, `${perfil} GET fiscal`).toBe(esperado ? 200 : 403);
        if (!esperado) {
          expect((await chamar(A, 'PUT', '/parametros/integracao', { perfil, corpo: { frequencia_busca_s: 90 } })).status, `${perfil} PUT`).toBe(403);
          expect((await chamar(A, 'PUT', '/parametros/fiscal', { perfil, corpo: { envia_st_ipi: true } })).status, `${perfil} PUT fiscal`).toBe(403);
        }
      }
      expect(pode('administrador', 'integracao-fdv.parametro.gerir')).toBe(true);
      expect(await adm('SELECT 1 FROM integracao_fdv.parametro WHERE tenant_id = $1', [A])).toHaveLength(0);
    });
    it('RN-CORE-02: sem a licença do módulo, as quatro rotas dão 403 MODULO_INATIVO e nada é gravado', async () => {
      for (const [m, c, corpo] of [['GET', '/parametros/integracao'], ['GET', '/parametros/fiscal'], ['PUT', '/parametros/integracao', { frequencia_busca_s: 90 }], ['PUT', '/parametros/fiscal', { envia_st_ipi: true }]] as const) {
        expect(await chamar(C, m, c, { corpo }), `${m} ${c}`).toMatchObject({ status: 403, corpo: { codigo: 'MODULO_INATIVO' } });
      }
      expect(await adm('SELECT 1 FROM integracao_fdv.parametro WHERE tenant_id = $1', [C])).toHaveLength(0);
    });
  });

  describe('Integração (RN-INF-02; frequência de busca, T-0152)', () => {
    it('RN-INF-02: sem credencial do Hub o GET traz os padrões e o PUT dá 422 INTEGRACAO_NAO_CONFIGURADA, sem gravar', async () => {
      const g = await chamar(D, 'GET', '/parametros/integracao');
      expect(g).toMatchObject({ status: 200, corpo: { valores: { limite_registros_lote: 5000, cadastros_enviados: [], frequencia_busca_s: 60 }, padroes: ['limite_registros_lote', 'cadastros_enviados', 'frequencia_busca_s'] } });
      for (const corpo of [{ limite_registros_lote: 100 }, { frequencia_busca_s: 90 }]) {
        expect(await chamar(D, 'PUT', '/parametros/integracao', { corpo })).toMatchObject({ status: 422, corpo: { codigo: 'INTEGRACAO_NAO_CONFIGURADA' } });
      }
      expect(await adm('SELECT 1 FROM integracao_fdv.parametro WHERE tenant_id = $1', [D])).toHaveLength(0);
      expect(await auditorias(D)).toHaveLength(0);
    });

    it('RN-INF-02: lote de 1 a 5.000 grava na credencial e audita só o campo que mudou; 0 e 5.001 dão 400 e nada muda', async () => {
      const antes = await chamar(A, 'GET', '/parametros/integracao');
      expect(antes.corpo.valores.limite_registros_lote).toBe(5000);
      for (const n of [0, 5001]) expect((await chamar(A, 'PUT', '/parametros/integracao', { corpo: { limite_registros_lote: n } })).status, String(n)).toBe(400);
      expect((await credencial(A))!.lim).toBe(5000);

      const r = await chamar(A, 'PUT', '/parametros/integracao', { corpo: { limite_registros_lote: 1000 } });
      expect(r).toMatchObject({ status: 200, corpo: { valores: { limite_registros_lote: 1000 } } });
      expect((await credencial(A))!.lim).toBe(1000);
      expect((await chamar(A, 'GET', '/parametros/integracao')).corpo.valores.limite_registros_lote).toBe(1000);
      expect(await auditorias(A)).toEqual([{ antes: { limite_registros_lote: 5000 }, depois: { limite_registros_lote: 1000 } }]);

      // o mesmo valor não grava nem audita
      await chamar(A, 'PUT', '/parametros/integracao', { corpo: { limite_registros_lote: 1000 } });
      expect(await auditorias(A)).toHaveLength(1);
      // campo de outro dono é 400
      expect((await chamar(A, 'PUT', '/parametros/integracao', { corpo: { fuso: 'America/Sao_Paulo' } })).status).toBe(400);
    });

    it('RN-INF-02: ligar um cadastro pede a carga inicial dele e antecipa o envio; religar o mesmo e desligar não pedem; "pedido", título e repetido dão 400', async () => {
      for (const lista of [['pedido'], ['titulo'], ['filial', 'filial']]) {
        expect((await chamar(A, 'PUT', '/parametros/integracao', { corpo: { cadastros_enviados: lista } })).status, lista.join()).toBe(400);
      }
      expect(await eventosCarga(A)).toHaveLength(0);

      const r = await chamar(A, 'PUT', '/parametros/integracao', { corpo: { cadastros_enviados: ['filial', 'preco'] } });
      expect(r.status).toBe(200);
      expect((await credencial(A))!.ent.sort()).toEqual(['filial', 'preco']);
      const ev = await eventosCarga(A);
      expect(ev).toHaveLength(1);
      expect(ev[0]!.payload.payload.entidades).toEqual(expect.arrayContaining(['filial', 'preco', 'tabela_preco']));
      const cursores = await adm('SELECT entidade FROM integracao_fdv.cursor_entidade WHERE tenant_id = $1 ORDER BY entidade', [A]);
      expect(cursores.map((c) => c.entidade)).toEqual(['filial', 'preco']);

      await chamar(A, 'PUT', '/parametros/integracao', { corpo: { cadastros_enviados: ['preco', 'filial'] } }); // mesma lista, outra ordem
      await chamar(A, 'PUT', '/parametros/integracao', { corpo: { cadastros_enviados: ['filial'] } }); // desligar não pede carga
      expect(await eventosCarga(A)).toHaveLength(1);
      expect((await credencial(A))!.ent).toEqual(['filial']);
    });

    it('RN da frequência de busca (T-0152): grava em integracao_fdv.parametro, de 30 a 3.600 s; fora disso 400; o worker lê o valor do tenant e o outro fica em 60', async () => {
      for (const n of [29, 3601, 60.5]) expect((await chamar(A, 'PUT', '/parametros/integracao', { corpo: { frequencia_busca_s: n } })).status, String(n)).toBe(400);
      expect(await worker.comTenant(A, (tx) => lerFrequenciaBuscaPedidosS(tx, A))).toBe(60);

      const r = await chamar(A, 'PUT', '/parametros/integracao', { corpo: { frequencia_busca_s: 120 } });
      expect(r).toMatchObject({ status: 200, corpo: { valores: { frequencia_busca_s: 120 } } });
      expect(await adm("SELECT valor FROM integracao_fdv.parametro WHERE tenant_id = $1 AND chave = 'integracao.frequencia_busca_s'", [A])).toEqual([{ valor: 120 }]);
      expect((await chamar(A, 'GET', '/parametros/integracao')).corpo.padroes).not.toContain('frequencia_busca_s');

      expect(await worker.comTenant(A, (tx) => lerFrequenciaBuscaPedidosS(tx, A))).toBe(120);
      expect(await worker.comTenant(B, (tx) => lerFrequenciaBuscaPedidosS(tx, B))).toBe(60);
      // a RLS esconde a linha do A para o B (o conector do B nunca lê o valor do A)
      expect(await worker.comTenant(B, (tx) => lerFrequenciaBuscaPedidosS(tx, A))).toBe(60);

      await chamar(A, 'PUT', '/parametros/integracao', { corpo: { frequencia_busca_s: 45 } }); // troca o valor na mesma linha
      expect(await adm("SELECT valor FROM integracao_fdv.parametro WHERE tenant_id = $1 AND chave = 'integracao.frequencia_busca_s'", [A])).toEqual([{ valor: 45 }]);
    });

    it('multi-tenant: o que o A grava não muda o B (credencial, lote e frequência)', async () => {
      const b = await chamar(B, 'GET', '/parametros/integracao');
      expect(b.corpo.valores).toEqual({ limite_registros_lote: 5000, cadastros_enviados: ['filial'], frequencia_busca_s: 60 });
      expect((await credencial(B))!.lim).toBe(5000);
    });
  });

  describe('Fiscal: enviar ST e IPI no retorno ao FDV (RN-FIS-05; T-0152)', () => {
    it('RN-FIS-05: o padrão é desligado; o administrador liga e o retorno do tenant lê o valor na hora; o outro tenant segue desligado', async () => {
      expect(await chamar(A, 'GET', '/parametros/fiscal')).toMatchObject({ status: 200, corpo: { valores: { envia_st_ipi: false }, padroes: ['envia_st_ipi'] } });
      expect(await worker.comTenant(A, (tx) => lerEnviaStIpi(tx, A))).toBe(false);
      expect((await chamar(A, 'PUT', '/parametros/fiscal', { corpo: { envia_st_ipi: 'sim' } })).status).toBe(400);

      expect(await chamar(A, 'PUT', '/parametros/fiscal', { corpo: { envia_st_ipi: true } })).toMatchObject({ status: 200, corpo: { valores: { envia_st_ipi: true }, padroes: [] } });
      expect(await worker.comTenant(A, (tx) => lerEnviaStIpi(tx, A))).toBe(true);
      expect(await worker.comTenant(B, (tx) => lerEnviaStIpi(tx, B))).toBe(false);
      expect(await worker.comTenant(B, (tx) => lerEnviaStIpi(tx, A))).toBe(false); // RLS
      expect((await chamar(B, 'GET', '/parametros/fiscal')).corpo.valores.envia_st_ipi).toBe(false);
      expect((await auditorias(A)).at(-1)).toEqual({ antes: { envia_st_ipi: false }, depois: { envia_st_ipi: true } });

      await chamar(A, 'PUT', '/parametros/fiscal', { corpo: { envia_st_ipi: false } });
      expect(await worker.comTenant(A, (tx) => lerEnviaStIpi(tx, A))).toBe(false);
      expect(await adm("SELECT count(*)::int AS n FROM integracao_fdv.parametro WHERE tenant_id = $1 AND chave = 'fiscal.envia_st_ipi'", [A])).toEqual([{ n: 1 }]);
    });

    it('RN-FIS-05: o tenant da lista antiga, carregado pela migração 0100 com true, continua enviando e a tela mostra ligado', async () => {
      await adm("INSERT INTO integracao_fdv.parametro (tenant_id, chave, valor) VALUES ($1, 'fiscal.envia_st_ipi', 'true'::jsonb)", [D]);
      expect(await worker.comTenant(D, (tx) => lerEnviaStIpi(tx, D))).toBe(true);
      expect((await chamar(D, 'GET', '/parametros/fiscal')).corpo.valores.envia_st_ipi).toBe(true);
    });
  });
});
