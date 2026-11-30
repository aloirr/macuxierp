import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { escopoDoPerfil } from '@macuxierp/core/contracts';
import type { PortaHierarquia, UsuarioGravado } from '@macuxierp/core/contracts';
import { ErroApi } from '@macuxierp/platform-sdk';
import { dependenciasEmMemoria } from './memoria';
import { criarProjecaoVendedor } from './projecao-vendedor';

const F1 = '0a000000-0000-4000-8000-000000000001';
const F2 = '0a000000-0000-4000-8000-000000000002';
const SUP = '0b000000-0000-4000-8000-000000000001';
const GER = '0b000000-0000-4000-8000-000000000002';

function montar(hierarquia: { supervisor?: string | null; gerente?: string | null } = {}) {
  const { repos } = dependenciasEmMemoria();
  const eventos: { nome: string; agregado_id: string; payload: Record<string, unknown> }[] = [];
  const porta: PortaHierarquia = {
    async hierarquiaDe(id) { return { usuario_id: id, perfil: 'vendedor', superior_id: hierarquia.supervisor ?? null, supervisor_id: hierarquia.supervisor ?? null, gerente_id: hierarquia.gerente ?? null }; },
    async subordinados() { return []; },
    async escopoDe(a) { const e = escopoDoPerfil(a.perfil); return e === 'tudo' ? { tipo: 'tudo' } : e === 'propria' ? { tipo: 'propria', id: a.id } : { tipo: 'equipe', ids: await this.subordinados(a.id) }; },
    async resumos(ids) { return ids.map((i) => ({ id: i, nome: i === SUP ? 'Sara Supervisora' : 'Gil Gerente', external_id: null })); },
    async garantirVendedorSemAcesso() {},
  };
  const ouvinte = criarProjecaoVendedor({
    repositorios: () => repos, hierarquia: porta,
    contexto: () => ({ tx: { consultar: async () => [] }, publicar: async (e) => { eventos.push(e); } }),
  });
  const usuario = (extra: Partial<UsuarioGravado> = {}): UsuarioGravado => ({
    id: randomUUID(), perfil: 'vendedor', perfil_anterior: null, nome: 'Ana Vendedora', filial_ids: [F1], ativo: true, excluido: false, external_id: null, so_hierarquia: false, ...extra,
  });
  return { repos, eventos, ouvinte, usuario };
}

