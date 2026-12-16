import { MENSAGEM_ESQUECI_NEUTRA } from '@macuxierp/platform-sdk';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ComEsqueciSenha, PainelEsqueciVisao, estadoDe, retornoDe } from './esqueci-senha';
import { FormularioLogin } from '@/app/login/formulario';
import { validarCampos } from '@/lib/login-regras';

vi.mock('@/app/login/entrar', () => ({ entrarAction: vi.fn() }));
vi.mock('@/app/login/esqueci', () => ({ consultarEsqueciAction: vi.fn(), pedirEsqueciAction: vi.fn() }));

const form = { fase: 'form', erros: {} } as const;

describe('painel Esqueci a senha (RN-CORE-13 + 3 etapas)', () => {
  it('agrupa a ação principal e o retorno dentro de cada formulário de acesso', () => {
    const entrada = renderToStaticMarkup(<FormularioLogin esqueciDisponivel />);
    expect(entrada).toMatch(/class="acoes-do-login"><button[^>]*type="submit"[^>]*>Entrar<\/button><button[^>]*type="button"[^>]*>Esqueci a senha<\/button>/);
    const passo1 = renderToStaticMarkup(<PainelEsqueciVisao estado={form} />);
    expect(passo1).toMatch(/class="acoes-do-login"><button[^>]*type="submit"[^>]*>Continuar<\/button><button[^>]*type="button"[^>]*>Voltar para entrar<\/button>/);
    const passoA = renderToStaticMarkup(<PainelEsqueciVisao estado={{ fase: 'form', passo: 'confirmar_email', emailMascarado: 'a***@exemplo.com.br', erros: {} }} />);
    expect(passoA).toContain('a***@exemplo.com.br');
    expect(passoA).toContain('Repita o e-mail de recuperação');
    expect(passoA).toContain('Enviar senha temporária');
    const passoB = renderToStaticMarkup(<PainelEsqueciVisao estado={{ fase: 'form', passo: 'cadastrar_recuperacao', possuiDataNascimento: true, erros: {} }} />);
    expect(passoB).toContain('Data de nascimento');
    expect(passoB).toContain('DD/MM/AAAA');
    expect(passoB).toContain('E-mail pessoal de recuperação');
    expect(passoB).toContain('Validar e enviar senha temporária');
  });
  it('36 A: o erro do envio fica logo abaixo do botão, não no topo do formulário', () => {
    const h = renderToStaticMarkup(<PainelEsqueciVisao estado={estadoDe({ tipo: 'erro', texto: 'x' })} resultado={retornoDe({ tipo: 'erro', texto: 'Não foi possível enviar. Tente de novo.' })} />);
    expect(h.indexOf('Não foi possível enviar. Tente de novo.')).toBeGreaterThan(h.indexOf('</button>'));
    expect(h).not.toContain('class="erro"');
  });
  it('confirmação (T-0111) neutra, em aviso verde com role=status, sem formulário e com "Voltar para entrar"', () => {
    const h = renderToStaticMarkup(<PainelEsqueciVisao estado={estadoDe({ tipo: 'ok' })} />);
    expect(h).toContain('role="status"');
    expect(h).toContain('aviso-sucesso');
    expect(h).toContain(MENSAGEM_ESQUECI_NEUTRA);
    expect(MENSAGEM_ESQUECI_NEUTRA).toBe('Se o e-mail estiver cadastrado, enviamos as instruções.');
    expect(h).not.toContain('<form');
    expect(h).toContain('Voltar para entrar');
  });
  it('limite: mostra o texto da API e mantém o formulário', () => {
    const h = renderToStaticMarkup(
      <PainelEsqueciVisao
        estado={estadoDe({ tipo: 'limite', texto: 'x' }, { passo: 'confirmar_email', emailMascarado: 'a***@exemplo.com.br' })}
        resultado={retornoDe({ tipo: 'limite', texto: 'Muitas tentativas. Tente de novo em 3 minutos.' })}
      />,
    );
    expect(h).toContain('Muitas tentativas. Tente de novo em 3 minutos.');
    expect(h).toContain('<form');
    expect(h).toContain('Enviar senha temporária');
  });
  it('erros de campo abaixo do campo, ligados por aria', () => {
    const erros = validarCampos(['email'], { email: 'x' });
    const h = renderToStaticMarkup(<PainelEsqueciVisao estado={{ fase: 'form', erros }} />);
    expect(h).toContain('E-mail inválido. Confira o endereço.');
    expect(h).toContain('aria-describedby="esqueci-erro-email"');
    expect(h).toContain('aria-invalid="true"');
  });
  it('painel (ADR 0021): só o E-mail no passo 1, sem campo de empresa nem código', () => {
    const h = renderToStaticMarkup(<PainelEsqueciVisao estado={form} valores={{ email: 'ana@exemplo.com.br' }} />);
    expect(h).not.toMatch(/empresa|código/i);
    expect(h).not.toContain('name="empresa"');
    expect(h).toContain('value="ana@exemplo.com.br"');
    expect(h).toContain('name="email"');
    expect(h.toUpperCase()).not.toContain('MACUXI');
  });
  it('ACH-3B-01: o formulário de recuperação em SSR usa method="post" e jamais GET', () => {
    const h = renderToStaticMarkup(<PainelEsqueciVisao estado={form} />);
    expect(h).toMatch(/<form\b[^>]*\bmethod="post"/i);
    expect(h).not.toMatch(/\bmethod="get"/i);
  });
});

