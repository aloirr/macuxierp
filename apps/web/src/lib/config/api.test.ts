import { RESPOSTA_CONTA_BLOQUEADA } from '@macuxierp/core/web';
import { CODIGO_TROCAR_SENHA } from '@macuxierp/platform-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigContaBloqueada, ConfigIndisponivel, ConfigMuitasTentativas, ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma, mensagemDoErro } from './erros';
import { alterarSituacao, criarPrimeiroAdmin, definirEmpresaAtivaPlataforma, lerCadastrosFdv, lerErrosLoteFdv, listarEmpresas, redefinirSenhaPrimeiroAdmin, renomearIntegracaoFdv, revogarIntegracaoFdv } from './api';
import { FALHA } from '../textos';

const ID = '11111111-1111-4111-8111-111111111111';
const chamadas: { url: string; init: RequestInit & { headers: Record<string, string> } }[] = [];
let resposta: () => Response;

beforeEach(() => {
  chamadas.length = 0;
  process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid/';
  vi.stubGlobal('fetch', async (url: string, init: never) => {
    chamadas.push({ url, init });
    return resposta();
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (corpo: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...extra } });

describe('cliente da plataforma', () => {
  it('leitura manda o cookie da plataforma e nunca um Bearer do BKO', async () => {
    resposta = () => json({ itens: [], proximo_cursor: null });
    await listarEmpresas('tok', { busca: 'acme' });
    const h = chamadas[0]!.init.headers;
    expect(chamadas[0]?.url).toContain('/v1/plataforma/empresas?busca=acme');
    expect(h.cookie).toBe('macuxierp_config=tok');
    expect(h.authorization).toBeUndefined();
    expect(h['x-macuxierp-config']).toBeUndefined();
  });
  it('escrita leva o cabeçalho anti-CSRF e a Idempotency-Key', async () => {
    resposta = () => json({ email_enviado: true }, 201);
    await expect(criarPrimeiroAdmin('tok', ID, { email: 'a@b.co', nome: 'Administrador' }, 'chave-1')).resolves.toEqual({ email_enviado: true });
    resposta = () => json({ email_enviado: true });
    await expect(redefinirSenhaPrimeiroAdmin('tok', ID, 'chave-2')).resolves.toEqual({ email_enviado: true });
    expect(chamadas.map((c) => [c.init.method, c.init.headers['idempotency-key'], c.init.headers['x-macuxierp-config']])).toEqual([
      ['POST', 'chave-1', '1'],
      ['POST', 'chave-2', '1'],
    ]);
    expect(chamadas[1]?.url).toMatch(/\/primeiro-admin\/senha$/);
  });
  it('recusa as respostas antigas de primeiro administrador sem confirmação de e-mail', async () => {
    resposta = () => json({ usuario_id: ID, senha_provisoria: 'dado-ficticio' });
    await expect(criarPrimeiroAdmin('tok', ID, { email: 'a@b.co', nome: 'Administrador' }, 'chave-1')).rejects.toBeInstanceOf(Error);
    await expect(redefinirSenhaPrimeiroAdmin('tok', ID, 'chave-2')).rejects.toBeInstanceOf(Error);
  });
  it('T-0145a: cadastros e erros do lote são GET com o cookie da plataforma, validados pelo contrato; o lote só entra como UUID', async () => {
    const LOTE = '22222222-2222-4222-8222-222222222222';
    resposta = () => json({ lido_em: '2026-11-30T18:00:00.000Z', cadastros: [{ entidade: 'produto', ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0, enviando: false }] });
    expect((await lerCadastrosFdv('tok', ID)).cadastros[0]?.entidade).toBe('produto');
    expect(chamadas[0]?.url).toMatch(new RegExp(`/v1/plataforma/empresas/${ID}/integracao-fdv/cadastros$`));
    expect(chamadas[0]?.init.headers.cookie).toBe('macuxierp_config=tok');
    resposta = () => json({ lido_em: '2026-11-30T18:00:00.000Z', cadastros: [{ entidade: 'produto', ultima_carga_em: null, lotes: 0, registros: 1, aceitos: 2, com_erro: 0, enviando: false }] });
    await expect(lerCadastrosFdv('tok', ID)).rejects.toBeInstanceOf(Error); // aceitos não passam dos registros
    resposta = () => json({ lote_id: LOTE, entidade: 'cliente', em: '2026-11-30T18:00:00.000Z', registros: 3, com_erro: 1, total_erros: 1, erros: [{ registro: '***1234', codigo: 'cnpj_invalido', campo: 'documento' }] });
    expect((await lerErrosLoteFdv('tok', ID, LOTE)).erros).toHaveLength(1);
    expect(chamadas.at(-1)?.url).toMatch(new RegExp(`/integracao-fdv/lotes/${LOTE}/erros$`));
    const antes = chamadas.length;
    await expect(lerErrosLoteFdv('tok', ID, '../x')).rejects.toBeInstanceOf(ErroPlataforma);
    await expect(lerErrosLoteFdv('tok', '../x', LOTE)).rejects.toBeInstanceOf(ErroPlataforma);
    expect(chamadas).toHaveLength(antes);
  });
  it('id fora do formato nunca chega ao caminho', async () => {
    await expect(alterarSituacao('tok', '../x', { situacao: 'suspenso', motivo: 'abc' }, 'k')).rejects.toBeInstanceOf(ErroPlataforma);
    expect(chamadas).toHaveLength(0);
  });
  it('401, 403, 429, 5xx e rede viram erros tipados, sem corpo cru', async () => {
    const quando = async (r: () => Response) => {
      resposta = r;
      return listarEmpresas('tok').catch((e: unknown) => e);
    };
    expect(await quando(() => json({}, 401))).toBeInstanceOf(ConfigNaoAutenticado);
    expect(await quando(() => json({ codigo: 'SEM_PERMISSAO' }, 403))).toBeInstanceOf(ConfigSemPermissao);
    expect(await quando(() => json({ codigo: 'CONTA_BLOQUEADA', detalhes: { recuperar: true } }, 423))).toBeInstanceOf(ConfigContaBloqueada);
    expect(await quando(() => json({}, 423))).toBeInstanceOf(ConfigContaBloqueada);
    expect(await quando(() => json({ codigo: 'MUITAS_TENTATIVAS' }, 429))).toBeInstanceOf(ConfigMuitasTentativas);
    expect(await quando(() => json({}, 429))).toBeInstanceOf(ConfigMuitasTentativas);
    expect(await quando(() => json({ mensagem: 'segredo@x.co' }, 500))).toBeInstanceOf(ConfigIndisponivel);
    expect(await quando(() => json({ codigo: 'CHAVE_INTEGRACAO_AUSENTE', mensagem: 'Chave ausente.' }, 503))).toMatchObject({ name: 'ErroPlataforma', status: 503, codigo: 'CHAVE_INTEGRACAO_AUSENTE' });
    expect(await quando(() => json({}, 503))).toBeInstanceOf(ConfigIndisponivel);
    expect(await quando(() => json({ qualquer: 1 }, 200))).toBeInstanceOf(ConfigIndisponivel);
    const e = (await quando(() => json({ codigo: CODIGO_TROCAR_SENHA }, 403))) as ErroPlataforma;
    expect(e).toMatchObject({ status: 403, codigo: CODIGO_TROCAR_SENHA });
    vi.stubGlobal('fetch', async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await listarEmpresas('tok').catch((x: unknown) => x)).toBeInstanceOf(ConfigIndisponivel);
  });
});

describe('mensagens', () => {
  it('textos da spec por contexto', () => {
    expect(mensagemDoErro(new ErroPlataforma(409, 'CONFLITO'), 'criar_empresa').campos.codigo).toBe('Já existe uma empresa com esse código. Escolha outro.');
    expect(mensagemDoErro(new ErroPlataforma(409, 'CONFLITO'), 'usuario_senha')).toMatchObject({ texto: 'Este pedido já foi atendido: a senha temporária saiu por e-mail. Para mandar outra, use Enviar senha temporária.', chaveNova: true });
    expect(mensagemDoErro(new ErroPlataforma(409, 'CONFLITO'), 'usuario').texto).toBe('O pedido já foi feito ou o usuário mudou. Atualize a lista e tente de novo.');
    expect(mensagemDoErro(new ConfigNaoAutenticado(), 'situacao').expirou).toBe(true);
    expect(mensagemDoErro(new ConfigMuitasTentativas(), 'entrar').texto).toBe('Muitas tentativas. Aguarde 15 minutos e tente de novo.');
    expect(mensagemDoErro(new ConfigContaBloqueada(), 'entrar').texto).toContain(RESPOSTA_CONTA_BLOQUEADA.titulo);
    expect(mensagemDoErro(new ConfigContaBloqueada(), 'entrar').texto).not.toContain('Muitas tentativas');
    expect(mensagemDoErro(new ConfigIndisponivel('x'), 'situacao')).toMatchObject({ texto: FALHA, chaveNova: false });
    expect(mensagemDoErro(new ErroPlataforma(404, 'NAO_ENCONTRADO'), 'email').texto).toBe('A empresa ainda não tem 1º administrador.');
    expect(mensagemDoErro(new ErroPlataforma(404, 'NAO_ENCONTRADO'), 'carregar').texto).toBe('Empresa não encontrada. Volte à lista.');
  });
});

describe('rotas da fase 1 do FDV (T-0166)', () => {
  it('PUT do nome: credencial_id e nome no corpo', async () => {
    resposta = () => json({ id: ID, nome: 'Conta matriz' });
    expect(await renomearIntegracaoFdv('tok', ID, { credencial_id: ID, nome: 'Conta matriz' })).toEqual({ id: ID, nome: 'Conta matriz' });
    expect(chamadas[0]?.url).toMatch(/\/integracao-fdv\/credencial\/nome$/);
    expect(chamadas[0]?.init.method).toBe('PUT');
    expect(JSON.parse(String(chamadas[0]?.init.body))).toEqual({ credencial_id: ID, nome: 'Conta matriz' });
  });
  it('POST do revogar: sem licença, só a credencial; 409 sem credencial ativa vira erro da plataforma', async () => {
    resposta = () => json({ id: ID, revogada_em: '2026-12-01T10:58:00.000Z' });
    await revogarIntegracaoFdv('tok', ID, { credencial_id: ID });
    expect(chamadas[0]?.url).toMatch(/\/integracao-fdv\/credencial\/revogar$/);
    expect(chamadas[0]?.init.method).toBe('POST');
    resposta = () => json({ codigo: 'CONFLITO' }, 409);
    await expect(revogarIntegracaoFdv('tok', ID, { credencial_id: ID })).rejects.toBeInstanceOf(ErroPlataforma);
  });
  it('v0.3.46: PUT /auth/empresa-ativa envia empresa_id e valida ContextoEmpresasPlataforma', async () => {
    const emp = { id: ID, slug: 'am2808', nome: 'Águia Ltda', codigo: 'AM2808', situacao: 'ativo' as const };
    resposta = () => json({ empresa_ativa: emp, empresas: [emp] });
    expect(await definirEmpresaAtivaPlataforma('tok', ID)).toEqual({ empresa_ativa: emp, empresas: [emp] });
    expect(chamadas[0]?.url).toMatch(/\/v1\/plataforma\/auth\/empresa-ativa$/);
    expect(chamadas[0]?.init.method).toBe('PUT');
    expect(chamadas[0]?.init.headers['x-macuxierp-config']).toBe('1');
    await expect(definirEmpresaAtivaPlataforma('tok', '../x')).rejects.toBeInstanceOf(ErroPlataforma);
  });
});

describe('Plataforma › Banco de Dados: timeouts explícitos e sanitização de mensagens em recusar()', () => {
  it('define timeouts compatíveis com o controlador dbctl (preparar 180 s, ativar/reverter 150 s, testar 35 s)', async () => {
    const mod = await import('./api');
    expect(mod.TIMEOUTS_BANCO_DADOS_MS).toEqual({
      status: 15_000,
      testar: 35_000,
      inspecionar: 35_000,
      preparar: 180_000,
      copiar: 30_000,
      operacao: 15_000,
      ativar: 150_000,
      reverter: 150_000,
    });
  });

  it('recusar() sanitiza quebras de linha e trunca em 200 chars em vez de descartar mensagens reais do controlador', async () => {
    const { recusar } = await import('./api');
    const msgMultilinha = 'Falha ao preparar banco:\npsql: erro de conexão\tna linha 2.\n' + 'x'.repeat(250);
    const err = await recusar(json({ codigo: 'DBCTL_FALHA', mensagem: msgMultilinha }, 503)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErroPlataforma);
    const ep = err as ErroPlataforma;
    expect(ep.status).toBe(503);
    expect(ep.codigo).toBe('DBCTL_FALHA');
    expect(ep.mensagem).not.toMatch(/[\r\n]/);
    expect(ep.mensagem.startsWith('Falha ao preparar banco: psql: erro de conexão na linha 2.')).toBe(true);
    expect(ep.mensagem.length).toBe(200);
  });

  it('inspecionarBanco chama POST /v1/plataforma/banco/inspecionar com cookie e valida InspecionarBancoResposta', async () => {
    const { inspecionarBanco } = await import('./api');
    resposta = () =>
      json({
        ok: true,
        host: '10.42.0.45',
        porta: 5432,
        banco_selecionado: 'macuxierp_hml',
        versao_pg: '16.6',
        tls: true,
        tls_verificado: true,
        latencia_ms: 9,
        bancos_destino: [
          {
            nome: 'macuxierp_hml',
            tamanho_bytes: 1048576,
            tabelas_qtd: 12,
            ultima_migracao: '0140_ia.sql',
            rls_violacoes: 0,
            situacao: 'pronto',
          },
        ],
        bancos_origem: ['macuxierp', 'macuxierp_hml'],
        maiores_tabelas: [{ schema: 'fiscal', tabela: 'nfe_xml', tamanho_bytes: 512000, linhas_estimadas: 320 }],
        atualizado_em_utc: '2026-12-07T10:00:00.000Z',
      });
    const res = await inspecionarBanco('tok', {
      destino: {
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp',
        volume_gib: 40,
        admin_usuario: 'pg_admin',
        admin_senha: 'segredo-teste-invalido',
      },
      banco_alvo: 'macuxierp_hml',
    });
    expect(res.banco_selecionado).toBe('macuxierp_hml');
    expect(res.bancos_destino).toHaveLength(1);
    expect(chamadas[0]?.url).toMatch(/\/v1\/plataforma\/banco\/inspecionar$/);
    expect(chamadas[0]?.init.method).toBe('POST');
    expect(chamadas[0]?.init.headers['x-macuxierp-config']).toBe('1');
    expect(chamadas[0]?.init.headers.cookie).toBe('macuxierp_config=tok');
  });
});

describe('ERP-04: contrato TOTP em api.ts (chave_base32 da API e confirmação de segundo fator)', () => {
  it('iniciarCadastroTotp lê chave_base32 do contrato real da API e aceita segredo_base32 como fallback normalizado', async () => {
    const { iniciarCadastroTotp } = await import('./api');
    const uri = 'otpauth://totp/Macuxi%20ERP?secret=JBSWY3DPEHPK3PXP&issuer=Macuxi%20ERP';

    resposta = () => json({ chave_base32: 'JBSWY3DPEHPK3PXP', otpauth_uri: uri });
    await expect(iniciarCadastroTotp('tok')).resolves.toEqual({
      chave_base32: 'JBSWY3DPEHPK3PXP',
      otpauth_uri: uri,
    });
    expect(chamadas[0]?.url).toMatch(/\/v1\/plataforma\/auth\/totp\/cadastro$/);

    resposta = () => json({ segredo_base32: 'NB2HI4DTHIXS633U', otpauth_uri: uri });
    await expect(iniciarCadastroTotp('tok')).resolves.toEqual({
      chave_base32: 'NB2HI4DTHIXS633U',
      otpauth_uri: uri,
    });

    resposta = () => json({ otpauth_uri: uri });
    await expect(iniciarCadastroTotp('tok')).rejects.toBeInstanceOf(ConfigIndisponivel);
  });

  it('confirmarSegundoFator sempre envia { codigo } compatível com SegundoFatorEntrada.strict()', async () => {
    const { confirmarSegundoFator } = await import('./api');
    resposta = () => json({ ok: true });
    await confirmarSegundoFator('tok', { codigo: '123456' });
    await confirmarSegundoFator('tok', { recuperacao: 'ABCD1234EFGH5678IJ' });
    expect(JSON.parse(String(chamadas[0]?.init.body))).toEqual({ codigo: '123456' });
    expect(JSON.parse(String(chamadas[1]?.init.body))).toEqual({ codigo: 'ABCD1234EFGH5678IJ' });
  });
});
