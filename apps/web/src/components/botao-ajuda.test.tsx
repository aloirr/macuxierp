import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BotaoAjuda, ROTULOS_AJUDA } from './botao-ajuda';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

describe('T-0239: BotaoAjuda (?) ao lado do perfil no ERP', () => {
  it('renderiza botão (?) acessível com exatamente 2 opções (Biblioteca de Conhecimento e Acionar suporte técnico)', () => {
    const html = renderToStaticMarkup(<BotaoAjuda />);
    expect(html).toContain('data-testid="botao-ajuda"');
    expect(html).toContain(`aria-label="${ROTULOS_AJUDA.gatilho}"`);
    expect(html).toContain(ROTULOS_AJUDA.biblioteca);
    expect(html).toContain('https://biblioteca.macuxifdv.com.br');
    expect(html).toContain(ROTULOS_AJUDA.suporte);
    expect(html).toContain('href="/suporte"');
    expect(html.match(/role="menuitem"/g)).toHaveLength(2);
    expect(html).not.toMatch(/Resend|Cloudflare|Lightsail|GitHub|AWS/i);
  });
});
