import { beforeEach, describe, expect, it, vi } from 'vitest';

const { refreshMock, hooks } = vi.hoisted(() => ({
  refreshMock: vi.fn(),
  hooks: {
    executando: false,
    pendenteTransicao: false,
    transicaoAtual: null as (() => void) | null,
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock, push: vi.fn() }),
}));

vi.mock('react', async (orig) => {
  const real = await orig<typeof import('react')>();
  return {
    ...real,
    useState: (inicial: unknown) => {
      if (typeof inicial === 'boolean') {
        return [
          hooks.executando,
          (prox: boolean | ((v: boolean) => boolean)) => {
            hooks.executando = typeof prox === 'function' ? prox(hooks.executando) : prox;
          },
        ] as const;
      }
      return real.useState(inicial);
    },
    useTransition: () => {
      const iniciar = (fn: () => void) => {
        hooks.pendenteTransicao = true;
        hooks.transicaoAtual = () => {
          fn();
          hooks.pendenteTransicao = false;
        };
      };
      return [hooks.pendenteTransicao, iniciar] as const;
    },
  };
});

import { BotaoAtualizar } from './botao-atualizar';

describe('BotaoAtualizar — interação de clique, estado Atualizando… e proteção contra duplo clique', () => {
  beforeEach(() => {
    refreshMock.mockClear();
    hooks.executando = false;
    hooks.pendenteTransicao = false;
    hooks.transicaoAtual = null;
  });

  it('com aoAtualizar assíncrono: desabilita com "Atualizando…", ignora segundo clique e restaura ao concluir', async () => {
    let resolver!: () => void;
    const aoAtualizar = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    const inicial = BotaoAtualizar({ aoAtualizar });
    expect(inicial.props.disabled).toBe(false);
    expect(inicial.props.children).toBe('Atualizar');
    expect(inicial.props['aria-busy']).toBeUndefined();

    // Dispara primeiro clique
    const promessaClique = inicial.props.onClick();
    expect(aoAtualizar).toHaveBeenCalledTimes(1);

    // Re-render enquanto a requisição está em andamento
    const carregando = BotaoAtualizar({ aoAtualizar });
    expect(carregando.props.disabled).toBe(true);
    expect(carregando.props['aria-busy']).toBe(true);
    expect(carregando.props.children).toBe('Atualizando…');

    // Segundo clique durante o carregamento não deve disparar nova chamada
    carregando.props.onClick();
    expect(aoAtualizar).toHaveBeenCalledTimes(1);

    // Conclui a requisição e verifica retorno ao estado ocioso
    resolver();
    await promessaClique;

    const final = BotaoAtualizar({ aoAtualizar });
    expect(final.props.disabled).toBe(false);
    expect(final.props['aria-busy']).toBeUndefined();
    expect(final.props.children).toBe('Atualizar');
  });

  it('sem aoAtualizar: entra em transição com "Atualizando…" e dispara router.refresh() preservando URL/filtros', () => {
    const inicial = BotaoAtualizar({});
    expect(inicial.props.disabled).toBe(false);
    expect(inicial.props.children).toBe('Atualizar');

    inicial.props.onClick();
    const emTransicao = BotaoAtualizar({});
    expect(emTransicao.props.disabled).toBe(true);
    expect(emTransicao.props['aria-busy']).toBe(true);
    expect(emTransicao.props.children).toBe('Atualizando…');

    // Conclui a transição e valida chamada real a router.refresh()
    hooks.transicaoAtual?.();
    expect(refreshMock).toHaveBeenCalledTimes(1);

    const aposRefresh = BotaoAtualizar({});
    expect(aposRefresh.props.disabled).toBe(false);
    expect(aposRefresh.props.children).toBe('Atualizar');
  });

  it('respeita desabilitado externo e não dispara atualização quando bloqueado', () => {
    const aoAtualizar = vi.fn();
    const el = BotaoAtualizar({ aoAtualizar, desabilitado: true });
    expect(el.props.disabled).toBe(true);
    el.props.onClick();
    expect(aoAtualizar).not.toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
  });
});
