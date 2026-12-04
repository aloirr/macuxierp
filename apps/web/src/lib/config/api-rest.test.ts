import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ESCOPOS_API_REST_VALIDOS, EVENTOS_WEBHOOK_ASSINAVEIS, PRESETS_ESCOPOS_REST } from '@macuxierp/platform-sdk/api-v1';
import {
  CAMINHO_OPENAPI_API_REST,
  EVENTOS_WEBHOOK_DESTAQUE,
  GRUPOS_EVENTOS_WEBHOOK,
  OPCOES_PRESET_MATRIZ,
  PLACEHOLDER_NOME_SOFTWARE,
  RECURSOS_MATRIZ_CADASTROS,
  RECURSOS_MATRIZ_OPERACIONAIS,
  URL_BASE_API_REST,
  alternarEscopoMatriz,
  aplicarPresetEscopos,
  contarIntegracoesTexto,
  exemploCabecalhosRest,
  filtrarCredenciaisApiRest,
  formatarInstanteApiRest,
  formatarUltimoEnvioWebhook,
  gerarSlugConector,
  mascararChaveApiRest,
  resumirEscoposApiRest,
  situacaoCredencialApiRest,
  situacaoWebhookApiRest,
  validarEdicaoCredencialApiRest,
  validarNovaCredencialApiRest,
  validarWebhookApiRest,
  validarWebhookModalEndpoints,
} from './api-rest';
import {
  copiarChaveApiRest,
  criarCredencialApiRest,
  criarWebhookApiRest,
  editarCredencialApiRest,
  editarWebhookApiRest,
  listarCredenciaisApiRest,
  listarDlqWebhookApiRest,
  listarWebhooksApiRest,
  reprocessarDlqWebhookApiRest,
  revogarCredencialApiRest,
  rotacionarCredencialApiRest,
  rotacionarSegredoWebhookApiRest,
  testarWebhookApiRest,
} from './api-rest-api';
import { ConfigIndisponivel, ErroPlataforma, mensagemDoErro } from './erros';

const EMPRESA = '11111111-1111-4111-8111-111111111111';
const CRED = '22222222-2222-4222-8222-222222222222';
const WH = '33333333-3333-4333-8333-333333333333';
const ENTREGA = '44444444-4444-4444-8444-444444444444';
const EVENTO = '55555555-5555-4555-8555-555555555555';
const CHAVE_EXEMPLO = `mk_live_${'a'.repeat(43)}`;
const SEGREDO_EXEMPLO = `whsec_${'b'.repeat(43)}`;
const ISO = '2026-12-04T09:52:00.000Z';

const credResumoBase = {
  id: CRED,
  tenant_id: EMPRESA,
  conector_id: 'macuxi-fdv-prod',
  nome: 'Macuxi FDV',
  chave_prefixo: 'AbCd1234',
  escopos: ['produtos:ler', 'pedidos:escrever'],
  ativo: true,
  pode_copiar: true,
  substituida_em: null,
  revogada_em: null,
  ultimo_uso_em: ISO,
  criada_em: ISO,
  atualizada_em: ISO,
};

const webhookBase = {
  id: WH,
  tenant_id: EMPRESA,
  credencial_id: CRED,
  url: 'https://api.macuxifdv.com.br/webhooks/erp',
  eventos: ['pedido.pedido.faturado@v1'],
  ativo: true,
  chave_mestra_versao: 1,
  rotacao_ativa: false,
  rotacao_ate: null,
  falhas_consecutivas: 0,
  pausado_em: null,
  ultimo_envio_em: ISO,
  ultimo_http: 200,
  ultima_latencia_ms: 142,
  criado_em: ISO,
  atualizado_em: ISO,
};

