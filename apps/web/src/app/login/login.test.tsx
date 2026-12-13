import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const redirect = vi.hoisted(() => vi.fn((c: string) => { throw new Error(`REDIRECT ${c}`); }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('./entrar', () => ({ entrarAction: vi.fn() }));
vi.mock('./esqueci', () => ({ pedirEsqueciAction: vi.fn() }));

import { FormularioLogin, VisaoLogin } from './formulario';
import { resultadoErro } from '@/lib/resultado-acao';
import { MENSAGEM_LOGIN_INVALIDO } from '@macuxierp/platform-sdk';

const vazio = { email: '', senha: '' };

function listarTsx(dir: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) saida.push(...listarTsx(caminho));
    else if (entrada.name.endsWith('.tsx') && !entrada.name.endsWith('.test.tsx')) saida.push(caminho);
  }
  return saida;
}

function extrairTagsForm(conteudo: string): string[] {
  const tags: string[] = [];
  for (const m of conteudo.matchAll(/<form\b/g)) {
    const ini = (m.index ?? 0) + m[0].length;
    let chaves = 0;
    for (let i = ini; i < conteudo.length; i++) {
      const ch = conteudo[i];
      if (ch === '{') chaves++;
      else if (ch === '}') chaves = Math.max(0, chaves - 1);
      else if (ch === '>' && chaves === 0) {
        tags.push(conteudo.slice(ini, i));
        break;
      }
    }
  }
  return tags;
}

