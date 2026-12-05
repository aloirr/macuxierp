import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FRASE_ZERAR_DADOS, ZeragemPlataformaResposta } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));

import { BLOQUEIO_LOTE } from '@/lib/config/cargas';
import { ZerarCadastro, fraseDoZerar, linhaDeExcecao } from './zerar-cadastro';

const EMP = '11111111-1111-4111-8111-111111111111';
const zerar = (entidade: 'produto' | 'forma_pagamento' | 'catalogo_no', previaInicial: ZeragemPlataformaResposta | null = null, rotulo = 'Produtos') =>
  renderToStaticMarkup(<ZerarCadastro empresaId={EMP} entidade={entidade} rotulo={rotulo} aoFechar={() => undefined} aoZerar={() => undefined} previaInicial={previaInicial} />);
const previa = (extra: Record<string, unknown> = {}) => ZeragemPlataformaResposta.parse({
  empresa_id: EMP, simulado: true, efetivos: ['produto'], apagados: [], anulados: [],
  mantidos: [{ cadastro: 'produto', motivo: 'pedido', quantidade: 3 }], bloqueios: [], sem_chave: 0,
  inativacao_fdv: [{ entidade: 'produto', quantidade: 12 }], ...extra,
});

describe('Zerar por cadastro, janela limpa (T-0166, padrão de confirmação destrutiva)', () => {
  it('título "Zerar <cadastro>", uma frase, o campo "Digite … para confirmar" e Zerar desligado até digitar', () => {
    const h = zerar('produto', previa());
    expect(h).toContain('Zerar Produtos<');
    expect(h).not.toContain('Zerar Produtos?');
    expect(h).toContain('Apaga produtos no ERP e inativa nas integrações conectadas.');
    expect(h).toContain(`Digite <strong class="frase-confirmar">${FRASE_ZERAR_DADOS}</strong> para confirmar`);
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Zerar<\/button>/);
    expect(h).toContain('role="dialog"');
  });
  it('sem caixas de aviso, sem ✕ e sem as frases antigas (vão para o Log)', () => {
    const h = zerar('produto', previa({ sem_chave: 12, anulados: [{ tabela: 'cliente', coluna: 'vendedor_id', quantidade: 2 }] }));
    for (const antigo of ['faixa-aviso', 'faixa-erro', '✕', 'Antes de zerar', 'não tem volta', 'Também inativa', 'Acima de', 'sem código de origem', 'ficam sem vendedor']) expect(h).not.toContain(antigo);
  });
  it('no máximo uma linha de exceção: os mantidos; sem mantidos, nenhuma', () => {
    const h = zerar('produto', previa());
    expect(h).toContain('Mantidos: 3. Produtos: 3 em pedidos.');
    expect(h.match(/data-testid="excecao-zerar"/g)).toHaveLength(1);
    expect(zerar('produto', previa({ mantidos: [] }))).not.toContain('excecao-zerar');
    expect(zerar('produto', null)).not.toContain('excecao-zerar');
  });
  it('a frase soma o que a prévia leva junto: "forma e prazo" zeram o mesmo cadastro', () => {
    expect(fraseDoZerar('Filiais', previa({ efetivos: ['filial', 'vendedor', 'cliente'] }))).toBe('Apaga filiais, vendedores e clientes no ERP e inativa nas integrações conectadas.');
    expect(fraseDoZerar('Filiais', null)).toBe('Apaga filiais no ERP e inativa nas integrações conectadas.');
  });
  it('só o lote em andamento bloqueia, e o bloqueio ocupa a linha de exceção', () => {
    const com = zerar('produto', previa({ bloqueios: [{ cadastro: 'produto', motivo: 'lote_em_andamento' }] }));
    expect(com).toContain(BLOQUEIO_LOTE);
    expect(com.match(/data-testid="excecao-zerar"/g)).toHaveLength(1);
    expect(com).not.toContain('Mantidos:');
    expect(com).toMatch(/<button[^>]*disabled=""[^>]*>Zerar<\/button>/);
    expect(linhaDeExcecao(previa(), [])).toBe('Mantidos: 3. Produtos: 3 em pedidos.');
  });
  it('a Árvore do catálogo não tem Zerar: nada é renderizado', () => {
    expect(zerar('catalogo_no', null, 'Árvore do catálogo')).toBe('');
  });
  it('Cancelar fica à esquerda e Zerar (vermelho) à direita', () => {
    const h = zerar('produto', previa());
    expect(h.indexOf('>Cancelar<')).toBeLessThan(h.indexOf('mx-botao-destrutivo'));
  });
});
