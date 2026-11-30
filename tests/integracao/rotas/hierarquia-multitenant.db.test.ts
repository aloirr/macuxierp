/**
 * T-0151 (ADR 0025), lote de tolerância do testes: hierarquia e carteira entre módulos, com dois tenants, só contra o que já está
 * no main (#1172 core, #1174 cadastros).
 * 1. API de produção (`montarApiPg`, `modulos: 'producao'`): o core grava vendedor → supervisor → gerente pelas rotas reais;
 *    - RN-CORE-43: o superior de outro tenant nunca aparece em `GET /v1/core/usuarios/:id/superiores-validos` e nunca é aceito
 *      (criação nem troca); o usuário de outro tenant não abre (404) nem aparece no `GET /v1/core/usuarios/resumo`;
 *    - RN-CORE-45: o gerente do vendedor é herdado do supervisor, e trocar o gerente do supervisor muda o do vendedor na hora,
 *      com a troca no `historico-superior`;
 *    - RN-CORE-47: o resumo do administrador traz a equipe do tenant inteira e nada do outro.
 * 2. Carteira (RN-CAD-21, RN-CORE-47) com a PORTA REAL do core (`criarPortaHierarquia` sobre o `RepositorioCoreSql`) ligada ao
 *    plugin do cadastros no mesmo banco: o apps/api ainda não liga a porta (as rotas da carteira dão 503 na API de produção,
 *    defeito em recado ao engenheiro-software; ver `PENDENTES_PORTA_HIERARQUIA` em fumaca-telas.db.test.ts). Aqui a ligação é a
 *    que o apps/api terá: o vendedor de outro tenant nunca é destino de transferência, e nada se move.
 * Dados fictícios. Sem Postgres, pula; com MACUXI_PG_EXIGIR=1, falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PG_DISPONIVEL } from '../../../packages/platform-sdk/src/pg-testes';
import type { Transacao } from '../../../packages/platform-sdk/src/index';
import { criarAmbiente, sessaoDe, transacaoDe } from '../../../modules/cadastros/api/apoio-teste';
import { clienteValido, filialValida } from '../../../modules/cadastros/api/fixtures-teste';
import { fontesHttp } from '../../../modules/cadastros/api/fontes-http';
import { criarPluginCadastros } from '../../../modules/cadastros/api/index';
import { repositoriosSql } from '../../../modules/cadastros/api/sql';
import { ROTAS_CARTEIRA } from '../../../modules/cadastros/contracts/index';
import { criarPortaHierarquia } from '../../../modules/core/api/porta-hierarquia';
import { RepositorioCoreSql } from '../../../modules/core/api/repositorio-sql';
import { montarApiPg } from '../../apoio/api-pg';

type T = 'A' | 'B';
type Usuario = { id: string; superior?: { id: string } | null; gerente?: { id: string } | null; updated_at: string };

describe.skipIf(!PG_DISPONIVEL)('T-0151: hierarquia e carteira entre tenants (RN-CORE-43, RN-CORE-45, RN-CORE-47, RN-CAD-21)', () => {
  let api: Awaited<ReturnType<typeof montarApiPg<T>>>;
  const filial = {} as Record<T, string>;
  /** Usuários sem acesso (RN-CORE-46): gerente, supervisor e dois vendedores em A; gerente, supervisor e vendedor em B. */
  const u = {} as Record<'G' | 'G2' | 'S' | 'V' | 'V2' | 'GB' | 'SB' | 'VB', string>;

  const criar = async (k: T, nome: string, perfil: string, superior_id: string | null) => {
    const r = await api.chamar(k, 'POST', '/v1/core/usuarios', { nome, perfil, acessa_sistema: false, filial_ids: [filial[k]], superior_id });
    return r;
  };
  const criarOk = async (k: T, nome: string, perfil: string, superior_id: string | null): Promise<string> => {
    const r = await criar(k, nome, perfil, superior_id);
    expect(r.statusCode, r.body).toBe(201);
    return r.json<{ id: string }>().id;
  };
  const ler = async (k: T, id: string) => api.chamar(k, 'GET', `/v1/core/usuarios/${id}`);
  const idsDe = (corpo: string) => (JSON.parse(corpo) as { itens: { id: string }[] }).itens.map((i) => i.id);

  beforeAll(async () => {
    api = await montarApiPg({ A: ['cadastros'], B: ['cadastros'] });
    for (const k of ['A', 'B'] as const) {
      const r = await api.chamar(k, 'POST', '/v1/cadastros/filiais', filialValida());
      expect(r.statusCode, r.body).toBe(201);
      filial[k] = r.json<{ id: string }>().id;
    }
    u.G = await criarOk('A', 'Gerente Norte ficticio', 'gerente', null);
    u.G2 = await criarOk('A', 'Gerente Sul ficticio', 'gerente', null);
    u.S = await criarOk('A', 'Supervisor Centro ficticio', 'supervisor', u.G);
    u.V = await criarOk('A', 'Vendedor Rio Negro ficticio', 'vendedor', u.S);
    u.V2 = await criarOk('A', 'Vendedora Parintins ficticia', 'vendedor', u.S);
    u.GB = await criarOk('B', 'Gerente Roraima ficticio', 'gerente', null);
    u.SB = await criarOk('B', 'Supervisor Boa Vista ficticio', 'supervisor', u.GB);
    u.VB = await criarOk('B', 'Vendedor Monte Roraima ficticio', 'vendedor', u.SB);
  }, 120_000);
  afterAll(async () => {
    await api?.fechar();
  });

  describe('API de produção (core)', () => {
    it('RN-CORE-43 e RN-CORE-45: vendedor → supervisor → gerente; o gerente do vendedor é herdado do supervisor', async () => {
      const v = await ler('A', u.V);
      expect(v.statusCode, v.body).toBe(200);
      expect(v.json<Usuario>().superior?.id).toBe(u.S);
      expect(v.json<Usuario>().gerente?.id).toBe(u.G);
      const s = await ler('A', u.S);
      expect(s.json<Usuario>().superior?.id).toBe(u.G);
      const vb = await ler('B', u.VB);
      expect(vb.json<Usuario>().gerente?.id).toBe(u.GB);
    });

    it('RN-CORE-43 multi-tenant: superiores-validos de A nunca traz usuário de B (e vice-versa)', async () => {
      const a = await api.chamar('A', 'GET', `/v1/core/usuarios/${u.V}/superiores-validos`);
      expect(a.statusCode, a.body).toBe(200);
      expect(idsDe(a.body)).toContain(u.S);
      for (const id of [u.GB, u.SB, u.VB]) expect(idsDe(a.body)).not.toContain(id);
      const g = await api.chamar('A', 'GET', `/v1/core/usuarios/${u.S}/superiores-validos`);
      expect(idsDe(g.body)).toEqual(expect.arrayContaining([u.G, u.G2]));
      expect(idsDe(g.body)).not.toContain(u.GB);
      const b = await api.chamar('B', 'GET', `/v1/core/usuarios/${u.VB}/superiores-validos`);
      expect(idsDe(b.body)).toContain(u.SB);
      for (const id of [u.G, u.G2, u.S, u.V, u.V2]) expect(idsDe(b.body)).not.toContain(id);
    });

    it('RN-CORE-43 multi-tenant: superior de outro tenant é recusado na criação e na troca, e nada muda', async () => {
      const antes = idsDe((await api.chamar('A', 'GET', '/v1/core/usuarios/resumo?limite=200')).body);
      const novo = await criar('A', 'Vendedor Invasor ficticio', 'vendedor', u.SB);
      expect(novo.statusCode, novo.body).toBeGreaterThanOrEqual(400);
      expect(novo.statusCode, novo.body).toBeLessThan(500);
      expect(idsDe((await api.chamar('A', 'GET', '/v1/core/usuarios/resumo?limite=200')).body).sort()).toEqual([...antes].sort());

      const atual = (await ler('A', u.V)).json<Usuario>();
      const troca = await api.chamar('A', 'PATCH', `/v1/core/usuarios/${u.V}`, { superior_id: u.SB, updated_at: atual.updated_at });
      expect(troca.statusCode, troca.body).toBeGreaterThanOrEqual(400);
      expect(troca.statusCode, troca.body).toBeLessThan(500);
      expect((await ler('A', u.V)).json<Usuario>().superior?.id).toBe(u.S);
    });

    it('multi-tenant: o usuário de B não abre em A (404) nem o histórico e os superiores dele; o resumo de A não traz ninguém de B', async () => {
      for (const c of [`/v1/core/usuarios/${u.VB}`, `/v1/core/usuarios/${u.VB}/superiores-validos`, `/v1/core/usuarios/${u.VB}/historico-superior`]) {
        const r = await api.chamar('A', 'GET', c);
        expect(r.statusCode, `${c}: ${r.body}`).toBe(404);
      }
      const resumo = await api.chamar('A', 'GET', '/v1/core/usuarios/resumo?limite=200');
      expect(resumo.statusCode, resumo.body).toBe(200);
      expect(idsDe(resumo.body)).toEqual(expect.arrayContaining([u.G, u.S, u.V, u.V2]));
      for (const id of [u.GB, u.SB, u.VB]) expect(idsDe(resumo.body)).not.toContain(id);
      const vendedores = await api.chamar('A', 'GET', '/v1/core/usuarios/resumo?perfil=vendedor&limite=200');
      expect(idsDe(vendedores.body).sort()).toEqual([u.V, u.V2].sort());
    });

    it('RN-CORE-45 ponta a ponta: trocar o gerente do supervisor muda o gerente herdado dos vendedores e vai ao histórico do superior', async () => {
      const s = (await ler('A', u.S)).json<Usuario>();
      const troca = await api.chamar('A', 'PATCH', `/v1/core/usuarios/${u.S}`, { superior_id: u.G2, updated_at: s.updated_at });
      expect(troca.statusCode, troca.body).toBe(200);
      for (const v of [u.V, u.V2]) {
        const lido = (await ler('A', v)).json<Usuario>();
        expect(lido.superior?.id, v).toBe(u.S);
        expect(lido.gerente?.id, v).toBe(u.G2);
      }
      const h = await api.chamar('A', 'GET', `/v1/core/usuarios/${u.S}/historico-superior`);
      expect(h.statusCode, h.body).toBe(200);
      const texto = h.body;
      expect(texto).toContain(u.G2);
      expect(texto).toContain(u.G);
      // B não mudou
      expect((await ler('B', u.VB)).json<Usuario>().gerente?.id).toBe(u.GB);
    });
  });

  describe('carteira com a porta real do core (RN-CAD-21, RN-CORE-47)', () => {
    const cli = {} as Record<'c1' | 'c2', string>;
    const ambiente = {} as Record<T, ReturnType<typeof criarAmbiente>>;
    /** O plugin do cadastros com a porta do core ligada no tenant `k`, como o apps/api terá de ligar. */
    const plugin = (k: T) => {
      const banco = api.b.banco('macuxierp_app');
      const hierarquia = criarPortaHierarquia({ repo: new RepositorioCoreSql(), noTenant: <R>(fn: (tx: Transacao) => Promise<R>) => banco.comTenant(api.t[k], fn) });
      return { banco, p: criarPluginCadastros({ repositorios: repositoriosSql, fontes: fontesHttp(), certificados: { filialTemA1Valido: async () => true }, hierarquia }) };
    };
    const chamar = (k: T, metodo: 'GET' | 'POST', caminho: string, corpo?: unknown) => {
      const { banco, p } = plugin(k);
      return banco.comTenant(api.t[k], (tx) =>
        criarAmbiente(p, new Date('2026-11-30T15:00:00Z'), tx).chamar(metodo, caminho.replace(/^\/v1\/cadastros/, ''), { cabecalhos: { 'idempotency-key': randomUUID() }, sessao: sessaoDe('administrador'), ...(corpo ? { corpo } : {}) }),
      );
    };
    const rota = (modelo: string, id: string) => modelo.replace(':usuario_id', id);
    const nomesDaCarteira = async (k: T, id: string) => ((await chamar(k, 'GET', rota(ROTAS_CARTEIRA.listar, id))).corpo as { itens: { id: string }[] }).itens.map((i) => i.id).sort();

    beforeAll(async () => {
      for (const k of ['A', 'B'] as const) ambiente[k] = criarAmbiente(plugin(k).p, new Date('2026-11-30T15:00:00Z'), transacaoDe(plugin(k).banco, api.t[k]));
      // O vendedor do cadastros do usuário: com a projeção ligada no apps/api (#1202, ADR 0025 §5.2) ele já existe desde a gravação
      // do usuário e o POST dá 409; sem ela, grava pelo cadastro, com o usuario_id. Nos dois casos, o id sai do cadastro real.
      const vend = async (k: T, codigo: string, nome: string, usuario_id: string) => {
        const r = await ambiente[k].chamar('POST', '/vendedores', { sessao: sessaoDe('administrador'), corpo: { codigo, nome, filial_id: filial[k], usuario_id } });
        if (r.status === 201) return (r.corpo as { id: string }).id;
        expect(r.status, JSON.stringify(r.corpo)).toBe(409);
        const l = await ambiente[k].chamar('GET', '/vendedores', { sessao: sessaoDe('administrador'), consulta: { limite: '200' } });
        expect(l.status, JSON.stringify(l.corpo)).toBe(200);
        const achado = (l.corpo as { itens: { id: string; usuario_id: string | null }[] }).itens.find((i) => i.usuario_id === usuario_id);
        expect(achado, `vendedor projetado do usuário ${usuario_id}`).toBeDefined();
        return achado!.id;
      };
      const vV = await vend('A', 'V1', 'Vendedor Rio Negro ficticio', u.V);
      await vend('A', 'V2', 'Vendedora Parintins ficticia', u.V2);
      await vend('B', 'V1', 'Vendedor Monte Roraima ficticio', u.VB);
      for (const [k, doc, nome] of [['c1', '11444777000161', 'Mercado Um ficticio'], ['c2', '21333444000119', 'Padaria Dois ficticia']] as const) {
        const r = await ambiente.A.chamar('POST', '/clientes', { sessao: sessaoDe('administrador'), corpo: clienteValido(filial.A, { documento: doc, razao_social: nome, vendedor_id: vV }) });
        expect(r.status, JSON.stringify(r.corpo)).toBe(201);
        cli[k] = (r.corpo as { id: string }).id;
      }
    }, 120_000);

    it('RN-CAD-21: a carteira do vendedor de A traz os clientes dele; a de B, aberta de A, é 404', async () => {
      expect(await nomesDaCarteira('A', u.V)).toEqual([cli.c1, cli.c2].sort());
      const deB = await chamar('A', 'GET', rota(ROTAS_CARTEIRA.listar, u.VB));
      expect(deB.status, JSON.stringify(deB.corpo)).toBe(404);
      const resumoDeB = await chamar('A', 'GET', rota(ROTAS_CARTEIRA.resumo, u.VB));
      expect(resumoDeB.status).toBe(404);
    });

    it('RN-CAD-21 multi-tenant: o vendedor de B nunca é destino de transferência de A, e nada se move', async () => {
      const r = await chamar('A', 'POST', rota(ROTAS_CARTEIRA.transferir, u.V), { para_usuario_id: u.VB });
      expect(r.status, JSON.stringify(r.corpo)).toBeGreaterThanOrEqual(400);
      expect(r.status, JSON.stringify(r.corpo)).toBeLessThan(500);
      expect(await nomesDaCarteira('A', u.V)).toEqual([cli.c1, cli.c2].sort());
      expect(await nomesDaCarteira('B', u.VB)).toEqual([]);
      const c = await chamar('A', 'POST', rota(ROTAS_CARTEIRA.transferir, u.V), { para_usuario_id: u.VB, cliente_ids: [cli.c1] });
      expect(c.status, JSON.stringify(c.corpo)).toBeGreaterThanOrEqual(400);
      expect(await nomesDaCarteira('A', u.V)).toEqual([cli.c1, cli.c2].sort());
    });

    it('RN-CAD-21: dentro do tenant a transferência passa, vai ao histórico, e o destino tem o mesmo supervisor e o gerente herdado', async () => {
      const r = await chamar('A', 'POST', rota(ROTAS_CARTEIRA.transferir, u.V), { para_usuario_id: u.V2, cliente_ids: [cli.c1] });
      expect(r.status, JSON.stringify(r.corpo)).toBeLessThan(300);
      expect(await nomesDaCarteira('A', u.V)).toEqual([cli.c2]);
      expect(await nomesDaCarteira('A', u.V2)).toEqual([cli.c1]);
      const h = await chamar('A', 'GET', rota(ROTAS_CARTEIRA.historico, u.V2));
      expect(h.status).toBe(200);
      expect((h.corpo as { itens: { movimento: string; de: { id: string } | null; para: { id: string } | null }[] }).itens[0]).toMatchObject({ movimento: 'transferir', de: { id: u.V }, para: { id: u.V2 } });
      const v2 = (await ler('A', u.V2)).json<Usuario>();
      expect(v2.superior?.id).toBe(u.S);
      expect(v2.gerente?.id).toBe(u.G2);
    });
  });
});
