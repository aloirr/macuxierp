import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ cookie: 'tok' as string | undefined, apagados: [] as unknown[], redirecionou: [] as string[] }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (n: string) => (n === 'mx_config' && estado.cookie ? { value: estado.cookie } : undefined), delete: (x: unknown) => estado.apagados.push(x) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    estado.redirecionou.push(d);
    throw new Error(`REDIRECT ${d}`);
  },
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { MENSAGEM_ULTIMO_ADMIN, type UsuarioConfig } from '@macuxierp/core/contracts';
import { CODIGO_EMAIL_EM_USO, MENSAGEM_EMAIL_EM_USO } from '@macuxierp/platform-sdk';
import { criarUsuarioAcao, editarUsuarioAcao, enviarSenhaTemporariaUsuarioAcao, excluirUsuarioAcao, inativarUsuarioAcao, reativarUsuarioAcao, redefinirSenhaUsuarioAcao } from './acoes-usuarios';
import { listarUsuarios } from '@/lib/config/api';
import { ErroPlataforma, mensagemDoErro } from '@/lib/config/erros';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { BlocoUsuarios } from './[id]/usuarios';

const EMP = '11111111-1111-4111-8111-111111111111';
const ADM = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const SENHA = 'Zq7-secreta-XYZ99';

/** API falsa da Config (RN-CORE-01, RN-CORE-17): guarda a lista, aplica as regras e devolve `acoes` e `ultimo_admin_ativo` como o core. */
let lista: UsuarioConfig[];
const chamadas: { metodo: string; caminho: string; corpo: string; chave?: string }[] = [];
const chavesUsadas = new Set<string>();
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } });
const erro = (status: number, codigo: string, mensagem: string) => json({ codigo, mensagem }, status);

function recalcular(): void {
  const ativos = lista.filter((u) => u.perfil === 'administrador' && u.situacao !== 'inativo');
  for (const u of lista) {
    u.ultimo_admin_ativo = ativos.length === 1 && ativos[0]!.id === u.id;
    u.acoes = [...(u.situacao === 'inativo' ? ['editar', 'reativar'] : ['editar', 'redefinir_senha', 'inativar']), ...(u.ultimo_admin_ativo ? [] : ['excluir'])] as UsuarioConfig['acoes']; // = acoesDoUsuario do domain do core
  }
}
const novo = (id: string, nome: string, perfil: UsuarioConfig['perfil']): UsuarioConfig => ({
  id, nome, email_mascarado: `${nome.slice(0, 2).toLowerCase()}****@exemplo.com`, perfil, filial_ids: [], situacao: 'ativo', ultimo_acesso_em: null, deve_trocar_senha: true, ultimo_admin_ativo: false, acoes: [],
});

