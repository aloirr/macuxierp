/** Parâmetros por seção (ADR 0026; desenho T-0152, seção 3.1): helper `definirParametros` e as funções puras dele. */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { executarAutorizado, type Licenca, type Sessao } from './acesso';
import type { DadosAuditoria } from './auditoria';
import { ErroApi } from './erros';
import { defineModule } from './modulo';
import { camposAlterados, definirParametros, valoresComPadrao } from './parametros';
import type { ContextoRota, RotaModulo } from './rotas';
import { definirPlugin, PluginInvalido } from './rotas';
import { BancoMemoria } from './testes';

const TENANT = '11111111-1111-4111-8111-111111111111';
const INSTANTE = new Date('2026-11-30T19:00:00Z');
const sessao = (perfil: Sessao['perfil'] = 'administrador'): Sessao => ({ usuario_id: '22222222-2222-4222-8222-222222222222', tenant_id: TENANT, perfil, filial_ids: [] });

const Numeracao = z.object({
  prefixo: z.string().max(5).default(''),
  numero_inicial: z.number().int().positive().nullable().default(null),
  obrigatorios: z.array(z.string()).default([]),
});

/** Dublê do módulo dono: guarda só o que foi gravado (a chave ausente é o padrão) e conta as gravações. */
function cenario(gravados: Record<string, unknown> = {}) {
  const guardado: Record<string, unknown> = { ...gravados };
  const gravacoes: Record<string, unknown>[] = [];
  const auditorias: DadosAuditoria[] = [];
  const rotas = definirParametros({
    secao: 'vendas-e-pedido',
    esquema: Numeracao,
    acao: 'pedido.parametro.gerir',
    ler: async () => ({ ...guardado }),
    gravar: async (_c, mudados) => {
      gravacoes.push(mudados);
      Object.assign(guardado, mudados);
    },
  });
  const contexto = { sessao: sessao(), auditar: async (d: DadosAuditoria) => void auditorias.push(d) } as unknown as ContextoRota;
  const rota = (metodo: 'GET' | 'PUT') => rotas.find((r) => r.metodo === metodo) as RotaModulo;
  const get = async () => (await rota('GET').executar(contexto, { corpo: undefined, consulta: undefined, params: {} })).corpo;
  const put = async (bruto: unknown) => {
    const corpo = rota('PUT').corpo!.parse(bruto);
    return (await rota('PUT').executar(contexto, { corpo, consulta: undefined, params: {} })).corpo;
  };
  return { rotas, rota, get, put, gravacoes, auditorias, guardado };
}

describe('valoresComPadrao (ADR 0026; N8 a: o padrão é o comportamento de hoje)', () => {
  it('chave ausente cai no padrão do contrato e entra em `padroes`; a gravada vale e sai de `padroes`', () => {
    expect(valoresComPadrao(Numeracao, {})).toEqual({ valores: { prefixo: '', numero_inicial: null, obrigatorios: [] }, padroes: ['prefixo', 'numero_inicial', 'obrigatorios'] });
    expect(valoresComPadrao(Numeracao, { prefixo: 'PV', numero_inicial: null })).toEqual({
      valores: { prefixo: 'PV', numero_inicial: null, obrigatorios: [] },
      padroes: ['obrigatorios'],
    });
  });

  it('chave gravada que o contrato não conhece é ignorada (campo retirado do contrato não vaza)', () => {
    expect(valoresComPadrao(Numeracao, { prefixo: 'PV', antigo: 1 }).valores).toEqual({ prefixo: 'PV', numero_inicial: null, obrigatorios: [] });
  });

  it('valor gravado fora do contrato é erro (não vira padrão em silêncio)', () => {
    expect(() => valoresComPadrao(Numeracao, { prefixo: 'LONGO-DEMAIS' })).toThrow();
  });
});

describe('camposAlterados (auditoria só do que mudou)', () => {
  it('compara por valor, inclusive lista e objeto; igual não entra', () => {
    const atuais = { prefixo: '', numero_inicial: null, obrigatorios: ['cnpj'] };
    expect(camposAlterados(atuais, { prefixo: '', obrigatorios: ['cnpj'] })).toEqual({ antes: {}, depois: {} });
    expect(camposAlterados(atuais, { prefixo: 'PV', numero_inicial: null, obrigatorios: ['cnpj', 'ie'] })).toEqual({
      antes: { prefixo: '', obrigatorios: ['cnpj'] },
      depois: { prefixo: 'PV', obrigatorios: ['cnpj', 'ie'] },
    });
  });

  it('objeto com as mesmas chaves em outra ordem é igual', () => {
    expect(camposAlterados({ m: { a: 1, b: 2 } }, { m: { b: 2, a: 1 } })).toEqual({ antes: {}, depois: {} });
  });
});

