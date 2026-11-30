/** T-0151 (ADR 0025): rotas de usuários com a hierarquia, o resumo, o histórico e a porta (RN-CORE-43 a 47), no repositório em memória. */
import { randomBytes } from 'node:crypto';
import { armazenamentoIndisponivel, auditar, criarEvento, ErroApi, type ContextoRota, type RespostaRota } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, FilaDeTrabalhosMemoria, OutboxMemoria } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it } from 'vitest';
import type { OuvinteUsuarioGravado, PerfilHierarquia, UsuarioGravado } from '../contracts';
import { lerChaveA1 } from './index';
import { criarPortaHierarquia } from './porta-hierarquia';
import { RepositorioCoreMemoria } from './repositorio-memoria';
import { criarPluginCore } from './rotas';

const TENANT = '3f2c2d8e-5a64-4f0d-9c53-0a6d7d2b1e11';
const FILIAL = '22222222-2222-4222-8222-222222222222';
const AGORA = new Date('2026-11-30T15:00:00Z');
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ADM = ID(1);
const GER = ID(2);
const SUP = ID(3);
const VEN = ID(4);
const VEN2 = ID(5);
const FORA = ID(6); // vendedor de outra equipe

type Linha = Parameters<RepositorioCoreMemoria['usuarios']['push']>[0];
const linha = (id: string, nome: string, perfil: PerfilHierarquia, extra: Partial<Linha> = {}): Linha => ({
  id, nome, email: `${nome.toLowerCase().replace(/\W/g, '')}@piloto.test`, perfil, filial_ids: [FILIAL], ativo: true, external_id: null,
  acessa_sistema: true, telefone: '92999990000', superior_id: null, ultimo_acesso_em: null, updated_at: AGORA, senha_hash: 'h', ...extra,
});