function apiFalsa(url: string, init: { method: string; body?: string; headers: Record<string, string> }): Response {
  const caminho = new URL(url).pathname.replace('/v1/plataforma', '');
  const chave = init.headers['idempotency-key'];
  chamadas.push({ metodo: init.method, caminho, corpo: init.body ?? '', ...(chave ? { chave } : {}) });
  const m = /^\/empresas\/([^/]+)\/usuarios(?:\/([^/]+)(?:\/(senha|senha-temporaria|inativar|reativar|excluir))?)?$/.exec(caminho);
  if (!m || m[1] !== EMP) return erro(404, 'NAO_ENCONTRADO', 'não encontrado');
  const [, , id, sub] = m;
  const alvo = id ? lista.find((u) => u.id === id) : undefined;
  if (id && !alvo) return erro(404, 'NAO_ENCONTRADO', 'não encontrado');
  if (!id && init.method === 'GET') return json({ itens: lista });
  if (!id && init.method === 'POST') {
    if (!chave || chavesUsadas.has(chave)) return erro(409, 'CONFLITO', 'Requisição já concluída');
    chavesUsadas.add(chave);
    const c = JSON.parse(init.body ?? '{}') as { nome: string; email: string; perfil: UsuarioConfig['perfil'] };
    if (c.email === 'ana@exemplo.com') return json({ codigo: 'CONFLITO', mensagem: MENSAGEM_EMAIL_EM_USO, detalhes: { codigo: CODIGO_EMAIL_EM_USO } }, 409);
    const u = novo('9b3c5d7e-2f40-4b6c-8d8e-1f2a3b4c5d6e', c.nome, c.perfil);
    lista.push(u);
    recalcular();
    return json({ usuario: u, email_enviado: true }, 201);
  }
  if (alvo && init.method === 'PATCH') {
    const e = JSON.parse(init.body ?? '{}') as Partial<UsuarioConfig> & { email?: string };
    if (e.perfil && e.perfil !== 'administrador' && alvo.ultimo_admin_ativo) return erro(422, 'RN-CORE-01', MENSAGEM_ULTIMO_ADMIN);
    if (e.email !== undefined && !(e as { senha_confirmacao?: string }).senha_confirmacao) return json({ codigo: 'VALIDACAO', mensagem: 'x', campos: { senha_confirmacao: 'qualquer' } }, 400);
    Object.assign(alvo, e);
    recalcular();
    return json(alvo);
  }
  if (alvo && sub === 'senha') {
    if (!chave || chavesUsadas.has(chave)) return erro(409, 'CONFLITO', 'Requisição já concluída');
    chavesUsadas.add(chave);
    return json({ usuario: alvo, email_enviado: true });
  }
  if (alvo && sub === 'senha-temporaria') {
    if (alvo.ultimo_admin_ativo && alvo.id === 'proprio') return json({ codigo: 'HIERARQUIA', mensagem: 'x', detalhes: { motivo: 'propria_conta' } }, 403);
    return json({ usuario: alvo, email_enviado: true });
  }
  if (alvo && (sub === 'inativar' || sub === 'excluir')) {
    if (alvo.ultimo_admin_ativo) return erro(422, 'RN-CORE-01', MENSAGEM_ULTIMO_ADMIN);
    if (sub === 'excluir') {
      lista = lista.filter((u) => u.id !== alvo.id);
      recalcular();
      return json({ id: alvo.id, situacao: 'excluido' });
    }
    alvo.situacao = 'inativo';
    recalcular();
    return json(alvo);
  }
  if (alvo && sub === 'reativar') {
    alvo.situacao = 'ativo';
    recalcular();
    return json(alvo);
  }
  return erro(404, 'NAO_ENCONTRADO', 'não encontrado');
}

beforeEach(() => {
  Object.assign(estado, { cookie: 'tok', apagados: [], redirecionou: [] });
  chamadas.length = 0;
  chavesUsadas.clear();
  lista = [novo(ADM, 'Ana Exemplo', 'administrador')];
  recalcular();
  process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid';
  vi.stubGlobal('fetch', async (url: string, init: never) => apiFalsa(url, init));
});
afterEach(() => vi.unstubAllGlobals());

