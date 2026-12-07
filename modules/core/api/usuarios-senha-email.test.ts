/** T-0165 (RN-CORE-54, 56, 57 e 58): hierarquia, troca de e-mail com a senha de quem edita e senha temporária no BKO, em memória. */
import { randomBytes } from 'node:crypto';
import { armazenamentoIndisponivel, auditar, criarEvento, ErroApi, type ContextoRota, type RespostaRota } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, FilaDeTrabalhosMemoria, OutboxMemoria } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it } from 'vitest';
import type { Perfil } from '../contracts';
import { contasDeTeste, hmacDeTeste, SENHA_DE_TESTE } from './contas-teste';
import { lerChaveA1 } from './index';
import { RepositorioCoreMemoria } from './repositorio-memoria';
import { criarPluginCore } from './rotas';

const TENANT = '3f2c2d8e-5a64-4f0d-9c53-0a6d7d2b1e11';
const FILIAL = '22222222-2222-4222-8222-222222222222';
const AGORA = new Date('2026-12-01T15:00:00Z');
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ADM = ID(1);
const GER = ID(2);
const SUP = ID(3);
const VEN = ID(4);
const VEN2 = ID(5);

type Linha = Parameters<RepositorioCoreMemoria['usuarios']['push']>[0];
const linha = (id: string, nome: string, perfil: Perfil, extra: Partial<Linha> = {}): Linha => ({
  id, nome, email: `${nome.toLowerCase().replace(/\W/g, '')}@piloto.test`, perfil, filial_ids: [FILIAL], ativo: true, external_id: null,
  acessa_sistema: true, telefone: null, superior_id: null, ultimo_acesso_em: null, updated_at: AGORA, senha_hash: 'h', ...extra,
});

