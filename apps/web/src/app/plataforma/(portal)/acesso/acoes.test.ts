import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ cookie: 'tok' as string | undefined, redirecionou: [] as string[] }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (n: string) => (n === 'mx_config' && estado.cookie ? { value: estado.cookie } : undefined), delete: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    estado.redirecionou.push(d);
    throw new Error(`REDIRECT ${d}`);
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { CODIGO_EMAIL_ATUAL_DIVERGENTE, CODIGO_EMAIL_EQUIPE_EM_USO, CODIGO_HIERARQUIA, CODIGOS_IDEMPOTENCIA, CODIGO_ULTIMO_ADMIN_EQUIPE, MENSAGEM_EMAIL_ATUAL_DIVERGENTE, MENSAGEM_EMAIL_EQUIPE_EM_USO, MENSAGEM_HIERARQUIA, MENSAGEM_ULTIMO_ADMIN_EQUIPE } from '@macuxierp/platform-sdk';
import { auditoriaEquipe, criarUsuarioEquipe, editarUsuarioEquipe, listarEquipe, situacaoUsuarioEquipe } from '@/lib/config/api';
import { ENVIO_SENHA_ALVO_INATIVO, ENVIO_SENHA_LIMITE, EQUIPE_NAO_ENCONTRADA, EQUIPE_PEDIDO_ATENDIDO } from '@/lib/config/erros';
import { criarEquipeAcao, editarEquipeAcao, enviarSenhaTemporariaAcao, situacaoEquipeAcao } from './acoes';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const SENHA = 'Zq7-provisoria-XYZ99';
const chamadas: { metodo: string; caminho: string; corpo: string; headers: Record<string, string> }[] = [];
let resposta: (c: { metodo: string; caminho: string; corpo: string }) => Response;
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } });
const usuario = { id: ID, nome: 'Luana Exemplo', email: 'luana@example.com', situacao: 'troca_de_senha', perfil: 'consulta_equipe', ultimo_acesso_em: null };