function montar() {
  const repo = new RepositorioCoreMemoria();
  repo.usuarios.push(
    linha(ADM, 'Adm', 'administrador'),
    linha(GER, 'Gerente Um', 'gerente'),
    linha(SUP, 'Supervisor Um', 'supervisor', { superior_id: GER }),
    linha(VEN, 'Vendedor Um', 'vendedor', { superior_id: SUP }),
    linha(VEN2, 'Vendedor Dois', 'vendedor', { superior_id: GER, acessa_sistema: false, email: null }),
    linha(FORA, 'Vendedor Fora', 'vendedor'),
  );
  const auditoria = new AuditoriaMemoria();
  const outbox = new OutboxMemoria();
  const fila = new FilaDeTrabalhosMemoria();
  const gravados: UsuarioGravado[] = [];
  const ouvinte: OuvinteUsuarioGravado = { async usuarioGravado(u) { gravados.push(u); } };
  let seq = 0;
  const plugin = criarPluginCore({
    repo,
    hashSenha: async (s) => `$argon2id$teste$${s.length}`,
    leitorPfx: { abrir: async () => { throw new Error('x'); } },
    chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
    armazenamento: armazenamentoIndisponivel,
    novoId: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++seq).padStart(12, '0')}`,
    ouvintesUsuario: [ouvinte],
  });
  async function chamar(metodo: string, caminho: string, o: { ator?: string; perfil?: PerfilHierarquia; corpo?: unknown; consulta?: unknown; params?: Record<string, string> } = {}): Promise<RespostaRota> {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`rota inexistente ${metodo} ${caminho}`);
    const tx = { consultar: async () => [] };
    const ator = o.ator ?? ADM;
    const c: ContextoRota = {
      sessao: { usuario_id: ator, tenant_id: TENANT, perfil: (o.perfil ?? 'administrador') as never, filial_ids: [FILIAL] },
      tx,
      request_id: 'req-1',
      agora: AGORA,
      publicar: async (e) => {
        const ev = criarEvento({ ...e, tenant_id: TENANT, ator, request_id: 'req-1' }, AGORA);
        await outbox.gravar(tx, ev);
        return ev;
      },
      auditar: async (d) => {
        await auditar(auditoria, tx, { tenant_id: TENANT, usuario_id: ator, request_id: 'req-1' }, d, AGORA);
      },
      enfileirar: (p) => fila.enfileirar(tx, { ...p, tenant_id: TENANT }),
    };
    const corpo = rota.corpo ? rota.corpo.parse(o.corpo) : undefined;
    const consulta = rota.consulta ? rota.consulta.parse(o.consulta ?? {}) : undefined;
    return rota.executar(c, { corpo, consulta, params: o.params ?? {}, cabecalhos: {}, arquivos: {} });
  }
  return { repo, auditoria, outbox, gravados, chamar, plugin };
}

const regra = async (p: Promise<unknown>, codigo: string, mensagem?: string) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ErroApi);
  expect((e as ErroApi).status).toBe(422);
  expect((e as ErroApi).codigo).toBe(codigo);
  if (mensagem) expect((e as ErroApi).message).toBe(mensagem);
};
const criarCorpo = (extra: Record<string, unknown> = {}) => ({ nome: 'Novo Vendedor', email: 'novo@piloto.test', perfil: 'vendedor', filial_ids: [FILIAL], ...extra });

describe('RN-CORE-43: superior com o perfil certo, na criação e na edição', () => {
  it('RN-CORE-43: vendedor com superior vendedor é 422 com a mensagem do ADR', async () => {
    const t = montar();
    await regra(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ superior_id: VEN }) }), 'RN-CORE-43', 'Escolha um superior com perfil supervisor ou gerente.');
  });

  it('RN-CORE-43: superior inativo ou inexistente é recusado', async () => {
    const t = montar();
    t.repo.usuarios.find((u) => u.id === SUP)!.ativo = false;
    await regra(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ superior_id: SUP }) }), 'RN-CORE-43');
    await regra(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ superior_id: ID(99) }) }), 'RN-CORE-43');
  });

  it('RN-CORE-43: perfil que não tem superior (gerente) recusa superior_id', async () => {
    const t = montar();
    await regra(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ perfil: 'gerente', superior_id: GER }) }), 'RN-CORE-43', 'Esse perfil não tem superior.');
  });

  it('RN-CORE-43: trocar o perfil de quem tem subordinados é recusado, mesmo para outro perfil válido', async () => {
    const t = montar();
    await regra(t.chamar('PATCH', '/usuarios/:id', { params: { id: SUP }, corpo: { perfil: 'administrativo' } }), 'RN-CORE-43', 'Troque o superior dos 1 subordinados antes.');
  });

  it('RN-CORE-43: inativar, excluir e DELETE de quem tem subordinados são recusados; sem subordinados passa', async () => {
    const t = montar();
    await regra(t.chamar('POST', '/usuarios/:id/inativar', { params: { id: SUP } }), 'RN-CORE-43');
    await regra(t.chamar('POST', '/usuarios/:id/excluir', { params: { id: SUP } }), 'RN-CORE-43');
    await regra(t.chamar('PATCH', '/usuarios/:id', { params: { id: GER }, corpo: { ativo: false } }), 'RN-CORE-43');
    await expect(t.chamar('POST', '/usuarios/:id/inativar', { params: { id: FORA } })).resolves.toBeTruthy();
  });

  it('RN-CORE-43: trocar o superior grava e a lista devolve superior e gerente herdado', async () => {
    const t = montar();
    const r = await t.chamar('PATCH', '/usuarios/:id', { params: { id: FORA }, corpo: { superior_id: SUP } });
    expect(r.corpo).toMatchObject({ superior: { id: SUP, nome: 'Supervisor Um' }, gerente: { id: GER, nome: 'Gerente Um' } });
    const p = await t.chamar('PATCH', '/usuarios/:id', { params: { id: FORA }, corpo: { superior_id: null } });
    expect(p.corpo).toMatchObject({ superior: null, gerente: null });
  });
});

describe('RN-CORE-44: sem ciclo', () => {
  it('RN-CORE-44: ninguém é superior de si mesmo (422 com a mensagem do ADR)', async () => {
    const t = montar();
    await regra(t.chamar('PATCH', '/usuarios/:id', { params: { id: SUP }, corpo: { superior_id: SUP } }), 'RN-CORE-44', 'Esse superior criaria um ciclo na hierarquia.');
  });

  it('RN-CORE-44: superior que já está abaixo na cadeia fecha o ciclo e é recusado', async () => {
    const t = montar();
    // dado inconsistente de propósito: o gerente "abaixo" do vendedor; escolher esse gerente como superior fecha o ciclo
    t.repo.usuarios.find((u) => u.id === GER)!.superior_id = VEN;
    await regra(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { superior_id: GER } }), 'RN-CORE-44');
  });
});

describe('RN-CORE-45: gerente herdado, só leitura', () => {
  it('RN-CORE-45: vendedor sob supervisor herda o gerente do supervisor; vendedor direto no gerente também', async () => {
    const t = montar();
    const a = await t.chamar('GET', '/usuarios/:id', { params: { id: VEN } });
    expect(a.corpo).toMatchObject({ superior: { id: SUP }, gerente: { id: GER } });
    const b = await t.chamar('GET', '/usuarios/:id', { params: { id: VEN2 } });
    expect(b.corpo).toMatchObject({ superior: { id: GER }, gerente: { id: GER } });
  });

  it('RN-CORE-45: trocar o gerente do supervisor muda na hora o gerente do vendedor, e cada vendedor é republicado', async () => {
    const t = montar();
    const G2 = ID(7);
    t.repo.usuarios.push(linha(G2, 'Gerente Dois', 'gerente'));
    await t.chamar('PATCH', '/usuarios/:id', { params: { id: SUP }, corpo: { superior_id: G2 } });
    const v = await t.chamar('GET', '/usuarios/:id', { params: { id: VEN } });
    expect(v.corpo).toMatchObject({ gerente: { id: G2 } });
    expect(t.gravados.map((g) => [g.id, g.so_hierarquia])).toEqual([[SUP, true], [VEN, true]]);
  });

  it('RN-CORE-45: o corpo não aceita gerente digitado (ignorado pelo schema)', async () => {
    const t = montar();
    const r = await t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { nome: 'Vendedor Um B', gerente_id: GER } });
    expect(r.corpo).toMatchObject({ gerente: { id: GER }, nome: 'Vendedor Um B' });
  });
});

describe('RN-CORE-46: usuário sem acesso', () => {
  it('RN-CORE-46: vendedor sem acesso nasce sem e-mail, sem senha provisória e sem o cabeçalho de senha', async () => {
    const t = montar();
    const r = await t.chamar('POST', '/usuarios', { corpo: criarCorpo({ email: undefined, acessa_sistema: false, superior_id: SUP }) });
    expect(r.status).toBe(201);
    expect(r.corpo).toMatchObject({ acessa_sistema: false, email: null, gerente: { id: GER } });
    expect(r.corpo).not.toHaveProperty('senha_provisoria');
    expect(r.cabecalhos).toBeUndefined();
  });

  it('RN-CORE-46: com acesso, o e-mail é obrigatório (422 com a mensagem do ADR)', async () => {
    const t = montar();
    await regra(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ email: undefined }) }), 'RN-CORE-46', 'Informe o e-mail para dar acesso ao sistema.');
  });

  it('RN-CORE-46: perfil que precisa de acesso (administrador, faturista) não pode ficar sem', async () => {
    const t = montar();
    await regra(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ perfil: 'faturista', acessa_sistema: false }) }), 'RN-CORE-46', 'Esse perfil precisa de acesso ao sistema.');
    await regra(t.chamar('PATCH', '/usuarios/:id', { params: { id: ADM }, corpo: { acessa_sistema: false } }), 'RN-CORE-46');
  });

  it('RN-CORE-46: dar acesso a quem não tinha exige e-mail e devolve a senha provisória uma vez', async () => {
    const t = montar();
    await regra(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN2 }, corpo: { acessa_sistema: true } }), 'RN-CORE-46');
    const r = await t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN2 }, corpo: { acessa_sistema: true, email: 'Vendedor.Dois@Piloto.test' } });
    expect(r.corpo).toMatchObject({ acessa_sistema: true, email: 'vendedor.dois@piloto.test' });
    expect((r.corpo as { senha_provisoria: string }).senha_provisoria).toBeTruthy();
    expect(r.cabecalhos).toMatchObject({ 'cache-control': 'no-store' });
  });

  it('RN-CORE-46: tirar o acesso apaga a senha; redefinir senha de quem não acessa é 422', async () => {
    const t = montar();
    await t.chamar('PATCH', '/usuarios/:id', { params: { id: FORA }, corpo: { acessa_sistema: false } });
    expect(t.repo.usuarios.find((u) => u.id === FORA)!.senha_hash).toBe('');
    await regra(t.chamar('POST', '/usuarios/:id/redefinir-senha', { params: { id: FORA } }), 'RN-CORE-46');
  });

  it('RN-CORE-46: e-mail repetido na empresa continua 409, e o usuário sem e-mail não colide', async () => {
    const t = montar();
    await t.chamar('POST', '/usuarios', { corpo: criarCorpo({ email: undefined, acessa_sistema: false }) });
    await expect(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ email: undefined, acessa_sistema: false, nome: 'Outro Sem Acesso' }) })).resolves.toMatchObject({ status: 201 });
    await expect(t.chamar('POST', '/usuarios', { corpo: criarCorpo({ email: 'adm@piloto.test' }) })).rejects.toMatchObject({ status: 409 });
  });
});

describe('ADR 0025 §8: sem dado pessoal em evento e auditoria; autor e ouvintes na mesma transação', () => {
  it('ADR 0025: telefone, e-mail e nome não vão ao evento nem à auditoria; acessa_sistema e superior_id vão', async () => {
    const t = montar();
    await t.chamar('POST', '/usuarios', { corpo: criarCorpo({ telefone: '92988887777', superior_id: SUP }) });
    const evento = t.outbox.eventos.at(-1)!;
    expect(evento.nome).toBe('core.usuario.alterado@1');
    expect(evento.payload).toMatchObject({ perfil: 'vendedor', acessa_sistema: true, superior_id: SUP });
    const textos = JSON.stringify([evento.payload, t.auditoria.registros]);
    for (const pii of ['92988887777', 'novo@piloto.test', 'Novo Vendedor']) expect(textos).not.toContain(pii);
  });

  it('ADR 0025 §1.2: o autor (app.usuario_id) é posto antes de gravar, em criar, editar e excluir', async () => {
    const t = montar();
    await t.chamar('POST', '/usuarios', { ator: GER, corpo: criarCorpo() });
    await t.chamar('PATCH', '/usuarios/:id', { ator: GER, params: { id: FORA }, corpo: { superior_id: GER } });
    await t.chamar('POST', '/usuarios/:id/excluir', { ator: GER, params: { id: FORA } });
    expect(t.repo.autores).toEqual([GER, GER, GER]);
  });

  it('ADR 0025 §5.2: o ouvinte recebe criação, edição só de hierarquia, inativação e exclusão (sem acesso incluído)', async () => {
    const t = montar();
    await t.chamar('POST', '/usuarios', { corpo: criarCorpo({ nome: 'Sem Acesso', email: undefined, acessa_sistema: false }) });
    await t.chamar('PATCH', '/usuarios/:id', { params: { id: FORA }, corpo: { superior_id: GER } });
    await t.chamar('PATCH', '/usuarios/:id', { params: { id: FORA }, corpo: { nome: 'Vendedor Fora B', superior_id: SUP } });
    await t.chamar('POST', '/usuarios/:id/inativar', { params: { id: FORA } });
    await t.chamar('POST', '/usuarios/:id/excluir', { params: { id: FORA } });
    expect(t.gravados.map((g) => [g.perfil_anterior, g.so_hierarquia, g.ativo, g.excluido])).toEqual([
      [null, false, true, false],
      ['vendedor', true, true, false],
      ['vendedor', false, true, false],
      ['vendedor', false, false, false],
      ['vendedor', false, false, true],
    ]);
  });
});

describe('ADR 0025: histórico do superior e superiores válidos', () => {
  it('RN-CORE-43: o histórico traz a criação e cada troca, do mais recente ao mais antigo, com o nome de quem trocou', async () => {
    const t = montar();
    const criado = await t.chamar('POST', '/usuarios', { corpo: criarCorpo({ superior_id: SUP }) });
    const id = (criado.corpo as { id: string }).id;
    await t.chamar('PATCH', '/usuarios/:id', { ator: ADM, params: { id }, corpo: { superior_id: GER } });
    const r = await t.chamar('GET', '/usuarios/:id/historico-superior', { params: { id } });
    const itens = (r.corpo as { itens: { superior_de: { id: string } | null; superior_para: { id: string } | null; alterado_por_nome: string | null; perfil: string }[] }).itens;
    expect(itens.map((i) => [i.superior_de?.id ?? null, i.superior_para?.id ?? null])).toEqual([[SUP, GER], [null, SUP]]);
    expect(itens[0]?.alterado_por_nome).toBe('Adm');
    expect(itens[0]?.perfil).toBe('vendedor');
  });

  it('RN-CORE-43: histórico de usuário que não existe é 404', async () => {
    const t = montar();
    await expect(t.chamar('GET', '/usuarios/:id/historico-superior', { params: { id: ID(99) } })).rejects.toMatchObject({ status: 404 });
  });

  it('RN-CORE-43: superiores válidos do vendedor = supervisores e gerentes ativos; do supervisor, só gerentes; ele e quem está abaixo ficam de fora', async () => {
    const t = montar();
    t.repo.usuarios.push(linha(ID(8), 'Supervisor Inativo', 'supervisor', { ativo: false }));
    const v = await t.chamar('GET', '/usuarios/:id/superiores-validos', { params: { id: VEN } });
    expect((v.corpo as { itens: { id: string }[] }).itens.map((i) => i.id).sort()).toEqual([GER, SUP].sort());
    const s = await t.chamar('GET', '/usuarios/:id/superiores-validos', { params: { id: SUP } });
    expect((s.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([GER]);
    const g = await t.chamar('GET', '/usuarios/:id/superiores-validos', { params: { id: GER }, consulta: { perfil: 'supervisor' } });
    expect((g.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([]);
  });
});

describe('RN-CORE-47: resumo de usuários (perfil core.perfil.ver) e escopo da equipe', () => {
  it('RN-CORE-47: o administrador vê todos; o item não leva e-mail nem telefone', async () => {
    const t = montar();
    const r = await t.chamar('GET', '/usuarios/resumo', { perfil: 'administrador' });
    const itens = (r.corpo as { itens: Record<string, unknown>[] }).itens;
    expect(itens).toHaveLength(6);
    expect(Object.keys(itens[0]!).sort()).toEqual(['acessa_sistema', 'id', 'nome', 'perfil', 'situacao']);
  });

  it('RN-CORE-47: o gerente vê só a equipe (diretos e indiretos, sem ele nem a outra equipe)', async () => {
    const t = montar();
    const r = await t.chamar('GET', '/usuarios/resumo', { ator: GER, perfil: 'gerente' });
    expect((r.corpo as { itens: { id: string }[] }).itens.map((i) => i.id).sort()).toEqual([SUP, VEN, VEN2].sort());
  });

  it('RN-CORE-47: o supervisor vê só os vendedores dele; sem equipe, lista vazia (nunca tudo)', async () => {
    const t = montar();
    const r = await t.chamar('GET', '/usuarios/resumo', { ator: SUP, perfil: 'supervisor' });
    expect((r.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([VEN]);
    const vazio = await t.chamar('GET', '/usuarios/resumo', { ator: FORA, perfil: 'gerente' });
    expect((vazio.corpo as { itens: unknown[] }).itens).toEqual([]);
  });

  it('RN-CORE-47: filtros por perfil, busca e acessa_sistema; o vendedor só enxerga a si mesmo', async () => {
    const t = montar();
    const porPerfil = await t.chamar('GET', '/usuarios/resumo', { consulta: { perfil: 'vendedor' } });
    expect((porPerfil.corpo as { itens: unknown[] }).itens).toHaveLength(3);
    const semAcesso = await t.chamar('GET', '/usuarios/resumo', { consulta: { acessa_sistema: 'false' } });
    expect((semAcesso.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([VEN2]);
    const busca = await t.chamar('GET', '/usuarios/resumo', { consulta: { busca: 'dois' } });
    expect((busca.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([VEN2]);
    const proprio = await t.chamar('GET', '/usuarios/resumo', { ator: VEN, perfil: 'vendedor' });
    expect((proprio.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([VEN]);
  });

  it('RN-CORE-47: a lista de gestão aceita o filtro por perfil e por superior', async () => {
    const t = montar();
    const a = await t.chamar('GET', '/usuarios', { consulta: { perfil: 'supervisor' } });
    expect((a.corpo as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([SUP]);
    const b = await t.chamar('GET', '/usuarios', { consulta: { superior_id: GER } });
    expect((b.corpo as { itens: { id: string }[] }).itens.map((i) => i.id).sort()).toEqual([SUP, VEN2].sort());
  });
});

describe('criarPortaHierarquia (RN-CORE-45 a 47, RN-CORE-46)', () => {
  function porta() {
    const t = montar();
    return { t, p: criarPortaHierarquia({ repo: t.repo, noTenant: (fn) => fn({ consultar: async () => [] }) }) };
  }

  it('RN-CORE-45: hierarquiaDe devolve o trio do momento; usuário de outro tenant (inexistente) = null', async () => {
    const { p } = porta();
    expect(await p.hierarquiaDe(VEN)).toEqual({ usuario_id: VEN, perfil: 'vendedor', superior_id: SUP, supervisor_id: SUP, gerente_id: GER });
    expect(await p.hierarquiaDe(VEN2)).toMatchObject({ supervisor_id: null, gerente_id: GER });
    expect(await p.hierarquiaDe(ID(99))).toBeNull();
  });

  it('RN-CORE-47: subordinados diretos e indiretos, com filtro por perfil; resumos só com nome e external_id', async () => {
    const { p } = porta();
    expect((await p.subordinados(GER)).sort()).toEqual([SUP, VEN, VEN2].sort());
    expect(await p.subordinados(GER, 'vendedor')).toHaveLength(2);
    expect(await p.resumos([VEN])).toEqual([{ id: VEN, nome: 'Vendedor Um', external_id: null }]);
  });

  it('RN-CORE-47: escopoDe por perfil', async () => {
    const { p } = porta();
    expect(await p.escopoDe!({ id: ADM, perfil: 'administrador' })).toEqual({ tipo: 'tudo' });
    expect(await p.escopoDe!({ id: ID(60), perfil: 'faturista' })).toEqual({ tipo: 'tudo' });
    expect(await p.escopoDe!({ id: SUP, perfil: 'supervisor' })).toEqual({ tipo: 'equipe', ids: [VEN] });
    expect(await p.escopoDe!({ id: VEN, perfil: 'vendedor' })).toEqual({ tipo: 'propria', id: VEN });
  });

  it('RN-CORE-46: garantirVendedorSemAcesso cria com o id do vendedor e é idempotente', async () => {
    const { t, p } = porta();
    const dados = { id: ID(40), nome: 'Vendedor Carga', filial_id: FILIAL, external_id: 'V-40', ativo: true };
    await p.garantirVendedorSemAcesso(dados);
    await p.garantirVendedorSemAcesso({ ...dados, nome: 'Outro Nome' });
    const criados = t.repo.usuarios.filter((u) => u.id === ID(40));
    expect(criados).toHaveLength(1);
    expect(criados[0]).toMatchObject({ perfil: 'vendedor', acessa_sistema: false, email: null, nome: 'Vendedor Carga' });
  });
});
