/**
 * T-0151 (v0.3.38, ADR 0025), lote 2 do testes: a hierarquia de usuários e a carteira pelas ROTAS da API de produção
 * (`montarApiPg`: plugins e adaptadores do main, Postgres efêmero, RLS no papel do app), com dois tenants.
 * - ponta a ponta (RN-CORE-43, RN-CORE-45, RN-CORE-46): gerente → supervisor → vendedor criados sem acesso ao sistema; o
 *   vendedor herda o gerente do supervisor e o herdado muda quando o supervisor troca de gerente (com histórico);
 * - multi-tenant (RN-CORE-47, RN-CAD-21): usuário de outro tenant nunca aparece em `superiores-validos`, não é aceito como
 *   superior, não abre pelo id, e não é aceito como destino de "Transferir carteira" (a carteira de origem não muda);
 * - escopo da equipe (RN-CAD-21, H5): o supervisor transfere só dentro da equipe dele (403 fora dela).
 * O banco (gatilhos, FK composta, histórico) está em tests/integracao/banco/hierarquia-rn-core-43-45.db.test.ts e
 * carteira-rn-cad-21-22.db.test.ts. Dados fictícios. Sem Postgres, pula; com MACUXI_PG_EXIGIR=1, falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Perfil } from '../../../packages/platform-sdk/src/index';
import { PG_DISPONIVEL } from '../../../packages/platform-sdk/src/pg-testes';
import { JWT_SEGREDO_DE_TESTE } from '../../../apps/api/src/apoio-teste';
import { emitirTokenAcesso } from '../../../apps/api/src/auth/jwt';
import { clienteValido, filialValida } from '../../../modules/cadastros/api/fixtures-teste';
import { montarApiPg, type Metodo } from '../../apoio/api-pg';

type Tenant = 'A' | 'B';
type Resumo = { id: string; nome: string };
type UsuarioLido = { id: string; perfil: string; acessa_sistema?: boolean; superior?: Resumo | null; gerente?: Resumo | null };

describe.skipIf(!PG_DISPONIVEL)('T-0151: hierarquia e carteira pelas rotas, com dois tenants (RN-CORE-43 a 47, RN-CAD-21)', () => {
  let api: Awaited<ReturnType<typeof montarApiPg<Tenant>>>;
  const filial = {} as Record<Tenant, string>;
  /** Tenant A: G1 e G2 (gerentes), S1 (supervisor de G1), V1 e V2 (vendedores de S1) e VF (vendedor sem equipe). */
  const a = {} as Record<'G1' | 'G2' | 'S1' | 'V1' | 'V2' | 'VF', string>;
  /** Tenant B: GB, SB e VB, a mesma forma, em outra empresa. */
  const b = {} as Record<'GB' | 'SB' | 'VB', string>;
  let cliente = '';

  /** Chamada como o administrador do tenant, ou como outro usuário/perfil do mesmo tenant (token do próprio usuário). */
  const chamar = (k: Tenant, metodo: Metodo, url: string, corpo?: object, como?: { id: string; perfil: 'supervisor' | 'gerente' | 'vendedor' }) => {
    const headers: Record<string, string> = como
      ? { authorization: `Bearer ${emitirTokenAcesso({ usuario_id: como.id, tenant_id: api.t[k], perfil: como.perfil as Perfil, filial_ids: [filial[k]] }, JWT_SEGREDO_DE_TESTE, new Date(), 900).token}` }
      : api.auth(k);
    if (metodo !== 'GET') headers['idempotency-key'] = randomUUID();
    return api.app.inject({ method: metodo, url, headers, ...(corpo ? { payload: corpo } : {}) });
  };
  /** RN-CORE-46: usuário sem acesso ao sistema (sem e-mail nem senha), com o superior imediato (RN-CORE-43). */
  const novoUsuario = async (k: Tenant, nome: string, perfil: string, superior_id: string | null = null): Promise<string> => {
    const r = await chamar(k, 'POST', '/v1/core/usuarios', { nome, perfil, filial_ids: [filial[k]], acessa_sistema: false, superior_id });
    expect(r.statusCode, `${nome}: ${r.body}`).toBe(201);
    return r.json().id as string;
  };
  const lerUsuario = async (k: Tenant, id: string): Promise<UsuarioLido> => {
    const r = await chamar(k, 'GET', `/v1/core/usuarios/${id}`);
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as UsuarioLido;
  };
  const carteiraDe = async (usuarioId: string): Promise<string[]> => {
    const r = await chamar('A', 'GET', `/v1/cadastros/carteira/${usuarioId}`);
    expect(r.statusCode, r.body).toBe(200);
    return (r.json() as { itens: { id: string }[] }).itens.map((c) => c.id);
  };

  beforeAll(async () => {
    api = await montarApiPg({ A: ['cadastros'], B: ['cadastros'] });
    for (const k of ['A', 'B'] as const) {
      const f = await api.chamar(k, 'POST', '/v1/cadastros/filiais', filialValida({ cnpj: '11222333000181', razao_social: `Matriz ${k} Ltda`, nome_fantasia: `Matriz ${k}`, padrao: true, emissora: true }));
      expect(f.statusCode, f.body).toBe(201);
      filial[k] = f.json().id as string;
    }
    a.G1 = await novoUsuario('A', 'Gerente Norte Ficticio', 'gerente');
    a.G2 = await novoUsuario('A', 'Gerente Sul Ficticio', 'gerente');
    a.S1 = await novoUsuario('A', 'Supervisor Centro Ficticio', 'supervisor', a.G1);
    a.V1 = await novoUsuario('A', 'Vendedor Um Ficticio', 'vendedor', a.S1);
    a.V2 = await novoUsuario('A', 'Vendedor Dois Ficticio', 'vendedor', a.S1);
    a.VF = await novoUsuario('A', 'Vendedor Fora Ficticio', 'vendedor', a.G2);
    b.GB = await novoUsuario('B', 'Gerente B Ficticio', 'gerente');
    b.SB = await novoUsuario('B', 'Supervisor B Ficticio', 'supervisor', b.GB);
    b.VB = await novoUsuario('B', 'Vendedor B Ficticio', 'vendedor', b.SB);
  }, 180_000);
  afterAll(async () => {
    await api?.fechar();
  });

  describe('ponta a ponta: vendedor → supervisor → gerente herdado (RN-CORE-43, RN-CORE-45, RN-CORE-46)', () => {
    it('o vendedor sem acesso tem o supervisor como superior e o gerente do supervisor como gerente herdado', async () => {
      const v = await lerUsuario('A', a.V1);
      expect(v.acessa_sistema).toBe(false);
      expect(v.superior?.id).toBe(a.S1);
      expect(v.gerente?.id).toBe(a.G1);
      const s = await lerUsuario('A', a.S1);
      expect(s.superior?.id).toBe(a.G1);
    });

    it('RN-CORE-43: vendedor não aceita outro vendedor como superior (422) e o superior fica como estava', async () => {
      const r = await chamar('A', 'PATCH', `/v1/core/usuarios/${a.V2}`, { superior_id: a.V1 });
      expect(r.statusCode, r.body).toBe(422);
      expect((await lerUsuario('A', a.V2)).superior?.id).toBe(a.S1);
    });

    it('RN-CORE-45: o supervisor troca de gerente e o gerente herdado do vendedor muda junto; o histórico do superior registra de e para', async () => {
      const r = await chamar('A', 'PATCH', `/v1/core/usuarios/${a.S1}`, { superior_id: a.G2 });
      expect(r.statusCode, r.body).toBe(200);
      const v = await lerUsuario('A', a.V1);
      expect(v.superior?.id).toBe(a.S1);
      expect(v.gerente?.id).toBe(a.G2);
      const h = await chamar('A', 'GET', `/v1/core/usuarios/${a.S1}/historico-superior`);
      expect(h.statusCode, h.body).toBe(200);
      const itens = (h.json() as { itens: { superior_de: Resumo | null; superior_para: Resumo | null }[] }).itens;
      expect(itens.some((x) => x.superior_de?.id === a.G1 && x.superior_para?.id === a.G2), JSON.stringify(itens)).toBe(true);
      // volta ao G1 para os demais casos
      expect((await chamar('A', 'PATCH', `/v1/core/usuarios/${a.S1}`, { superior_id: a.G1 })).statusCode).toBe(200);
      expect((await lerUsuario('A', a.V1)).gerente?.id).toBe(a.G1);
    });
  });

  describe('multi-tenant: usuário de outro tenant nunca aparece nem é aceito (RN-CORE-47, RN-CAD-21)', () => {
    it('superiores-validos do vendedor e do supervisor de A só trazem usuários de A, e nenhum de B', async () => {
      const deB = new Set(Object.values(b));
      for (const [id, esperado] of [[a.V1, a.S1], [a.S1, a.G1]] as const) {
        const r = await chamar('A', 'GET', `/v1/core/usuarios/${id}/superiores-validos`);
        expect(r.statusCode, r.body).toBe(200);
        const ids = (r.json() as { itens: { id: string }[] }).itens.map((x) => x.id);
        expect(ids).toContain(esperado);
        expect(ids.filter((x) => deB.has(x))).toEqual([]);
      }
      // o mesmo do outro lado: B não vê ninguém de A
      const rb = await chamar('B', 'GET', `/v1/core/usuarios/${b.VB}/superiores-validos`);
      expect(rb.statusCode, rb.body).toBe(200);
      const deA = new Set(Object.values(a));
      expect((rb.json() as { itens: { id: string }[] }).itens.filter((x) => deA.has(x.id))).toEqual([]);
    });

    it('superior de outro tenant é recusado na criação e na edição, e o usuário de B não abre pelo id em A', async () => {
      const novo = await chamar('A', 'POST', '/v1/core/usuarios', { nome: 'Vendedor Intruso Ficticio', perfil: 'vendedor', filial_ids: [filial.A], acessa_sistema: false, superior_id: b.SB });
      expect(novo.statusCode, novo.body).toBeGreaterThanOrEqual(400);
      expect(novo.statusCode, novo.body).toBeLessThan(500);
      const edicao = await chamar('A', 'PATCH', `/v1/core/usuarios/${a.V2}`, { superior_id: b.SB });
      expect(edicao.statusCode, edicao.body).toBeGreaterThanOrEqual(400);
      expect(edicao.statusCode, edicao.body).toBeLessThan(500);
      expect((await lerUsuario('A', a.V2)).superior?.id).toBe(a.S1);
      for (const id of Object.values(b)) {
        expect((await chamar('A', 'GET', `/v1/core/usuarios/${id}`)).statusCode, id).toBe(404);
        expect((await chamar('A', 'GET', `/v1/core/usuarios/${id}/superiores-validos`)).statusCode, id).toBe(404);
      }
    });

    it('a carteira do vendedor de B não abre em A, e o vendedor de B não é aceito como destino de "Transferir carteira"', async () => {
      const c = await chamar('A', 'POST', '/v1/cadastros/clientes', clienteValido(filial.A, { razao_social: 'Mercado Ficticio Rio Ltda', vendedor_id: a.V1 }));
      expect(c.statusCode, c.body).toBe(201);
      cliente = c.json().id as string;
      expect(await carteiraDe(a.V1)).toEqual([cliente]);
      expect((await chamar('A', 'GET', `/v1/cadastros/carteira/${b.VB}`)).statusCode).toBe(404);
      const t = await chamar('A', 'POST', `/v1/cadastros/carteira/${a.V1}/transferir`, { para_usuario_id: b.VB });
      expect(t.statusCode, t.body).toBeGreaterThanOrEqual(400);
      expect(t.statusCode, t.body).toBeLessThan(500);
      expect(await carteiraDe(a.V1)).toEqual([cliente]);
    });
  });

  describe('escopo da equipe na transferência (RN-CAD-21, H5)', () => {
    it('o supervisor não transfere para vendedor fora da equipe dele (403); dentro da equipe, transfere e o histórico grava de e para', async () => {
      const S1 = { id: a.S1, perfil: 'supervisor' } as const;
      const fora = await chamar('A', 'POST', `/v1/cadastros/carteira/${a.V1}/transferir`, { para_usuario_id: a.VF }, S1);
      expect(fora.statusCode, fora.body).toBe(403);
      expect(await carteiraDe(a.V1)).toEqual([cliente]);
      const dentro = await chamar('A', 'POST', `/v1/cadastros/carteira/${a.V1}/transferir`, { para_usuario_id: a.V2 }, S1);
      expect(dentro.statusCode, dentro.body).toBe(200);
      expect((dentro.json() as { quantidade: number }).quantidade).toBe(1);
      expect(await carteiraDe(a.V1)).toEqual([]);
      expect(await carteiraDe(a.V2)).toEqual([cliente]);
      const h = await chamar('A', 'GET', `/v1/cadastros/carteira/${a.V2}/historico`);
      expect(h.statusCode, h.body).toBe(200);
      const itens = (h.json() as { itens: { movimento: string; de: Resumo | null; para: Resumo | null }[] }).itens;
      expect(itens.some((x) => x.movimento === 'transferir' && x.de?.id === a.V1 && x.para?.id === a.V2), JSON.stringify(itens)).toBe(true);
    });
  });
});
