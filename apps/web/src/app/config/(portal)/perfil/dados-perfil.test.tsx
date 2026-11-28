import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DadosPerfil } from './dados-perfil';

describe('Meu perfil (T-0139)', () => {
  it('mostra o e-mail do superadmin, só leitura, na grade de 12 colunas', () => {
    const h = renderToStaticMarkup(<DadosPerfil nome="Ana Souza" email="ana@exemplo.test" />);
    expect(h).toContain('<dt>E-mail</dt><dd>ana@exemplo.test</dd>');
    expect(h).toContain('dados-12');
    expect(h).not.toMatch(/<input|<button/);
  });
  it('sem o campo e-mail a linha não aparece', () => {
    const h = renderToStaticMarkup(<DadosPerfil nome="Ana Souza" />);
    expect(h).not.toContain('E-mail');
    expect(h).toContain('<dt>Nome</dt><dd>Ana Souza</dd>');
  });
});
