import { describe, expect, it } from 'vitest';
import { cargaConcluidaSemErro } from './fechar-erros';

const ok = { status: 'concluido' as const, modo: 'delta' as const, sessaoUltimo: null, comErroNoHub: 0, listaCortada: false, invalidas: 0, retidas: 0 };

describe('cargaConcluidaSemErro (TST-0017, RN-INF-14)', () => {
  it('RN-INF-14: delta concluído, sem erro do Hub, sem inválidas e sem retidas fecha os erros reavaliados', () => {
    expect(cargaConcluidaSemErro(ok)).toBe(true);
  });

  it('RN-INF-14: carga completa só conta na última parte da sessão', () => {
    expect(cargaConcluidaSemErro({ ...ok, modo: 'completo', sessaoUltimo: true })).toBe(true);
    expect(cargaConcluidaSemErro({ ...ok, modo: 'completo', sessaoUltimo: false })).toBe(false);
    expect(cargaConcluidaSemErro({ ...ok, modo: 'completo', sessaoUltimo: null })).toBe(false);
  });

  it('RN-INF-14: lote com erro por linha, concluído com erros ou falhado não fecha nada', () => {
    expect(cargaConcluidaSemErro({ ...ok, status: 'concluido_com_erros' })).toBe(false);
    expect(cargaConcluidaSemErro({ ...ok, status: 'falhou' })).toBe(false);
    expect(cargaConcluidaSemErro({ ...ok, comErroNoHub: 1 })).toBe(false);
    expect(cargaConcluidaSemErro({ ...ok, listaCortada: true })).toBe(false);
  });

  it('RN-INF-14: linha inválida ou retida na montagem mantém os erros abertos', () => {
    expect(cargaConcluidaSemErro({ ...ok, invalidas: 1 })).toBe(false);
    expect(cargaConcluidaSemErro({ ...ok, retidas: 2 })).toBe(false);
  });
});
