import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BlocoParametros } from '@/lib/parametros-descritor';

vi.mock('@/lib/acoes-cliente', () => ({ salvarParametros: vi.fn() }));

import { FormularioParametros } from './formulario-parametros';

const base = {
  modulo: 'pedido' as const,
  nome: 'Pedidos',
  secao: 'vendas-e-pedido',
  paineis: [
    { id: 'pedido', titulo: 'Pedido', aConfirmar: true, campos: [{ chave: 'prefixo', rotulo: 'Prefixo da numeração', tipo: 'texto' as const, colunas: 3 }, { chave: 'numero_inicial', rotulo: 'Próximo número', tipo: 'numero' as const, colunas: 3 }] },
    { id: 'padroes', titulo: 'Padrões', campos: [{ chave: 'filial', rotulo: 'Filial padrão', tipo: 'selecao' as const, opcoes: [{ valor: 'a', rotulo: 'Matriz Manaus' }] }, { chave: 'emite', rotulo: 'Emite NF-e', tipo: 'booleano' as const }] },
  ],
};
const ok: BlocoParametros = { ...base, situacao: 'ok', valores: { prefixo: 'PV-', numero_inicial: '1843', filial: 'a', emite: 'true' } };
const html = (...b: BlocoParametros[]) => renderToStaticMarkup(<FormularioParametros blocos={b} />);
const rodape = (h: string) => h.slice(h.indexOf('class="rodape-pagina'));

describe('T-0152: página Parâmetros, painéis por descritor', () => {
  it('cartões lado a lado na grade de 12 colunas (dois painéis = 6 + 6), com título e campos curtos', () => {
    const h = html(ok);
    expect(h.match(/class="painel-parametros painel-col-6"/g)).toHaveLength(2);
    expect(h).toContain('class="paineis-parametros"');
    expect(h).toMatch(/<h2[^>]*>Pedido<\/h2>/);
    expect(h).toContain('campo campo-col-3'); // campo curto: 3 de 12 colunas
    expect(h).toContain('value="PV-"');
    expect(h).toContain('value="1843"');
    expect(h).toContain('<option value="a" selected="">Matriz Manaus</option>');
    expect(h).toMatch(/type="checkbox"[^>]*checked/);
  });

  it('o selo "a confirmar" fica no título do painel que o pede, e só nele', () => {
    const h = html(ok);
    expect(h.match(/a confirmar/g)).toHaveLength(1);
    expect(h.indexOf('a confirmar')).toBeGreaterThan(h.indexOf('>Pedido<'));
    expect(h.indexOf('a confirmar')).toBeLessThan(h.indexOf('>Padrões<'));
  });

  it('Descartar · Salvar só na barra do rodapé da página, juntos e desabilitados sem alteração; nenhum outro botão', () => {
    const h = html(ok);
    expect(h.match(/<button/g)).toHaveLength(2);
    expect(h.match(/class="rodape-pagina rodape-acoes-fim"/g)).toHaveLength(1);
    const r = rodape(h);
    expect([...r.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])).toEqual(['Descartar', 'Salvar']);
    expect(r).toMatch(/<button[^>]*type="reset"[^>]*disabled/);
    expect(r).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
    expect(h.indexOf('class="paineis-parametros"')).toBeLessThan(h.indexOf('rodape-pagina'));
  });

  it('sem licença: faixa de bloqueio no lugar dos painéis, sem campo e sem botão', () => {
    const h = html({ ...base, situacao: 'bloqueado' });
    expect(h).toContain('Módulo Pedidos não licenciado · Fale com a Macuxi');
    expect(h).not.toContain('<input');
    expect(h).not.toContain('<select');
    expect(h).not.toContain('<button');
    expect(h).not.toContain('painel-parametros');
  });

  it('módulo bloqueado ao lado de um licenciado: só o licenciado edita, a faixa vem antes dos painéis', () => {
    const h = html({ ...base, modulo: 'faturamento', nome: 'Faturamento', situacao: 'bloqueado' }, { ...ok, paineis: [base.paineis[0]!] });
    expect(h.indexOf('Módulo Faturamento não licenciado')).toBeLessThan(h.indexOf('class="paineis-parametros"'));
    expect(h.match(/class="painel-parametros/g)).toHaveLength(1);
    expect(h).toContain('rodape-pagina');
  });

  it('rota ainda inexistente na API do módulo: só o título do painel, sem campo nem botão (sem botão morto)', () => {
    const h = html({ ...base, situacao: 'sem-rota' });
    expect(h).toMatch(/<h2[^>]*>Pedido<\/h2>/);
    expect(h).toContain('Os valores desta seção chegam na próxima versão.');
    expect(h).not.toContain('<input');
    expect(h).not.toContain('<button');
  });

  it('falha de leitura: mensagem em alerta, sem painel e sem botão', () => {
    const h = html({ ...base, situacao: 'erro', mensagem: 'Não foi possível carregar estes parâmetros agora. Recarregue a página.' });
    expect(h).toContain('role="alert"');
    expect(h).not.toContain('painel-parametros');
    expect(h).not.toContain('<button');
  });

  it('cores e tamanhos só por token: nenhuma cor nem medida fixa no HTML dos painéis (só var(--mx-...) dos componentes)', () => {
    const h = html(ok);
    expect(h).not.toMatch(/#[0-9a-fA-F]{3,6}\b|\d+px|rgb\(/);
  });
});