describe('T-0168 Fase 4: lógica pura da tela Plataforma › Integração (API REST v1)', () => {
  it('matriz canônica com 14 recursos (10 cadastros + 4 operacionais) e bloqueio fiscal em notas-fiscais (RN-INF-19)', () => {
    expect(RECURSOS_MATRIZ_CADASTROS).toHaveLength(10);
    expect(RECURSOS_MATRIZ_OPERACIONAIS).toHaveLength(4);
    expect(RECURSOS_MATRIZ_CADASTROS.length + RECURSOS_MATRIZ_OPERACIONAIS.length).toBe(14);

    for (const c of RECURSOS_MATRIZ_CADASTROS) {
      expect(c.podeLer && c.podeEscrever && c.podeLote && c.podeWebhook).toBe(true);
      expect(c.imutavelFiscal).toBe(false);
    }

    const nf = RECURSOS_MATRIZ_OPERACIONAIS.find((r) => r.recurso === 'notas-fiscais');
    expect(nf).toMatchObject({
      rota: '/v1/notas-fiscais',
      podeLer: true,
      podeEscrever: false,
      podeLote: false,
      podeWebhook: true,
      imutavelFiscal: true,
    });

    for (const op of RECURSOS_MATRIZ_OPERACIONAIS) {
      expect(op.podeLote).toBe(false);
    }
  });

  it('presets derivam rótulos oficiais de PRESETS_ESCOPOS_REST (UX-4) e nunca geram escopos proibidos', () => {
    expect(OPCOES_PRESET_MATRIZ.slice(0, 3)).toEqual([
      { id: 'macuxi_fdv', rotulo: PRESETS_ESCOPOS_REST.macuxi_fdv.rotulo },
      { id: 'erp_legado_simulador', rotulo: PRESETS_ESCOPOS_REST.erp_legado_simulador.rotulo },
      { id: 'bi_somente_leitura', rotulo: PRESETS_ESCOPOS_REST.bi_somente_leitura.rotulo },
    ]);

    const tudo = aplicarPresetEscopos('tudo');
    expect(tudo).toHaveLength(ESCOPOS_API_REST_VALIDOS.length);
    expect(tudo).not.toContain('notas-fiscais:escrever');
    expect(tudo).not.toContain('pedidos:lote');

    const fdv = aplicarPresetEscopos('macuxi_fdv');
    expect(fdv).toContain('produtos:ler');
    expect(fdv).toContain('pedidos:escrever');
    expect(fdv).not.toContain('produtos:escrever');

    const bi = aplicarPresetEscopos('bi_somente_leitura');
    expect(bi).toHaveLength(14);
    expect(bi.every((e) => e.endsWith(':ler'))).toBe(true);

    expect(aplicarPresetEscopos('limpar')).toEqual([]);

    expect(alternarEscopoMatriz(['produtos:ler'], 'notas-fiscais', 'escrever', true)).toEqual(['produtos:ler']);
    expect(alternarEscopoMatriz(['produtos:ler'], 'produtos', 'escrever', true)).toEqual(['produtos:ler', 'produtos:escrever']);
    expect(alternarEscopoMatriz(['produtos:ler', 'produtos:escrever'], 'produtos', 'escrever', false)).toEqual(['produtos:ler']);
  });

  it('valida Nome do software obrigatório, Código e escopos na criação e edição (sem campo Sentido)', () => {
    expect(PLACEHOLDER_NOME_SOFTWARE).toContain('Macuxi FDV');
    expect(PLACEHOLDER_NOME_SOFTWARE).toContain('WinThor');
    expect(PLACEHOLDER_NOME_SOFTWARE).toContain('Simulador');

    const vazio = validarNovaCredencialApiRest({ nome: '   ', conector_id: '', escopos: [] });
    expect(vazio.ok).toBe(false);
    if (!vazio.ok) {
      expect(vazio.campos.nome).toBe('Informe o nome do software.');
      expect(vazio.campos.conector_id).toBe('Informe o código identificador.');
      expect(vazio.campos.escopos).toBe('Selecione pelo menos uma permissão na matriz.');
    }

    const ok = validarNovaCredencialApiRest({
      nome: '  WinThor Matriz  ',
      conector_id: ' winthor-matriz ',
      escopos: ['produtos:ler', 'produtos:lote'],
    });
    expect(ok).toEqual({
      ok: true,
      dados: { nome: 'WinThor Matriz', conector_id: 'winthor-matriz', escopos: ['produtos:ler', 'produtos:lote'] },
    });

    const editVazio = validarEdicaoCredencialApiRest({ nome: ' ', escopos: [] });
    expect(editVazio.ok).toBe(false);
    if (!editVazio.ok) {
      expect(editVazio.campos.nome).toBeTruthy();
      expect(editVazio.campos.escopos).toBeTruthy();
    }
  });

  it('gera slug automático, mascara chave, resume escopos e calcula situação com selo só na exceção', () => {
    expect(gerarSlugConector('Macuxi FDV · Produção')).toBe('macuxi-fdv-producao');
    expect(mascararChaveApiRest('AbCd1234')).toBe('mk_live_AbCd1234••••••••');
    expect(resumirEscoposApiRest(['produtos:ler', 'produtos:escrever', 'pedidos:webhook'])).toBe('2 recursos · Ler, Escrever, Webhook');
    expect(resumirEscoposApiRest([])).toBe('Nenhum escopo selecionado');

    expect(situacaoCredencialApiRest({ ativo: true, revogada_em: null, substituida_em: null })).toMatchObject({
      codigo: 'ativa',
      mostrarSelo: false,
      classeSelo: null,
    });
    expect(situacaoCredencialApiRest({ ativo: true, revogada_em: null, substituida_em: ISO })).toMatchObject({
      codigo: 'em_rotacao',
      rotulo: 'Em rotação',
      mostrarSelo: true,
      classeSelo: 'selo-aviso',
    });
    expect(situacaoCredencialApiRest({ ativo: false, revogada_em: ISO, substituida_em: null })).toMatchObject({
      codigo: 'revogada',
      rotulo: 'Revogada',
      mostrarSelo: true,
      classeSelo: 'selo-inativo',
    });
  });

  it('filtra integrações por termo/situação e formata contador, webhooks e cabeçalhos', () => {
    const lista = [
      { ...credResumoBase, nome: 'Macuxi FDV', conector_id: 'macuxi-fdv', ativo: true, revogada_em: null, substituida_em: null },
      { ...credResumoBase, nome: 'WinThor', conector_id: 'winthor-erp', ativo: true, revogada_em: null, substituida_em: null },
      { ...credResumoBase, nome: 'Portal BI', conector_id: 'bi-comercial', ativo: false, revogada_em: ISO, substituida_em: null },
    ];
    expect(filtrarCredenciaisApiRest(lista, 'winthor', 'todos')).toHaveLength(1);
    expect(filtrarCredenciaisApiRest(lista, '', 'ativa')).toHaveLength(2);
    expect(filtrarCredenciaisApiRest(lista, '', 'inativa')).toHaveLength(1);
    expect(contarIntegracoesTexto(lista)).toBe('3 integrações · 2 ativas');

    expect(URL_BASE_API_REST).toBe('https://erp.macuxifdv.com.br/v1');
    expect(CAMINHO_OPENAPI_API_REST).toBe('/v1/openapi.json');
    expect(exemploCabecalhosRest('macuxi-fdv-prod')).toContain('X-Macuxi-Conector-Id: macuxi-fdv-prod');
    expect(formatarInstanteApiRest(ISO, 'America/Manaus')).toBe('04/12/2026 05:52');
    expect(formatarInstanteApiRest(null, 'America/Manaus')).toBe('Nunca');
    expect(formatarUltimoEnvioWebhook(webhookBase as never, 'America/Manaus')).toBe('HMAC-SHA256 · 04/12 05:52 (200, 142 ms)');
    expect(situacaoWebhookApiRest({ ativo: true, pausado_em: ISO })).toEqual({ rotulo: 'Pausado por falhas', classeSelo: 'selo-aviso' });
    expect(GRUPOS_EVENTOS_WEBHOOK.flatMap((g) => g.eventos)).toHaveLength(EVENTOS_WEBHOOK_ASSINAVEIS.length);
    expect(EVENTOS_WEBHOOK_DESTAQUE).toHaveLength(6);

    const whInvalido = validarWebhookApiRest({ url: 'ftp://invalido', eventos: [] });
    expect(whInvalido.ok).toBe(false);
    if (!whInvalido.ok) {
      expect(whInvalido.campos.url).toBeTruthy();
      expect(whInvalido.campos.eventos).toBeTruthy();
    }

    const whSemExistenteVazio = validarWebhookModalEndpoints({
      url: '   ',
      eventos: [...EVENTOS_WEBHOOK_DESTAQUE],
      possuiWebhook: false,
    });
    expect(whSemExistenteVazio).toEqual({ ok: true, dados: null });

    const whExistenteApagado = validarWebhookModalEndpoints({
      url: '   ',
      eventos: [...EVENTOS_WEBHOOK_DESTAQUE],
      possuiWebhook: true,
    });
    expect(whExistenteApagado.ok).toBe(false);
    if (!whExistenteApagado.ok) {
      expect(whExistenteApagado.campos.url).toContain('Gerenciar webhooks e fila de falhas');
    }

    const whModalOk = validarWebhookModalEndpoints({
      url: ' https://api.cliente.com.br/webhooks/erp ',
      eventos: ['pedido.pedido.faturado@v1', 'pedido.pedido.faturado@v1'],
      possuiWebhook: true,
    });
    expect(whModalOk).toEqual({
      ok: true,
      dados: { url: 'https://api.cliente.com.br/webhooks/erp', eventos: ['pedido.pedido.faturado@v1'] },
    });
  });

  it('mapeia erros da API REST em mensagemDoErro (400, 404, 409, 412, 422, 503)', () => {
    expect(
      mensagemDoErro(new ErroPlataforma(409, 'CONFLITO', { conector_id: 'Já existe credencial ativa para este conector.' }, 'Conflito'), 'api_rest'),
    ).toMatchObject({
      texto: '',
      campos: { conector_id: 'Já existe credencial ativa para este conector.' },
      chaveNova: true,
    });
    expect(mensagemDoErro(new ErroPlataforma(404, 'NAO_ENCONTRADO'), 'api_rest').texto).toContain('não encontrado');
    expect(mensagemDoErro(new ErroPlataforma(422, 'REGRA_PLATAFORMA', {}, 'Ative o webhook antes de enviar um teste.'), 'api_rest').texto).toBe(
      'Ative o webhook antes de enviar um teste.',
    );
    expect(mensagemDoErro(new ErroPlataforma(412, 'PRECONDICAO_FALHOU', {}, 'O prazo de confirmação expirou.'), 'api_rest').texto).toBe(
      'O prazo de confirmação expirou.',
    );
    expect(mensagemDoErro(new ErroPlataforma(503, 'INDISPONIVEL'), 'api_rest').texto).toContain('indisponível');
    expect(mensagemDoErro(new ConfigIndisponivel('rede'), 'api_rest').texto).toBeTruthy();
  });
});