describe('título único (h1) por estado', () => {
  const titulos = (h: string) => [...h.matchAll(/<h([1-6])[^>]*>([^<]*)</g)].map((m) => `h${m[1]}:${m[2]}`);
  it('painel (formulário e confirmação) não tem título próprio', () => {
    expect(titulos(renderToStaticMarkup(<PainelEsqueciVisao estado={form} />))).toEqual([]);
    expect(titulos(renderToStaticMarkup(<PainelEsqueciVisao estado={{ fase: 'confirmado', erros: {} }} />))).toEqual([]);
  });
  it('login fechado: um h1 "Acesse sua conta"', () => {
    expect(titulos(renderToStaticMarkup(<FormularioLogin esqueciDisponivel />))).toEqual(['h1:Acesse sua conta']);
  });
  it('painel aberto: um h1 "Recuperar a senha" (form e confirmação)', async () => {
    vi.resetModules();
    vi.doMock('react', async (orig) => {
      const r = await orig<typeof import('react')>();
      return { ...r, default: r, useState: ((i: unknown) => (i === false ? [true, () => {}] : r.useState(i))) as typeof r.useState };
    });
    const { FormularioLogin: F } = await import('@/app/login/formulario');
    expect(titulos(renderToStaticMarkup(<F esqueciDisponivel />))).toContain('h1:Recuperar a senha');
    vi.doUnmock('react');
  });
});

describe('link na tela única', () => {
  it('oculto quando indisponível, visível quando disponível', () => {
    const off = renderToStaticMarkup(<FormularioLogin esqueciDisponivel={false} />);
    const on = renderToStaticMarkup(<FormularioLogin esqueciDisponivel />);
    expect(off).not.toContain('Esqueci a senha');
    expect(on).toContain('Esqueci a senha');
    expect(renderToStaticMarkup(<FormularioLogin />)).not.toContain('Esqueci a senha');
  });
  it('ComEsqueciSenha sem disponibilidade só renderiza o filho', () => {
    expect(renderToStaticMarkup(<ComEsqueciSenha disponivel={false}><i>f</i></ComEsqueciSenha>)).toBe('<i>f</i>');
  });
  it('o painel não usa storage, cookie nem URL', () => {
    for (const f of ['./esqueci-senha.tsx', '../lib/esqueci-resultado.ts', '../lib/esqueci-api.ts']) {
      expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(/localStorage|sessionStorage|document\.cookie|gravarCodigo|searchParams|router\.(push|replace)|\?email=/);
    }
  });
});
