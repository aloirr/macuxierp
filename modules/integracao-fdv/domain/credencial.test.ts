import { describe, expect, it } from 'vitest';
import { prefixoExibido, validarNomeIntegracao } from './credencial';

describe('prefixo da credencial', () => {
  it('RF-INF-05: prefixo tem no máximo 8 caracteres e no máximo 1/4 da chave', () => {
    expect(prefixoExibido('a'.repeat(32))).toHaveLength(8);
    expect(prefixoExibido('a'.repeat(512))).toHaveLength(8);
    expect(prefixoExibido('abcdefghijklmnop')).toBe('abcd');
    expect(prefixoExibido('abc')).toBe('');
  });
});

describe('validarNomeIntegracao (T-0166, nome editável da integração; RN-INF-05)', () => {
  it('RN-INF-05: tira os espaços das pontas e aceita de 1 a 80 caracteres', () => {
    expect(validarNomeIntegracao('  FDV Matriz  ')).toEqual({ ok: true, nome: 'FDV Matriz' });
    expect(validarNomeIntegracao('a')).toEqual({ ok: true, nome: 'a' });
    expect(validarNomeIntegracao('x'.repeat(80))).toMatchObject({ ok: true });
  });

  it('RN-INF-05: vazio, só espaço, acima de 80 ou com caractere de controle é recusado com mensagem', () => {
    for (const ruim of ['', '   ', 'x'.repeat(81), 'a\nb', 'a\u0000b', 'a\tb']) {
      const r = validarNomeIntegracao(ruim);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.mensagem).toBe('O nome deve ter de 1 a 80 caracteres, sem quebra de linha.');
    }
  });
});