describe('tela única de login (T-0076)', () => {
  it('dois campos (E-mail e Senha) na ordem, olho só na senha, Entrar, sem campo de empresa (ADR 0021)', () => {
    const h = renderToStaticMarkup(<VisaoLogin valores={vazio} />);
    const pos = ['E-mail', 'Senha', 'Entrar'].map((t) => h.indexOf(t));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(h).not.toMatch(/empresa/i);
    expect(h).not.toContain('Código');
    expect(h).not.toContain('name="empresa"');
    expect(h).toContain('type="email"');
    expect(h).toContain('autoComplete="username"');
    expect(h).toContain('type="password"');
    expect(h.match(/aria-label="Mostrar senha"/g)).toHaveLength(1);
    expect(h).not.toContain('aria-pressed');
    expect(h).toContain('autoComplete="current-password"');
    expect(h).toContain('id="login-senha"');
    expect(h).not.toContain('Sou de uma empresa');
    expect(h.toUpperCase()).not.toContain('MACUXI');
  });
  it('olho do CampoSenha (T-0094): alterna rótulo e tipo; o clique chama aoAlternarSenha', () => {
    const visivel = renderToStaticMarkup(<VisaoLogin valores={vazio} senhaVisivel />);
    expect(visivel).toMatch(/<input[^>]*id="login-senha"[^>]*type="text"|<input[^>]*type="text"[^>]*id="login-senha"/);
    const alternar = vi.fn();
    const arvore = VisaoLogin({ valores: vazio, aoAlternarSenha: alternar });
    const achar = (n: unknown): { props: { aoAlternar?: () => void } } | undefined => {
      if (!n || typeof n !== 'object') return undefined;
      const el = n as { type?: { name?: string }; props?: { children?: unknown } };
      if (el.type?.name === 'CampoSenha') return n as { props: { aoAlternar?: () => void } };
      return [el.props?.children].flat(Infinity).map(achar).find(Boolean);
    };
    achar(arvore)?.props.aoAlternar?.();
    expect(alternar).toHaveBeenCalledTimes(1);
  });
  it('estados: carregando, erro de login (role alert, neutro), erro de campo por aria', () => {
    expect(renderToStaticMarkup(<VisaoLogin valores={vazio} pendente />)).toMatch(/disabled=""[^>]*>Entrando…/);
    expect(renderToStaticMarkup(<VisaoLogin valores={vazio} pendente />)).toContain('aria-busy="true"');
    const e = renderToStaticMarkup(<VisaoLogin valores={vazio} resultado={resultadoErro(MENSAGEM_LOGIN_INVALIDO)} />);
    expect(e).toContain('role="alert"');
    expect(e).toContain(MENSAGEM_LOGIN_INVALIDO);
    const c = renderToStaticMarkup(<VisaoLogin valores={vazio} erros={{ email: 'Informe o e-mail.', senha: 'Informe a senha.' }} />);
    expect(c).toContain('class="erro-campo" id="login-erro-email"');
    expect(c).toContain('aria-describedby="login-erro-email"');
    expect(c).toContain('aria-invalid="true"');
    expect(c).toContain('Informe a senha.');
  });
  it('36 A: o erro do Entrar fica logo abaixo do botão, no ResultadoAcao, e não no topo do formulário', () => {
    const h = renderToStaticMarkup(<VisaoLogin valores={vazio} resultado={resultadoErro(MENSAGEM_LOGIN_INVALIDO)} />);
    const botao = h.indexOf('>Entrar</button>');
    expect(botao).toBeGreaterThan(0);
    expect(h.indexOf(MENSAGEM_LOGIN_INVALIDO)).toBeGreaterThan(botao);
    expect(h).not.toContain('class="erro"');
    expect(h).toMatch(/<div role="alert"[^>]*><div style=[^>]*><span>E-mail ou senha inválidos\.<\/span>/);
  });
  it('a senha nunca vem preenchida do servidor; o e-mail vindo do link preenche', () => {
    const h = renderToStaticMarkup(<VisaoLogin valores={{ email: 'ana@exemplo.com.br', senha: '' }} />);
    expect(h).toContain('value="ana@exemplo.com.br"');
    expect(h).not.toMatch(/type="password"[^>]*value="[^"]/);
  });
  it('nenhum storage, cookie ou URL no formulário', () => {
    const src = readFileSync(new URL('./formulario.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/localStorage|sessionStorage|document\.cookie|searchParams|router\.(push|replace)/);
  });
  it('ACH-3B-01: o form de login em SSR exige method="post" (jamais GET) para nunca expor senha na query string', () => {
    for (const html of [
      renderToStaticMarkup(<VisaoLogin valores={vazio} />),
      renderToStaticMarkup(<FormularioLogin esqueciDisponivel />),
    ]) {
      const forms = [...html.matchAll(/<form\b([^>]*)>/gi)];
      expect(forms.length).toBeGreaterThan(0);
      for (const [, attrs] of forms) {
        expect(attrs).toMatch(/\bmethod="post"/i);
        expect(attrs).not.toMatch(/\bmethod="get"/i);
      }
      // Garante que o input de senha está encapsulado dentro de <form method="post">
      expect(html).toMatch(/<form\b[^>]*\bmethod="post"[^>]*>[\s\S]*type="password"[\s\S]*<\/form>/i);
    }
  });
  it('ACH-3B-01: nenhum formulário com campo de senha em apps/web/src pode omitir method="post" ou usar GET', () => {
    const raizSrc = fileURLToPath(new URL('../..', import.meta.url));
    const violacoes: string[] = [];
    for (const arquivo of listarTsx(raizSrc)) {
      const conteudo = readFileSync(arquivo, 'utf8');
      const temCampoSenha = /type=(?:"password"|'password'|\{[^}]*'password')|<CampoSenha\b/.test(conteudo);
      if (!temCampoSenha) continue;
      for (const attrs of extrairTagsForm(conteudo)) {
        const usaPost = /\bmethod=["']post["']/i.test(attrs);
        const usaActionFuncao = /\baction=\{(?!\s*["'])/.test(attrs);
        const usaGet = /\bmethod=["']get["']/i.test(attrs);
        if (usaGet || (!usaPost && !usaActionFuncao)) {
          violacoes.push(`${arquivo}: <form${attrs}>`);
        }
      }
    }
    expect(violacoes).toEqual([]);
  });
  it('a página mostra o link só com a situação do servidor', async () => {
    vi.resetModules();
    const situacao = vi.fn();
    vi.doMock('@/lib/esqueci-api', () => ({ lerSituacaoEsqueci: situacao }));
    const { TelaLogin } = await import('./tela');
    situacao.mockResolvedValue(true);
    expect(renderToStaticMarkup(await TelaLogin())).toContain('Esqueci a senha');
    situacao.mockResolvedValue(false);
    const h = renderToStaticMarkup(await TelaLogin());
    expect(h).not.toContain('Esqueci a senha');
    expect(h).toContain('Acesse sua conta');
    vi.doUnmock('@/lib/esqueci-api');
  });
});
