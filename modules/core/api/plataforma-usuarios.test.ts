import { CABECALHOS_SENHA_PROVISORIA, ErroApi, type ContasPlataforma, type RotaPlataforma, type Transacao } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { ListaFiliaisConfig, ListaUsuariosConfig, MENSAGEM_FILIAL_DO_USUARIO, MENSAGEM_FILIAL_FORA_DA_EMPRESA, MENSAGEM_ULTIMO_ADMIN, ROTAS_USUARIOS_CONFIG, UsuarioConfig, UsuarioConfigEnvioEmail } from '../contracts';
import { MANIFESTOS_TESTE } from './manifestos-teste';
import { criarPluginPlataformaCore, semPrefixoPortal, type ItemUsuarioBanco, type RepositorioPlataforma } from './plataforma';

const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const ADM = '00000000-0000-4000-8000-0000000000a1';
const FAT = '00000000-0000-4000-8000-0000000000a2';
const INATIVO = '00000000-0000-4000-8000-0000000000a3';
const FILIAL = '00000000-0000-4000-8000-0000000000f1';
const FILIAL2 = '00000000-0000-4000-8000-0000000000f2';
const FORA = '00000000-0000-4000-8000-0000000000ff';

const item = (p: Partial<ItemUsuarioBanco> & Pick<ItemUsuarioBanco, 'id'>): ItemUsuarioBanco => ({
  nome: 'Pessoa Teste', email_mascarado: 'pe****@exemplo.test', perfil: 'faturista', filial_ids: [], situacao: 'ativo',
  ultimo_acesso_em: null, deve_trocar_senha: false, ultimo_admin_ativo: false, ...p,
});

