import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ListaConsulta, MAXIMO_IDS_LISTA } from './index';

const u = () => randomUUID();
const erroEm = (r: ReturnType<typeof ListaConsulta.safeParse>, campo: string) => !r.success && r.error.issues.some((i) => i.path[0] === campo);

describe('RF-CAD-01/02/09: filtro opcional ids nas listas de cadastro (T-0150)', () => {
  it('sem ids, a consulta fica idêntica à de antes (ids ausente)', () => {
    const r = ListaConsulta.parse({ busca: 'acme', inativos: 'true' });
    expect(r).toEqual({ limite: 50, busca: 'acme', inativos: true });
    expect('ids' in r).toBe(false);
  });

  it('ids é lista de UUID separada por vírgula, sem espaços sobrando', () => {
    const [a, b] = [u(), u()];
    expect(ListaConsulta.parse({ ids: `${a}, ${b}` }).ids).toEqual([a, b]);
    expect(ListaConsulta.parse({ ids: a }).ids).toEqual([a]);
  });

  it('aceita o parâmetro repetido (ids=a&ids=b) e junta', () => {
    const [a, b] = [u(), u()];
    expect(ListaConsulta.parse({ ids: [a, b] }).ids).toEqual([a, b]);
  });

  it('repetidos são deduplicados (maiúsculas contam como o mesmo id) e a ordem do primeiro aparece é mantida', () => {
    const [a, b] = [u(), u()];
    expect(ListaConsulta.parse({ ids: `${a},${b},${a.toUpperCase()},${b}` }).ids).toEqual([a, b]);
  });

  it('UUID inválido, vazio ou vírgula sobrando é erro no campo ids (sem repetir o valor na mensagem)', () => {
    for (const ids of ['abc', `${u()},xyz`, '', `${u()},`, ',', ' ']) {
      const r = ListaConsulta.safeParse({ ids });
      expect(erroEm(r, 'ids'), `ids=${JSON.stringify(ids)}`).toBe(true);
      if (!r.success) expect(JSON.stringify(r.error.issues)).not.toContain('xyz');
    }
  });

  it('aceita 100 ids distintos e recusa 101 (o limite vale depois de deduplicar)', () => {
    const cem = Array.from({ length: MAXIMO_IDS_LISTA }, u);
    expect(MAXIMO_IDS_LISTA).toBe(100);
    expect(ListaConsulta.parse({ ids: cem.join(',') }).ids).toHaveLength(100);
    expect(ListaConsulta.parse({ ids: [...cem, ...cem].join(',') }).ids).toHaveLength(100);
    expect(erroEm(ListaConsulta.safeParse({ ids: [...cem, u()].join(',') }), 'ids')).toBe(true);
  });

  it('ids combina com busca, inativos, limite e cursor sem mudar o resto da consulta', () => {
    const a = u();
    expect(ListaConsulta.parse({ ids: a, busca: 'x', inativos: 'true', limite: '100' })).toEqual({ ids: [a], busca: 'x', inativos: true, limite: 100 });
  });
});