describe('projeção do vendedor (ADR 0025 §5.2, RN-CORE-46, RN-CAD-21)', () => {
  it('RN-CORE-46: usuário vendedor novo vira vendedor com o MESMO UUID, código sequencial e a primeira filial; publica @1 com supervisor e gerente', async () => {
    const { repos, eventos, ouvinte, usuario } = montar({ supervisor: SUP, gerente: GER });
    const a = usuario();
    const b = usuario({ nome: 'Beto' });
    await ouvinte.usuarioGravado(a);
    await ouvinte.usuarioGravado(b);
    expect(await repos.vendedores.obter(a.id)).toMatchObject({ id: a.id, usuario_id: a.id, codigo: '1', nome: 'Ana Vendedora', filial_id: F1, inativo: false });
    expect((await repos.vendedores.obter(b.id))?.codigo).toBe('2');
    expect(eventos[0]).toMatchObject({
      nome: 'cadastros.vendedor.alterado@1', agregado_id: a.id,
      payload: { id: a.id, codigo: '1', supervisor: { id: SUP, nome: 'Sara Supervisora' }, gerente: { id: GER, nome: 'Gil Gerente' }, inativo: false },
    });
  });
  it('RN-CORE-46: o código novo é o maior código só de dígitos + 1 (o código alfanumérico da carga não conta)', async () => {
    const { repos, ouvinte, usuario } = montar();
    await repos.vendedores.inserir({ codigo: 'ABC', nome: 'Antigo', filial_id: F1, usuario_id: null, external_id: 'X1' } as never);
    await repos.vendedores.inserir({ codigo: '41', nome: 'Outro', filial_id: F1, usuario_id: null, external_id: 'X2' } as never);
    const u = usuario();
    await ouvinte.usuarioGravado(u);
    expect((await repos.vendedores.obter(u.id))?.codigo).toBe('42');
  });
  it('RN-CORE-46: o external_id do usuário vai ao vendedor só se estiver livre', async () => {
    const { repos, ouvinte, usuario } = montar();
    const a = usuario({ external_id: 'VEN-9' });
    const b = usuario({ external_id: 'VEN-9' });
    await ouvinte.usuarioGravado(a);
    await ouvinte.usuarioGravado(b);
    expect((await repos.vendedores.obter(a.id))?.external_id).toBe('VEN-9');
    expect((await repos.vendedores.obter(b.id))?.external_id ?? null).toBeNull();
  });
  it('ADR 0025 §1.3: a filial atual fica se ainda está na lista do usuário; senão, a primeira', async () => {
    const { repos, ouvinte, usuario } = montar();
    const u = usuario({ filial_ids: [F1, F2] });
    await ouvinte.usuarioGravado(u);
    await ouvinte.usuarioGravado({ ...u, filial_ids: [F2, F1] });
    expect((await repos.vendedores.obter(u.id))?.filial_id).toBe(F1);
    await ouvinte.usuarioGravado({ ...u, filial_ids: [F2] });
    expect((await repos.vendedores.obter(u.id))?.filial_id).toBe(F2);
  });
  it('ADR 0025 §5.2: mudou o nome, inativou ou reativou: atualiza e publica; nada mudou: não publica', async () => {
    const { repos, eventos, ouvinte, usuario } = montar();
    const u = usuario();
    await ouvinte.usuarioGravado(u);
    eventos.length = 0;
    await ouvinte.usuarioGravado(u);
    expect(eventos).toHaveLength(0);
    await ouvinte.usuarioGravado({ ...u, nome: 'Ana Souza' });
    expect((await repos.vendedores.obter(u.id))?.nome).toBe('Ana Souza');
    await ouvinte.usuarioGravado({ ...u, nome: 'Ana Souza', ativo: false });
    expect((await repos.vendedores.obter(u.id))?.inativo).toBe(true);
    await ouvinte.usuarioGravado({ ...u, nome: 'Ana Souza' });
    expect((await repos.vendedores.obter(u.id))?.inativo).toBe(false);
    expect(eventos.map((e) => e.payload.inativo)).toEqual([false, true, false]);
  });
  it('ADR 0025 §5.2: só a hierarquia mudou (so_hierarquia): republica o vendedor com o novo supervisor', async () => {
    const m = montar({ supervisor: SUP, gerente: null });
    const u = m.usuario();
    await m.ouvinte.usuarioGravado(u);
    m.eventos.length = 0;
    await m.ouvinte.usuarioGravado({ ...u, so_hierarquia: true });
    expect(m.eventos).toHaveLength(1);
    expect(m.eventos[0]?.payload).toMatchObject({ supervisor: { id: SUP }, gerente: null });
  });
  it('RN-CAD-21: sair do perfil vendedor com carteira é 422 e nada muda', async () => {
    const { repos, eventos, ouvinte, usuario } = montar();
    const u = usuario();
    await ouvinte.usuarioGravado(u);
    await repos.clientes.inserir({ tipo_pessoa: 'PJ', documento: '11222333000181', razao_social: 'Cliente', filial_id: F1, vendedor_id: u.id, enderecos: [] } as never);
    eventos.length = 0;
    const erro = await ouvinte.usuarioGravado({ ...u, perfil: 'supervisor', perfil_anterior: 'vendedor' }).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroApi);
    expect(erro).toMatchObject({ status: 422, codigo: 'RN-CAD-21', message: 'Transfira a carteira antes de trocar o perfil.' });
    expect((await repos.vendedores.obter(u.id))?.inativo).toBe(false);
    expect(eventos).toHaveLength(0);
  });
  it('RN-CAD-21: excluir o usuário vendedor com carteira é 422 e nada muda; inativar também; sem carteira passa', async () => {
    const { repos, eventos, ouvinte, usuario } = montar();
    const u = usuario();
    await ouvinte.usuarioGravado(u);
    await repos.clientes.inserir({ tipo_pessoa: 'PJ', documento: '11222333000181', razao_social: 'Cliente', filial_id: F1, vendedor_id: u.id, enderecos: [] } as never);
    eventos.length = 0;
    const excluir = await ouvinte.usuarioGravado({ ...u, excluido: true }).catch((e: unknown) => e);
    expect(excluir).toBeInstanceOf(ErroApi);
    expect(excluir).toMatchObject({ status: 422, codigo: 'RN-CAD-21', message: 'Transfira a carteira antes de excluir o vendedor.' });
    const inativar = await ouvinte.usuarioGravado({ ...u, ativo: false }).catch((e: unknown) => e);
    expect(inativar).toMatchObject({ status: 422, codigo: 'RN-CAD-21', message: 'Transfira a carteira antes de inativar o vendedor.' });
    expect((await repos.vendedores.obter(u.id))?.inativo).toBe(false);
    expect(eventos).toHaveLength(0);
    const livre = usuario();
    await ouvinte.usuarioGravado(livre);
    await ouvinte.usuarioGravado({ ...livre, excluido: true });
    expect((await repos.vendedores.obter(livre.id))?.inativo).toBe(true);
  });
  it('RN-CAD-21: sair do perfil vendedor sem carteira deixa o vendedor excluído (inativo) e publica', async () => {
    const { repos, eventos, ouvinte, usuario } = montar();
    const u = usuario();
    await ouvinte.usuarioGravado(u);
    eventos.length = 0;
    await ouvinte.usuarioGravado({ ...u, perfil: 'gerente', perfil_anterior: 'vendedor' });
    expect((await repos.vendedores.obter(u.id))?.inativo).toBe(true);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.payload).toMatchObject({ id: u.id, inativo: true });
  });
  it('usuário que nunca foi vendedor e segue sem ser: nada a projetar', async () => {
    const { repos, eventos, ouvinte, usuario } = montar();
    const u = usuario({ perfil: 'faturista' });
    await ouvinte.usuarioGravado(u);
    expect(await repos.vendedores.obter(u.id)).toBeNull();
    expect(eventos).toHaveLength(0);
  });
  it('usuário vendedor excluído que nunca foi projetado: nada a projetar', async () => {
    const { repos, ouvinte, usuario } = montar();
    const u = usuario({ excluido: true, ativo: false });
    await ouvinte.usuarioGravado(u);
    expect(await repos.vendedores.obter(u.id)).toBeNull();
  });
});
