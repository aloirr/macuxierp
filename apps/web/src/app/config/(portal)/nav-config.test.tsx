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
    expect(h).toMatch(/<a[^>]*aria-current="page"[^>]*>Integração e acesso<\/a>/);
    expect(h).not.toContain('hidden=""');
  });
});