function montar() {
  const repo = new RepositorioCoreMemoria();
  repo.usuarios.push(
    linha(ADM, 'Adm', 'administrador'),
    linha(GER, 'Gerente Um', 'gerente'),
    linha(SUP, 'Supervisor Um', 'supervisor', { superior_id: GER }),
    linha(VEN, 'Vendedor Um', 'vendedor', { superior_id: SUP }),
    linha(VEN2, 'Vendedor Dois', 'vendedor', { superior_id: GER, acessa_sistema: false, email: null }),
  );
  const auditoria = new AuditoriaMemoria();
  const outbox = new OutboxMemoria();
  const fila = new FilaDeTrabalhosMemoria();
  const contas = contasDeTeste();
  let seq = 0;
  const plugin = criarPluginCore({
    ...contas.deps,
    repo,
    hashSenha: async (s) => `$argon2id$teste$${s.length}`,
    leitorPfx: { abrir: async () => { throw new Error('x'); } },
    chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
    armazenamento: armazenamentoIndisponivel,
    novoId: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++seq).padStart(12, '0')}`,
  });
  const fora: Array<{ acao: string; entidade: string; entidade_id: string; depois?: unknown }> = [];
  async function chamar(metodo: string, caminho: string, o: { ator?: string; perfil?: Perfil; suporte?: true; corpo?: unknown; params?: Record<string, string>; agora?: Date } = {}): Promise<RespostaRota> {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`rota inexistente ${metodo} ${caminho}`);
    const tx = { consultar: async () => [] };
    const ator = o.ator ?? ADM;
    const agora = o.agora ?? AGORA;
    const c: ContextoRota = {
      sessao: { usuario_id: ator, tenant_id: TENANT, perfil: (o.perfil ?? 'administrador') as never, filial_ids: [FILIAL], ...(o.suporte ? { suporte: true as const } : {}) } as ContextoRota['sessao'],
      tx,
      request_id: 'req-1',
      agora,
      publicar: async (e) => {
        const ev = criarEvento({ ...e, tenant_id: TENANT, ator, request_id: 'req-1' }, agora);
        await outbox.gravar(tx, ev);
        return ev;
      },
      auditar: async (d) => {
        await auditar(auditoria, tx, { tenant_id: TENANT, usuario_id: ator, request_id: 'req-1' }, d, agora);
      },
      auditarForaDaTransacao: (d) => { fora.push(d); },
      enfileirar: (p) => fila.enfileirar(tx, { ...p, tenant_id: TENANT }),
    };
    const corpo = rota.corpo ? rota.corpo.parse(o.corpo) : undefined;
    return rota.executar(c, { corpo, consulta: undefined, params: o.params ?? {}, cabecalhos: {}, arquivos: {}, todosArquivos: {} } as never);
  }
  return { contas, repo, auditoria, outbox, fora, chamar };
}

const erro = async (p: Promise<unknown>) => (await p.then(() => null, (x: unknown) => x)) as ErroApi;
const recusa = async (p: Promise<unknown>, motivo: string) => {
  const e = await erro(p);
  expect(e).toBeInstanceOf(ErroApi);
  expect([e.status, e.codigo, e.detalhes]).toEqual([403, 'HIERARQUIA', { motivo }]);
};
const criarCorpo = (extra: Record<string, unknown> = {}) => ({ nome: 'Novo Vendedor', email: 'novo@piloto.test', perfil: 'vendedor', filial_ids: [FILIAL], ...extra });

describe('RN-CORE-54: hierarquia dos usuários do cliente nas rotas do BKO', () => {
  it('RN-CORE-54: o gerente não age sobre o administrador (editar, inativar, excluir, redefinir, enviar a temporária)', async () => {
    const t = montar();
    const ator = { ator: GER, perfil: 'gerente' as Perfil };
    await recusa(t.chamar('PATCH', '/usuarios/:id', { ...ator, params: { id: ADM }, corpo: { nome: 'Outro Nome' } }), 'nivel_acima');
    await recusa(t.chamar('POST', '/usuarios/:id/inativar', { ...ator, params: { id: ADM } }), 'nivel_acima');
    await recusa(t.chamar('POST', '/usuarios/:id/excluir', { ...ator, params: { id: ADM } }), 'nivel_acima');
    await recusa(t.chamar('POST', '/usuarios/:id/redefinir-senha', { ...ator, params: { id: ADM } }), 'nivel_acima');
    await recusa(t.chamar('POST', '/usuarios/:id/senha-temporaria', { ...ator, params: { id: ADM } }), 'nivel_acima');
    expect(t.contas.envios).toEqual([]);
  });

  it('RN-CORE-54: ninguém cria nem concede perfil acima do seu; o gerente age sobre o vendedor', async () => {
    const t = montar();
    const ator = { ator: GER, perfil: 'gerente' as Perfil };
    await recusa(t.chamar('POST', '/usuarios', { ...ator, corpo: criarCorpo({ perfil: 'administrador' }) }), 'perfil_acima');
    await recusa(t.chamar('PATCH', '/usuarios/:id', { ...ator, params: { id: VEN }, corpo: { perfil: 'administrador' } }), 'perfil_acima');
    await expect(t.chamar('PATCH', '/usuarios/:id', { ...ator, params: { id: VEN }, corpo: { nome: 'Vendedor Renomeado' } })).resolves.toMatchObject({ corpo: { nome: 'Vendedor Renomeado' } });
  });

  it('RN-CORE-54: ninguém muda o próprio perfil nem a própria situação, nem envia a si a temporária; o resto de si pode', async () => {
    const t = montar();
    await recusa(t.chamar('PATCH', '/usuarios/:id', { params: { id: ADM }, corpo: { perfil: 'gerente' } }), 'propria_conta');
    await recusa(t.chamar('POST', '/usuarios/:id/inativar', { params: { id: ADM } }), 'propria_conta');
    await recusa(t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id: ADM } }), 'propria_conta');
    await expect(t.chamar('PATCH', '/usuarios/:id', { params: { id: ADM }, corpo: { nome: 'Adm Renomeado' } })).resolves.toBeDefined();
  });
});

describe('RN-CORE-56: trocar o e-mail com a senha de quem edita (BKO)', () => {
  it('RN-CORE-56: com a senha certa troca o e-mail, audita só o HMAC de/para e avisa o e-mail antigo', async () => {
    const t = montar();
    const r = await t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'Novo.Vendedor@Piloto.test', senha_confirmacao: SENHA_DE_TESTE } });
    expect(r.corpo).toMatchObject({ email: 'novo.vendedor@piloto.test' });
    expect(JSON.stringify(r.corpo)).not.toContain(SENHA_DE_TESTE);
    expect(t.contas.envios).toEqual(['aviso:vendedorum@piloto.test']);
    const registro = t.auditoria.registros.find((a) => (a as { acao: string }).acao === 'core.usuario.email_alterado');
    expect(registro).toMatchObject({ entidade_id: VEN, depois: { de_hmac: hmacDeTeste('vendedorum@piloto.test'), para_hmac: hmacDeTeste('novo.vendedor@piloto.test') } });
    const rastro = JSON.stringify([t.auditoria.registros, t.outbox.eventos]);
    expect(rastro).not.toContain('vendedorum@piloto.test');
    expect(rastro).not.toContain('novo.vendedor@piloto.test');
    expect(rastro).not.toContain(SENHA_DE_TESTE);
  });

  it('RN-CORE-56: sem a senha ou com a senha errada é 400 em campos.senha_confirmacao e nada muda', async () => {
    const t = montar();
    for (const corpo of [{ email: 'a@piloto.test' }, { email: 'a@piloto.test', senha_confirmacao: 'errada' }]) {
      const e = await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo }));
      expect([e.status, Object.keys(e.campos ?? {})]).toEqual([400, ['senha_confirmacao']]);
    }
    expect(t.repo.usuarios.find((u) => u.id === VEN)!.email).toBe('vendedorum@piloto.test');
    expect(t.contas.envios).toEqual([]);
  });

  it('RN-CORE-56: cada recusa da confirmação fica na auditoria fora da transação, só com o motivo (sem senha, e-mail ou hash)', async () => {
    const t = montar();
    await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'a@piloto.test' } }));
    for (let i = 0; i < 5; i++) await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'a@piloto.test', senha_confirmacao: 'errada' } }));
    await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'a@piloto.test', senha_confirmacao: SENHA_DE_TESTE } }));
    expect(t.fora.map((f) => f.depois)).toEqual([...Array(6).fill({ motivo: 'senha' }), { motivo: 'limite' }]);
    expect(t.fora[0]).toMatchObject({ acao: 'core.usuario.confirmar_senha_recusada', entidade: 'usuario', entidade_id: ADM });
    expect(JSON.stringify(t.fora)).not.toMatch(/errada|piloto|argon/);
  });

  it('RN-CORE-56: no máximo 5 confirmações a cada 15 min, certas ou erradas; a 6ª é 429 com o tempo de espera e a janela passa', async () => {
    const t = montar();
    for (let i = 0; i < 5; i++) await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'a@piloto.test', senha_confirmacao: 'errada' } }));
    const sexta = await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'a@piloto.test', senha_confirmacao: SENHA_DE_TESTE } }));
    expect([sexta.status, sexta.codigo]).toEqual([429, 'MUITAS_TENTATIVAS']);
    expect(sexta.detalhes).toMatchObject({ retry_after_s: 900 });
    const depois = await t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, agora: new Date(AGORA.getTime() + 901_000), corpo: { email: 'a@piloto.test', senha_confirmacao: SENHA_DE_TESTE } });
    expect(depois.corpo).toMatchObject({ email: 'a@piloto.test' });
  });

  it('RN-CORE-18 e RN-CORE-56: e-mail já usado é 409; o mesmo e-mail não é troca (sem aviso); o próprio e-mail fica fora (D7)', async () => {
    const t = montar();
    const conflito = await erro(t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'ADM@piloto.test', senha_confirmacao: SENHA_DE_TESTE } }));
    expect(conflito.status).toBe(409);
    await t.chamar('PATCH', '/usuarios/:id', { params: { id: VEN }, corpo: { email: 'VendedorUm@piloto.test', senha_confirmacao: SENHA_DE_TESTE } });
    expect(t.contas.envios).toEqual([]);
    await recusa(t.chamar('PATCH', '/usuarios/:id', { params: { id: ADM }, corpo: { email: 'novo.adm@piloto.test', senha_confirmacao: SENHA_DE_TESTE } }), 'propria_conta');
  });

  it('RN-CORE-56 (Fase ERP-1B): em modo suporte, trocar e-mail retorna 403 claro orientando usar /config sem consultar hashDaSenha nem gravar recusa de senha', async () => {
    const t = montar();
    const superadminId = ID(999);
    t.repo.hashDaSenha = async () => { throw new Error('não deveria consultar hashDaSenha em modo suporte'); };

    const e = await erro(
      t.chamar('PATCH', '/usuarios/:id', {
        ator: superadminId,
        perfil: 'administrador',
        suporte: true,
        params: { id: VEN },
        corpo: { email: 'outro@piloto.test', senha_confirmacao: SENHA_DE_TESTE },
      }),
    );
    expect(e).toBeInstanceOf(ErroApi);
    expect([e.status, e.codigo]).toEqual([403, 'ACAO_INDISPONIVEL_EM_SUPORTE']);
    expect(e.message).toContain('/config');
    expect(t.repo.usuarios.find((u) => u.id === VEN)?.email).toBe('vendedorum@piloto.test');
    expect(t.fora).toEqual([]);
    expect(t.contas.envios).toEqual([]);

    // Edição sem troca de e-mail funciona normalmente em modo suporte (sem gravar superadmin_id como autor de usuário do tenant)
    const editado = await t.chamar('PATCH', '/usuarios/:id', {
      ator: superadminId,
      perfil: 'administrador',
      suporte: true,
      params: { id: VEN },
      corpo: { nome: 'Vendedor Editado Pelo Suporte' },
    });
    expect(editado.corpo).toMatchObject({ id: VEN, nome: 'Vendedor Editado Pelo Suporte' });
  });
});

describe('RN-CORE-57: enviar a senha temporária (BKO)', () => {
  it('RN-CORE-57: 24 h, uso único, em paralelo à senha atual; responde { email_enviado: true } e audita sem a senha', async () => {
    const t = montar();
    const antes = t.repo.usuarios.find((u) => u.id === VEN)!.senha_hash;
    const r = await t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id: VEN } });
    expect(r.corpo).toEqual({ email_enviado: true });
    expect(r.cabecalhos).toMatchObject({ 'cache-control': 'no-store' });
    const u = t.repo.usuarios.find((x) => x.id === VEN)!;
    expect(u.senha_hash).toBe(antes);
    expect(u.senha_temporaria_hash).toBe(t.contas.hashes[0]);
    expect(u.senha_temporaria_expira_em).toEqual(new Date(AGORA.getTime() + 24 * 3_600_000));
    expect(t.contas.envios).toEqual(['senha_temporaria_equipe:vendedorum@piloto.test']);
    expect(t.auditoria.registros.find((a) => (a as { acao: string }).acao === 'core.usuario.senha_temporaria_enviada')).toMatchObject({ entidade_id: VEN, depois: { validade_horas: 24 } });
    expect(JSON.stringify(t.auditoria.registros)).not.toContain(t.contas.hashes[0]);
  });

  it('RN-CORE-57: 1 envio a cada 60 s por alvo (429) e 20 por hora por quem envia', async () => {
    const t = montar();
    await t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id: VEN } });
    const e = await erro(t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id: VEN }, agora: new Date(AGORA.getTime() + 30_000) }));
    expect([e.status, e.detalhes]).toEqual([429, { retry_after_s: 30 }]);
    // 19 alvos novos (criados em memória) + o VEN já enviado = 20 envios na hora; o 21º é recusado.
    const alvos: string[] = [];
    for (let i = 0; i < 19; i++) {
      const id = ID(100 + i);
      t.repo.usuarios.push(linha(id, `Alvo ${i}`, 'vendedor'));
      alvos.push(id);
    }
    for (const id of alvos) await t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id }, agora: new Date(AGORA.getTime() + 120_000) });
    const vinteEUm = await erro(t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id: VEN }, agora: new Date(AGORA.getTime() + 600_000) }));
    expect([vinteEUm.status, vinteEUm.codigo]).toEqual([429, 'MUITAS_TENTATIVAS']);
  });

  it('RN-CORE-57 e RN-CORE-46: quem não acessa o sistema não recebe a temporária (422)', async () => {
    const t = montar();
    const e = await erro(t.chamar('POST', '/usuarios/:id/senha-temporaria', { params: { id: VEN2 } }));
    expect([e.status, e.codigo]).toEqual([422, 'RN-CORE-46']);
    expect(t.contas.envios).toEqual([]);
  });
});
