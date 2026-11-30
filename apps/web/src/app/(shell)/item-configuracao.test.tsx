import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MENSAGEM_SEM_ACESSO_CONFIG } from '@macuxierp/platform-sdk';

vi.mock('next/navigation', () => ({ usePathname: () => '/', redirect: vi.fn() }));
vi.mock('./entrar-config', () => ({ entrarConfigAction: vi.fn() }));

let NavLateral: typeof import('./nav-lateral').NavLateral;
let Visao: typeof import('./item-configuracao').VisaoItemConfiguracao;
let ROTULO: string;
beforeAll(async () => {
  NavLateral = (await import('./nav-lateral')).NavLateral;
  ({ VisaoItemConfiguracao: Visao, ROTULO_CONFIGURACAO: ROTULO } = await import('./item-configuracao'));
}, 30_000);

describe('C1 (45 A) e T-0152: item do grupo Plataforma no menu do BKO', () => {
  it('aparece só com acesso_config === true, no grupo Plataforma (no fim), como botão (POST); o item "Configuração" e o grupo Conta saíram', () => {
    const com = renderToStaticMarkup(<NavLateral grupos={[]} acessoConfig />);
    expect(com).toMatch(new RegExp(`<button class="item-menu" type="submit"[^>]*>${ROTULO}</button>`));
    expect(com).toMatch(/<span>Plataforma<\/span>/);
    expect(com).not.toContain('Configuração');
    for (const rotulo of ['Empresas', 'Integrações FDV', 'Equipe Macuxi', 'Auditoria']) expect(com).toContain(`>${rotulo}</button>`);
    expect([...com.matchAll(/name="destino" value="([a-z]+)"/g)].map((x) => x[1])).toEqual(['empresas', 'integracoes', 'equipe', 'auditoria']); // só a chave da lista fechada, nunca URL
    expect(com).not.toContain('>Conta<');
    const sem = renderToStaticMarkup(<NavLateral grupos={[]} />);
    expect(sem).not.toContain(ROTULO);
    expect(sem).not.toContain('Plataforma');
  });
  it('a recusa aparece logo abaixo do botão; enviando, o botão fica desabilitado', () => {
    const h = renderToStaticMarkup(<Visao erro={MENSAGEM_SEM_ACESSO_CONFIG} />);
    expect(h.indexOf('</button>')).toBeLessThan(h.indexOf(MENSAGEM_SEM_ACESSO_CONFIG));
    expect(renderToStaticMarkup(<Visao pendente />)).toMatch(/<button[^>]*disabled/);
    expect(renderToStaticMarkup(<Visao />)).not.toContain(MENSAGEM_SEM_ACESSO_CONFIG);
  });
});
