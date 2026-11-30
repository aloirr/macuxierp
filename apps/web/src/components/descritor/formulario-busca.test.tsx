/** Formulário do pedido (T-0150): cliente e produto dos itens são busca com sugestões e mostram o nome do que está gravado, nunca o UUID. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FormularioGenerico } from './formulario-generico';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({ escrever: vi.fn(), buscarOpcoes: vi.fn() }));

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ROTA = '/pedido/pedidos/novo';
const aberto = (cliente: string, produto: string) => ({
  valores: { filial_id: uid(900), cliente_id: cliente, condicao_pagamento_id: '', endereco_entrega_id: '', observacao: '' },
  original: {}, id: uid(1),
  itens: [{ produto_id: produto, quantidade: '2', preco: '10,00' }],
});
const render = (extra: Partial<Parameters<typeof FormularioGenerico>[0]>) => renderToStaticMarkup(
  <FormularioGenerico rota={ROTA} produtos={[]} opcoes={{ filial_id: [{ valor: uid(900), rotulo: 'Matriz' }] }} perfil="gerente" {...extra} />,
);

describe('formulário com cliente e produtos grandes', () => {
  it('cliente e produto dos itens são combobox (busca), a filial segue select', () => {
    const h = render({});
    expect(h).toMatch(/<input[^>]*role="combobox"[^>]*aria-label="Cliente"/);
    expect(h).toMatch(/role="combobox"[^>]*aria-label="Produto/);
    expect(h).not.toMatch(/<select[^>]*aria-label="Produto/);
    expect(h).toMatch(/<select id="campo-filial_id"/);
  });
  it('edição: o cliente e o produto gravados chegam com nome (consulta por id), sem UUID', () => {
    const h = render({
      aberto: aberto(uid(777), uid(888)),
      opcoes: { filial_id: [{ valor: uid(900), rotulo: 'Matriz' }], cliente_id: [{ valor: uid(777), rotulo: 'Bar do Zé' }] },
      produtos: [{ valor: uid(888), rotulo: 'P888 · Água 500 ml' }],
    });
    expect(h).toContain('value="Bar do Zé"');
    expect(h).toContain('value="P888 · Água 500 ml"');
    expect(h).not.toContain(uid(777));
    expect(h).not.toContain(uid(888));
  });
  it('cliente e produto removidos: "Cliente removido" e "Produto removido"; consulta que falhou não afirma remoção', () => {
    const h = render({ aberto: aberto(uid(777), uid(888)) });
    expect(h).toContain('value="Cliente removido"');
    expect(h).toContain('value="Produto removido"');
    expect(h).not.toContain(uid(777));
    const f = render({ aberto: aberto(uid(777), uid(888)), falhou: true });
    expect(f).toContain('value="Não foi possível carregar o nome"');
    expect(f).not.toContain('removido');
  });
  it('só leitura: o cliente aparece com o nome, ou "removido", nunca o UUID', () => {
    const ok = render({ somenteLeitura: true, aberto: aberto(uid(777), uid(888)), opcoes: { cliente_id: [{ valor: uid(777), rotulo: 'Bar do Zé' }] } });
    expect(ok).toContain('Bar do Zé');
    const sem = render({ somenteLeitura: true, aberto: aberto(uid(777), uid(888)) });
    expect(sem).toContain('Cliente removido');
    expect(sem).not.toContain(uid(777));
  });
});

describe('TelaGenerica do pedido: o que o servidor carrega', () => {
  it('cliente e produto não carregam lista de 200 (a busca consulta sob demanda); condição e filial continuam em lista', async () => {
    const pedidos: string[] = [];
    vi.resetModules();
    vi.doMock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getValidado: async (c: string) => { pedidos.push(c); return { itens: [] }; }, buscarRegistro: async () => null }));
    const { TelaGenerica } = await import('./tela-generica');
    const { telaDaRota } = await import('@/lib/telas');
    renderToStaticMarkup(await TelaGenerica({ tela: telaDaRota(ROTA)!, titulo: 'x', rotaDaPagina: ROTA, rota: ROTA, params: {}, busca: new URLSearchParams(), perfil: 'gerente', acesso: 't', fuso: 'America/Manaus' }));
    expect(pedidos.some((p) => p.includes('/cadastros/clientes') || p.includes('/cadastros/produtos'))).toBe(false);
    expect(pedidos).toContain('/v1/cadastros/filiais?limite=200');
    vi.doUnmock('@/lib/api');
  });
});