/** O banco da 0078 em memória: guarda as chamadas; a trava MXU01 do banco não é simulada (a da API vem antes). */
function montar(linhas: ItemUsuarioBanco[] = [
  item({ id: ADM, perfil: 'administrador', ultimo_admin_ativo: true }),
  item({ id: FAT }),
  item({ id: INATIVO, situacao: 'inativo' }),
]) {
  const chamadas: string[] = [];
  const hashes: string[] = [];
  const trocas: { atual?: string; de?: string; para?: string; novo: string }[] = [];
  const eventos: string[] = [];
  const repo = {
    async listarUsuarios(_tx: Transacao, id: string) { chamadas.push(`listar:${id}`); return linhas; },
    async listarFiliais(_tx: Transacao, id: string) {
      chamadas.push(`filiais:${id}`);
      return [{ id: FILIAL, nome: 'Matriz', padrao: true }, { id: FILIAL2, nome: 'Loja Centro', padrao: false }];
    },
    async criarUsuario(_tx: Transacao, p: { email: string; nome: string; perfil: string; senha_hash: string; request_id: string }) {
      chamadas.push(`criar:${p.perfil}:${p.request_id}`);
      hashes.push(p.senha_hash);
      return item({ id: FORA, nome: p.nome, perfil: p.perfil as ItemUsuarioBanco['perfil'], deve_trocar_senha: true });
    },
    async editarUsuario(_tx: Transacao, p: { usuario: string; patch: Record<string, unknown>; email_atual?: string; hmac_de?: string; hmac_para?: string }) {
      chamadas.push(`editar:${p.usuario}:${Object.keys(p.patch).join(',')}`);
      if (p.patch.email !== undefined) trocas.push({ atual: p.email_atual, de: p.hmac_de, para: p.hmac_para, novo: p.patch.email as string });
      const { email: _e, ...resto } = p.patch;
      return { ...linhas.find((l) => l.id === p.usuario)!, ...resto } as ItemUsuarioBanco;
    },
    async emailDoUsuario(_tx: Transacao, p: { usuario: string }) {
      chamadas.push(`email:${p.usuario}`);
      return 'atual@exemplo.test';
    },
    async enviarSenhaTemporariaUsuario(_tx: Transacao, p: { usuario: string; temporaria_hash: string }) {
      chamadas.push(`temporaria:${p.usuario}`);
      hashes.push(p.temporaria_hash);
      return new Date('2026-11-28T23:00:00Z');
    },
    async redefinirSenhaUsuario(_tx: Transacao, p: { usuario: string; senha_hash: string }) {
      chamadas.push(`senha:${p.usuario}`);
      hashes.push(p.senha_hash);
      return item({ id: p.usuario, deve_trocar_senha: true });
    },
    async mudarSituacaoUsuario(_tx: Transacao, p: { usuario: string; acao: string }) {
      chamadas.push(`${p.acao}:${p.usuario}`);
      if (p.acao === 'excluir') return { id: p.usuario, situacao: 'excluido' as const };
      return item({ id: p.usuario, situacao: p.acao === 'inativar' ? 'inativo' : 'ativo' });
    },
  } as unknown as RepositorioPlataforma;
  const plugin = criarPluginPlataformaCore({
    repo,
    manifestos: MANIFESTOS_TESTE,
    hashSenha: async (s) => `$argon2id$teste$${s.length}`,
    aleatorios: (n) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256),
  });
  const auditadas: unknown[] = [];
  const contas: ContasPlataforma = {
    async senhaTemporaria(p) { eventos.push(`temporaria:${p.alvo_id ?? '-'}:${p.para}:${p.modelo}`); return { hash: '$argon2id$temporaria' }; },
    async hashDescartado() { eventos.push('descartado'); return '$argon2id$descartado'; },
    hmacEmail: (e) => `hmac(${e})`,
    avisarEmailAlterado(para) { eventos.push(`aviso:${para}`); },
  };
  const contexto = {
    contas,
    sessao: { superadmin_id: '00000000-0000-4000-8000-00000000005a', sessao_id: '00000000-0000-4000-8000-00000000005e' },
    tx: { id: 'plataforma' } as unknown as Transacao,
    request_id: 'req-1',
    agora: new Date('2026-11-27T23:00:00Z'),
    auditar: async (d: unknown) => { auditadas.push(d); },
  };
  const chamar = async (r: { metodo: string; caminho: string }, params: Record<string, string>, corpo?: unknown) => {
    const rota = plugin.rotas.find((x) => x.metodo === r.metodo && x.caminho === semPrefixoPortal(r)) as RotaPlataforma;
    return rota.executar(contexto as never, { corpo: rota.corpo ? rota.corpo.parse(corpo) : undefined, params } as never);
  };
  const erro = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { if (e instanceof ErroApi) return e; throw e; }
    throw new Error('esperava ErroApi');
  };
  return { plugin, chamar, erro, chamadas, hashes, auditadas, trocas, eventos, contexto };
}

const SEM_CACHE = { 'cache-control': 'no-store', pragma: 'no-cache' };

