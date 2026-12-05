import { TEXTO_SEM_CARGA, seloDaEntidade, textoDaUltimaCarga } from './situacao';
import { paraCsv } from '@macuxierp/platform-sdk/listas';
import { describe, expect, it } from 'vitest';
import { ENTIDADES_HUB_F2, LoteEnvioResumo, MonitorResposta } from '../contracts';
import { manifest } from '../manifest';
import { criarClienteIntegracaoFdv, ErroIntegracaoFdv, MENSAGEM_ERRO_GENERICA } from './cliente';
import { colunasDeErros, linhasDeConflitos, linhasDeErros, linhasDoMonitor, resumoDoSinal } from './monitor';
import { OPCOES_FILTRO_ESTADO_LOTE, ROTULO_ENTIDADE, ROTULO_SITUACAO_CADASTRO } from './rotulos';
import { SITUACOES_CADASTRO } from '../domain/situacao-cadastro';
import { PAGINAS_INTEGRACAO_FDV, colunasDeLotes, paginaLotes, paginaLotesNoFuso } from './paginas';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (o: Partial<MonitorResposta> = {}): MonitorResposta => ({
  credencial: { id: U(1), conector_id: 'erp-1', ambiente: 'producao', chave_prefixo: 'abcd1234', criada_em: '2026-11-22T14:00:00.000Z' },
  configuracao: { entidades_habilitadas: ['produto', 'cliente'], limite_registros_lote: 500 },
  sinal: { ultimo_envio_em: '2026-11-22T14:05:00.000Z', ultimo_aceito_em: '2026-11-22T14:05:00.000Z', ultimo_http: 200, parado_por_versao: false, ultimo_codigo: null, politica_versao: { minima: '1.4.0' } },
  entidades: ENTIDADES_HUB_F2.map((entidade) => ({
    entidade, ultimo_envio_em: null, ultimo_sucesso_em: null, pendentes: 0, situacao: 'ok' as const, pausada_motivo: null, pausada_mensagem: null, habilitada: entidade === 'produto' || entidade === 'cliente', proxima_tentativa_em: null, erros_abertos: 0,
  })),
  erros: [],
  conflitos: [],
  ...o,
});
const pausado = base({
  entidades: base().entidades.map((e) =>
    e.entidade === 'produto'
      ? { ...e, situacao: 'pausada' as const, pausada_motivo: 'credencial' as const, pausada_mensagem: 'Credencial recusada pelo FDV.', pendentes: 1200, erros_abertos: 2, ultimo_envio_em: '2026-11-22T14:00:00.000Z', ultimo_sucesso_em: '2026-11-22T13:00:00.000Z' }
      : e,
  ),
});

