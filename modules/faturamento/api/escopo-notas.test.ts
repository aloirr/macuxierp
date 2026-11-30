/** RN-CORE-47 nas notas: quem vê quais notas (lista, detalhe, exportação, XML, DANFE, eventos e rejeições). */
import { pode, type ContextoRota, type Perfil, type RotaModulo } from '@macuxierp/platform-sdk';
import type { EscopoDaEquipe, PortaHierarquia } from '@macuxierp/core/contracts';
import { describe, expect, it } from 'vitest';
import { IDS } from '../domain/fixtures';
import { nfeProcDeTeste } from '../domain/fixtures-danfe';
import { depsFake, configuracaoFake, contingenciaFake, titulosFake, NPROT, tx, TENANT, uuid } from './apoio-teste';
import { criarPluginFaturamento } from './index';
import type { DepsRotas } from './rotas';

// Usuários e vendedores (ids distintos: o escopo traduz usuário -> vendedor pela porta do cadastros).
const U = { vendedorA: uuid(11), vendedorB: uuid(12), vendedorC: uuid(13), supervisor: uuid(21), gerente: uuid(22), faturista: uuid(23) };
const V = { A: uuid(31), B: uuid(32), C: uuid(33) };
const VENDEDOR_DO_USUARIO: Record<string, string> = { [U.vendedorA]: V.A, [U.vendedorB]: V.B, [U.vendedorC]: V.C };
const EQUIPE: Record<string, string[]> = { [U.supervisor]: [U.vendedorA, U.vendedorB], [U.gerente]: [U.vendedorA, U.vendedorB, U.vendedorC] };
const NOTA = { A: uuid(701), B: uuid(702), C: uuid(703), SEM: uuid(704), OUTRO_TENANT: uuid(705) };

const hierarquia: PortaHierarquia = {
  async hierarquiaDe() { return null; },
  async subordinados(id) { return EQUIPE[id] ?? []; },
  async resumos() { return []; },
  async escopoDe(a): Promise<EscopoDaEquipe> {
    if (a.perfil === 'gerente' || a.perfil === 'supervisor') return { tipo: 'equipe', ids: EQUIPE[a.id] ?? [] };
    if (a.perfil === 'vendedor') return { tipo: 'propria', id: a.id };
    return { tipo: 'tudo' };
  },
  async garantirVendedorSemAcesso() {},
};
const escopo: NonNullable<DepsRotas['escopo']> = {
  hierarquia,
  vendedorDoUsuario: async (_tx, u) => VENDEDOR_DO_USUARIO[u] ?? null,
  vendedoresDosUsuarios: async (_tx, us) => us.flatMap((u) => VENDEDOR_DO_USUARIO[u] ?? []),
};

function ambiente(perfil: Perfil, usuario: string, ligado = true) {
  const f = depsFake();
  const deps = { ...f.deps, titulos: titulosFake().repo, configuracao: configuracaoFake().repo, contingencia: contingenciaFake([]).repo, ...(ligado ? { escopo } : {}) } as DepsRotas;
  const plugin = criarPluginFaturamento(deps);
  const ctx = { sessao: { usuario_id: usuario, tenant_id: TENANT, perfil, filial_ids: [] }, tx, request_id: 'r', agora: new Date('2026-11-21T14:30:00Z'), publicar: async () => ({ id: uuid(9) }), auditar: async () => {}, enfileirar: async () => ({ id: uuid(9) }) } as unknown as ContextoRota;
  const chamar = async (metodo: string, caminho: string, params: Record<string, string> = {}) => {
    const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === caminho) as RotaModulo;
    return r.executar(ctx, { corpo: undefined, consulta: r.consulta ? r.consulta.parse({}) : undefined, params } as never);
  };
  const semear = (id: string, vendedor_id: string | null, status: 'autorizada' | 'rejeitada', n: number, tenant = TENANT) => {
    f.r.notas.set(id, { id, tenant_id: tenant, pedido_id: IDS.pedido, pedido_uuid: null, filial_id: IDS.filial, cliente_id: IDS.cliente, vendedor_id, ambiente: 'homologacao', vai_ao_fdv: true, serie: 1, numero: n, cnf: '1', chave_acesso: 'x', tp_emis: 1, status, emitida_em: '2026-11-21T14:00:00.000Z', total_centavos: 1000, protocolo: NPROT, autorizada_em: null, recibo: null, idempotencia: `i${n}`, revisao: 1, itens_solicitados: null, itens: [] });
    f.r.xmls.push({ id, conteudo: nfeProcDeTeste(), protocolo: NPROT });
  };
  semear(NOTA.A, V.A, 'autorizada', 1);
  semear(NOTA.B, V.B, 'rejeitada', 2);
  semear(NOTA.C, V.C, 'autorizada', 3);
  semear(NOTA.SEM, null, 'autorizada', 4);
  return { chamar };
}
const ids = async (a: ReturnType<typeof ambiente>, caminho = '/notas') => ((await a.chamar('GET', caminho)).corpo as { itens: { id: string }[] }).itens.map((i) => i.id).sort();
const todas = [NOTA.A, NOTA.B, NOTA.C, NOTA.SEM].sort();

