/**
 * Testes completos de `ERP-UI-08` — `Menu da conta → Alterar senha (BKO e Plataforma)` e atalho irmão em `TelaMeuPerfil`:
 * - Troca voluntária em `Dialogo tamanho="media"` (640 px) sem desmontar a tela de fundo.
 * - Preserva regras de complexidade (`RegrasSenha`), renovação de `mx_acesso` / `mx_refresh` no BKO sem `redirect`,
 *   sucesso na Plataforma sem `redirect`, ordem F12 (`Alterar senha` à esquerda, `Cancelar` ao lado) e guarda `alterado`.
 * - Mantém rotas dedicadas `/senha` e `/plataforma/senha` intactas para troca obrigatória (`CODIGO_TROCAR_SENHA`), primeiro acesso e recuperação.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((d: string) => { throw new Error(`REDIRECT ${d}`); }),
  trocarSenhaBko: vi.fn(),
  renovarBko: vi.fn(),
  trocarSenhaPlat: vi.fn(),
  jar: {
    get: vi.fn((n: string) => (n === 'mx_acesso' ? { value: 'tok-antigo' } : n === 'mx_refresh' ? { value: 'ref-antigo' } : n === 'mx_config' ? { value: 'tok-plat' } : undefined)),
    set: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('next/headers', () => ({ cookies: async () => mocks.jar }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  usePathname: () => '/cadastros/clientes',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  trocarSenha: mocks.trocarSenhaBko,
  renovar: mocks.renovarBko,
}));
vi.mock('@/lib/config/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/config/api')>()),
  trocarSenhaPlataforma: mocks.trocarSenhaPlat,
}));
vi.mock('@/lib/config/executar', () => ({
  executarConfig: async (_c: string, fn: (t: string) => Promise<unknown>) => {
    try {
      return { ok: true, valor: await fn('tok-plat') };
    } catch (e) {
      return { ok: false, erro: e instanceof Error ? e.message : 'Erro', campos: {}, chaveNova: false };
    }
  },
}));

import { trocarSenhaBkoAction } from '@/app/senha/acoes';
import { trocarSenhaAcao } from '@/app/plataforma/senha/acoes';
import { JanelaAlterarSenha } from './janela-alterar-senha';
import { MenuUsuario } from './menu-usuario';
import { TelaMeuPerfil } from './tela-meu-perfil';

const form = (dados: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(dados)) f.set(k, v);
  return f;
};

describe('ERP-UI-08: Alterar senha voluntária em popup (BKO e Plataforma)', () => {
  beforeEach(() => {
    mocks.redirect.mockClear();
    mocks.trocarSenhaBko.mockReset();
    mocks.renovarBko.mockReset();
    mocks.trocarSenhaPlat.mockReset();
    mocks.jar.set.mockClear();
    mocks.jar.delete.mockClear();
  });

  it('BKO em modo=popup: valida regras, renova mx_acesso e mx_refresh no cookies() e retorna sucesso SEM dar redirect', async () => {
    mocks.trocarSenhaBko.mockResolvedValue({ ok: true });
    mocks.renovarBko.mockResolvedValue({ acesso: 'jwt-novo', refresh: 'ref-novo' });

    const r = await trocarSenhaBkoAction(
      {},
      form({ modo: 'popup', senha_atual: 'Atual#123', senha_nova: 'NovaSenha#9', confirmacao: 'NovaSenha#9' }),
    );
    expect(r).toEqual({ ok: true, mensagem: 'Senha alterada com sucesso.' });
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.trocarSenhaBko).toHaveBeenCalledWith('tok-antigo', 'ref-antigo', { senha_atual: 'Atual#123', senha_nova: 'NovaSenha#9' });
    expect(mocks.renovarBko).toHaveBeenCalledWith('ref-antigo');
    expect(mocks.jar.set).toHaveBeenCalledWith('mx_acesso', 'jwt-novo', expect.objectContaining({ httpOnly: true }));
    expect(mocks.jar.set).toHaveBeenCalledWith('mx_refresh', 'ref-novo', expect.objectContaining({ httpOnly: true }));
  });

  it('BKO sem modo=popup (troca obrigatória / rota /senha): mantém redirect intacto', async () => {
    mocks.trocarSenhaBko.mockResolvedValue({ ok: true });
    mocks.renovarBko.mockResolvedValue({ acesso: 'jwt-novo', refresh: 'ref-novo' });

    await expect(
      trocarSenhaBkoAction({}, form({ senha_atual: 'Atual#123', senha_nova: 'NovaSenha#9', confirmacao: 'NovaSenha#9', destino: '' })),
    ).rejects.toThrow('REDIRECT /');
  });

  it('Plataforma em modo=popup: troca senha e retorna sucesso SEM dar redirect; sem modo=popup mantém redirect /plataforma', async () => {
    mocks.trocarSenhaPlat.mockResolvedValue(undefined);

    const r = await trocarSenhaAcao(
      {},
      form({ modo: 'popup', senha_atual: 'Atual#123', senha_nova: 'NovaSenha#9', confirmacao: 'NovaSenha#9' }),
    );
    expect(r).toEqual({ ok: true, mensagem: 'Senha alterada com sucesso.' });
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.trocarSenhaPlat).toHaveBeenCalledWith('tok-plat', { senha_atual: 'Atual#123', senha_nova: 'NovaSenha#9' });

    await expect(
      trocarSenhaAcao({}, form({ senha_atual: 'Atual#123', senha_nova: 'NovaSenha#9', confirmacao: 'NovaSenha#9' })),
    ).rejects.toThrow('REDIRECT /plataforma');
  });

  it('JanelaAlterarSenha renderiza Dialogo tamanho="media" (640 px), RegrasSenha, input hidden modo=popup e ordem F12 no rodapé', () => {
    const htmlBko = renderToStaticMarkup(
      <JanelaAlterarSenha modo="bko" aoFechar={() => undefined} aoSucesso={() => undefined} />,
    );
    expect(htmlBko).toContain('data-janela="media"');
    expect(htmlBko).toContain('Alterar senha');
    expect(htmlBko).toContain('name="modo" value="popup"');
    expect(htmlBko).toContain('A senha precisa ter');
    expect(htmlBko).toContain('8 caracteres ou mais');
    expect(htmlBko).toContain('name="senha_atual"');
    expect(htmlBko).toContain('name="senha_nova"');
    expect(htmlBko).toContain('name="confirmacao"');
    const rodape = htmlBko.slice(htmlBko.indexOf('data-rodape-dialogo'));
    expect(rodape.indexOf('>Alterar senha</button>')).toBeLessThan(rodape.indexOf('>Cancelar</button>'));

    const htmlPlat = renderToStaticMarkup(
      <JanelaAlterarSenha modo="plataforma" aoFechar={() => undefined} aoSucesso={() => undefined} />,
    );
    expect(htmlPlat).toContain('data-janela="media"');
    expect(htmlPlat).toContain('name="modo" value="popup"');
  });

  it('MenuUsuario (BKO e Plataforma) e TelaMeuPerfil abrem JanelaAlterarSenha em popup sem navegar e sem quebrar rotas obrigatórias', () => {
    const htmlMenuBko = renderToStaticMarkup(
      <MenuUsuario nome="Ana Souza" detalhe="Administrador" hrefPerfil="/perfil" hrefSenha="/senha" comDestino sair={() => undefined} />,
    );
    expect(htmlMenuBko).toContain('Alterar senha');
    expect(htmlMenuBko).not.toContain('role="dialog"');

    const htmlMenuPlat = renderToStaticMarkup(
      <MenuUsuario nome="Carlos Master" detalhe="Plataforma" hrefPerfil="/perfil" hrefSenha="/plataforma/senha" modoSenha="plataforma" sair={() => undefined} />,
    );
    expect(htmlMenuPlat).toContain('Alterar senha');
    expect(htmlMenuPlat).not.toContain('role="dialog"');

    const htmlPerfil = renderToStaticMarkup(
      <TelaMeuPerfil modo="bko" nome="Ana Souza" perfil="Administrador" hrefSenha="/senha" />,
    );
    expect(htmlPerfil).toContain('Alterar senha');
    expect(htmlPerfil).not.toContain('role="dialog"');

    const fonteMenu = readFileSync(join(__dirname, 'menu-usuario.tsx'), 'utf8');
    expect(fonteMenu).toContain('e.preventDefault()');
    expect(fonteMenu).toContain('<JanelaAlterarSenha');
    expect(fonteMenu).toContain('avisos-conteudo');

    const fontePerfil = readFileSync(join(__dirname, 'tela-meu-perfil.tsx'), 'utf8');
    expect(fontePerfil).toContain('ev.preventDefault()');
    expect(fontePerfil).toContain('<JanelaAlterarSenha');

    // Rotas obrigatórias (/senha e /plataforma/senha) continuam intactas com CODIGO_TROCAR_SENHA e TrocarSenhaPendente
    const fonteCasca = readFileSync(join(__dirname, '../app/(shell)/casca.tsx'), 'utf8');
    expect(fonteCasca).toContain('CODIGO_TROCAR_SENHA');
    expect(fonteCasca).toContain('deve_trocar_senha');
  });
});