describe('Usuários da Config: fluxo completo contra a API falsa (criar → senha → inativar → reativar → excluir)', () => {
  it('cada passo chama a rota certa, nenhuma resposta traz senha (`email_enviado`) e a lista segue as acoes da API', async () => {
    const log = vi.spyOn(console, 'log');
    const criado = await criarUsuarioAcao(EMP, { nome: 'Bruno Exemplo', email: ' bruno@exemplo.com ', perfil: 'faturista' }, 'k-criar');
    expect(criado).toMatchObject({ ok: true, valor: { email_enviado: true, usuario: { nome: 'Bruno Exemplo' } } });
    expect(JSON.stringify(criado)).not.toContain('senha_provisoria');
    const BRUNO = criado.ok ? criado.valor.usuario.id : '';
    expect(chamadas[0]).toMatchObject({ metodo: 'POST', caminho: `/empresas/${EMP}/usuarios`, chave: 'k-criar' });
    expect(JSON.parse(chamadas[0]!.corpo)).toEqual({ nome: 'Bruno Exemplo', email: 'bruno@exemplo.com', perfil: 'faturista', filial_ids: [] });

    const senha = await redefinirSenhaUsuarioAcao(EMP, BRUNO, 'k-senha');
    expect(senha).toMatchObject({ ok: true, valor: { email_enviado: true } });
    expect(chamadas[1]).toMatchObject({ metodo: 'POST', caminho: `/empresas/${EMP}/usuarios/${BRUNO}/senha`, chave: 'k-senha' });
    const temporaria = await enviarSenhaTemporariaUsuarioAcao(EMP, BRUNO);
    expect(temporaria).toMatchObject({ ok: true, valor: { email_enviado: true } });
    expect(chamadas[2]).toMatchObject({ metodo: 'POST', caminho: `/empresas/${EMP}/usuarios/${BRUNO}/senha-temporaria`, corpo: '' });

    const inativo = await inativarUsuarioAcao(EMP, BRUNO);
    expect(inativo).toMatchObject({ ok: true, valor: { situacao: 'inativo', acoes: ['editar', 'reativar', 'excluir'] } });
    const reativo = await reativarUsuarioAcao(EMP, BRUNO);
    expect(reativo).toMatchObject({ ok: true, valor: { situacao: 'ativo', acoes: ['editar', 'redefinir_senha', 'inativar', 'excluir'] } });
    const fora = await excluirUsuarioAcao(EMP, BRUNO);
    expect(fora).toEqual({ ok: true, valor: { id: BRUNO, situacao: 'excluido' } });
    expect(chamadas.slice(3).map((c) => [c.metodo, c.caminho.split('/').pop()])).toEqual([['POST', 'inativar'], ['POST', 'reativar'], ['POST', 'excluir']]);

    const final = await listarUsuarios('tok', EMP);
    expect(final.itens.map((u) => u.nome)).toEqual(['Ana Exemplo']);
    expect(final.itens[0]).toMatchObject({ ultimo_admin_ativo: true, acoes: ['editar', 'redefinir_senha', 'inativar'] });
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('trocar o e-mail: vai com `senha_confirmacao` (RN-CORE-56); sem a senha nem chama a API; a senha de quem edita não vaza', async () => {
    const espias = (['log', 'warn', 'error', 'info'] as const).map((m) => vi.spyOn(console, m));
    expect(await editarUsuarioAcao(EMP, ADM, { email: 'ana.nova@exemplo.com' })).toMatchObject({ ok: false, campos: { senha_confirmacao: 'Informe sua senha para trocar o e-mail.' } });
    expect(chamadas).toHaveLength(0);
    const r = await editarUsuarioAcao(EMP, ADM, { email: ' ana.nova@exemplo.com ', senha_confirmacao: SENHA });
    expect(r.ok).toBe(true);
    expect(JSON.parse(chamadas[0]!.corpo)).toEqual({ email: 'ana.nova@exemplo.com', senha_confirmacao: SENHA });
    expect(JSON.stringify(r)).not.toContain(SENHA);
    expect(JSON.stringify(espias.map((e) => e.mock.calls))).not.toContain(SENHA);
    for (const e of espias) e.mockRestore();
  });

  it('editar manda só o que mudou (corpo estrito); nome curto é recusado antes da API', async () => {
    const r = await editarUsuarioAcao(EMP, ADM, { nome: 'Ana Maria' });
    expect(r).toMatchObject({ ok: true, valor: { nome: 'Ana Maria' } });
    expect(chamadas[0]).toMatchObject({ metodo: 'PATCH', corpo: JSON.stringify({ nome: 'Ana Maria' }) });
    chamadas.length = 0;
    expect(await editarUsuarioAcao(EMP, ADM, { nome: 'A' })).toMatchObject({ ok: false, campos: { nome: 'Informe o nome, de 2 a 80 caracteres.' } });
    expect(await editarUsuarioAcao(EMP, ADM, {})).toMatchObject({ ok: false });
    expect(chamadas).toHaveLength(0);
  });

  it('RN-CORE-01: inativar, excluir ou rebaixar o último administrador volta 422 com a mensagem do contrato', async () => {
    for (const r of [await inativarUsuarioAcao(EMP, ADM), await excluirUsuarioAcao(EMP, ADM), await editarUsuarioAcao(EMP, ADM, { perfil: 'fiscal' })]) {
      expect(r).toMatchObject({ ok: false, erro: MENSAGEM_ULTIMO_ADMIN });
    }
  });

  it('409 email_em_uso (ADR 0021) → o texto do SDK; e-mail inválido → campo, sem chamar a API', async () => {
    const r = await criarUsuarioAcao(EMP, { nome: 'Ana Repetida', email: 'ana@exemplo.com', perfil: 'fiscal' }, 'k1');
    expect(r).toMatchObject({ ok: false, erro: MENSAGEM_EMAIL_EM_USO, campos: { email: MENSAGEM_EMAIL_EM_USO } });
    chamadas.length = 0;
    expect(await criarUsuarioAcao(EMP, { nome: 'Ana', email: 'sem-arroba', perfil: 'fiscal' }, 'k2')).toMatchObject({ ok: false, campos: { email: 'E-mail inválido. Confira o endereço.' } });
    expect(chamadas).toHaveLength(0);
  });

  it('repetir a Idempotency-Key da senha dá 409 com mensagem própria e pede chave nova', async () => {
    await redefinirSenhaUsuarioAcao(EMP, ADM, 'k-igual');
    const r = await redefinirSenhaUsuarioAcao(EMP, ADM, 'k-igual');
    expect(r).toMatchObject({ ok: false, erro: 'Este pedido já foi atendido: a senha temporária saiu por e-mail. Para mandar outra, use Enviar senha temporária.', chaveNova: true });
    expect(JSON.stringify(r)).not.toContain(SENHA);
  });

  it('404: usuário fora da empresa (ou id inválido, sem chamar a API)', async () => {
    const r = await inativarUsuarioAcao(EMP, '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d');
    expect(r).toMatchObject({ ok: false, erro: 'Usuário não encontrado nesta empresa. Atualize a lista.' });
    chamadas.length = 0;
    expect(await excluirUsuarioAcao(EMP, '../../x')).toMatchObject({ ok: false });
    expect(chamadas).toHaveLength(0);
  });

  it('sem sessão do superadmin, vai ao login e não chama a API', async () => {
    estado.cookie = undefined;
    await expect(inativarUsuarioAcao(EMP, ADM)).rejects.toThrow('REDIRECT /');
    expect(chamadas).toHaveLength(0);
  });

  it('RN-CORE-46: listarUsuarios aceita vendedor sem acesso (email_mascarado nulo) e BlocoUsuarios renderiza sem erro', async () => {
    const VENDEDOR = '7c4d6e8f-1a2b-4c3d-9e5f-0a1b2c3d4e5f';
    lista.push({
      id: VENDEDOR,
      nome: 'Vendedor Integração',
      email_mascarado: null,
      perfil: 'vendedor',
      filial_ids: [],
      situacao: 'ativo',
      ultimo_acesso_em: null,
      deve_trocar_senha: false,
      ultimo_admin_ativo: false,
      acoes: ['editar', 'inativar', 'excluir'],
    });
    const relida = await listarUsuarios('tok', EMP);
    expect(relida.itens).toHaveLength(2);
    expect(relida.itens[1]?.email_mascarado).toBeNull();
    const h = renderToStaticMarkup(createElement(BlocoUsuarios, { empresaId: EMP, itens: relida.itens, fuso: 'America/Manaus' }));
    expect(h).toContain('Vendedor Integração');
    expect(h).toContain('>Sem acesso<');
    expect(h).not.toContain('Não foi possível carregar os usuários.');
  });
});

describe('regra 9 (LGPD): a senha conhecida não vaza no fluxo de Usuários (criar e redefinir senha)', () => {
  it('nem no texto de erro (erros.ts), nem no HTML depois de fechar o diálogo, nem em nenhum console.*', async () => {
    const espias = (['log', 'warn', 'error', 'info'] as const).map((m) => vi.spyOn(console, m));
    const criado = await criarUsuarioAcao(EMP, { nome: 'Bruno Exemplo', email: 'bruno@exemplo.com', perfil: 'faturista' }, 'k-criar');
    expect(criado).toMatchObject({ ok: true, valor: { email_enviado: true } });
    const BRUNO = criado.ok ? criado.valor.usuario.id : '';
    const redefinida = await redefinirSenhaUsuarioAcao(EMP, BRUNO, 'k-senha');
    expect(redefinida).toMatchObject({ ok: true, valor: { email_enviado: true } });
    // a repetição das duas chaves volta erro: o texto devolvido não traz a senha
    const repetidas = [await criarUsuarioAcao(EMP, { nome: 'Bruno Exemplo', email: 'bruno@exemplo.com', perfil: 'faturista' }, 'k-criar'), await redefinirSenhaUsuarioAcao(EMP, BRUNO, 'k-senha')];
    for (const r of repetidas) {
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain(SENHA);
    }
    // erros.ts: mesmo que a API devolvesse a senha no corpo do erro, o texto de erro dos Usuários não a repete
    for (const ctx of ['usuario', 'usuario_senha'] as const) {
      for (const status of [400, 403, 404, 409, 500, 503]) {
        const m = mensagemDoErro(new ErroPlataforma(status, 'X', {}, SENHA), ctx);
        expect(JSON.stringify(m)).not.toContain(SENHA);
      }
    }
    // HTML: o diálogo da senha fechado (estado inicial do bloco, como depois do "Já entreguei"), com a lista relida da API
    const relida = await listarUsuarios('tok', EMP);
    const h = renderToStaticMarkup(createElement(BlocoUsuarios, { empresaId: EMP, itens: relida.itens, fuso: 'America/Manaus' }));
    expect(h).toContain('Bruno Exemplo');
    expect(h).not.toContain(SENHA);
    expect(h).not.toContain('senha-provisoria');
    // console.*: nenhuma chamada leva a senha
    expect(JSON.stringify(espias.map((e) => e.mock.calls))).not.toContain(SENHA);
    for (const e of espias) e.mockRestore();
  });
});
