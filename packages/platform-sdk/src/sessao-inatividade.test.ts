import { describe, expect, it } from 'vitest';
import { corpoErroApi } from './erros';
import { VALIDADE_SESSAO_CONFIG_MS } from './portal-config';
import {
  avaliarSessao,
  CABECALHO_SEGUNDO_PLANO,
  CAMINHOS_SESSAO,
  CODIGO_SESSAO_EXPIRADA,
  contaComoUso,
  erroSessaoExpirada,
  fimDaSessao,
  MENSAGEM_SESSAO_INATIVIDADE,
  MENSAGEM_SESSAO_LIMITE,
  ROTULO_CONTINUAR_SESSAO,
  SESSAO_AVISO_ANTES_MS,
  SESSAO_MAXIMA_BKO_MS,
  SESSAO_MAXIMA_CONFIG_MS,
  SESSAO_MAXIMA_MS,
  SESSAO_OCIOSA_MAX_MS,
  SessaoExpiradaResposta,
  SituacaoSessaoResposta,
  TITULO_AVISO_SESSAO,
} from './sessao-inatividade';

const MIN = 60_000;
const H = 60 * MIN;
const LOGIN = new Date('2026-11-30T12:00:00.000Z');
const em = (ms: number) => new Date(LOGIN.getTime() + ms);
/** Sessão aberta no LOGIN, com o último uso `usoMs` depois dele, avaliada `agoraMs` depois do login. */
const avaliar = (usoMs: number, agoraMs: number, maximo = SESSAO_MAXIMA_BKO_MS) =>
  avaliarSessao({ iniciada_em: LOGIN, ultimo_uso_em: em(usoMs) }, em(agoraMs), maximo);

describe('RN-CORE-41: tempos e textos da sessão por inatividade (decisão do Alexandre, 30/11/2026)', () => {
  it('1 h sem uso, 12 h no BKO, 8 h no /config, aviso 2 min antes', () => {
    expect(SESSAO_OCIOSA_MAX_MS).toBe(60 * MIN);
    expect(SESSAO_MAXIMA_BKO_MS).toBe(12 * H);
    expect(SESSAO_MAXIMA_CONFIG_MS).toBe(8 * H);
    expect(SESSAO_MAXIMA_CONFIG_MS).toBe(VALIDADE_SESSAO_CONFIG_MS);
    expect(SESSAO_MAXIMA_MS).toEqual({ bko: 12 * H, config: 8 * H });
    expect(SESSAO_AVISO_ANTES_MS).toBe(2 * MIN);
  });

  it('textos literais', () => {
    expect(TITULO_AVISO_SESSAO).toBe('Sua sessão vai expirar');
    expect(ROTULO_CONTINUAR_SESSAO).toBe('Continuar');
    expect(MENSAGEM_SESSAO_INATIVIDADE).toBe('Sua sessão expirou por inatividade.');
    expect(MENSAGEM_SESSAO_LIMITE).toBe('Sua sessão chegou ao limite de tempo. Entre novamente.');
  });

  it('rotas da situação e do "Continuar"', () => {
    expect(CAMINHOS_SESSAO).toEqual({
      bko: { situacao: '/v1/auth/sessao', continuar: '/v1/auth/sessao/continuar' },
      config: { situacao: '/v1/plataforma/auth/sessao', continuar: '/v1/plataforma/auth/sessao/continuar' },
    });
  });
});