describe('RN-CORE-47: escopo das notas', () => {
  it('RN-CORE-47: o vendedor lista só as notas da própria carteira e não vê as dos colegas nem as sem vendedor', async () => {
    expect(await ids(ambiente('vendedor', U.vendedorA))).toEqual([NOTA.A]);
    expect(await ids(ambiente('vendedor', U.vendedorB))).toEqual([NOTA.B]);
  });

  it('RN-CORE-47: vendedor sem cadastro de vendedor vê lista vazia (nunca tudo)', async () => {
    expect(await ids(ambiente('vendedor', uuid(99)))).toEqual([]);
  });

  it('RN-CORE-47: o supervisor vê as notas dos vendedores da equipe dele', async () => {
    expect(await ids(ambiente('supervisor', U.supervisor))).toEqual([NOTA.A, NOTA.B].sort());
  });

  it('RN-CORE-47: o gerente vê as notas dos vendedores abaixo dele; sem equipe, nada', async () => {
    expect(await ids(ambiente('gerente', U.gerente))).toEqual([NOTA.A, NOTA.B, NOTA.C].sort());
    expect(await ids(ambiente('gerente', uuid(98)))).toEqual([]);
  });

  it('RN-CORE-47: administrador e faturista (perfis sem equipe) veem todas as notas, inclusive a sem vendedor', async () => {
    expect(await ids(ambiente('administrador', uuid(97)))).toEqual(todas);
    expect(await ids(ambiente('faturista', U.faturista))).toEqual(todas);
  });

  it('RN-CORE-47: detalhe, eventos, DANFE e XML fora do escopo são 404; dentro do escopo respondem', async () => {
    const v = ambiente('vendedor', U.vendedorA);
    for (const c of ['/notas/:id', '/notas/:id/eventos', '/notas/:id/danfe']) {
      await expect(v.chamar('GET', c, { id: NOTA.B })).rejects.toMatchObject({ status: 404 });
      await expect(v.chamar('GET', c, { id: NOTA.SEM })).rejects.toMatchObject({ status: 404 });
    }
    expect((await v.chamar('GET', '/notas/:id', { id: NOTA.A })).corpo).toMatchObject({ id: NOTA.A });
    expect((await v.chamar('GET', '/notas/:id/danfe', { id: NOTA.A })).cabecalhos).toMatchObject({ 'content-type': 'application/pdf' });
    await expect(ambiente('supervisor', U.supervisor).chamar('GET', '/notas/:id', { id: NOTA.C })).rejects.toMatchObject({ status: 404 });
    expect((await ambiente('supervisor', U.supervisor).chamar('GET', '/notas/:id', { id: NOTA.B })).corpo).toMatchObject({ id: NOTA.B });
    // o XML é de quem emite (tudo): a rota não restringe o faturista
    expect((await ambiente('faturista', U.faturista).chamar('GET', '/notas/:id/xml', { id: NOTA.C })).corpo).toContain('nfeProc');
  });

  it('RN-CORE-47: a exportação CSV e as rejeições respeitam o mesmo escopo', async () => {
    const csv = async (perfil: Perfil, u: string) => String((await ambiente(perfil, u).chamar('GET', '/notas/exportar')).corpo);
    expect((await csv('vendedor', U.vendedorA)).split('\n').filter((l) => l.trim()).length).toBe(2); // cabeçalho + 1 nota
    expect((await csv('administrador', uuid(97))).split('\n').filter((l) => l.trim()).length).toBe(5);
    expect(await ids(ambiente('vendedor', U.vendedorA), '/rejeicoes')).toEqual([]);
    expect(await ids(ambiente('vendedor', U.vendedorB), '/rejeicoes')).toEqual([NOTA.B]);
    expect(await ids(ambiente('supervisor', U.supervisor), '/rejeicoes')).toEqual([NOTA.B]);
    expect(await ids(ambiente('gerente', uuid(98)), '/rejeicoes')).toEqual([]);
  });

  it('RN-CORE-47: sem a porta ligada, o comportamento anterior vale (vendedor 403; supervisor e gerente veem tudo)', async () => {
    await expect(ambiente('vendedor', U.vendedorA, false).chamar('GET', '/notas')).rejects.toMatchObject({ status: 403 });
    await expect(ambiente('vendedor', U.vendedorA, false).chamar('GET', '/notas/:id', { id: NOTA.A })).rejects.toMatchObject({ status: 403 });
    expect(await ids(ambiente('supervisor', U.supervisor, false))).toEqual(todas);
    expect(pode('vendedor', 'faturamento.ver')).toBe(true);
  });
});
