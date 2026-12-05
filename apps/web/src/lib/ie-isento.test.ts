import { describe, expect, it } from 'vitest';
import {
  alternarIsentoNoFormulario,
  ehIeIsento,
  ieEstaIsenta,
  trocarIndIeDestNoFormulario,
} from './ie-isento';

describe('ie-isento (sincronização IE + checkbox Isento + ind_ie_dest)', () => {
  it('identifica IE isenta sem diferenciar maiúsculas/minúsculas ou espaços', () => {
    expect(ehIeIsento('ISENTO')).toBe(true);
    expect(ehIeIsento('  isento  ')).toBe(true);
    expect(ehIeIsento('Isento')).toBe(true);
    expect(ehIeIsento('012345679')).toBe(false);
    expect(ehIeIsento('')).toBe(false);
    expect(ehIeIsento(null)).toBe(false);
  });

  it('inicia marcado quando ie é ISENTO ou quando ind_ie_dest é 2', () => {
    expect(ieEstaIsenta({ ie: 'isento', ind_ie_dest: '1' }, true)).toBe(true);
    expect(ieEstaIsenta({ ie: '', ind_ie_dest: '2' }, true)).toBe(true);
    expect(ieEstaIsenta({ ie: '012345679', ind_ie_dest: '1' }, true)).toBe(false);
    expect(ieEstaIsenta({ ie: '', ind_ie_dest: '9' }, true)).toBe(false);
    expect(ieEstaIsenta({ ie: 'ISENTO' }, false)).toBe(true);
    expect(ieEstaIsenta({ ie: '' }, false)).toBe(false);
  });

  it('marcar Isento preenche ISENTO, guarda IE anterior e sincroniza ind_ie_dest = 2 em Clientes', () => {
    const marcado = alternarIsentoNoFormulario({ ie: '012345679', ind_ie_dest: '1' }, true, '', true);
    expect(marcado.proximo).toEqual({ ie: 'ISENTO', ind_ie_dest: '2' });
    expect(marcado.novaIeAnterior).toBe('012345679');

    const desmarcado = alternarIsentoNoFormulario(marcado.proximo, false, marcado.novaIeAnterior, true);
    expect(desmarcado.proximo).toEqual({ ie: '012345679', ind_ie_dest: '1' });
  });

  it('desmarcar Isento sem IE anterior limpa o campo e ajusta ind_ie_dest de 2 para 1', () => {
    const desmarcado = alternarIsentoNoFormulario({ ie: 'ISENTO', ind_ie_dest: '2' }, false, '', true);
    expect(desmarcado.proximo).toEqual({ ie: '', ind_ie_dest: '1' });
  });

  it('na Ficha da Empresa (sem ind_ie_dest) marca e desmarca restaurando a IE anterior', () => {
    const m = alternarIsentoNoFormulario({ ie: '123456789' }, true, '', false);
    expect(m.proximo).toEqual({ ie: 'ISENTO' });
    expect(m.proximo).not.toHaveProperty('ind_ie_dest');
    const d = alternarIsentoNoFormulario(m.proximo, false, m.novaIeAnterior, false);
    expect(d.proximo).toEqual({ ie: '123456789' });
  });

  it('alterar ind_ie_dest manualmente para 2 preenche ISENTO; voltar para 1 restaura IE anterior; 9 limpa ISENTO', () => {
    const para2 = trocarIndIeDestNoFormulario({ ie: '012345679', ind_ie_dest: '1' }, '2', '');
    expect(para2.proximo).toEqual({ ie: 'ISENTO', ind_ie_dest: '2' });
    expect(para2.novaIeAnterior).toBe('012345679');

    const volta1 = trocarIndIeDestNoFormulario(para2.proximo, '1', para2.novaIeAnterior);
    expect(volta1.proximo).toEqual({ ie: '012345679', ind_ie_dest: '1' });

    const para9 = trocarIndIeDestNoFormulario({ ie: 'ISENTO', ind_ie_dest: '2' }, '9', '');
    expect(para9.proximo).toEqual({ ie: '', ind_ie_dest: '9' });
  });
});