describe('RN-CORE-41: avaliarSessao', () => {
  it('59 min sem uso: ativa; 61 min: inatividade; 60 min exatos já é inatividade', () => {
    expect(avaliar(0, 59 * MIN).estado).toBe('ativa');
    expect(avaliar(0, 61 * MIN).estado).toBe('inatividade');
    expect(avaliar(0, 60 * MIN).estado).toBe('inatividade');
    expect(avaliar(0, 60 * MIN - 1).estado).toBe('ativa');
  });

  it('o uso recente empurra o fim: 59 min depois do último uso, mesmo com 5 h de sessão, continua ativa', () => {
    expect(avaliar(4 * H, 4 * H + 59 * MIN).estado).toBe('ativa');
    expect(avaliar(4 * H, 4 * H + 61 * MIN).estado).toBe('inatividade');
  });

  it('BKO: 12 h exatas = limite, mesmo em uso; 11h59 = ativa', () => {
    expect(avaliar(12 * H - MIN, 12 * H).estado).toBe('limite');
    expect(avaliar(12 * H - MIN, 12 * H - 1).estado).toBe('ativa');
    expect(avaliar(11 * H + 30 * MIN, 11 * H + 59 * MIN).estado).toBe('ativa');
  });

  it('/config: 8 h exatas = limite; 7h59 = ativa', () => {
    const cfg = SESSAO_MAXIMA_CONFIG_MS;
    expect(avaliar(8 * H - MIN, 8 * H, cfg).estado).toBe('limite');
    expect(avaliar(8 * H - MIN, 8 * H - MIN, cfg).estado).toBe('ativa');
    expect(avaliar(0, 59 * MIN, cfg).estado).toBe('ativa');
    expect(avaliar(0, 61 * MIN, cfg).estado).toBe('inatividade');
  });

  it('limite antes de inatividade quando os dois valem (S3 A: sessão antiga ociosa cai como limite)', () => {
    expect(avaliar(0, 13 * H).estado).toBe('limite');
    expect(avaliar(0, 30 * 24 * H).estado).toBe('limite');
  });

  it('aviso 2 min antes do fim por inatividade, com "Continuar"', () => {
    const a57 = avaliar(0, 57 * MIN);
    expect(a57).toMatchObject({ estado: 'ativa', avisar: false, restante_ms: 3 * MIN });
    const a58 = avaliar(0, 58 * MIN);
    expect(a58).toMatchObject({ estado: 'ativa', avisar: true, pode_continuar: true, motivo_fim: 'inatividade', restante_ms: 2 * MIN });
    expect(a58.fim_em).toEqual(em(60 * MIN));
    expect(avaliar(0, 58 * MIN - 1).avisar).toBe(false);
    expect(avaliar(0, 59 * MIN).avisar).toBe(true);
  });

  it('aviso 2 min antes do limite, sem "Continuar" (S2)', () => {
    const a = avaliar(12 * H - 5 * MIN, 12 * H - 2 * MIN);
    expect(a).toMatchObject({ estado: 'ativa', avisar: true, pode_continuar: false, motivo_fim: 'limite', restante_ms: 2 * MIN });
    const c = avaliar(8 * H - 10 * MIN, 8 * H - MIN, SESSAO_MAXIMA_CONFIG_MS);
    expect(c).toMatchObject({ avisar: true, pode_continuar: false, motivo_fim: 'limite' });
  });

  it('expirada: restante 0, sem aviso e sem "Continuar"', () => {
    expect(avaliar(0, 61 * MIN)).toMatchObject({ restante_ms: 0, avisar: false, pode_continuar: false });
  });
});

describe('RN-CORE-41: fimDaSessao', () => {
  it('o menor entre a ociosidade e o máximo; no empate, limite', () => {
    expect(fimDaSessao({ iniciada_em: LOGIN, ultimo_uso_em: em(H) }, SESSAO_MAXIMA_BKO_MS)).toEqual({ em: em(2 * H), motivo: 'inatividade' });
    expect(fimDaSessao({ iniciada_em: LOGIN, ultimo_uso_em: em(11 * H + 30 * MIN) }, SESSAO_MAXIMA_BKO_MS)).toEqual({ em: em(12 * H), motivo: 'limite' });
    expect(fimDaSessao({ iniciada_em: LOGIN, ultimo_uso_em: em(11 * H) }, SESSAO_MAXIMA_BKO_MS)).toEqual({ em: em(12 * H), motivo: 'limite' });
  });
});

describe('RN-CORE-41: o que conta como uso', () => {
  it('GET com o cabeçalho de segundo plano não conta; escrita com ele conta; rota da lista nunca conta', () => {
    expect(CABECALHO_SEGUNDO_PLANO).toBe('x-macuxi-segundo-plano');
    expect(contaComoUso('GET', undefined)).toBe(true);
    expect(contaComoUso('GET', '1')).toBe(false);
    expect(contaComoUso('get', ['1'])).toBe(false);
    expect(contaComoUso('GET', '0')).toBe(true);
    expect(contaComoUso('POST', '1')).toBe(true);
    expect(contaComoUso('PATCH', '1')).toBe(true);
    expect(contaComoUso('POST', undefined, true)).toBe(false);
  });
});

describe('RN-CORE-41: erro SESSAO_EXPIRADA', () => {
  it('401 com o motivo em detalhes e a mensagem de cada motivo', () => {
    const e = erroSessaoExpirada('inatividade');
    expect(e.status).toBe(401);
    const corpo = corpoErroApi(e);
    expect(corpo).toEqual({ codigo: CODIGO_SESSAO_EXPIRADA, mensagem: MENSAGEM_SESSAO_INATIVIDADE, detalhes: { motivo: 'inatividade' } });
    expect(SessaoExpiradaResposta.parse(corpo).detalhes.motivo).toBe('inatividade');
    expect(corpoErroApi(erroSessaoExpirada('limite')).mensagem).toBe(MENSAGEM_SESSAO_LIMITE);
    expect(SessaoExpiradaResposta.safeParse({ ...corpo, detalhes: { motivo: 'outro' } }).success).toBe(false);
  });

  it('SituacaoSessaoResposta exige os cinco instantes ISO', () => {
    const t = '2026-11-30T12:00:00.000Z';
    const ok = { iniciada_em: t, ultimo_uso_em: t, expira_ociosa_em: t, expira_maxima_em: t, agora: t };
    expect(SituacaoSessaoResposta.parse(ok)).toEqual(ok);
    expect(SituacaoSessaoResposta.safeParse({ ...ok, agora: 'ontem' }).success).toBe(false);
  });
});