describe('definirParametros (ADR 0026)', () => {
  it('monta GET e PUT em /parametros/<seção> com a ação do módulo dono, e o plugin do dono aceita', () => {
    const { rotas } = cenario();
    expect(rotas.map((r) => `${r.metodo} ${r.caminho} ${r.acao}`)).toEqual([
      'GET /parametros/vendas-e-pedido pedido.parametro.gerir',
      'PUT /parametros/vendas-e-pedido pedido.parametro.gerir',
    ]);
    const pedido = defineModule({ id: 'pedido', versao: '0.1.0', descricao: 't', depende: ['core'], perfis: ['administrador'], publica: [], consome: [] });
    expect(definirPlugin(pedido, rotas).rotas).toHaveLength(2);
  });

  it('GET devolve { valores, padroes }: padrão quando a chave falta', async () => {
    expect(await cenario().get()).toEqual({ valores: { prefixo: '', numero_inicial: null, obrigatorios: [] }, padroes: ['prefixo', 'numero_inicial', 'obrigatorios'] });
    expect(await cenario({ numero_inicial: 100 }).get()).toEqual({ valores: { prefixo: '', numero_inicial: 100, obrigatorios: [] }, padroes: ['prefixo', 'obrigatorios'] });
  });

  it('PUT parcial `strict`: só os campos alterados; campo desconhecido (de outro dono) é 400; valor fora do contrato é 400', () => {
    const { rota } = cenario();
    const corpo = rota('PUT').corpo!;
    expect(corpo.parse({ prefixo: 'PV' })).toEqual({ prefixo: 'PV' });
    expect(corpo.parse({})).toEqual({});
    expect(corpo.safeParse({ prefixo: 'PV', natureza_operacao: 'X' }).success).toBe(false);
    expect(corpo.safeParse({ numero_inicial: 0 }).success).toBe(false);
    expect(corpo.safeParse(null).success).toBe(false);
  });

  it('PUT grava e audita `<módulo>.parametro.alterado` só com os campos que mudaram; devolve o estado novo', async () => {
    const c = cenario({ prefixo: 'PV' });
    const r = await c.put({ prefixo: 'PD', numero_inicial: 500, obrigatorios: [] });
    expect(c.gravacoes).toEqual([{ prefixo: 'PD', numero_inicial: 500 }]);
    expect(c.auditorias).toEqual([
      { acao: 'pedido.parametro.alterado', entidade: 'parametro', entidade_id: TENANT, antes: { prefixo: 'PV', numero_inicial: null }, depois: { prefixo: 'PD', numero_inicial: 500 } },
    ]);
    // `obrigatorios` veio igual ao padrão: não grava, continua em `padroes`.
    expect(r).toEqual({ valores: { prefixo: 'PD', numero_inicial: 500, obrigatorios: [] }, padroes: ['obrigatorios'] });
  });

  it('PUT idêntico (ou vazio) não grava nem audita (idempotente por natureza)', async () => {
    const c = cenario({ prefixo: 'PV' });
    expect(await c.put({ prefixo: 'PV' })).toEqual({ valores: { prefixo: 'PV', numero_inicial: null, obrigatorios: [] }, padroes: ['numero_inicial', 'obrigatorios'] });
    await c.put({});
    expect(c.gravacoes).toEqual([]);
    expect(c.auditorias).toEqual([]);
  });

  it('a regra do domain do dono (422 RN) barra antes de gravar e auditar', async () => {
    const auditorias: DadosAuditoria[] = [];
    const [, put] = definirParametros({
      secao: 'vendas-e-pedido',
      esquema: Numeracao,
      acao: 'pedido.parametro.gerir',
      ler: async () => ({}),
      validar: async (_c, novos) => {
        if (novos.numero_inicial !== null && novos.numero_inicial < 10) throw new ErroApi(422, 'RN-PED-99', 'Número inicial abaixo do último usado');
      },
      gravar: async () => {
        throw new Error('não devia gravar');
      },
    });
    const contexto = { sessao: sessao(), auditar: async (d: DadosAuditoria) => void auditorias.push(d) } as unknown as ContextoRota;
    await expect(put!.executar(contexto, { corpo: { numero_inicial: 5 }, consulta: undefined, params: {} })).rejects.toMatchObject({ status: 422, codigo: 'RN-PED-99' });
    expect(auditorias).toEqual([]);
  });

  it('RN-CORE-02: sem a licença do módulo dono, 403 MODULO_INATIVO (a licença vem da ação da rota)', async () => {
    const { rota } = cenario();
    const licencas = (l: Licenca[]) => ({ ler: async () => l });
    const pedir = (l: Licenca[], perfil: Sessao['perfil'] = 'administrador') =>
      executarAutorizado({
        sessao: sessao(perfil),
        acao: rota('GET').acao,
        agora: INSTANTE,
        banco: new BancoMemoria(),
        licencas: licencas(l),
        executar: async () => 'ok',
      });
    await expect(pedir([{ modulo: 'cadastros', ativo: true, valido_ate: null }])).rejects.toMatchObject({ status: 403, codigo: 'MODULO_INATIVO' });
    await expect(pedir([{ modulo: 'pedido', ativo: true, valido_ate: null }], 'gerente')).rejects.toMatchObject({ status: 403, codigo: 'PERFIL_SEM_PERMISSAO' });
    expect(await pedir([{ modulo: 'pedido', ativo: true, valido_ate: null }])).toBe('ok');
  });

  it('recusa na definição: seção fora do padrão, ação que não é `<módulo>.parametro.gerir`, campo sem `.default()`', () => {
    const base = { esquema: Numeracao, ler: async () => ({}), gravar: async () => {} };
    expect(() => definirParametros({ ...base, secao: 'Vendas', acao: 'pedido.parametro.gerir' })).toThrow(PluginInvalido);
    expect(() => definirParametros({ ...base, secao: 'vendas', acao: 'pedido.ver' })).toThrow(PluginInvalido);
    expect(() =>
      definirParametros({ ...base, esquema: z.object({ prefixo: z.string() }), secao: 'vendas', acao: 'pedido.parametro.gerir' }),
    ).toThrow(PluginInvalido);
  });
});
