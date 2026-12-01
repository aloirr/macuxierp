import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ErrosLoteEntradaPlataforma } from '@macuxierp/cadastros/contracts';
import type { LoteEntradaResumo } from '@macuxierp/platform-sdk';
import { CorpoErrosLote, CorpoLog, CorpoLogEntrada } from './log-cadastro';

const L1 = '22222222-2222-4222-8222-222222222222';
const L2 = '33333333-3333-4333-8333-333333333333';
const lote = (lote_id: string, recebidos: number, com_erro: number): LoteEntradaResumo => ({ lote_id, entidade: 'produto', modo: 'delta', status: 'concluido', recebidos, com_erro, recebido_em: '2026-11-27T14:00:00.000Z', concluido_em: null }) as LoteEntradaResumo;
const css = readFileSync(join(__dirname, '../../../../globals.css'), 'utf8');

/** Rótulo que o CSS do celular põe antes de cada célula (`td:nth-child(n)::before`), para a classe da tabela. */
const rotulosDoCss = (classe: string): Record<number, string> => {
  const r: Record<number, string> = {};
  for (const m of css.matchAll(new RegExp(`\\.${classe} td:nth-child\\((\\d+)\\)::before \\{ content: '([^']+)'; \\}`, 'g'))) r[Number(m[1])] = m[2]!;
  return r;
};
const titulos = (h: string) => [...h.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());

describe('T-0161: cada valor do cartão (celular) sai com o rótulo da própria coluna', () => {
  it('entrada: a 2ª célula é Registros e a 3ª é Com erro (antes o Com erro saía como "Registros")', () => {
    const h = renderToStaticMarkup(<CorpoLogEntrada lotes={[lote(L1, 50, 3)]} fuso="America/Manaus" aoVerErros={() => undefined} />);
    const t = titulos(h);
    expect(t).toEqual(['Quando', 'Registros', 'Com erro', 'Ações']);
    const r = rotulosDoCss('tabela-lotes-entrada');
    expect(r[2]).toBe(t[1]);
    expect(r[3]).toBe(t[2]);
    expect(r[1]).toBeUndefined(); // Quando e Ações não levam rótulo
    expect(h).toContain('tabela-lotes-log tabela-lotes-entrada');
    expect(css).toMatch(/\.tabela-lotes-entrada td:nth-child\(4\)::before \{ content: none; \}/); // vence o "Aceitos" do FDV, que fica na 4ª coluna dele
  });
  it('FDV: Registros, Aceitos e Com erro caem nas colunas 3, 4 e 5 (o CorpoLog não tem o defeito)', () => {
    const log = { entidade: 'cliente', lido_em: '2026-11-24T20:00:00.000Z', envios: [{ id: L1, em: '2026-11-24T19:00:00.000Z', origem: 'ciclo', situacao: 'com_erros', registros: 10, aceitos: 8, com_erro: 2 }], total_erros: 0, motivo: null, erros: [] };
    const t = titulos(renderToStaticMarkup(<CorpoLog log={log as never} fuso="America/Manaus" entidade="cliente" />));
    const r = rotulosDoCss('tabela-lotes-log');
    expect([r[3], r[4], r[5]]).toEqual([t[2], t[3], t[4]]);
  });
});

describe('T-0161: "Ver erros" no log da entrada', () => {
  it('o link só aparece no lote com erro', () => {
    const h = renderToStaticMarkup(<CorpoLogEntrada lotes={[lote(L1, 50, 3), lote(L2, 10, 0)]} fuso="America/Manaus" aoVerErros={() => undefined} />);
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(1); // "Ações ▾" (T-0159 A2), com o "Ver erros" dentro
    expect(h).not.toContain('class="link-linha"');
  });
  const resp = ErrosLoteEntradaPlataforma.parse({ lote_id: L1, entidade: 'produto', em: '2026-11-27T14:00:00.000Z', registros: 50, com_erro: 3, total_erros: 5, erros: [{ registro: '***1234', codigo: 'ncm_invalido', campo: 'ncm' }, { registro: null, codigo: 'campo_estranho_x', campo: null }] });
  it('a tabela Registro, Campo, Erro com rótulos em português, o código cru como reserva e o aviso dos não listados', () => {
    const h = renderToStaticMarkup(<CorpoErrosLote r={{ ok: true, valor: resp }} fuso="America/Manaus" entidade="produto" />);
    expect(titulos(h)).toEqual(['Registro', 'Campo', 'Erro']);
    expect(h).toContain('***1234');
    expect(h).toContain('NCM inválido');
    expect(h).toContain('Campo estranho x');
    expect(h).toContain('50 registros · 3 com erro');
    expect(h).toContain('Mais 3 erros não aparecem aqui.');
  });
  it('carregando e falha', () => {
    expect(renderToStaticMarkup(<CorpoErrosLote r={null} fuso="America/Manaus" entidade="produto" />)).toContain('Carregando…');
    expect(renderToStaticMarkup(<CorpoErrosLote r={{ ok: false, erro: '' } as never} fuso="America/Manaus" entidade="produto" />)).toContain('Não foi possível carregar os erros do lote');
  });
});
