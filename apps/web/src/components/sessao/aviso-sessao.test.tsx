import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ROTULO_CONTINUAR_SESSAO, TITULO_AVISO_SESSAO } from '@macuxierp/platform-sdk';

vi.mock('./acoes', () => ({ continuarSessaoAction: vi.fn() }));

import { TEXTO_AVISO_LIMITE_SESSAO, aplicarContinuar, formatarRestante, marcosLocais, VisaoAvisoSessao } from './aviso-sessao';

describe('T-0141: aviso da sessão', () => {
  it('com "Continuar": título, contagem e um botão só, no rodapé; sem a mensagem do limite', () => {
    const h = renderToStaticMarkup(<VisaoAvisoSessao restanteMs={119_000} podeContinuar />);
    expect(h).toContain(TITULO_AVISO_SESSAO);
    expect(h).toContain('01:59');
    expect(h).toContain(`>${ROTULO_CONTINUAR_SESSAO}<`);
    expect(h).not.toContain(TEXTO_AVISO_LIMITE_SESSAO);
    expect(h.match(/<button/g)).toHaveLength(1);
    expect(h).toContain('role="dialog"');
  });
  it('no limite: mensagem do SDK, sem "Continuar", só "Fechar"', () => {
    const h = renderToStaticMarkup(<VisaoAvisoSessao restanteMs={90_000} podeContinuar={false} />);
    expect(h).toContain(TEXTO_AVISO_LIMITE_SESSAO);
    expect(h).not.toContain(`>${ROTULO_CONTINUAR_SESSAO}<`);
    expect(h).toContain('>Fechar<');
    expect(h.match(/<button/g)).toHaveLength(1);
  });
  it('contagem mm:ss nunca negativa', () => {
    expect(formatarRestante(-5)).toBe('00:00');
    expect(formatarRestante(61_000)).toBe('01:01');
  });
  it('os marcos do servidor viram hora do navegador pelo desvio do relógio', () => {
    const local = Date.parse('2026-11-30T12:00:00Z');
    const m = marcosLocais({
      iniciada_em: '2026-11-30T08:00:00Z', ultimo_uso_em: '2026-11-30T11:30:00Z',
      expira_ociosa_em: '2026-11-30T12:30:00Z', expira_maxima_em: '2026-11-30T20:00:00Z',
      agora: '2026-11-30T12:05:00Z',
    }, local);
    expect(m.ultimo_uso_em.toISOString()).toBe('2026-11-30T11:25:00.000Z');
    expect(m.iniciada_em.toISOString()).toBe('2026-11-30T07:55:00.000Z');
  });
});

describe('T-0141: texto do aviso (marca)', () => {
  it('no limite: título do SDK, texto novo, rótulo "Tempo restante" e sem o texto do login', () => {
    const h = renderToStaticMarkup(<VisaoAvisoSessao restanteMs={90_000} podeContinuar={false} />);
    expect(h).toContain(TITULO_AVISO_SESSAO);
    expect(h).toContain('Sua sessão vai chegar ao limite de tempo. Salve o que estiver fazendo.');
    expect(h).toContain('Tempo restante');
    expect(h).not.toContain('Entre novamente');
    expect(h).not.toContain('style="margin');
  });
  it('com "Continuar": rótulo "Tempo restante" e sem o texto do limite', () => {
    const h = renderToStaticMarkup(<VisaoAvisoSessao restanteMs={119_000} podeContinuar />);
    expect(h).toContain('Tempo restante');
    expect(h).not.toContain('limite de tempo');
  });
});

describe('T-0141: resposta do toque de atividade', () => {
  it('401 SESSAO_EXPIRADA no toque leva ao login com o motivo', () => {
    const renovar = vi.fn();
    const sair = vi.fn();
    aplicarContinuar({ tipo: 'expirou', motivo: 'limite' }, renovar, sair);
    expect(sair).toHaveBeenCalledWith('limite');
    expect(renovar).not.toHaveBeenCalled();
  });
  it('falha de rede não derruba a sessão; ok renova pelos marcos do servidor', () => {
    const renovar = vi.fn();
    const sair = vi.fn();
    aplicarContinuar({ tipo: 'falha' }, renovar, sair);
    expect(renovar).not.toHaveBeenCalled();
    expect(sair).not.toHaveBeenCalled();
    const s = { iniciada_em: '2026-11-30T12:00:00.000Z', ultimo_uso_em: '2026-11-30T12:05:00.000Z', agora: '2026-11-30T12:05:00.000Z' } as never;
    aplicarContinuar({ tipo: 'ok', situacao: s }, renovar, sair);
    expect(renovar).toHaveBeenCalledTimes(1);
  });
});
