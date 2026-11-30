import { describe, expect, it } from 'vitest';
import {
  avaliarPublicacao,
  codificarCursorNotificacao,
  contarNaoLidas,
  decodificarCursorNotificacao,
  ehTipoDoSino,
  idsParaMarcarLidas,
  limiteDeNotificacoes,
  paginarNotificacoes,
  type PublicacaoEntrada,
} from './notificacoes';

const BOA: PublicacaoEntrada = { tipo: 'versao', titulo: 'Macuxi ERP v0.3.38', texto: 'Sino de notificações e rodapé legal.', link: '/notificacoes' };
const U1 = '11111111-1111-4111-8111-111111111111';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const n = (i: number, extra: Partial<{ publicado_em: Date; lida: boolean; retirada: boolean }> = {}) => ({
  id: id(i),
  publicado_em: new Date(Date.UTC(2026, 10, 30, 12, i)),
  lida: false,
  retirada: false,
  ...extra,
});

describe('RN-CORE-48: conteúdo do sino', () => {
  it('RN-CORE-48: aceita só lancamento, versao e aviso', () => {
    for (const t of ['lancamento', 'versao', 'aviso']) expect(ehTipoDoSino(t)).toBe(true);
  });
  it('RN-CORE-48: pendência operacional (integração, fila, certificado) não vai para o sino', () => {
    for (const t of ['integracao', 'fila', 'certificado', 'pendencia', '', 'AVISO']) expect(ehTipoDoSino(t)).toBe(false);
    const r = avaliarPublicacao({ ...BOA, tipo: 'certificado' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violacoes[0]).toMatchObject({ campo: 'tipo', rn: 'RN-CORE-48' });
  });
});

describe('RN-CORE-49: validação da publicação', () => {
  it('RN-CORE-49: aceita publicação dentro dos limites, com link interno ou https', () => {
    expect(avaliarPublicacao(BOA).ok).toBe(true);
    expect(avaliarPublicacao({ ...BOA, link: 'https://macuxifdv.com.br/download' }).ok).toBe(true);
    expect(avaliarPublicacao({ ...BOA, link: null, texto: '' }).ok).toBe(true);
  });
  it('RN-CORE-49: título de 1 a 80 e texto até 280 caracteres', () => {
    expect(avaliarPublicacao({ ...BOA, titulo: '' }).ok).toBe(false);
    expect(avaliarPublicacao({ ...BOA, titulo: '  ' }).ok).toBe(false);
    expect(avaliarPublicacao({ ...BOA, titulo: 'x'.repeat(80) }).ok).toBe(true);
    expect(avaliarPublicacao({ ...BOA, titulo: 'x'.repeat(81) }).ok).toBe(false);
    expect(avaliarPublicacao({ ...BOA, texto: 'x'.repeat(280) }).ok).toBe(true);
    expect(avaliarPublicacao({ ...BOA, texto: 'x'.repeat(281) }).ok).toBe(false);
  });
  it('RN-CORE-49: link só caminho interno ou https; recusa http, //, javascript: e espaço', () => {
    for (const l of ['http://x.com', '//x.com', 'javascript:alert(1)', 'x.com', '/a b', 'ftp://x']) {
      const r = avaliarPublicacao({ ...BOA, link: l });
      expect(r.ok, l).toBe(false);
      if (!r.ok) expect(r.violacoes[0]).toMatchObject({ campo: 'link', rn: 'RN-CORE-49' });
    }
  });
  it('RN-CORE-49: rejeita e-mail e CPF no título ou no texto, sem repetir o dado na mensagem', () => {
    const casos: Partial<PublicacaoEntrada>[] = [
      { texto: 'Fale com ana@empresa.com.br' },
      { titulo: 'Contato joao.silva+x@mail.com' },
      { texto: 'CPF 123.456.789-09 liberado' },
      { texto: 'CPF 12345678909' },
    ];
    for (const c of casos) {
      const r = avaliarPublicacao({ ...BOA, ...c });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.violacoes[0]?.rn).toBe('RN-CORE-49');
        expect(JSON.stringify(r.violacoes)).not.toMatch(/ana@|joao|123\.456|12345678909/);
      }
    }
  });
  it('RN-CORE-49: número de versão e data não são tomados por CPF', () => {
    expect(avaliarPublicacao({ ...BOA, texto: 'Versão 0.3.38 de 30/11/2026, 1.234 itens.' }).ok).toBe(true);
  });
});

describe('RN-CORE-50: leitura', () => {
  it('RN-CORE-50: a contagem de não lidas ignora as retiradas e as já lidas', () => {
    const itens = [n(1), n(2, { lida: true }), n(3, { retirada: true }), n(4)];
    expect(contarNaoLidas(itens)).toBe(2);
  });
  it('RN-CORE-50: marcar todas marca só as vivas ainda não lidas do próprio usuário', () => {
    const itens = [n(1), n(2, { lida: true }), n(3, { retirada: true }), n(4)];
    expect(idsParaMarcarLidas(itens)).toEqual([id(1), id(4)]);
    expect(idsParaMarcarLidas([])).toEqual([]);
  });
  it('RN-CORE-50: lista da mais nova para a mais antiga, desempate pelo id, com cursor', () => {
    const todas = [n(1), n(3), n(2), n(4), n(5)];
    const p1 = paginarNotificacoes(todas, null, 2);
    expect(p1.itens.map((x) => x.id)).toEqual([id(5), id(4)]);
    expect(p1.proximo_cursor).not.toBeNull();
    const p2 = paginarNotificacoes(todas, decodificarCursorNotificacao(p1.proximo_cursor!), 2);
    expect(p2.itens.map((x) => x.id)).toEqual([id(3), id(2)]);
    const p3 = paginarNotificacoes(todas, decodificarCursorNotificacao(p2.proximo_cursor!), 2);
    expect(p3.itens.map((x) => x.id)).toEqual([id(1)]);
    expect(p3.proximo_cursor).toBeNull();
  });
  it('RN-CORE-50: retiradas não aparecem na lista', () => {
    const p = paginarNotificacoes([n(1), n(2, { retirada: true })], null, 10);
    expect(p.itens.map((x) => x.id)).toEqual([id(1)]);
  });
  it('RN-CORE-50: cursor inválido é recusado (null) e o limite vai de 1 a 50, padrão 20', () => {
    expect(decodificarCursorNotificacao('lixo')).toBeNull();
    expect(decodificarCursorNotificacao(codificarCursorNotificacao({ publicado_em: new Date('2026-11-30T12:00:00Z'), id: U1 }))).toEqual({ publicado_em: new Date('2026-11-30T12:00:00Z'), id: U1 });
    expect(limiteDeNotificacoes(undefined)).toBe(20);
    expect(limiteDeNotificacoes(0)).toBe(20);
    expect(limiteDeNotificacoes(99)).toBe(50);
    expect(limiteDeNotificacoes(7)).toBe(7);
  });
});