describe('páginas do BKO do Integração FDV (RF-INF-04)', () => {
  it('toda página está no menu do manifesto e tem rota própria; o monitor é o item do menu e os lotes abrem a partir dele', () => {
    const menus = new Set<string>(manifest.web?.menus);
    for (const p of PAGINAS_INTEGRACAO_FDV) expect(menus.has(p.menu), p.id).toBe(true);
    expect(new Set(PAGINAS_INTEGRACAO_FDV.map((p) => p.rota)).size).toBe(PAGINAS_INTEGRACAO_FDV.length);
    expect(PAGINAS_INTEGRACAO_FDV.find((p) => p.id === 'monitor')).toMatchObject({ rota: '/integracao-fdv/integracao-fdv', ver: 'integracao-fdv.ver' });
    expect(PAGINAS_INTEGRACAO_FDV.find((p) => p.id === 'lotes')?.ocultaNoMenu).toBe(true);
  });
  it('T-0170: o item do menu e o título da página mostram "Integração" (sem menção a Macuxi FDV; rota, contratos e eventos seguem integracao-fdv)', () => {
    expect(manifest.web?.menus).toEqual(['Integração']);
    expect(PAGINAS_INTEGRACAO_FDV.find((p) => p.id === 'monitor')).toMatchObject({ menu: 'Integração', titulo: 'Integração' });
  });
  it('MC-0201: as colunas de lotes declaram o tipo (data, status) e a hora sai no fuso do tenant, sem "(UTC)" no título', () => {
    const lote = { estado: 'concluido', enviado_em: '2026-11-26T12:30:00.000Z', concluido_em: null } as unknown as LoteEnvioResumo;
    const cols = colunasDeLotes('America/Manaus');
    const por = (id: string) => cols.find((c) => c.id === id)!;
    expect(por('estado')).toMatchObject({ titulo: 'Situação', tipo: 'status' });
    expect(por('estado').selos?.(lote)).toEqual([{ texto: 'Concluído', tom: 'ok' }]);
    expect(por('enviado_em')).toMatchObject({ titulo: 'Enviado em', tipo: 'data' });
    expect(por('concluido_em')).toMatchObject({ titulo: 'Concluído em', tipo: 'data' });
    expect(cols.map((c) => c.titulo).join('|')).not.toContain('UTC');
    expect(por('enviado_em').valor(lote)).toBe('26/11/2026 08:30');
    expect(por('concluido_em').valor(lote)).toBe('');
    expect(por('registros').tipo).toBe('numero');
    expect(por('estado').selos?.({ ...lote, estado: 'concluido_com_erros' } as LoteEnvioResumo)).toEqual([{ texto: 'Com erro', tom: 'aviso' }]);
  });
  it('MC-0201: o descritor paginaLotes não pré-formata a data (o shell recebe o ISO e formata no fuso do tenant)', () => {
    const lote = { enviado_em: '2026-11-26T12:30:00.000Z', concluido_em: null } as unknown as LoteEnvioResumo;
    const col = (id: string) => paginaLotes.colunas.find((c) => c.id === id)!;
    expect(col('enviado_em').valor(lote)).toBe('2026-11-26T12:30:00.000Z');
    expect(paginaLotesNoFuso('America/Manaus').colunas.find((c) => c.id === 'enviado_em')!.valor(lote)).toBe('26/11/2026 08:30');
  });
  it('RD-2445: o filtro de Situação tem uma só opção "Com erro" (cobre concluido_com_erros e falhou) e o código técnico sai só no CSV, não nas colunas da tela', () => {
    const rotulos = OPCOES_FILTRO_ESTADO_LOTE.map((o) => o.rotulo);
    expect(new Set(rotulos).size).toBe(rotulos.length);
    expect(OPCOES_FILTRO_ESTADO_LOTE.filter((o) => o.rotulo === 'Com erro')).toEqual([{ valor: 'com_erro', rotulo: 'Com erro' }]);
    expect(paginaLotes.consulta.safeParse({ estado: 'com_erro' }).success).toBe(true);
    expect(paginaLotes.colunas.map((c) => c.id)).toEqual(['entidade', 'estado', 'modo', 'registros', 'aceitos', 'com_erro', 'tentativas', 'ultimo_erro_mensagem', 'enviado_em', 'concluido_em']);
    expect(colunasDeLotes().some((c) => c.id === 'estado_codigo')).toBe(false);
    const col = colunasDeLotes('America/Manaus').find((c) => c.id === 'estado_codigo')!;
    expect(col.titulo).toBe('Código da situação');
    expect(col.valor({ estado: 'falhou' } as LoteEnvioResumo)).toBe('falhou');
    expect(col.valor({ estado: 'concluido_com_erros' } as LoteEnvioResumo)).toBe('concluido_com_erros');
  });
  it('a lista de lotes usa o descritor do SDK: filtros na URL, paginação, CSV e API do módulo', () => {
    expect(paginaLotes.api).toBe('/v1/integracao-fdv/lotes');
    expect(paginaLotes.chaves).toEqual(['cursor', 'entidade', 'estado', 'limite']);
    expect(paginaLotes.csv).toEqual({ arquivo: 'lotes-integracao-fdv.csv' });
    expect(paginaLotes.consulta.safeParse({ estado: 'inventado' }).success).toBe(false);
  });
});

describe('monitor por entidade', () => {
  it('RF-INF-04: mostra as 11 entidades com nome em português, horário de Manaus e situação por cadastro', () => {
    const l = linhasDoMonitor(pausado, 'America/Manaus');
    expect(l).toHaveLength(11);
    const p = l.find((x) => x.entidade === 'produto')!;
    expect(p).toMatchObject({ rotulo: 'Produtos', situacao: 'Pausada', tom: 'aviso', pendentes: '1.200', erros: 2, motivoPausa: 'Credencial recusada pelo FDV.' });
    expect(p.ultimoEnvio).toBe('22/11/2026 10:00');
    expect(p.ultimoSucesso).toBe('22/11/2026 09:00');
    const c = l.find((x) => x.entidade === 'cliente')!;
    expect(c).toMatchObject({ situacao: 'Funcionando', tom: 'ok', ultimoEnvio: 'Ainda não enviou' });
    expect(l.find((x) => x.entidade === 'filial')).toMatchObject({ situacao: 'Desligada', tom: 'neutro' });
  });
});

