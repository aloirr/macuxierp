import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/cadastros/clientes' }));

import { MenuUsuario, hrefAlterarSenha } from './menu-usuario';

describe('T-0139: botão do usuário no topo', () => {
  const html = renderToStaticMarkup(<MenuUsuario nome="Ana Souza" empresa="Açaí do Norte Ltda" detalhe="Administrador" hrefPerfil="/perfil" hrefSenha="/senha" comDestino sair={() => undefined} />);
  it('T-0149: nome, empresa embaixo do nome e função embaixo da empresa, sem e-mail; aria-label com os três', () => {
    expect(html).toMatch(/<span class="nome">Ana Souza<\/span><span class="empresa" title="Açaí do Norte Ltda">Açaí do Norte Ltda<\/span><span class="detalhe">Administrador<\/span>/);
    expect(html).toContain('aria-label="Menu do usuário: Ana Souza, Açaí do Norte Ltda, Administrador"');
    expect(html).not.toContain('@');
    expect(html).not.toMatch(/cargo/i);
  });
  it('T-0149: no celular só o avatar fica no botão; empresa e função vão para um cabeçalho informativo da lista, que não é item de menu', () => {
    const cab = /<div role="group" aria-label="Sua conta" class="menu-usuario-cabecalho">(.*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(cab).toContain('Açaí do Norte Ltda');
    expect(cab).toContain('Administrador');
    expect(cab).not.toContain('menuitem');
    expect(html.match(/role="menuitem"/g)).toHaveLength(3); // Ver perfil, Alterar senha, Sair: o cabeçalho fica de fora do teclado
    const css = readFileSync(`${__dirname}/../app/globals.css`, 'utf8');
    expect(css).toMatch(/\.menu-usuario-cabecalho \{ display: none;/);
    expect(css).toMatch(/max-width: 800px\) \{ \.menu-usuario-cabecalho \{ display: flex; \} \.menu-usuario \.identidade, \.menu-usuario \.seta \{ display: none; \}/);
  });
  it('T-0149: sem empresa nem função (/config) não desenha cabeçalho e o aria-label leva só o nome', () => {
    const h = renderToStaticMarkup(<MenuUsuario nome="Ana Souza" hrefPerfil="/config/perfil" hrefSenha="/config/senha" sair={() => undefined} />);
    expect(h).not.toContain('menu-usuario-cabecalho');
    expect(h).not.toContain('class="empresa"');
    expect(h).toContain('aria-label="Menu do usuário: Ana Souza"');
  });
  it('botão com aria-expanded fechado, nome, perfil e iniciais', () => {
    expect(html).toMatch(/aria-haspopup="menu"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*aria-haspopup="menu"/);
    expect(html).toContain('Ana Souza');
    expect(html).toContain('Administrador');
    expect(html).toContain('>AS<');
  });
  it('itens: Ver perfil, Alterar senha (com destino) e Sair, sem Ajuda', () => {
    expect(html).toContain('href="/perfil"');
    expect(html).toContain('href="/senha?destino=%2Fcadastros%2Fclientes"');
    expect(html).toMatch(/type="submit"[^>]*>Sair</);
    expect(html).not.toContain('Ajuda');
    expect(html).not.toContain('Trocar senha');
  });
  it('/config não leva destino', () => {
    expect(hrefAlterarSenha('/plataforma/senha', '/plataforma', false)).toBe('/plataforma/senha');
    expect(hrefAlterarSenha('/senha', '/', true)).toBe('/senha');
  });
});