describe('T-0168 Fase 4: cliente HTTP api-rest-api.ts (/v1/plataforma/empresas/:id/integracoes/*)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('MACUXIERP_API_URL', 'https://api.exemplo.invalid');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fetchMock.mockReset();
  });

  const respostaJson = (corpo: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...headers } });

  it('chama os endpoints reais de credenciais (GET, POST, PATCH, rotacionar, revogar, copiar + 429)', async () => {
    fetchMock.mockResolvedValueOnce(respostaJson({ itens: [{ ...credResumoBase, webhooks: [webhookBase] }] }));
    const listada = await listarCredenciaisApiRest('tok', EMPRESA);
    expect(listada.itens).toHaveLength(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`https://api.exemplo.invalid/v1/plataforma/empresas/${EMPRESA}/integracoes/credenciais`);

    fetchMock.mockResolvedValueOnce(respostaJson({ ...credResumoBase, chave: CHAVE_EXEMPLO }, 201));
    const criada = await criarCredencialApiRest('tok', EMPRESA, { nome: 'Macuxi FDV', conector_id: 'macuxi-fdv-prod', escopos: ['produtos:ler'] });
    expect(criada.chave).toBe(CHAVE_EXEMPLO);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'POST' });

    fetchMock.mockResolvedValueOnce(respostaJson(credResumoBase));
    await editarCredencialApiRest('tok', EMPRESA, CRED, { nome: 'Novo nome' });
    expect(String(fetchMock.mock.calls[2]?.[0])).toBe(`https://api.exemplo.invalid/v1/plataforma/empresas/${EMPRESA}/integracoes/credenciais/${CRED}`);
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({ method: 'PATCH' });

    fetchMock.mockResolvedValueOnce(respostaJson({ ...credResumoBase, chave: CHAVE_EXEMPLO }));
    await rotacionarCredencialApiRest('tok', EMPRESA, CRED);
    expect(String(fetchMock.mock.calls[3]?.[0])).toBe(`https://api.exemplo.invalid/v1/plataforma/empresas/${EMPRESA}/integracoes/credenciais/${CRED}/rotacionar`);

    fetchMock.mockResolvedValueOnce(respostaJson({ ...credResumoBase, ativo: false, revogada_em: ISO }));
    await revogarCredencialApiRest('tok', EMPRESA, CRED);
    expect(String(fetchMock.mock.calls[4]?.[0])).toBe(`https://api.exemplo.invalid/v1/plataforma/empresas/${EMPRESA}/integracoes/credenciais/${CRED}/revogar`);

    fetchMock.mockResolvedValueOnce(respostaJson({ chave: CHAVE_EXEMPLO }));
    const copiada = await copiarChaveApiRest('tok', EMPRESA, CRED, 'Senha@123');
    expect(copiada.chave).toBe(CHAVE_EXEMPLO);

    fetchMock.mockResolvedValueOnce(respostaJson({ codigo: 'MUITAS_TENTATIVAS' }, 429, { 'retry-after': '45' }));
    await expect(copiarChaveApiRest('tok', EMPRESA, CRED, 'Senha@123')).rejects.toMatchObject({ status: 429, mensagem: '45' });
  });

  it('chama os endpoints reais de webhooks e DLQ (listar, criar, editar, rotacionar-segredo, testar, dlq, reprocessar)', async () => {
    fetchMock.mockResolvedValueOnce(respostaJson({ itens: [webhookBase] }));
    const whs = await listarWebhooksApiRest('tok', EMPRESA, CRED);
    expect(whs.itens).toHaveLength(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(`/integracoes/webhooks?credencial_id=${CRED}`);

    fetchMock.mockResolvedValueOnce(respostaJson({ ...webhookBase, segredo: SEGREDO_EXEMPLO }, 201));
    const criado = await criarWebhookApiRest('tok', EMPRESA, { credencial_id: CRED, url: webhookBase.url, eventos: ['pedido.pedido.faturado@v1'] });
    expect(criado.segredo).toBe(SEGREDO_EXEMPLO);

    fetchMock.mockResolvedValueOnce(respostaJson({ ...webhookBase, ativo: false }));
    await editarWebhookApiRest('tok', EMPRESA, WH, { url: webhookBase.url, eventos: ['pedido.pedido.faturado@v1'], ativo: false });
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({ method: 'PUT' });

    fetchMock.mockResolvedValueOnce(respostaJson({ ...webhookBase, rotacao_ativa: true, segredo: SEGREDO_EXEMPLO }));
    await rotacionarSegredoWebhookApiRest('tok', EMPRESA, WH);
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain(`/integracoes/webhooks/${WH}/rotacionar-segredo`);

    fetchMock.mockResolvedValueOnce(
      respostaJson({ enfileirado: true, entrega_id: ENTREGA, webhook_id: WH, evento_id: EVENTO, evento: 'plataforma.webhook.teste@v1', enviado_em: ISO }, 202),
    );
    const teste = await testarWebhookApiRest('tok', EMPRESA, WH);
    expect(teste.enfileirado).toBe(true);

    const entregaDlq = {
      id: ENTREGA,
      tenant_id: EMPRESA,
      webhook_id: WH,
      evento_id: EVENTO,
      evento_nome: 'pedido.pedido.faturado@v1',
      estado: 'dlq',
      tentativas: 10,
      proxima_tentativa_em: ISO,
      ultimo_http: 500,
      ultimo_erro_codigo: 'HTTP_500',
      entregue_em: null,
      criado_em: ISO,
      atualizado_em: ISO,
    };
    fetchMock.mockResolvedValueOnce(respostaJson({ itens: [entregaDlq] }));
    const dlq = await listarDlqWebhookApiRest('tok', EMPRESA, { webhookId: WH, limite: 20 });
    expect(dlq.itens).toHaveLength(1);
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain(`/integracoes/webhooks/dlq?webhook_id=${WH}&limite=20`);

    fetchMock.mockResolvedValueOnce(respostaJson({ ...entregaDlq, estado: 'pendente' }));
    const reenviada = await reprocessarDlqWebhookApiRest('tok', EMPRESA, ENTREGA);
    expect(reenviada.estado).toBe('pendente');
    expect(String(fetchMock.mock.calls[6]?.[0])).toContain(`/integracoes/webhooks/dlq/${ENTREGA}/reprocessar`);
  });
});