describe('sinal, erros e conflitos', () => {
  it('RF-INF-04, RD-1070, RD-1074: o sinal mostra o último aceito em Manaus e só a frase de versão não aceita; parado por versão vira aviso', () => {
    expect(resumoDoSinal(base(), 'America/Manaus')).toMatchObject({ texto: 'Última resposta da integração em 22/11/2026 10:05', tom: 'ok', politica: null });
    expect(resumoDoSinal(base({ sinal: null }), 'America/Manaus')).toMatchObject({ texto: 'Ainda não recebeu resposta da integração', tom: 'neutro' });
    const parado = base({ sinal: { ...base().sinal!, parado_por_versao: true } });
    expect(resumoDoSinal(parado, 'America/Manaus')).toMatchObject({ tom: 'aviso', politica: 'Versão da integração não aceita. Atualize o sistema integrado.' });
    // RD-1070: sem ultimo_aceito_em e parado por versão, a mesma frase
    const paradoSemAceite = base({ sinal: { ...base().sinal!, ultimo_aceito_em: null, parado_por_versao: true } });
    expect(resumoDoSinal(paradoSemAceite, 'America/Manaus')).toMatchObject({ tom: 'aviso', politica: 'Versão da integração não aceita. Atualize o sistema integrado.' });
  });
  it('RN-INF-04: o erro por linha mostra código do cadastro, campo e a mensagem do catálogo, com CSV', () => {
    const m = base({ erros: [{ id: U(5), lote_envio_id: U(6), indice: 3, origem: 'hub', entidade: 'produto', registro_external_id: 'P1', codigo: 'campo_obrigatorio', campo: 'nome', reprocessavel: false, resolvido_em: null, mensagem: 'Campo obrigatório vazio no cadastro.' }] });
    const l = linhasDeErros(m);
    expect(l).toEqual([{ cadastro: 'Produtos', registro: 'P1', campo: 'nome', codigo: 'campo_obrigatorio', mensagem: 'Campo obrigatório vazio no cadastro.' }]);
    const csv = paraCsv(colunasDeErros, l);
    expect(csv.split('\r\n')[0]).toContain('Mensagem');
    expect(csv).toContain('Campo obrigatório vazio no cadastro.');
  });
  it('ADR 0010: o conflito de chave aberto aparece com o texto do catálogo e o horário de Manaus', () => {
    const m = base({ conflitos: [{ id: U(7), entidade: 'produto', erp_id: U(8), chave: 'P9', codigo: 'chave_duplicada', mensagem: 'Outro cadastro já usa este código.', detectado_em: '2026-11-22T14:00:00.000Z' }] });
    expect(linhasDeConflitos(m, 'America/Manaus')).toEqual([{ cadastro: 'Produtos', chave: 'P9', mensagem: 'Outro cadastro já usa este código.', detectadoEm: '22/11/2026 10:00' }]);
  });
});

describe('cliente da API (só leitura)', () => {
  const resposta = (status: number, corpo: unknown, tipo = 'application/json') => ({ status, ok: status < 400, headers: { get: () => tipo }, json: async () => corpo });
  it('chama /v1/integracao-fdv com o token, valida a resposta e não expõe método de escrita', async () => {
    const chamadas: { url: string; method: string; auth: string }[] = [];
    const cli = criarClienteIntegracaoFdv({
      baseUrl: 'https://erp.exemplo', token: () => 't0k',
      fetch: async (url, init) => {
        chamadas.push({ url, method: init.method, auth: init.headers.Authorization! });
        return resposta(200, base());
      },
    });
    expect((await cli.monitor()).entidades).toHaveLength(11);
    expect(chamadas.map((c) => `${c.method} ${c.url.replace('https://erp.exemplo', '')}`)).toEqual(['GET /v1/integracao-fdv/monitor']);
    expect(chamadas.every((c) => c.auth === 'Bearer t0k')).toBe(true);
    expect(cli.caminhoDoCsv({ entidade: 'produto' })).toBe('/v1/integracao-fdv/lotes/exportar?entidade=produto');
  });
  it('erro da API vira ErroIntegracaoFdv com a mensagem da API', async () => {
    const cli = criarClienteIntegracaoFdv({ baseUrl: '', token: () => 't', fetch: async () => resposta(400, { codigo: 'VALIDACAO', mensagem: 'Dados inválidos' }) });
    const e = await cli.monitor().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroIntegracaoFdv);
    expect(e).toMatchObject({ status: 400, codigo: 'VALIDACAO' });
    const html = criarClienteIntegracaoFdv({ baseUrl: '', token: () => 't', fetch: async () => resposta(502, '<html>', 'text/html') });
    expect(await html.monitor().catch((x: unknown) => x)).toMatchObject({ status: 502, codigo: 'ERRO', message: MENSAGEM_ERRO_GENERICA });
  });
  it('texto aprovado do erro genérico (RD-T1): !ok sem JSON válido e ok que não é JSON', async () => {
    expect(MENSAGEM_ERRO_GENERICA).toBe('Não foi possível concluir agora. Tente de novo em instantes.');
    const naoOk = criarClienteIntegracaoFdv({ baseUrl: '', token: () => 't', fetch: async () => resposta(500, { x: 1 }) });
    expect(await naoOk.monitor().catch((x: unknown) => x)).toMatchObject({ status: 500, codigo: 'ERRO', message: MENSAGEM_ERRO_GENERICA });
    const okHtml = criarClienteIntegracaoFdv({ baseUrl: '', token: () => 't', fetch: async () => resposta(200, '<html>', 'text/html') });
    expect(await okHtml.monitor().catch((x: unknown) => x)).toMatchObject({ status: 200, codigo: 'RESPOSTA_INVALIDA', message: MENSAGEM_ERRO_GENERICA });
  });
});

