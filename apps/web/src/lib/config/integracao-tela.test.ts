import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { ENTIDADES_ENTRADA, ENTIDADES_ENVIO_FDV, type PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import {
  acoesDaEntidade, exemploDoSchema, haEnviando, linhasEntidadesEntrada, linhasEntidadesSaida, modeloJson, nomeArquivoModelo, sinalDepoisDoPedido,
  testeFalhou, testeFuncionou, textoAtualizadoAs, ultimoUsoEmEntrada, type LinhaEntidade,
} from './integracao-tela';

const linha = (o: Partial<LinhaEntidade> = {}): LinhaEntidade => ({ id: 'produto', rotulo: 'Produtos', sentido: 'saida', ligada: true, situacao: { texto: 'Em dia', tom: 'sucesso' }, motivo: null, ultimaCarga: '—', lotes: '—', registros: '—', comErro: '—', enviando: false, pausada: false, naoIntegrada: false, entidades: ['produto'], ...o });

describe('T-0166: situação da entidade pelo domínio (RN-INF-14, EP1)', () => {
  const l = (o: object = {}) => ({ entidade: 'produto', rotulo: 'Produtos', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: false, ultimaCarga: 'x', situacao: { texto: 'Em dia', tom: 'sucesso' as const }, linhas: '1.279 de 1.284', comErro: '5', ...o }) as never;
  const r = (o: object = {}) => ({ entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, registros: 1284, aceitos: 1279, com_erro: 0, enviando: false, envio_parado_motivo: null, ...o });
  const sit = (lin: unknown, res: object) => linhasEntidadesSaida([lin as never], { cadastros: [res as never] }, 'America/Manaus')[0]!.situacao.texto;
  it('precedência: Desligado > Com erro > Envio parado > Enviando… > Em dia', () => {
    const tudo = r({ com_erro: 3, envio_parado_motivo: 'credencial', enviando: true });
    expect(sit(l({ ligada: false }), tudo)).toBe('Desligado');
    expect(sit(l(), tudo)).toBe('Com erro');
    expect(sit(l(), r({ envio_parado_motivo: 'credencial', enviando: true }))).toBe('Envio parado');
    expect(sit(l(), r({ enviando: true }))).toBe('Enviando…');
    expect(sit(l({ loteEmVoo: true }), r())).toBe('Enviando…');
    expect(sit(l(), r())).toBe('Em dia');
  });
  it('"Com erro" só com a coluna maior que zero; envio parado com a coluna zerada é âmbar, com o motivo curto do domínio sob o nome', () => {
    const [x] = linhasEntidadesSaida([l()], { cadastros: [r({ envio_parado_motivo: 'credencial' })] }, 'America/Manaus');
    expect(x!.situacao).toEqual({ texto: 'Envio parado', tom: 'aviso' });
    expect(x!.motivo).toBe('Chave recusada');
    const [y] = linhasEntidadesSaida([l()], { cadastros: [r({ com_erro: 12, envio_parado_motivo: 'credencial' })] }, 'America/Manaus');
    expect(y!.situacao.tom).toBe('erro');
    expect(y!.motivo).toBeNull();
  });
  it('TST-0018: Títulos e Notas sem registro aguardam a 1ª nota; as outras entidades, nunca', () => {
    const saida = ENTIDADES_ENVIO_FDV.map(entidade => ({
      entidade, ligada: true, rotulo: entidade, ultimoEnvio: '', falha: null,
      proximaTentativa: null, pausada: false, loteEmVoo: false,
    }));
    const entrada = ENTIDADES_ENTRADA.map(entidade => ({
      entidade, ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0, recebendo: false,
    }));
    for (const linhas of [
      linhasEntidadesSaida(saida, null, 'America/Manaus'),
      linhasEntidadesEntrada({ entidades: entrada }, 'America/Manaus'),
    ]) {
      expect(linhas).toHaveLength(16);
      expect(linhas.slice(-2).map(l => [l.rotulo, l.situacao])).toEqual([
        ['Títulos', { texto: 'Aguardando 1ª nota', tom: 'neutro' }],
        ['Notas', { texto: 'Aguardando 1ª nota', tom: 'neutro' }],
      ]);
      for (const l of linhas.slice(-2)) expect(acoesDaEntidade(l, { operar: true, podeZerar: true })).toEqual([]);
      expect(linhas.find(l => l.id === 'produto')?.situacao.texto).toBe('Em dia');
    }
  });
  it('só ENTIDADES_DA_JANELA, na ordem de carga; as ainda não integradas entram "Ainda não integrado", sem Ações e com rótulo da web', () => {
    const lin = (entidade: string) => l({ entidade, rotulo: entidade });
    const out = linhasEntidadesSaida([lin('produto'), lin('catalogo_no'), lin('filial'), lin('pedido_x')], null, 'America/Manaus');
    expect(out.map((x) => x.id)).toEqual(['filial', 'catalogo_no', 'produto', 'tabela_escalonada', 'transportadora', 'rota', 'titulo', 'nota']);
    const novas = out.filter(l => l.naoIntegrada);
    expect(novas.map((x) => x.rotulo)).toEqual(['Tabela escalonada', 'Transportadoras', 'Rotas']);
    for (const x of novas) {
      expect(x.situacao).toEqual({ texto: 'Ainda não integrado', tom: 'neutro' });
      expect(x).toMatchObject({ naoIntegrada: true, ultimaCarga: '—', lotes: '—', registros: '—', comErro: '—', enviando: false });
      expect(acoesDaEntidade(x, { operar: true, podeZerar: true })).toEqual([]);
    }
  });
});

describe('T-0166: linhas da saída', () => {
  const l = (o: object = {}) => ({ entidade: 'produto', rotulo: 'Produtos', ligada: true, ultimoEnvio: '', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: false, ultimaCarga: 'x', situacao: { texto: 'Em dia', tom: 'sucesso' as const }, linhas: '1.279 de 1.284', comErro: '5', ...o }) as never;
  const r = { entidade: 'produto', ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 3, registros: 1284, aceitos: 1279, com_erro: 5 };
  it('Lotes em coluna própria, última carga só com data e hora, Registros "aceitos de total"', () => {
    const [x] = linhasEntidadesSaida([l()], { cadastros: [r] }, 'America/Manaus');
    expect(x).toMatchObject({ lotes: '3', ultimaCarga: '01/12/2026 06:58', registros: '1.279 de 1.284', comErro: '5' });
    expect(x!.ultimaCarga).not.toContain('lote');
    expect(x!.situacao.texto).toBe('Com erro');
  });
  it('sem carga: traços', () => {
    const [x] = linhasEntidadesSaida([l()], { cadastros: [{ ...r, ultima_carga_em: null, com_erro: 0 }] }, 'America/Manaus');
    expect(x).toMatchObject({ lotes: '—', comErro: '—', ultimaCarga: '—' });
  });
  it('motivo só no Envio parado; Árvore do catálogo ganha linha própria com o rótulo oficial', () => {
    const [a, b] = linhasEntidadesSaida([l({ entidade: 'filial', rotulo: 'x', falha: { motivo: 'x', acao: '' }, ligada: false }), l({ entidade: 'catalogo_no', rotulo: 'catalogo_no' })], null, 'America/Manaus');
    expect(a!.motivo).toBeNull();
    expect(b!.rotulo).toBe('Árvore do catálogo');
  });
  it('sem o resumo, a falha da ficha é Envio parado com o texto dela', () => {
    const [x] = linhasEntidadesSaida([l({ falha: { motivo: 'Pausado: chave trocada.', acao: '' } })], null, 'America/Manaus');
    expect(x).toMatchObject({ motivo: 'Pausado: chave trocada.' });
    expect(x!.situacao.texto).toBe('Envio parado');
  });
  it('haEnviando só com linha enviando', () => {
    expect(haEnviando([linha(), linha({ enviando: true })])).toBe(true);
    expect(haEnviando([linha()])).toBe(false);
  });
});

describe('T-0166: linhas da entrada (rota .../entrada/entidades)', () => {
  const e = (entidade: string, o: object = {}) => ({ entidade, ultima_carga_em: '2026-12-01T10:58:00.000Z', lotes: 2, registros: 50, aceitos: 47, com_erro: 3, recebendo: false, ...o }) as never;
  it('uma linha por entidade da janela, "aceitos de total", Lotes e Com erro; sem leitura, tudo sem carga', () => {
    const out = linhasEntidadesEntrada({ entidades: [e('produto'), e('estoque', { com_erro: 0, recebendo: true })] }, 'America/Manaus');
    expect(out.map((x) => x.id)).toEqual(['filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco', 'tabela_escalonada', 'transportadora', 'rota', 'titulo', 'nota']);
    expect(out.find((x) => x.id === 'produto')).toMatchObject({ lotes: '2', registros: '47 de 50', comErro: '3', ultimaCarga: '01/12/2026 06:58' });
    expect(out.find((x) => x.id === 'produto')!.situacao.texto).toBe('Com erro');
    expect(out.find((x) => x.id === 'estoque')).toMatchObject({ situacao: { texto: 'Enviando…' }, enviando: true });
    expect(out.find((x) => x.id === 'filial')).toMatchObject({ situacao: { texto: 'Em dia' }, lotes: '—', registros: '—', ultimaCarga: '—' });
    expect(linhasEntidadesEntrada(null, 'America/Manaus').every((x) => !x.enviando)).toBe(true);
  });
  it('a Árvore do catálogo entra com o rótulo oficial; Clientes leva o endereço no JSON modelo', () => {
    const out = linhasEntidadesEntrada(null, 'America/Manaus');
    expect(out.find((x) => x.id === 'catalogo_no')!.rotulo).toBe('Árvore do catálogo');
    expect(out.find((x) => x.id === 'cliente')!.entidades).toEqual(['cliente', 'cliente_endereco']);
  });
});

describe('T-0166: ações da linha (IN3)', () => {
  const chaves = (l: LinhaEntidade, operar: boolean) => acoesDaEntidade(l, { operar, podeZerar: operar }).map((a) => a.chave);
  it('a permissão de Zerar uma entidade independe da edição da integração', () => {
    const editavel = acoesDaEntidade(linha(), { operar: true, podeZerar: false }).map((acao) => acao.chave);
    const zeravel = acoesDaEntidade(linha(), { operar: false, podeZerar: true }).map((acao) => acao.chave);
    expect(editavel).not.toContain('zerar');
    expect(editavel).toContain('reprocessar');
    expect(zeravel).toContain('zerar');
    expect(zeravel).not.toContain('reprocessar');
  });
  it('Administrador na saída: tudo; Desligar/Ligar conforme a situação', () => {
    expect(chaves(linha(), true)).toEqual(['documentacao', 'log', 'reprocessar', 'reenviar-tudo', 'ligar', 'zerar']);
    expect(acoesDaEntidade(linha({ ligada: false }), { operar: true, podeZerar: true }).find((a) => a.chave === 'ligar')?.rotulo).toBe('Ligar');
    expect(acoesDaEntidade(linha(), { operar: true, podeZerar: true }).find((a) => a.chave === 'ligar')?.rotulo).toBe('Desligar');
  });
  it('Zerar: último do menu, perigo, só do Administrador, e não existe na Árvore do catálogo', () => {
    expect(chaves(linha(), true).at(-1)).toBe('zerar');
    expect(acoesDaEntidade(linha(), { operar: true, podeZerar: true }).at(-1)).toMatchObject({ chave: 'zerar', perigo: true });
    expect(chaves(linha({ id: 'catalogo_no' }), true)).not.toContain('zerar');
    expect(chaves(linha(), false)).not.toContain('zerar');
  });
  it('Analista só baixa a documentação e vê o log', () => {
    expect(chaves(linha(), false)).toEqual(['documentacao', 'log']);
  });
  it('entrada: sem Reprocessar, Reenviar tudo nem Desligar (quem envia é o cliente)', () => {
    expect(chaves(linha({ sentido: 'entrada' }), true)).toEqual(['documentacao', 'log']);
  });
  it('Reprocessar e Reenviar tudo desligados com lote em voo', () => {
    const a = acoesDaEntidade(linha({ enviando: true }), { operar: true, podeZerar: true });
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
  it('IN2 / v0.3.46: ultimoUsoEmEntrada considera ultimo_uso_em, ultimo_sinal_em e lotes do mesmo conector; sem nenhum uso = null', () => {
    const c = { conector_id: 'loja-1', revogada_em: null };
    const l = (extra: object, sinal: unknown = null, lotes: unknown[] = []) => ({ credenciais: [{ ...c, ...extra }], ultimo_sinal: sinal, lotes }) as unknown as PortalEntradaLeitura;
    expect(ultimoUsoEmEntrada(l({ ultimo_uso_em: '2026-12-01T10:00:00.000Z' }), 'loja-1')).toBe('2026-12-01T10:00:00.000Z');
    expect(ultimoUsoEmEntrada(l({ ultimo_uso_em: null }, { conector_id: 'loja-1', em: '2026-12-01T09:00:00.000Z' }), 'loja-1')).toBe('2026-12-01T09:00:00.000Z');
    expect(ultimoUsoEmEntrada(l({ ultimo_uso_em: null, ultimo_lote_em: '2026-12-01T11:30:00.000Z' }), 'loja-1')).toBe('2026-12-01T11:30:00.000Z');
    expect(ultimoUsoEmEntrada(l({}, { conector_id: 'outro', em: '2026-12-01T09:00:00.000Z' }), 'loja-1')).toBeNull();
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
