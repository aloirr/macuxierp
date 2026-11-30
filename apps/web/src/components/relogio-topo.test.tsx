import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sem DOM no vitest do web: os hooks são trocados por uma versão mínima que guarda o estado e os efeitos, para rodar o ciclo do componente.
const falso = vi.hoisted(() => ({ ligado: false, valor: undefined as unknown, tem: false, efeitos: [] as (() => void | (() => void))[] }));
vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useState: (inicial: unknown) => {
      if (!falso.ligado) return real.useState(inicial);
      if (!falso.tem) { falso.valor = typeof inicial === 'function' ? (inicial as () => unknown)() : inicial; falso.tem = true; }
      return [falso.valor, (v: unknown) => { falso.valor = v; }];
    },
    useEffect: (efeito: () => void | (() => void)) => { if (falso.ligado) falso.efeitos.push(efeito); else real.useEffect(efeito); },
  };
});

import { RelogioTopo } from './relogio-topo';

const INICIO = '2026-11-30T18:47:10.000Z'; // 14:47 em Manaus
const marcacao = (fuso = 'America/Manaus') => renderToStaticMarkup(<RelogioTopo inicio={INICIO} fuso={fuso} />);

describe('T-0149: data e hora do topo (componente)', () => {
  it('o 1º render usa o `inicio` do servidor: data longa e curta no mesmo <time>, com a hora de 24 h', () => {
    expect(marcacao()).toBe(
      '<time class="relogio-topo" dateTime="2026-11-30T18:47:10.000Z">' +
        '<span class="data-longa">Segunda, 30 de novembro de 2026 - 14:47</span>' +
        '<span class="data-curta">Seg., 30 nov. 2026 - 14:47</span></time>',
    );
  });
  it('a marcação é a mesma em duas renderizações com o mesmo `inicio` (sem divergir na hidratação)', () => {
    expect(marcacao()).toBe(marcacao());
  });
  it('usa o fuso do tenant; fuso inválido cai em Manaus', () => {
    expect(marcacao('Asia/Tokyo')).toContain('Terça, 1 de dezembro de 2026 - 03:47');
    expect(marcacao('Nao/Existe')).toContain('Segunda, 30 de novembro de 2026 - 14:47');
  });
});

describe('T-0149: relógio avança no navegador', () => {
  beforeEach(() => { falso.ligado = true; falso.tem = false; falso.valor = undefined; falso.efeitos = []; vi.useFakeTimers(); });
  afterEach(() => { falso.ligado = false; vi.useRealTimers(); });
  it('depois do efeito troca para o relógio do navegador e vira no minuto cheio; a limpeza para o relógio', () => {
    vi.setSystemTime(new Date(INICIO));
    expect(marcacao()).toContain('14:47'); // render do servidor/hidratação
    expect(falso.efeitos).toHaveLength(1);
    const limpar = falso.efeitos[0]!() as () => void; // o efeito roda depois da hidratação

    vi.advanceTimersByTime(49_999); // 18:47:59,999: ainda 14:47
    falso.efeitos = [];
    expect(marcacao()).toContain('14:47');
    vi.advanceTimersByTime(1); // 18:48:00
    falso.efeitos = [];
    expect(marcacao()).toContain('Segunda, 30 de novembro de 2026 - 14:48');

    vi.advanceTimersByTime(60_000 * 12); // 19:00
    falso.efeitos = [];
    expect(marcacao()).toContain('Segunda, 30 de novembro de 2026 - 15:00');

    limpar();
    const antes = marcacao();
    vi.advanceTimersByTime(60_000 * 5);
    expect(marcacao()).toBe(antes);
    expect(vi.getTimerCount()).toBe(0);
  });
});
