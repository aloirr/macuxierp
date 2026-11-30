import { describe, expect, it } from 'vitest';
import type { Notificacao, NotificacaoPublicacao } from '../contracts';
import { ErroCliente, type Fetch } from './cliente';
import {
  CAMPOS_PUBLICACAO,
  corpoDaPublicacao,
  criarClienteNotificacoes,
  criarClientePublicacoes,
  linhaNotificacao,
  linhaPublicacao,
  PAGINA_NOTIFICACOES,
  PAGINA_PUBLICACOES,
  TEXTOS_NOTIFICACOES,
  type FormularioPublicacao,
} from './notificacoes';

const ID = '00000000-0000-4000-8000-0000000000b1';
const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const N: Notificacao = { id: ID, tipo: 'versao', titulo: 'ERP v0.3.38', texto: 'Sino.', link: null, publicado_em: '2026-11-30T20:00:00.000Z', lida: false };
const FORM: FormularioPublicacao = { tipo: 'aviso', titulo: 'Manutenção', texto: 'Sábado, às 22h.', link: '', destino: 'todas', empresa_id: '' };

const soma = (c: readonly { span: number }[]) => c.reduce((s, x) => s + x.span, 0);

describe('T-0153: páginas do sino em dados', () => {
  it('RN-CORE-50: a página Notificações preenche as 12 colunas e tem uma só barra, com a ação à esquerda', () => {
    expect(soma(PAGINA_NOTIFICACOES.colunas)).toBe(12);
    expect(PAGINA_NOTIFICACOES.rodape).toHaveLength(1);
    expect(PAGINA_NOTIFICACOES.rodape[0]?.destrutivo).toBe(false);
  });

  it('RN-CORE-49: a lista da Plataforma fecha 12 colunas; Publicar à esquerda e Retirar (destrutivo, com confirmação) à direita, na mesma barra', () => {
    expect(soma(PAGINA_PUBLICACOES.colunas)).toBe(12);
    expect(PAGINA_PUBLICACOES.rodape.map((b) => [b.id, b.posicao, b.destrutivo])).toEqual([
      ['publicar', 'esquerda', false],
      ['retirar', 'direita', true],
    ]);
    expect(PAGINA_PUBLICACOES.rodape[1]).toMatchObject({ confirma: true });
  });

  it('RN-CORE-49: o formulário usa a grade de 12, linha a linha, com campo curto em 1 a 2 colunas', () => {
    for (const linha of [1, 2]) expect(soma(CAMPOS_PUBLICACAO.filter((c) => c.linha === linha))).toBe(12);
    for (const id of ['tipo', 'destino', 'empresa']) expect(CAMPOS_PUBLICACAO.find((c) => c.id === id)!.span).toBeLessThanOrEqual(2);
  });

  it('RN-CORE-50: não lida = título em negrito; a data sai no fuso do tenant', () => {
    const l = linhaNotificacao(N, 'America/Manaus');
    expect(l).toMatchObject({ tipo: 'Versão', situacao: 'Não lida', negrito: true });
    expect(l.publicado_em).toContain('16:00');
    expect(linhaNotificacao({ ...N, lida: true }, 'America/Manaus')).toMatchObject({ situacao: 'Lida', negrito: false });
  });

  it('RN-CORE-50: textos do sino, com singular e plural', () => {
    expect(TEXTOS_NOTIFICACOES.rotuloDoSino(1)).toBe('Notificações, 1 não lida');
    expect(TEXTOS_NOTIFICACOES.rotuloDoSino(0)).toBe('Notificações, 0 não lidas');
    expect(TEXTOS_NOTIFICACOES.naoLidas(3)).toBe('3 não lidas');
  });

  it('RN-CORE-49: só publicação no ar pode ser retirada', () => {
    const p: NotificacaoPublicacao = { publicacao_id: ID, tipo: 'aviso', titulo: 'T', texto: '', link: null, publicado_em: N.publicado_em, empresas: 4, retirada: false };
    expect(linhaPublicacao(p, 'America/Manaus')).toMatchObject({ situacao: 'Publicado', pode_retirar: true, empresas: '4' });
    expect(linhaPublicacao({ ...p, retirada: true }, 'America/Manaus')).toMatchObject({ situacao: 'Retirado', pode_retirar: false });
  });
});

