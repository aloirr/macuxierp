import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ZeragemPedidosResposta } from '@macuxierp/pedido/contracts';
import { FRASE_ZERAR_DADOS } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));

import { ZerarPedidos } from './zerar-pedidos';

const EMP = '11111111-1111-4111-8111-111111111111';
const previa = (extra: Record<string, unknown> = {}) => ZeragemPedidosResposta.parse({
  empresa_id: EMP, simulado: true, apagados: [{ tabela: 'pedido', quantidade: 7 }], apagados_fdv: 4,
  mantidos: [{ motivo: 'nota', quantidade: 3 }, { motivo: 'titulo', quantidade: 1 }], ...extra,
});
const tela = (p: ZeragemPedidosResposta | null) =>
  renderToStaticMarkup(<ZerarPedidos empresaId={EMP} aoFechar={() => undefined} aoZerar={() => undefined} previaInicial={p} />);

describe('Zerar pedidos, janela limpa (T-0093, T-0166)', () => {
  it('título "Zerar pedidos", uma frase, o campo "Digite ZERAR para confirmar" e Zerar desligado até digitar', () => {
    const h = tela(previa());
    expect(h).toContain('Zerar pedidos<');
    expect(h).not.toContain('não faturados?');
    expect(h).toContain('Apaga 7 pedidos não faturados no ERP.');
    expect(h).toContain(`Digite <strong class="frase-confirmar">${FRASE_ZERAR_DADOS}</strong> para confirmar`);
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Zerar<\/button>/);
  });
  it('no máximo uma linha de exceção: "Mantidos: N" com um item por motivo; sem mantidos, nenhuma', () => {
    const h = tela(previa());
    expect(h).toContain('Mantidos: 4. 3 pedidos com nota. 1 pedido com título.');
    expect(h.match(/data-testid="excecao-zerar"/g)).toHaveLength(1);
    expect(tela(previa({ mantidos: [] }))).not.toContain('excecao-zerar');
  });
  it('sem faixa, sem ✕ e sem as frases antigas', () => {
    const h = tela(previa());
    for (const antigo of ['faixa-aviso', 'faixa-erro', '✕', 'Antes de zerar', 'não tem volta', 'Macuxi FDV', 'faturados e notas não são apagados']) expect(h).not.toContain(antigo);
  });
  it('Cancelar fica à esquerda e Zerar (vermelho) à direita', () => {
    const h = tela(previa());
    expect(h.indexOf('>Cancelar<')).toBeLessThan(h.indexOf('mx-botao-destrutivo'));
  });
  it('sem nada a apagar: diz isso uma vez só, sem frase e sem botão de perigo, só "Fechar"', () => {
    const h = tela(previa({ mantidos: [{ motivo: 'nota', quantidade: 2 }], apagados: [{ tabela: 'pedido', quantidade: 0 }], apagados_fdv: 0 }));
    expect(h.split('não faturados para apagar').length - 1).toBe(1);
    expect(h).toContain('>Fechar</button>');
    expect(h).not.toMatch(/>Zerar<\/button>/);
    expect(h).not.toContain('Digite');
    expect(h).not.toContain('Cancelar');
  });
});