beforeEach(() => {
  chamadas.length = 0;
  estado.redirecionou.length = 0;
  estado.cookie = 'tok';
  process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid/';
  vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
    const c = { metodo: init.method, caminho: new URL(url).pathname.replace('/v1/plataforma', ''), corpo: init.body ?? '' };
    chamadas.push({ ...c, headers: init.headers });
    return resposta(c);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('cliente do Acesso (T-0140-B): caminhos do contrato fixado', () => {
  it('lista, cria (Idempotency-Key e anti-CSRF), edita, muda a situação e lê a auditoria', async () => {
    resposta = ({ metodo, caminho }) => {
      if (metodo === 'GET' && caminho === '/equipe') return json({ usuarios: [usuario] });
      if (metodo === 'GET' && caminho === '/equipe/auditoria') return json({ eventos: [] });
      if (metodo === 'POST' && caminho === '/equipe') return json({ usuario, email_enviado: true }, 201);
      return json({}, 200);
    };
    expect((await listarEquipe('tok')).usuarios).toHaveLength(1);
    const criada = await criarUsuarioEquipe('tok', { nome: 'Luana Exemplo', email: 'luana@example.com', perfil: 'consulta_equipe' }, 'chave-1');
    expect(criada.email_enviado).toBe(true);
    expect(JSON.stringify(criada)).not.toMatch(/senha_provisoria|"senha"/);
    await editarUsuarioEquipe('tok', ID, { nome: 'Luana E.' });
    await situacaoUsuarioEquipe('tok', ID, { ativo: false });
    expect(await auditoriaEquipe('tok')).toEqual({ eventos: [] });
    expect(chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
      'GET /equipe',
      'POST /equipe',
      `PATCH /equipe/${ID}`,
      `POST /equipe/${ID}/situacao`,
      'GET /equipe/auditoria',
    ]);
    const post = chamadas[1]!;
    expect(post.headers['idempotency-key']).toBe('chave-1');
    expect(post.headers['x-macuxierp-config']).toBe('1');
    expect(post.headers.cookie).toBe('macuxierp_config=tok');
    expect(chamadas[2]!.corpo).toBe('{"nome":"Luana E."}');
    expect(chamadas[3]!.corpo).toBe('{"ativo":false}');
  });
  it('o id só entra codificado no caminho do SDK (o UUID é conferido na ação, abaixo)', async () => {
    resposta = () => json({});
    await editarUsuarioEquipe('tok', '../empresas', { nome: 'Ana' });
    expect(chamadas[0]!.caminho).toBe('/equipe/..%2Fempresas');
  });
});

describe('ações do Acesso', () => {
  it('criar: valida o contrato antes de chamar (e-mail ruim e nome curto não saem) e a resposta só diz que o e-mail foi enviado (sem senha)', async () => {
    resposta = () => json({ usuario, email_enviado: true }, 201);
    const ruim = await criarEquipeAcao({ nome: 'A', email: 'sem-arroba', perfil: 'consulta_equipe' }, 'k');
    expect(ruim.ok).toBe(false);
    if (!ruim.ok) expect(Object.keys(ruim.campos).sort()).toEqual(['email', 'nome']);
    expect(chamadas).toHaveLength(0);
    const r = await criarEquipeAcao({ nome: 'Luana Exemplo', email: '  luana@example.com ', perfil: 'consulta_equipe' }, 'k');
    expect(r.ok && r.valor.email_enviado).toBe(true);
    expect(JSON.parse(chamadas[0]!.corpo)).toEqual({ nome: 'Luana Exemplo', email: 'luana@example.com', perfil: 'consulta_equipe' });
    expect(chamadas[0]!.headers['idempotency-key']).toBe('k');
  });
  it('e-mail repetido (409 email_equipe_em_uso): texto do SDK junto do campo e chave nova; o cadastro continua aberto', async () => {
    resposta = () => json({ codigo: 'CONFLITO', mensagem: 'x', detalhes: { codigo: CODIGO_EMAIL_EQUIPE_EM_USO } }, 409);
    const r = await criarEquipeAcao({ nome: 'Luana Exemplo', email: 'helena@example.com', perfil: 'administrador' }, 'k');
    expect(r).toMatchObject({ ok: false, campos: { email: MENSAGEM_EMAIL_EQUIPE_EM_USO }, chaveNova: true });
  });
  it('reenvio da mesma chave (409 jaAtendido): o pedido já foi atendido, sem o texto de e-mail em uso', async () => {
    resposta = () => json({ codigo: 'CONFLITO', mensagem: 'x', detalhes: { codigo: CODIGOS_IDEMPOTENCIA.jaAtendido } }, 409);
    const r = await criarEquipeAcao({ nome: 'Luana Exemplo', email: 'luana@example.com', perfil: 'administrador' }, 'k');
    expect(r).toMatchObject({ ok: false, erro: EQUIPE_PEDIDO_ATENDIDO, campos: {} });
  });
  it('último administrador (409 ULTIMO_ADMIN_EQUIPE) ao editar o perfil e ao inativar: a mensagem do SDK', async () => {
    resposta = () => json({ codigo: CODIGO_ULTIMO_ADMIN_EQUIPE, mensagem: 'qualquer' }, 409);
    expect(await editarEquipeAcao(ID, { perfil: 'consulta_equipe' })).toMatchObject({ ok: false, erro: MENSAGEM_ULTIMO_ADMIN_EQUIPE });
    expect(await situacaoEquipeAcao(ID, false)).toMatchObject({ ok: false, erro: MENSAGEM_ULTIMO_ADMIN_EQUIPE });
  });
  it('editar sem nome nem perfil, ou com id que não é UUID, não chama a API', async () => {
    resposta = () => json({});
    expect((await editarEquipeAcao(ID, {})).ok).toBe(false);
    expect(await editarEquipeAcao('x', { nome: 'Ana Souza' })).toMatchObject({ ok: false, erro: EQUIPE_NAO_ENCONTRADA });
    expect(await situacaoEquipeAcao('x', true)).toMatchObject({ ok: false, erro: EQUIPE_NAO_ENCONTRADA });
    expect(chamadas).toHaveLength(0);
  });
  it('403 (Consulta de equipe tentando escrever): mensagem de permissão, sem alterar nada na tela; 401 volta ao login', async () => {
    resposta = () => json({ codigo: 'SEM_PERMISSAO' }, 403);
    expect(await situacaoEquipeAcao(ID, true)).toMatchObject({ ok: false, erro: 'Você não tem permissão para esta ação.' });
    resposta = () => json({ codigo: 'NAO_AUTENTICADO' }, 401);
    await expect(situacaoEquipeAcao(ID, true)).rejects.toThrow('REDIRECT');
  });
  it('a resposta da criação não traz senha e nada vai a log nem a console', async () => {
    const espioes = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    resposta = () => json({ usuario, email_enviado: true }, 201);
    await criarEquipeAcao({ nome: 'Luana Exemplo', email: 'luana@example.com', perfil: 'consulta_equipe' }, 'k');
    for (const e of espioes) expect(JSON.stringify(e.mock.calls)).not.toContain(SENHA);
    for (const e of espioes) e.mockRestore();
  });
  it('T-0165: editar com troca de e-mail leva a senha_confirmacao no corpo; sem e-mail, a senha nem passa', async () => {
    resposta = () => json(usuario);
    expect((await editarEquipeAcao(ID, { email: 'novo@example.com' })).ok).toBe(false); // sem a senha, o contrato recusa
    expect(chamadas).toHaveLength(0);
    expect((await editarEquipeAcao(ID, { email: ' novo@example.com ', senha_confirmacao: 'MinhaSenha#1' })).ok).toBe(true);
    expect(JSON.parse(chamadas[0]!.corpo)).toEqual({ email: 'novo@example.com', senha_confirmacao: 'MinhaSenha#1' });
  });
  it('T-0165: 403 HIERARQUIA vira a mensagem do SDK (não a de falta de permissão)', async () => {
    resposta = () => json({ codigo: CODIGO_HIERARQUIA, mensagem: 'x' }, 403);
    expect(await situacaoEquipeAcao(ID, false)).toMatchObject({ ok: false, erro: MENSAGEM_HIERARQUIA });
    expect(await enviarSenhaTemporariaAcao(ID)).toMatchObject({ ok: false, erro: MENSAGEM_HIERARQUIA });
  });
  it('T-0165: 409 email_atual_divergente pede para recarregar; senha de confirmação errada fica no campo', async () => {
    resposta = () => json({ codigo: 'CONFLITO', mensagem: 'x', detalhes: { codigo: CODIGO_EMAIL_ATUAL_DIVERGENTE } }, 409);
    expect(await editarEquipeAcao(ID, { nome: 'Luana E.' })).toMatchObject({ ok: false, erro: MENSAGEM_EMAIL_ATUAL_DIVERGENTE });
    resposta = () => json({ codigo: 'VALIDACAO', mensagem: 'x', campos: { senha_confirmacao: 'Senha incorreta.' } }, 400);
    expect(await editarEquipeAcao(ID, { email: 'novo@example.com', senha_confirmacao: 'MinhaSenha#1' })).toMatchObject({ ok: false, campos: { senha_confirmacao: 'Senha incorreta.' } });
  });
  it('T-0165: enviar senha temporária (POST sem corpo; email_enviado), com 429 e 422 alvo_inativo explicados', async () => {
    resposta = () => json({ email_enviado: true });
    const r = await enviarSenhaTemporariaAcao(ID);
    expect(r).toMatchObject({ ok: true, valor: { email_enviado: true } });
    expect(chamadas[0]).toMatchObject({ metodo: 'POST', caminho: `/equipe/${ID}/senha-temporaria`, corpo: '' });
    resposta = () => json({ codigo: 'LIMITE' }, 429);
    expect(await enviarSenhaTemporariaAcao(ID)).toMatchObject({ ok: false, erro: ENVIO_SENHA_LIMITE });
    resposta = () => json({ codigo: 'REGRA_PLATAFORMA', mensagem: 'x', detalhes: { codigo: 'alvo_inativo' } }, 422);
    expect(await enviarSenhaTemporariaAcao(ID)).toMatchObject({ ok: false, erro: ENVIO_SENHA_ALVO_INATIVO });
    expect(await enviarSenhaTemporariaAcao('x')).toMatchObject({ ok: false, erro: EQUIPE_NAO_ENCONTRADA });
  });
});