describe('RN-CORE-49: formulário de publicação', () => {
  it('RN-CORE-49: todas as empresas = tenant_id nulo; uma empresa leva o id; o publicacao_id é o da abertura', () => {
    expect(corpoDaPublicacao(FORM, ID)).toEqual({ ok: true, corpo: { publicacao_id: ID, tipo: 'aviso', titulo: 'Manutenção', texto: 'Sábado, às 22h.', link: null, tenant_id: null } });
    expect(corpoDaPublicacao({ ...FORM, destino: 'empresa', empresa_id: EMPRESA }, ID)).toMatchObject({ ok: true, corpo: { tenant_id: EMPRESA } });
  });
  it('RN-CORE-49: erros por campo (empresa faltando, link http, e-mail no texto) antes de ir à API', () => {
    expect(corpoDaPublicacao({ ...FORM, destino: 'empresa' }, ID)).toMatchObject({ ok: false, erros: { empresa: expect.any(String) } });
    expect(corpoDaPublicacao({ ...FORM, link: 'http://x.com' }, ID)).toMatchObject({ ok: false, erros: { link: expect.any(String) } });
    expect(corpoDaPublicacao({ ...FORM, texto: 'ana@x.com' }, ID)).toMatchObject({ ok: false, erros: { texto: expect.any(String) } });
  });
});

describe('clientes tipados', () => {
  const fake = (resposta: unknown, status = 200) => {
    const chamadas: { url: string; init: Parameters<Fetch>[1] }[] = [];
    const fetch: Fetch = async (url, init) => {
      chamadas.push({ url, init });
      return { status, json: async () => resposta };
    };
    return { chamadas, cfg: { baseUrl: 'https://erp.test', token: () => 't', fetch } };
  };

  it('RN-CORE-50: lista com cursor e limite na URL, validada pelo contrato', async () => {
    const f = fake({ itens: [N], nao_lidas: 1, proximo_cursor: null });
    const r = await criarClienteNotificacoes(f.cfg).listar({ cursor: 'abc', limite: 20 });
    expect(r.nao_lidas).toBe(1);
    expect(f.chamadas[0]?.url).toBe('https://erp.test/v1/core/notificacoes?cursor=abc&limite=20');
  });
  it('RN-CORE-50: marcar lida e marcar todas usam POST nas rotas do contrato', async () => {
    const f = fake({ id: ID, lida: true, nao_lidas: 0 });
    await criarClienteNotificacoes(f.cfg).marcarLida(ID);
    expect(f.chamadas[0]).toMatchObject({ url: `https://erp.test/v1/core/notificacoes/${ID}/lida`, init: { method: 'POST' } });
    const g = fake({ marcadas: 2, nao_lidas: 0 });
    await criarClienteNotificacoes(g.cfg).marcarTodasLidas();
    expect(g.chamadas[0]?.url).toBe('https://erp.test/v1/core/notificacoes/lidas');
  });
  it('RN-CORE-49: publicar manda o publicacao_id como Idempotency-Key; retirar é DELETE', async () => {
    const f = fake({ publicacao_id: ID, empresas: 3, repetida: false });
    const corpo = corpoDaPublicacao(FORM, ID);
    if (!corpo.ok) throw new Error('inválido');
    await criarClientePublicacoes(f.cfg).publicar(corpo.corpo);
    expect(f.chamadas[0]?.init.headers['Idempotency-Key']).toBe(ID);
    const g = fake({ publicacao_id: ID, retiradas: 3 });
    await criarClientePublicacoes(g.cfg).retirar(ID);
    expect(g.chamadas[0]).toMatchObject({ url: `https://erp.test/v1/plataforma/notificacoes/${ID}`, init: { method: 'DELETE' } });
  });
  it('T-0153: erro da API vira ErroCliente com a mensagem do servidor', async () => {
    const f = fake({ codigo: 'RN-CORE-49', mensagem: 'Não escreva dado pessoal' }, 422);
    await expect(criarClientePublicacoes(f.cfg).retirar(ID)).rejects.toBeInstanceOf(ErroCliente);
  });
});
