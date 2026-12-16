/**
 * Fase ERP-1A (Unificação Casca/Menu): testes unitários e integrados em memória para:
 * - claim opcional `sup?: true` em `jwt.ts` (100% retrocompatível com JWT comum);
 * - `POST /v1/plataforma/auth/token-empresa` (CSRF, COOKIE_CONFIG, 2FA, troca pendente, inexistente/encerrado,
 *   `ultima_empresa_id`, perfil efetivo administrador/leitura);
 * - `onRequest` e `GET /v1/auth/eu` com JWT `sup: true` (sem tocar `plataforma.sessao` nem `plataforma.usuario`,
 *   cache de 30 s, revogação imediata no logout e pós-30 s, isolamento ADR 0012).
 */
import { createHash } from 'node:crypto';
import {
  CABECALHO_CSRF_CONFIG,
  CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
  COOKIE_CONFIG,
  defineModule,
  definirPlugin,
  definirRota,
  MATRIZ_PADRAO_PLATAFORMA,
  PREFIXO_PLATAFORMA,
  SESSAO_TOQUE_MS,
  type BancoPlataformaComLogin,
  type FonteLicencas,
  type Licenca,
  type PerfilPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import { afterEach, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from '../apoio-teste';
import { criarApp } from '../app';
import { emitirTokenAcesso, lerTokenAcesso } from '../auth/jwt';
import { RepositorioAuthMemoria } from '../auth/repositorio-memoria';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { SQLSTATE_SESSAO_INVALIDA } from './erros';

const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';
const E3_ENCERRADA = '33333333-3333-4333-8333-333333333333';
const E_INEXISTENTE = '44444444-4444-4444-8444-444444444444';
const F1 = 'f1111111-1111-4111-8111-111111111111';
const F2 = 'f2222222-2222-4222-8222-222222222222';
const SA = '5a000000-0000-4000-8000-000000001001';
const SESSAO = '90000000-0000-4000-8000-000000000001';
const TOKEN = 'b'.repeat(43);
const HASH_TOKEN = createHash('sha256').update(TOKEN).digest('hex');
const FOTO_VALIDA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const EMPRESAS = [
  { id: E1, slug: 'am1001', nome: 'Águia Autopeças Ltda', codigo: 'AM1001', situacao: 'ativo' as const },
  { id: E2, slug: 'am1002', nome: 'Beta Distribuidora Ltda', codigo: 'AM1002', situacao: 'ativo' as const },
  { id: E3_ENCERRADA, slug: 'am1003', nome: 'Gama Encerrada Ltda', codigo: 'AM1003', situacao: 'encerrado' as const },
];

async function montarAmbiente(
  o: {
    perfil?: PerfilPlataforma;
    deveTrocar?: boolean;
    segundoFatorPendente?: boolean;
    ultimaEmpresaId?: string;
    foto?: string | null;
  } = {},
) {
  const relogio = new RelogioFixo(new Date('2026-12-07T12:00:00Z'));
  const banco = new BancoMemoria();
  const repoAuth = new RepositorioAuthMemoria(() => relogio.agora());
  repoAuth.tenants.push(
    { id: E1, slug: 'am1001', razao_social: 'Águia Autopeças Ltda', fuso: 'America/Manaus', situacao: 'ativo' },
    { id: E2, slug: 'am1002', razao_social: 'Beta Distribuidora Ltda', fuso: 'America/Sao_Paulo', situacao: 'ativo' },
    { id: E3_ENCERRADA, slug: 'am1003', razao_social: 'Gama Encerrada Ltda', fuso: 'America/Manaus', situacao: 'encerrado' },
  );
  repoAuth.filiais.push(
    { id: F1, tenant_id: E1, nome: 'Matriz Manaus', cnpj: '11222333000181' },
    { id: F2, tenant_id: E2, nome: 'Filial Beta', cnpj: '11444777000161' },
  );

  let chamadasTocarSessao = 0;
  let chamadasUsuarioPorId = 0;
  const originalTocar = repoAuth.tocarSessao.bind(repoAuth);
  repoAuth.tocarSessao = async (...args) => {
    chamadasTocarSessao += 1;
    return originalTocar(...args);
  };
  const originalUsuarioPorId = repoAuth.usuarioPorId.bind(repoAuth);
  repoAuth.usuarioPorId = async (...args) => {
    chamadasUsuarioPorId += 1;
    return originalUsuarioPorId(...args);
  };

  const mapaLicencas = new Map<string, Licenca[]>([
    [E1, [{ modulo: 'cadastros', ativo: true, valido_ate: null }]],
    [
      E2,
      [
        { modulo: 'cadastros', ativo: true, valido_ate: null },
        { modulo: 'pedido', ativo: true, valido_ate: null },
      ],
    ],
  ]);
  const licencas: FonteLicencas = { ler: async (_tx, tid) => mapaLicencas.get(tid) ?? [] };

  let sessaoRevogada = false;
  let chamadasValidacaoBanco = 0;
  const perfil = o.perfil ?? 'superadmin';
  const ultima = o.ultimaEmpresaId ?? E1;

  const erroSessaoInvalida = () => Object.assign(new Error('sessão de superadmin inválida'), { code: SQLSTATE_SESSAO_INVALIDA });

  const txPlataforma: Transacao = {
    consultar: async <L,>(sql: string, p: readonly unknown[] = []): Promise<L[]> => {
      const f = /plataforma\.(\w+)\(/.exec(sql)?.[1] ?? sql;
      switch (f) {
        case 'superadmin_sessao_por_token':
          if (sessaoRevogada || p[0] !== HASH_TOKEN) return [];
          return [
            {
              sessao_id: SESSAO,
              superadmin_id: SA,
              nome: 'Superadmin Master',
              deve_trocar_senha: o.deveTrocar ?? false,
              expira_em: new Date('2026-12-07T20:00:00Z'),
              perfil,
              permissoes: MATRIZ_PADRAO_PLATAFORMA[perfil],
              segundo_fator_pendente: o.segundoFatorPendente ?? false,
              totp_ativo: true,
            },
          ] as L[];
        case 'superadmin_contexto_empresas':
          if (sessaoRevogada) throw erroSessaoInvalida();
          return [{ r: { empresa_ativa: EMPRESAS.find((e) => e.id === ultima) ?? null, empresas: EMPRESAS } }] as L[];
        case 'empresa_ler': {
          chamadasValidacaoBanco += 1;
          if (sessaoRevogada) throw erroSessaoInvalida();
          const alvo = EMPRESAS.find((e) => e.id === p[0]) ?? null;
          return [{ r: alvo, ok: alvo }] as L[];
        }
        case 'superadmin_email_da_sessao':
          if (sessaoRevogada) throw erroSessaoInvalida();
          return [{ email: 'master@macuxi.teste' }] as L[];
        case 'superadmin_foto_perfil_ler':
          if (sessaoRevogada) throw erroSessaoInvalida();
          return [{ foto: o.foto ?? FOTO_VALIDA }] as L[];
        case 'equipe_listar_completo':
          if (sessaoRevogada) throw erroSessaoInvalida();
          return [{ id: SA, nome: 'Superadmin Master', email: 'master@macuxi.teste', situacao: 'ativo', ultimo_acesso: null, perfil }] as L[];
        case 'superadmin_sair':
          sessaoRevogada = true;
          return [] as L[];
        default:
          throw new Error(`função plataforma inesperada no teste: ${f}`);
      }
    },
  };

  const bancoPlataforma: BancoPlataformaComLogin = {
    antesDaSessao: (fn) => fn(txPlataforma),
    comPlataforma: (_s, fn) => fn(txPlataforma),
  };

  const pluginCore = definirPlugin(
    defineModule({ id: 'core', versao: '0.1.0', descricao: 'core teste', depende: [], perfis: ['administrador', 'leitura'], publica: [], consome: [] }),
    [],
  );
  const pluginCadastros = definirPlugin(
    defineModule({ id: 'cadastros', versao: '0.1.0', descricao: 'cadastros teste', depende: ['core'], perfis: ['administrador', 'leitura'], publica: [], consome: [] }),
    [
      definirRota({
        metodo: 'GET',
        caminho: '/eco',
        acao: 'cadastros.ver',
        executar: async (c) => ({
          corpo: { tenant_id: c.sessao.tenant_id, perfil: c.sessao.perfil, filiais: c.sessao.filial_ids },
        }),
      }),
      definirRota({
        metodo: 'POST',
        caminho: '/eco',
        acao: 'cadastros.cliente.editar',
        executar: async (c) => ({ status: 201, corpo: { ok: true, tenant_id: c.sessao.tenant_id } }),
      }),
    ],
  );
  const pluginPedido = definirPlugin(
    defineModule({ id: 'pedido', versao: '0.1.0', descricao: 'pedido teste', depende: ['core', 'cadastros'], perfis: ['administrador', 'leitura'], publica: [], consome: [] }),
    [],
  );

  const app = await criarApp({
    versao: 'teste',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: true,
    banco,
    repoAuth,
    licencas,
    outbox: new OutboxMemoria(),
    auditoria: new AuditoriaMemoria(),
    trabalhos: new FilaDeTrabalhosMemoria(),
    relogio,
    modulos: [pluginCore, pluginCadastros, pluginPedido],
    plataforma: { banco: bancoPlataforma, bancoTenant: banco, plugins: [], segredoBff: null },
    logger: false,
  });

  return {
    app,
    relogio,
    revogarSessaoNoBanco: () => {
      sessaoRevogada = true;
    },
    get chamadasTocarSessao() {
      return chamadasTocarSessao;
    },
    get chamadasUsuarioPorId() {
      return chamadasUsuarioPorId;
    },
    get chamadasValidacaoBanco() {
      return chamadasValidacaoBanco;
    },
  };
}

const apps: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('jwt.ts: claim opcional sup?: true (Fase ERP-1A)', () => {
  const agora = new Date('2026-12-07T12:00:00Z');

  it('mantém JWT comum 100% retrocompatível (sem sup nem propriedade suporte)', () => {
    const { token } = emitirTokenAcesso(
      { usuario_id: SA, tenant_id: E1, perfil: 'administrador', filial_ids: [F1], sessao_id: SESSAO },
      JWT_SEGREDO_DE_TESTE,
      agora,
      900,
    );
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect('sup' in payload).toBe(false);
    const lida = lerTokenAcesso(token, JWT_SEGREDO_DE_TESTE, agora);
    expect(lida).toEqual({ usuario_id: SA, tenant_id: E1, perfil: 'administrador', filial_ids: [F1], sessao_id: SESSAO });
    expect('suporte' in lida!).toBe(false);
  });

  it('emite e lê sup: true como suporte: true em SessaoAcesso', () => {
    const { token } = emitirTokenAcesso(
      { usuario_id: SA, tenant_id: E1, perfil: 'leitura', filial_ids: [F1], sessao_id: SESSAO, suporte: true },
      JWT_SEGREDO_DE_TESTE,
      agora,
      900,
    );
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(payload.sup).toBe(true);
    expect(lerTokenAcesso(token, JWT_SEGREDO_DE_TESTE, agora)).toEqual({
      usuario_id: SA,
      tenant_id: E1,
      perfil: 'leitura',
      filial_ids: [F1],
      sessao_id: SESSAO,
      suporte: true,
    });
  });
});

describe('POST /v1/plataforma/auth/token-empresa e /v1/auth/eu com sup: true (memória)', () => {
  it('exige CSRF e COOKIE_CONFIG; bloqueia 2FA pendente e troca de senha pendente', async () => {
    const env = await montarAmbiente();
    apps.push(env.app);

    expect((await env.app.inject({ method: 'POST', url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA, payload: { empresa_id: E1 } })).statusCode).toBe(403);
    expect(
      (
        await env.app.inject({
          method: 'POST',
          url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
          headers: { [CABECALHO_CSRF_CONFIG]: '1' },
          payload: { empresa_id: E1 },
        })
      ).statusCode,
    ).toBe(401);

    const env2fa = await montarAmbiente({ segundoFatorPendente: true });
    apps.push(env2fa.app);
    expect(
      (
        await env2fa.app.inject({
          method: 'POST',
          url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
          headers: { [CABECALHO_CSRF_CONFIG]: '1' },
          cookies: { [COOKIE_CONFIG]: TOKEN },
          payload: { empresa_id: E1 },
        })
      ).statusCode,
    ).toBe(401);

    const envTroca = await montarAmbiente({ deveTrocar: true });
    apps.push(envTroca.app);
    const rTroca = await envTroca.app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: { [CABECALHO_CSRF_CONFIG]: '1' },
      cookies: { [COOKIE_CONFIG]: TOKEN },
      payload: { empresa_id: E1 },
    });
    expect(rTroca.statusCode).toBe(403);
    expect(rTroca.json().codigo).toBe('TROCAR_SENHA');
  });

  it('rejeita tenant inexistente (404) e encerrado (403); usa ultima_empresa_id quando empresa_id é omitido', async () => {
    const env = await montarAmbiente({ ultimaEmpresaId: E2 });
    apps.push(env.app);
    const chamar = (payload?: Record<string, unknown>) =>
      env.app.inject({
        method: 'POST',
        url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
        headers: { [CABECALHO_CSRF_CONFIG]: '1' },
        cookies: { [COOKIE_CONFIG]: TOKEN },
        ...(payload !== undefined ? { payload } : {}),
      });

    expect((await chamar({ empresa_id: E_INEXISTENTE })).statusCode).toBe(404);
    const enc = await chamar({ empresa_id: E3_ENCERRADA });
    expect(enc.statusCode).toBe(403);
    expect(enc.json().codigo).toBe('EMPRESA_ENCERRADA');

    const padrao = await chamar({});
    expect(padrao.statusCode).toBe(200);
    expect(padrao.headers['cache-control']).toBe('no-store');
    expect(padrao.json()).toEqual({
      token_acesso: expect.any(String),
      expira_em_segundos: 900,
      empresa_id: E2,
      perfil: 'administrador',
    });
  });

  it('JWT sup: true funciona em /v1/auth/eu sem tocar plataforma.sessao/usuario e aplica perfil leitura para consulta_equipe', async () => {
    const env = await montarAmbiente({ perfil: 'consulta_equipe' });
    apps.push(env.app);

    const tok = await env.app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: { [CABECALHO_CSRF_CONFIG]: '1' },
      cookies: { [COOKIE_CONFIG]: TOKEN },
      payload: { empresa_id: E1 },
    });
    expect(tok.statusCode).toBe(200);
    expect(tok.json()).toMatchObject({ empresa_id: E1, perfil: 'leitura', expira_em_segundos: 900 });
    const jwt = tok.json<{ token_acesso: string }>().token_acesso;

    const eu = await env.app.inject({ url: '/v1/auth/eu', headers: { authorization: `Bearer ${jwt}` } });
    expect(eu.statusCode).toBe(200);
    expect(eu.json()).toEqual({
      usuario: {
        id: SA,
        nome: 'Superadmin Master',
        perfil: 'leitura',
        email: 'master@macuxi.teste',
        foto_data_url: FOTO_VALIDA,
        deve_trocar_senha: false,
      },
      empresa: { id: E1, slug: 'am1001', razao_social: 'Águia Autopeças Ltda', fuso: 'America/Manaus' },
      filiais: [{ id: F1, nome: 'Matriz Manaus', cnpj: '11222333000181' }],
      modulos: [
        { id: 'core', menus: [] },
        { id: 'cadastros', menus: [] },
      ],
      avisos_a1: [],
      acesso_config: true,
    });
    expect(env.chamadasTocarSessao).toBe(0);
    expect(env.chamadasUsuarioPorId).toBe(0);

    // Perfil 'leitura' pode ler, mas é bloqueado em escrita (403)
    expect((await env.app.inject({ url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(200);
    expect((await env.app.inject({ method: 'POST', url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(403);
  });

  it('usa cache curto de 30 s, revoga imediatamente no logout e rejeita após revogação no banco (> 30 s)', async () => {
    const env = await montarAmbiente();
    apps.push(env.app);

    const tok = await env.app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: { [CABECALHO_CSRF_CONFIG]: '1' },
      cookies: { [COOKIE_CONFIG]: TOKEN },
      payload: { empresa_id: E1 },
    });
    const jwt = tok.json<{ token_acesso: string }>().token_acesso;
    const validacoesAposEmissao = env.chamadasValidacaoBanco;

    // 1ª chamada vai ao banco; 2ª dentro de 30 s usa cache
    expect((await env.app.inject({ url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(200);
    expect(env.chamadasValidacaoBanco).toBe(validacoesAposEmissao + 1);
    env.relogio.avancar(SESSAO_TOQUE_MS - 1_000);
    expect((await env.app.inject({ url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(200);
    expect(env.chamadasValidacaoBanco).toBe(validacoesAposEmissao + 1);

    // Logout da plataforma limpa cache imediatamente → próxima chamada é 401 sem precisar esperar 30 s
    const sair = await env.app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/sair`,
      headers: { [CABECALHO_CSRF_CONFIG]: '1' },
      cookies: { [COOKIE_CONFIG]: TOKEN },
    });
    expect(sair.statusCode).toBe(204);
    expect((await env.app.inject({ url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(401);
    expect((await env.app.inject({ url: '/v1/auth/eu', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(401);

    // Segundo cenário: revogação externa no banco → bloqueia assim que expira a janela de 30 s
    const env2 = await montarAmbiente();
    apps.push(env2.app);
    const tok2 = await env2.app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: { [CABECALHO_CSRF_CONFIG]: '1' },
      cookies: { [COOKIE_CONFIG]: TOKEN },
      payload: { empresa_id: E1 },
    });
    const jwt2 = tok2.json<{ token_acesso: string }>().token_acesso;
    expect((await env2.app.inject({ url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt2}` } })).statusCode).toBe(200);
    env2.revogarSessaoNoBanco();
    env2.relogio.avancar(SESSAO_TOQUE_MS + 1_000);
    expect((await env2.app.inject({ url: '/v1/cadastros/eco', headers: { authorization: `Bearer ${jwt2}` } })).statusCode).toBe(401);
  });

  it('ADR 0012 intacto: cookie macuxierp_config sozinho é recusado em /v1/auth/eu e em rotas de módulo', async () => {
    const env = await montarAmbiente();
    apps.push(env.app);

    expect((await env.app.inject({ url: '/v1/auth/eu', cookies: { [COOKIE_CONFIG]: TOKEN } })).statusCode).toBe(401);
    expect((await env.app.inject({ url: '/v1/cadastros/eco', cookies: { [COOKIE_CONFIG]: TOKEN } })).statusCode).toBe(401);
  });
});