describe('v0.3.28: Usuários da empresa na Config (0078, RN-CORE-01, RN-CORE-17)', () => {
  it('cada rota declara a própria ação de plataforma; criar e redefinir senha exigem Idempotency-Key', () => {
    const { plugin } = montar();
    const por = (r: { metodo: string; caminho: string }) => plugin.rotas.find((x) => x.metodo === r.metodo && x.caminho === semPrefixoPortal(r));
    const R = ROTAS_USUARIOS_CONFIG;
    expect([R.listar, R.criar, R.editar, R.redefinirSenha, R.inativar, R.reativar, R.excluir].map((r) => por(r)?.acao)).toEqual([
      'plataforma.usuario.ver', 'plataforma.usuario.criar', 'plataforma.usuario.editar', 'plataforma.usuario.redefinir_senha',
      'plataforma.usuario.inativar', 'plataforma.usuario.reativar', 'plataforma.usuario.excluir',
    ]);
    expect(por(R.criar)?.idempotencia).toBe('obrigatoria');
    expect(por(R.redefinirSenha)?.idempotencia).toBe('obrigatoria');
  });

  it('T-0130: GET filiais exige plataforma.usuario.ver, devolve { itens } no ListaFiliaisConfig e é no-store', async () => {
    const t = montar();
    const rota = t.plugin.rotas.find((x) => x.metodo === 'GET' && x.caminho === semPrefixoPortal(ROTAS_USUARIOS_CONFIG.filiais));
    expect(rota?.acao).toBe('plataforma.usuario.ver');
    const r = await t.chamar(ROTAS_USUARIOS_CONFIG.filiais, { id: EMPRESA });
    expect(r.cabecalhos).toMatchObject(SEM_CACHE);
    expect(ListaFiliaisConfig.parse(r.corpo).itens.map((f) => [f.nome, f.padrao])).toEqual([['Matriz', true], ['Loja Centro', false]]);
    expect(t.chamadas).toEqual([`filiais:${EMPRESA}`]);
    expect(t.auditadas).toEqual([]);
  });

  it('lista com o e-mail mascarado do banco e as ações do domain; o último admin fica sem Excluir (52 A); no-store', async () => {
    const t = montar();
    const r = await t.chamar(ROTAS_USUARIOS_CONFIG.listar, { id: EMPRESA });
    expect(r.cabecalhos).toMatchObject(SEM_CACHE);
    const itens = (r.corpo as { itens: unknown[] }).itens.map((i) => UsuarioConfig.parse(i));
    expect(itens.map((i) => [i.id, i.acoes])).toEqual([
      [ADM, ['editar', 'redefinir_senha', 'inativar']],
      [FAT, ['editar', 'redefinir_senha', 'inativar', 'excluir']],
      [INATIVO, ['editar', 'reativar', 'excluir']],
    ]);
    expect(itens[0]).toMatchObject({ email_mascarado: 'pe****@exemplo.test', ultimo_admin_ativo: true });
    expect(JSON.stringify(r.corpo)).not.toContain('"email"');
  });

  it('RN-CORE-46: lista aceita vendedor sem acesso ao sistema (email_mascarado nulo) e omite redefinir_senha', async () => {
    const VENDEDOR = '00000000-0000-4000-8000-0000000000a4';
    const t = montar([
      item({ id: ADM, perfil: 'administrador', ultimo_admin_ativo: true }),
      item({ id: VENDEDOR, nome: 'Vendedor Carga', perfil: 'vendedor', email_mascarado: null, deve_trocar_senha: false }),
    ]);
    const r = await t.chamar(ROTAS_USUARIOS_CONFIG.listar, { id: EMPRESA });
    const lista = ListaUsuariosConfig.parse(r.corpo);
    expect(lista.itens).toHaveLength(2);
    expect(lista.itens[1]).toMatchObject({
      id: VENDEDOR,
      perfil: 'vendedor',
      email_mascarado: null,
      acoes: ['editar', 'inativar', 'excluir'],
    });
  });

  // RN-CORE-58: nenhuma resposta devolve senha; a temporária vai por e-mail (porta das contas) e só o hash chega ao banco.
  it('RN-CORE-58: criar (201), redefinir e enviar a temporária respondem { usuario, email_enviado: true } sem senha, no-store', async () => {
    const t = montar();
    const c = await t.chamar(ROTAS_USUARIOS_CONFIG.criar, { id: EMPRESA }, { nome: 'Nova Pessoa', email: 'Nova@Exemplo.test', perfil: 'fiscal', filial_ids: [FILIAL] });
    expect(c.status).toBe(201);
    const r = await t.chamar(ROTAS_USUARIOS_CONFIG.redefinirSenha, { id: EMPRESA, usuario: FAT });
    const e = await t.chamar(ROTAS_USUARIOS_CONFIG.enviarSenhaTemporaria, { id: EMPRESA, usuario: FAT });
    for (const x of [c, r, e]) {
      expect(x.cabecalhos).toEqual({ ...CABECALHOS_SENHA_PROVISORIA });
      expect(UsuarioConfigEnvioEmail.parse(x.corpo).email_enviado).toBe(true);
      expect(JSON.stringify(x.corpo)).not.toContain('senha_provisoria');
    }
    expect(t.hashes).toEqual(['$argon2id$descartado', '$argon2id$temporaria', '$argon2id$descartado', '$argon2id$temporaria', '$argon2id$temporaria']);
    expect(t.eventos).toEqual([
      'descartado', 'temporaria:-:nova@exemplo.test:boas_vindas',
      'temporaria:' + FAT + ':atual@exemplo.test:senha_temporaria_equipe', 'descartado',
      'temporaria:' + FAT + ':atual@exemplo.test:senha_temporaria_equipe',
    ]);
    expect(t.chamadas.filter((x) => !x.startsWith('listar') && !x.startsWith('email'))).toEqual([`filiais:${EMPRESA}`, 'criar:fiscal:req-1', `temporaria:${FORA}`, `senha:${FAT}`, `temporaria:${FAT}`, `temporaria:${FAT}`]);
    expect(t.auditadas).toEqual([]);
  });

  it('RN-CORE-57: a rota de enviar a temporária exige a ação de editar usuário e responde 503 sem a porta das contas', async () => {
    const t = montar();
    const rota = t.plugin.rotas.find((x) => x.metodo === 'POST' && x.caminho === semPrefixoPortal(ROTAS_USUARIOS_CONFIG.enviarSenhaTemporaria)) as RotaPlataforma;
    expect(rota.acao).toBe('plataforma.usuario.editar');
    const e = await t.erro(rota.executar({ ...t.contexto, contas: undefined } as never, { params: { id: EMPRESA, usuario: FAT } } as never) as Promise<unknown>);
    expect(e.status).toBe(503);
  });

  it('RN-CORE-56: trocar o e-mail leva o e-mail atual e os HMAC de/para ao banco, avisa o antigo e o editar declara a confirmação de senha', async () => {
    const t = montar();
    const rota = t.plugin.rotas.find((x) => x.metodo === 'PATCH' && x.caminho === '/empresas/:id/usuarios/:usuario') as RotaPlataforma;
    expect(rota.confirmarSenhaAoTrocarEmail).toBe(true);
    const r = await t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { email: ' Novo@Exemplo.test ', nome: 'Nome Novo' });
    expect(UsuarioConfig.parse(r.corpo).nome).toBe('Nome Novo');
    expect(t.trocas).toEqual([{ atual: 'atual@exemplo.test', de: 'hmac(atual@exemplo.test)', para: 'hmac(novo@exemplo.test)', novo: 'novo@exemplo.test' }]);
    expect(t.eventos).toEqual(['aviso:atual@exemplo.test']);
    expect(JSON.stringify(t.auditadas)).not.toContain('exemplo');
  });

  it('RN-CORE-56: o mesmo e-mail não é troca (sem HMAC nem aviso) e sem mais campos nada é gravado', async () => {
    const t = montar();
    await t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { email: 'ATUAL@exemplo.test' });
    expect(t.chamadas.some((c) => c.startsWith('editar'))).toBe(false);
    await t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { email: 'atual@exemplo.test', nome: 'Outro Nome' });
    expect(t.chamadas.at(-1)).toBe(`editar:${FAT}:nome`);
    expect(t.trocas).toEqual([]);
    expect(t.eventos).toEqual([]);
  });

  it('RN-CORE-01: a API recusa (422) inativar, excluir ou rebaixar o último administrador ativo antes do banco', async () => {
    const t = montar();
    for (const r of [ROTAS_USUARIOS_CONFIG.inativar, ROTAS_USUARIOS_CONFIG.excluir]) {
      const e = await t.erro(t.chamar(r, { id: EMPRESA, usuario: ADM }));
      expect([e.status, e.message]).toEqual([422, MENSAGEM_ULTIMO_ADMIN]);
    }
    const e = await t.erro(t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: ADM }, { perfil: 'gerente' }));
    expect(e.status).toBe(422);
    expect(t.chamadas.filter((c) => !c.startsWith('listar'))).toEqual([]);
    // Editar só o nome do último admin passa.
    await t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: ADM }, { nome: 'Ana Nova' });
    expect(t.chamadas.at(-1)).toBe(`editar:${ADM}:nome`);
  });

  it('RN-CORE-40: criar sem filial é 422 "Escolha ao menos uma filial." e nada chega ao banco', async () => {
    const t = montar();
    for (const corpo of [{ nome: 'Nova Pessoa', email: 'n@exemplo.test', perfil: 'fiscal' }, { nome: 'Nova Pessoa', email: 'n@exemplo.test', perfil: 'fiscal', filial_ids: [] }]) {
      const e = await t.erro(t.chamar(ROTAS_USUARIOS_CONFIG.criar, { id: EMPRESA }, corpo));
      expect([e.status, e.message, e.codigo]).toEqual([422, MENSAGEM_FILIAL_DO_USUARIO, 'RN-CORE-40']);
    }
    expect(t.chamadas).toEqual([]);
  });

  it('RN-CORE-40: editar com filial_ids [] é 422; sem o campo mantém as filiais; filial de fora é 422', async () => {
    const t = montar();
    const vazio = await t.erro(t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { filial_ids: [] }));
    expect([vazio.status, vazio.message]).toEqual([422, MENSAGEM_FILIAL_DO_USUARIO]);
    const fora = await t.erro(t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { filial_ids: [FILIAL, FORA] }));
    expect([fora.status, fora.message]).toEqual([422, MENSAGEM_FILIAL_FORA_DA_EMPRESA]);
    expect(t.chamadas.some((c) => c.startsWith('editar'))).toBe(false);
    await t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { nome: 'Nome Novo' });
    expect(t.chamadas.at(-1)).toBe(`editar:${FAT}:nome`);
    await t.chamar(ROTAS_USUARIOS_CONFIG.editar, { id: EMPRESA, usuario: FAT }, { filial_ids: [FILIAL2] });
    expect(t.chamadas.at(-1)).toBe(`editar:${FAT}:filial_ids`);
  });

  it('RN-CORE-17: inativar é reversível (devolve a linha inativa com Reativar); excluir devolve só {id, situacao: excluido}', async () => {
    const t = montar();
    const ina = UsuarioConfig.parse((await t.chamar(ROTAS_USUARIOS_CONFIG.inativar, { id: EMPRESA, usuario: FAT })).corpo);
    expect([ina.situacao, ina.acoes]).toEqual(['inativo', ['editar', 'reativar', 'excluir']]);
    const rea = UsuarioConfig.parse((await t.chamar(ROTAS_USUARIOS_CONFIG.reativar, { id: EMPRESA, usuario: INATIVO })).corpo);
    expect(rea.situacao).toBe('ativo');
    const exc = await t.chamar(ROTAS_USUARIOS_CONFIG.excluir, { id: EMPRESA, usuario: FAT });
    expect(exc.corpo).toEqual({ id: FAT, situacao: 'excluido' });
    expect(t.chamadas.filter((c) => !c.startsWith('listar'))).toEqual([`inativar:${FAT}`, `reativar:${INATIVO}`, `excluir:${FAT}`]);
  });

  it('usuário fora da empresa = 404; parâmetro fora do formato = 400; nenhuma rota chama auditar (o banco audita)', async () => {
    const t = montar();
    expect((await t.erro(t.chamar(ROTAS_USUARIOS_CONFIG.excluir, { id: EMPRESA, usuario: FORA }))).status).toBe(404);
    expect((await t.erro(t.chamar(ROTAS_USUARIOS_CONFIG.inativar, { id: EMPRESA, usuario: 'x' }))).status).toBe(400);
    await t.chamar(ROTAS_USUARIOS_CONFIG.redefinirSenha, { id: EMPRESA, usuario: FAT });
    expect(t.auditadas).toEqual([]);
  });

  it('editar recusa corpo vazio ou campo fora da lista (Zod)', () => {
    const t = montar();
    const rota = t.plugin.rotas.find((x) => x.caminho === '/empresas/:id/usuarios/:usuario' && x.metodo === 'PATCH')!;
    expect(rota.corpo!.safeParse({}).success).toBe(false);
    expect(rota.corpo!.safeParse({ email: 'x@y.test' }).success).toBe(true);
    expect(rota.corpo!.safeParse({ ativo: false }).success).toBe(false);
  });
});
