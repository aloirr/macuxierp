import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CAMPOS_REGRA, valoresDaRegra } from '@macuxierp/fiscal/web';
import { FormularioRegra, pedidoDeExclusao } from './formulario-regra';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({ escrever: vi.fn() }));

const render = (perfil: 'fiscal' | 'gerente', modo: 'criar' | 'editar') => renderToStaticMarkup(
  <FormularioRegra modo={modo} perfil={perfil} valores={valoresDaRegra()} {...(modo === 'editar' ? { id: '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', versao: '2026-11-28T10:00:00.000Z' } : {})} />,
);

describe('formulário da regra fiscal (regras 11 e 12, T-0127)', () => {
  it('uma barra de botões só, no rodapé: Salvar e Descartar à esquerda, Excluir (vermelho) à direita', () => {
    const h = render('fiscal', 'editar');
    expect(h.match(/barra-bloco/g)).toHaveLength(1);
    expect(h.lastIndexOf('barra-bloco')).toBeGreaterThan(h.lastIndexOf('</fieldset>'));
    expect(h.indexOf('Salvar alterações')).toBeLessThan(h.indexOf('Descartar'));
    expect(h.indexOf('Descartar')).toBeLessThan(h.indexOf('Excluir regra'));
    expect(h).toMatch(/botao-perigo-contorno[^"]*botao-direita/);
  });
  it('nova regra não tem Excluir; campo curto ocupa 1 a 2 colunas da grade de 12', () => {
    const h = render('fiscal', 'criar');
    expect(h).toContain('Salvar regra');
    expect(h).not.toContain('Excluir regra');
    expect(h).toContain('campo-col-1');
    expect(h).not.toContain('campo-col-12');
  });
  it('rótulos e dicas vêm do módulo em português: nada de nome de coluna na tela', () => {
    const h = render('fiscal', 'criar');
    for (const c of CAMPOS_REGRA) expect(h, c.nome).toContain(c.rotulo.replace(/&/g, '&amp;'));
    expect(h).not.toMatch(/>(ncm_prefixo|mva_original|aliquota_icms)</);
  });
  it('código salvo fora da lista aparece como "código não listado" em vez de abrir vazio', () => {
    const h = renderToStaticMarkup(<FormularioRegra modo="editar" perfil="fiscal" valores={{ ...valoresDaRegra(), codigo: '77' }} id="3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70" versao="v" />);
    expect(h).toContain('77 – código não listado');
    expect(render('fiscal', 'criar')).not.toContain('código não listado');
  });
  it('quem só vê (gerente): campos desligados e sem barra de escrita (trilha já faz o retorno)', () => {
    const h = render('gerente', 'editar');
    expect(h).not.toContain('Salvar');
    expect(h).not.toContain('Excluir regra');
    expect(h).not.toContain('>Voltar<');
    expect(h).toMatch(/<input[^>]*disabled/);
  });
  it('toda largura da grade usada pelos campos tem regra no CSS (inclui o 5 do CST) e a de 1100 px também', () => {
    const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');
    for (const n of new Set([...CAMPOS_REGRA.map((c) => c.colunas), 5])) expect(css, `campo-col-${n}`).toContain(`.formulario > .campo.campo-col-${n} { grid-column: span ${n}; }`);
    expect(css).toContain('.formulario > .campo.campo-col-5, .formulario > .campo.campo-col-6 { grid-column: span 6; }');
  });
  it('Excluir manda o updated_at da regra no If-Match, como o PUT', () => {
    expect(pedidoDeExclusao('3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', '2026-11-28T10:00:00.000Z')).toMatchObject({
      metodo: 'DELETE', caminho: '/v1/fiscal/regras/3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', versao: '2026-11-28T10:00:00.000Z',
    });
  });
});
