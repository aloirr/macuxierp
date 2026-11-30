import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

let caminho = '/config';
vi.mock('next/navigation', () => ({ usePathname: () => caminho }));

import { NavConfig } from './nav-config';

describe('NavConfig (T-0140)', () => {
  it('na lista de empresas: Empresas ativo e Integrações fechado, com ">" e a lista escondida', () => {
    caminho = '/config';
    const h = renderToStaticMarkup(<NavConfig />);
    expect(h).toMatch(/<a[^>]*aria-current="page"[^>]*>Empresas<\/a>/);
    expect(h).toMatch(/aria-expanded="false"[^>]*><span>Integrações<\/span><span class="seta" aria-hidden="true">›<\/span>/);
    expect(h).toMatch(/<ul id="menu-config-lista-integracoes" hidden="">/);
  });
  it('na Integração do FDV: grupo e subgrupo abertos, com "⌄", e o item atual marcado', () => {
    caminho = '/config/integracoes/fdv';
    const h = renderToStaticMarkup(<NavConfig />);
    expect(h).toMatch(/aria-expanded="true"[^>]*><span>Integrações<\/span><span class="seta" aria-hidden="true">⌄<\/span>/);
    expect(h).toMatch(/aria-expanded="true"[^>]*><span>Macuxi FDV<\/span><span class="seta" aria-hidden="true">⌄<\/span>/);
    expect(h).toMatch(/<a[^>]*aria-current="page"[^>]*>Integração<\/a>/);
    expect(h.match(/hidden=""/g)).toHaveLength(1); // só o grupo Acesso segue fechado
  });
  it('Acesso é grupo depois de Integrações, com Usuários e Auditoria; Usuários ativo (inclusive no cadastro e na edição) e o grupo aberto', () => {
    caminho = '/config/acesso';
    const h = renderToStaticMarkup(<NavConfig perfil="superadmin" />);
    expect(h.indexOf('<span>Acesso</span>')).toBeGreaterThan(h.indexOf('menu-config-lista-integracoes'));
    expect(h).toMatch(/aria-expanded="true"[^>]*><span>Acesso<\/span><span class="seta" aria-hidden="true">⌄<\/span>/);
    expect(h).toMatch(/<a[^>]*aria-current="page"[^>]*>Usuários<\/a>/);
    expect(h).toMatch(/<a[^>]*href="\/config\/acesso\/auditoria"[^>]*>Auditoria<\/a>/);
    caminho = '/config/acesso/novo';
    expect(renderToStaticMarkup(<NavConfig perfil="superadmin" />)).toMatch(/<a[^>]*aria-current="page"[^>]*>Usuários<\/a>/);
    caminho = '/config/acesso/auditoria';
    expect(renderToStaticMarkup(<NavConfig perfil="superadmin" />)).toMatch(/<a[^>]*aria-current="page"[^>]*>Auditoria<\/a>/);
  });
  it('Consulta de equipe: só Acesso > Usuários; Empresas, Integrações e Auditoria somem', () => {
    caminho = '/config/acesso';
    const h = renderToStaticMarkup(<NavConfig permissoes={['plataforma.acesso']} perfil="consulta_equipe" />);
    expect(h).toContain('>Usuários<');
    expect(h).not.toMatch(/Empresas|Integrações|Auditoria/);
  });
  it('sem a permissão plataforma.acesso o grupo some; sem o campo (API anterior) o menu é o de antes, sem Auditoria', () => {
    caminho = '/config';
    expect(renderToStaticMarkup(<NavConfig permissoes={['plataforma.empresas']} />)).not.toContain('Acesso');
    const antiga = renderToStaticMarkup(<NavConfig />);
    expect(antiga).toContain('>Usuários<');
    expect(antiga).not.toContain('Auditoria');
  });
});
