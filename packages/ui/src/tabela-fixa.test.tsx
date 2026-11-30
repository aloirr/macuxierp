import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TabelaFixa, deslocamentos, idsFixos, sinaisRolagem, type ColunaTabelaFixa } from './TabelaFixa.js';
import * as indice from './index.js';

interface P { id: string; filial: string; numero: string; cliente: string; margem: number }
const colunas: ColunaTabelaFixa<P>[] = [
  { id: 'filial', titulo: 'Filial', largura: 96 },
  { id: 'numero', titulo: 'Número', largura: 68 },
  { id: 'cliente', titulo: 'Cliente', largura: 168 },
  { id: 'margem', titulo: 'Margem', unidade: '%', tipo: 'numero', celula: (p) => `${p.margem}` },
  { id: 'acoes', titulo: 'Ações', tipo: 'acoes', celula: () => 'Abrir' },
];
const linhas: P[] = [{ id: '1', filial: 'Matriz', numero: '10', cliente: 'Ana', margem: 12 }];
const fixas = { largas: ['filial', 'numero', 'cliente'], estreitas: ['filial', 'numero'] };

describe('TabelaFixa', () => {
  it('renderiza cabeçalho em 2 linhas (título e unidade), alinhado à direita nos números', () => {
    const html = renderToStaticMarkup(<TabelaFixa colunas={colunas} linhas={linhas} chaveLinha={(p) => p.id} fixas={fixas} />);
    expect(html).toContain('Margem');
    expect(html).toMatch(/data-unidade[^>]*>%</);
    expect(html.match(/data-unidade/g)).toHaveLength(colunas.length);
    expect(html).toContain('text-align:right');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('Matriz');
  });
  it('fixa as 3 primeiras com sticky, deslocamento somado e fundo opaco', () => {
    const html = renderToStaticMarkup(<TabelaFixa colunas={colunas} linhas={linhas} chaveLinha={(p) => p.id} fixas={fixas} />);
    expect(html.match(/position:sticky/g)).toHaveLength(6); // 3 th + 3 td
    expect(html).toContain('left:0');
    expect(html).toContain('left:96px');
    expect(html).toContain('left:164px');
    expect(html).not.toContain('left:332px');
  });
  it('por breakpoint: em janela estreita só Filial e Número', () => {
    expect(idsFixos(fixas, 1366)).toEqual(['filial', 'numero', 'cliente']);
    expect(idsFixos(fixas, 390)).toEqual(['filial', 'numero']);
    expect([...deslocamentos(colunas, idsFixos(fixas, 390))]).toEqual([['filial', 0], ['numero', 96]]);
  });
  it('a coluna de ações se ajusta ao conteúdo (1%, sem quebra)', () => {
    const html = renderToStaticMarkup(<TabelaFixa colunas={colunas} linhas={linhas} chaveLinha={(p) => p.id} fixas={fixas} />);
    expect(html).toContain('width:1%');
  });
  it('rola dentro do cartão e mostra o estado vazio', () => {
    const html = renderToStaticMarkup(<TabelaFixa colunas={colunas} linhas={[]} chaveLinha={(p) => p.id} fixas={fixas} />);
    expect(html).toContain('overflow-x:auto');
    expect(html).toContain('Nenhum registro');
  });
  it('sombras: direita enquanto há conteúdo, some no fim; esquerda só depois de rolar', () => {
    expect(sinaisRolagem(0, 500, 900)).toEqual({ esquerda: false, direita: true });
    expect(sinaisRolagem(200, 500, 900)).toEqual({ esquerda: true, direita: true });
    expect(sinaisRolagem(400, 500, 900)).toEqual({ esquerda: true, direita: false });
  });
  it('é exportada pelo índice', () => {
    expect(indice.TabelaFixa).toBe(TabelaFixa);
  });
});
