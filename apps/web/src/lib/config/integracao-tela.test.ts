import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import type { PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import {
  SITUACOES_ENTIDADE, acoesDaEntidade, exemploDoSchema, haEnviando, linhasEntidadesSaida, modeloJson, nomeArquivoModelo, sinalDepoisDoPedido, situacaoDaEntidade,
  testeFalhou, testeFuncionou, textoAtualizadoAs, ultimoUsoEmEntrada, type LinhaEntidade,
} from './integracao-tela';

const base = { ligada: true, comErro: 0, parada: false, enviando: false };
const linha = (o: Partial<LinhaEntidade> = {}): LinhaEntidade => ({ id: 'produto', rotulo: 'Produtos', sentido: 'saida', ligada: true, situacao: SITUACOES_ENTIDADE.emDia, motivo: null, ultimaCarga: '—', lotes: '—', registros: '—', comErro: '—', enviando: false, pausada: false, entidades: ['produto'], ...o });

describe('T-0166: situação da entidade (RN-INF-14, EP1)', () => {
  it('precedência: Desligado > Com erro > Envio parado > Enviando… > Em dia', () => {
    expect(situacaoDaEntidade({ ...base, ligada: false, comErro: 3, parada: true, enviando: true }).texto).toBe('Desligado');
    expect(situacaoDaEntidade({ ...base, comErro: 3, parada: true, enviando: true }).texto).toBe('Com erro');
    expect(situacaoDaEntidade({ ...base, parada: true, enviando: true }).texto).toBe('Envio parado');
    expect(situacaoDaEntidade({ ...base, enviando: true }).texto).toBe('Enviando…');
    expect(situacaoDaEntidade(base).texto).toBe('Em dia');
  });
  it('"Com erro" só com a coluna maior que zero; parada com a coluna zerada é Envio parado (âmbar)', () => {
    expect(situacaoDaEntidade({ ...base, parada: true })).toEqual({ texto: 'Envio parado', tom: 'aviso' });
    expect(situacaoDaEntidade({ ...base, comErro: 12 }).tom).toBe('erro');
  });
});

describe('T-0166: linhas da saída', () => {
  const l = (o: object = {}) => ({ entidade: 'produto', rotulo: 'Produtos', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: false, ultimaCarga: 'x', situacao: { texto: 'Em dia', tom: 'sucesso' as const }, linhas: '1.279 de 1.284', comErro: '5', ...o }) as never;
  const r = { entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, com_erro: 5 };
  it('Lotes em coluna própria, última carga só com data e hora, Registros "aceitos de total"', () => {
    const [x] = linhasEntidadesSaida([l()], { cadastros: [r] }, 'America/Manaus');
    expect(x).toMatchObject({ lotes: '3', ultimaCarga: '01/12/2026 06:58', registros: '1.279 de 1.284', comErro: '5' });
    expect(x!.ultimaCarga).not.toContain('lote');
    expect(x!.situacao.texto).toBe('Com erro');
  });
  it('sem carga: traços, e nunca "Com erro" com a coluna em zero', () => {
    const [x] = linhasEntidadesSaida([l({ falha: { motivo: 'Pausado: chave trocada.', acao: '' } })], { cadastros: [{ ...r, ultima_carga_em: null, com_erro: 0 }] }, 'America/Manaus');
    expect(x).toMatchObject({ lotes: '—', comErro: '—', ultimaCarga: '—' });
    expect(x!.situacao.texto).toBe('Envio parado');
    expect(x!.motivo).toBe('Pausado: chave trocada.');
  });
  it('motivo só no Envio parado; Árvore do catálogo ganha linha própria', () => {
    const [a, b] = linhasEntidadesSaida([l({ falha: { motivo: 'x', acao: '' }, ligada: false }), l({ entidade: 'catalogo_no', rotulo: 'catalogo_no' })], null, 'America/Manaus');
    expect(a!.motivo).toBeNull();
    expect(b!.rotulo).toBe('Árvore do catálogo');
  });
  it('haEnviando só com linha enviando', () => {
    expect(haEnviando([linha(), linha({ enviando: true })])).toBe(true);
    expect(haEnviando([linha()])).toBe(false);
  });
});

describe('T-0166: ações da linha (IN3)', () => {
  const chaves = (l: LinhaEntidade, operar: boolean) => acoesDaEntidade(l, { operar }).map((a) => a.chave);
  it('Administrador na saída: tudo; Desligar/Ligar conforme a situação', () => {
    expect(chaves(linha(), true)).toEqual(['documentacao', 'log', 'reprocessar', 'reenviar-tudo', 'ligar']);
    expect(acoesDaEntidade(linha({ ligada: false }), { operar: true }).find((a) => a.chave === 'ligar')?.rotulo).toBe('Ligar');
    expect(acoesDaEntidade(linha(), { operar: true }).find((a) => a.chave === 'ligar')?.rotulo).toBe('Desligar');
  });
  it('Analista só baixa a documentação e vê o log', () => {
    expect(chaves(linha(), false)).toEqual(['documentacao', 'log']);
  });
  it('entrada: sem Reprocessar, Reenviar tudo nem Desligar (quem envia é o cliente)', () => {
    expect(chaves(linha({ sentido: 'entrada' }), true)).toEqual(['documentacao', 'log']);
  });
  it('Reprocessar e Reenviar tudo desligados com lote em voo', () => {
    const a = acoesDaEntidade(linha({ enviando: true }), { operar: true });
    expect(a.find((x) => x.chave === 'reprocessar')).toMatchObject({ rotulo: 'Enviando…', desabilitado: true });
  });
  it('Tentar de novo só na pausa', () => {
    expect(chaves(linha({ pausada: true }), true)).toContain('retomar');
    expect(chaves(linha(), true)).not.toContain('retomar');
  });
});

describe('T-0166: Testar conexão', () => {
  it('mensagens no fuso da empresa', () => {
    expect(testeFuncionou('2026-12-01T10:57:00.000Z', 'America/Manaus')).toEqual({ ok: true, texto: 'Conexão funcionando. Resposta às 06:57.' });
    expect(testeFuncionou('2026-12-01T10:57:00.000Z', 'America/Manaus', 'uso').texto).toBe('Conexão funcionando. Último uso da chave às 06:57.');
    expect(testeFalhou('sem resposta do servidor.')).toEqual({ ok: false, texto: 'Falhou: sem resposta do servidor.' });
  });
  const lig = (em: string | null) => ({ saida: { contato: { ultimo_contato_em: em } } }) as unknown as LigacoesResposta;
  it('o sinal só vale depois do pedido', () => {
    expect(sinalDepoisDoPedido(lig('2026-12-01T10:57:00.000Z'), '2026-12-01T10:56:00.000Z')).toBe('2026-12-01T10:57:00.000Z');
    expect(sinalDepoisDoPedido(lig('2026-12-01T10:55:00.000Z'), '2026-12-01T10:56:00.000Z')).toBeNull();
    expect(sinalDepoisDoPedido(lig(null), '2026-12-01T10:56:00.000Z')).toBeNull();
    expect(sinalDepoisDoPedido(null, '2026-12-01T10:56:00.000Z')).toBeNull();
  });
  it('IN2: ultimo_uso_em quando existir; senão o último sinal; senão nada', () => {
    const c = { conector_id: 'loja-1', revogada_em: null };
    const l = (extra: object, sinal: unknown = null) => ({ credenciais: [{ ...c, ...extra }], ultimo_sinal: sinal, lotes: [] }) as unknown as PortalEntradaLeitura;
    expect(ultimoUsoEmEntrada(l({ ultimo_uso_em: '2026-12-01T10:00:00.000Z' }), 'loja-1')).toBe('2026-12-01T10:00:00.000Z');
    expect(ultimoUsoEmEntrada(l({}, { conector_id: 'loja-1', em: '2026-12-01T09:00:00.000Z' }), 'loja-1')).toBe('2026-12-01T09:00:00.000Z');
    expect(ultimoUsoEmEntrada(l({}), 'loja-1')).toBeNull();
    expect(ultimoUsoEmEntrada(null, 'loja-1')).toBeNull();
  });
  it('Atualizado às hh:mm', () => {
    expect(textoAtualizadoAs(new Date('2026-12-01T10:58:00.000Z'), 'America/Manaus')).toBe('Atualizado às 06:58');
  });
});

describe('T-0166: JSON modelo', () => {
  it('estrutura do schema com valores só de forma', () => {
    const s = z.object({ a: z.string(), b: z.number().int().optional(), c: z.enum(['x', 'y']), d: z.array(z.boolean()), e: z.string().datetime() });
    expect(exemploDoSchema(s)).toEqual({ a: 'texto', b: 0, c: 'x', d: [true], e: '2026-01-01T00:00:00.000Z' });
  });
  it('modelo do Hub: entidade e um registro com os campos do contrato; entidade sem contrato = sem modelo', () => {
    const j = JSON.parse(modeloJson(['produto'])!);
    expect(j.entidade).toBe('produto');
    expect(j.registros).toHaveLength(1);
    expect(j.registros[0]).toHaveProperty('external_id');
    expect(modeloJson(['inexistente'])).toBeNull();
    expect(JSON.parse(modeloJson(['forma_pagamento', 'prazo_pagamento'])!)).toHaveLength(2);
  });
  it('nome do arquivo sem acento', () => expect(nomeArquivoModelo('Condições de pagamento')).toBe('modelo-condicoes-de-pagamento.json'));
});