describe('rótulos dos cadastros (mesmos nomes da /config)', () => {
  it('RN-INF-ROTULO: preço é "Tabelas de preço" e unidade do produto é "Unidades (opcional)"', () => {
    expect(ROTULO_ENTIDADE.preco).toBe('Tabelas de preço');
    expect(ROTULO_ENTIDADE.produto_unidade).toBe('Unidades (opcional)');
  });
});

describe('rótulos da situação do cadastro no /config (T-0145a, RN-INF-14)', () => {
  it('RN-INF-14: sete situações em português, com o tom acompanhando o texto (erro só em Com erro, aviso em Envio parado)', () => {
    expect(ROTULO_SITUACAO_CADASTRO).toEqual({
      em_dia: { texto: 'Em dia', tom: 'ok' },
      com_erro: { texto: 'Com erro', tom: 'erro' },
      envio_parado: { texto: 'Envio parado', tom: 'aviso' },
      enviando: { texto: 'Enviando…', tom: 'neutro' },
      desligado: { texto: 'Desligado', tom: 'neutro' },
      aguardando_primeira_nota: { texto: 'Aguardando 1ª nota', tom: 'neutro' },
      ainda_nao_integrado: { texto: 'Ainda não integrado', tom: 'neutro' },
    });
    expect(Object.keys(ROTULO_SITUACAO_CADASTRO)).toEqual([...SITUACOES_CADASTRO]);
  });
});

describe('selo e texto de carga da entidade (RN-INF-14)', () => {
  const base = { ligada: true, comErro: 0, envioParadoMotivo: null, enviando: false };
  it('RN-INF-14: o selo traduz o tom do módulo para o do shell; Ainda não integrado é neutro', () => {
    expect(seloDaEntidade({ ...base, entidade: 'produto' })).toEqual({ texto: 'Em dia', tom: 'sucesso' });
    expect(seloDaEntidade({ ...base, entidade: 'produto', comErro: 1 })).toEqual({ texto: 'Com erro', tom: 'erro' });
    expect(seloDaEntidade({ ...base, entidade: 'produto', envioParadoMotivo: 'versao' })).toEqual({ texto: 'Envio parado', tom: 'aviso' });
    expect(seloDaEntidade({ ...base, entidade: 'rota' })).toEqual({ texto: 'Ainda não integrado', tom: 'neutro' });
    expect(seloDaEntidade({ ...base, entidade: 'titulo' })).toEqual({ texto: 'Aguardando 1ª nota', tom: 'neutro' });
  });
  it('RN-INF-14: a última carga sai no fuso da empresa, com ou sem lotes; "—" sem carga', () => {
    expect(textoDaUltimaCarga(null, 3, 'America/Manaus')).toBe(TEXTO_SEM_CARGA);
    expect(textoDaUltimaCarga('2026-11-24T19:00:00.000Z', 3, 'America/Manaus')).toBe('24/11/2026 15:00 · 3 lotes');
    expect(textoDaUltimaCarga('2026-11-24T19:00:00.000Z', null, 'America/Manaus')).toBe('24/11/2026 15:00');
  });
});
