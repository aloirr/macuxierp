import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ApiIndisponivel, DadosInvalidos, NaoAutenticado, SemPermissao } from './api';
import { ROTA_SENHA, TrocarSenhaPendente } from './troca-pendente';
import { TEXTO_SEM_PERMISSAO } from './telas/comum';
import { UUID_COMPLETO } from './uuid';

const redirect = vi.fn((destino: string) => { throw new Error(`REDIRECT:${destino}`); });
vi.mock('next/navigation', () => ({ redirect: (d: string) => redirect(d), notFound: () => { throw new Error('NOT_FOUND'); } }));

const { falhaDaTela } = await import('./falha-tela');

describe('falhaDaTela (RD-2441): uma função para as quatro telas do shell', () => {
  it('sessão vencida e senha provisória viram redirect', () => {
    expect(() => falhaDaTela(new NaoAutenticado())).toThrow('REDIRECT:/sessao/renovar');
    expect(() => falhaDaTela(new TrocarSenhaPendente())).toThrow(`REDIRECT:${ROTA_SENHA}`);
  });
  it('403 vira texto fixo; API fora do ar e resposta inválida viram a tela de indisponível', () => {
    expect(renderToStaticMarkup(falhaDaTela(new SemPermissao()))).toContain(TEXTO_SEM_PERMISSAO);
    expect(renderToStaticMarkup(falhaDaTela(new ApiIndisponivel('x', 'req-abc')))).toContain('req-abc');
    expect(renderToStaticMarkup(falhaDaTela(new DadosInvalidos('x')))).toContain('role="alert"');
  });
  it('erro desconhecido sobe', () => {
    expect(() => falhaDaTela(new Error('bug'))).toThrow('bug');
  });
});

describe('UUID_COMPLETO (RD-2441)', () => {
  it('aceita só o UUID inteiro', () => {
    expect(UUID_COMPLETO.test('3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70')).toBe(true);
    expect(UUID_COMPLETO.test('3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70/x')).toBe(false);
    expect(UUID_COMPLETO.test('abc')).toBe(false);
  });
});
