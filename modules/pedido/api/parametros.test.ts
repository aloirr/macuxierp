/**
 * Parâmetros › Vendas e pedido, parte do pedido (T-0152, ADR 0026): `GET|PUT /v1/pedido/parametros/vendas-e-pedido` e o
 * consumidor, a geração do número do pedido (RN-PED-08). Em memória; o isolamento por RLS está no `sql.db.test.ts`.
 */
import { PERFIS, pode, type Perfil } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { pedidoFdv, pedidoManual, prepararCadastros } from './fixtures-teste';
import { criarPluginPedido } from './index';
import { dependenciasEmMemoria } from './memoria';
import { criarRecebedorFdv } from './recebedor';

const CAMINHO = '/parametros/vendas-e-pedido';
const adm = sessaoDe('administrador');

function montar() {
  const m = dependenciasEmMemoria();
  prepararCadastros(m.cadastros, {});
  return { ...m, ...criarAmbiente(criarPluginPedido(m.deps)) };
}
type Montagem = ReturnType<typeof montar>;
let n = 0;
const lancar = (t: Montagem) => t.chamar('POST', '/pedidos', { sessao: adm, corpo: pedidoManual(), cabecalhos: { 'idempotency-key': `param-${++n}-abcdefghij` } });
const numerosDeLancamentos = async (t: Montagem, quantos: number) => {
  const r: number[] = [];
  for (let i = 0; i < quantos; i++) r.push((await lancar(t)).corpo.numero);
  return r;
};

describe('RN-PED-08: padrão = comportamento de hoje', () => {
  it('RN-PED-08: sem nada gravado, o GET traz prefixo vazio e o contador de hoje, e a numeração segue 1, 2, 3', async () => {
    const t = montar();
    const r = await t.chamar('GET', CAMINHO);
    expect(r).toMatchObject({ status: 200, corpo: { valores: { prefixo: '', numero_inicial: 1, frete_modalidade_padrao: 'CIF' }, padroes: ['prefixo', 'frete_modalidade_padrao'] } }); // o número inicial mostrado já é o piso de hoje (o contador)
    expect(await numerosDeLancamentos(t, 3)).toEqual([1, 2, 3]);
    const depois = await t.chamar('GET', CAMINHO);
    expect(depois.corpo.valores.numero_inicial).toBe(4); // o padrão acompanha o contador
  });
  it('RN-PED-08: sem prefixo gravado, a resposta de hoje não ganha campo novo', async () => {
    const t = montar();
    const criado = await lancar(t);
    expect(criado.corpo).not.toHaveProperty('numero_exibicao');
    const lista = await t.chamar('GET', '/pedidos');
    expect(lista.corpo.itens[0]).not.toHaveProperty('numero_exibicao');
  });
});

describe('permissão, licença e validação', () => {
  for (const perfil of PERFIS) {
    const permitido = pode(perfil as Perfil, 'pedido.parametro.gerir');
    it(`${perfil} ${permitido ? 'passa' : 'é barrado (403)'} nas duas rotas de parâmetros`, async () => {
      const t = montar();
      const s = sessaoDe(perfil as Perfil);
      const respostas = [await t.chamar('GET', CAMINHO, { sessao: s }), await t.chamar('PUT', CAMINHO, { sessao: s, corpo: { prefixo: 'PED-' } })];
      for (const r of respostas) {
        if (permitido) expect(r.status).toBe(200);
        else expect(r).toMatchObject({ status: 403, corpo: { codigo: 'PERFIL_SEM_PERMISSAO' } });
      }
    });
  }
  it('só o administrador gerencia os parâmetros do pedido', () => {
    expect(PERFIS.filter((p) => pode(p as Perfil, 'pedido.parametro.gerir'))).toEqual(['administrador']);
  });
  it('sem licença do módulo pedido: 403 MODULO_INATIVO', async () => {
    const t = montar();
    expect(await t.chamar('GET', CAMINHO, { semLicenca: true })).toMatchObject({ status: 403, corpo: { codigo: 'MODULO_INATIVO' } });
    expect(await t.chamar('PUT', CAMINHO, { semLicenca: true, corpo: { prefixo: 'X' } })).toMatchObject({ status: 403, corpo: { codigo: 'MODULO_INATIVO' } });
  });
  it('corpo fora do contrato é 400: prefixo com espaço, longo demais, número inicial zero ou fracionado, campo de outro dono', async () => {
    const t = montar();
    for (const corpo of [{ prefixo: 'PE D' }, { prefixo: 'ABCDEFGHIJK' }, { numero_inicial: 0 }, { numero_inicial: 1.5 }, { condicao_cliente_novo: null }]) {
      expect(await t.chamar('PUT', CAMINHO, { corpo })).toMatchObject({ status: 400 });
    }
  });
});

describe('RN-PED-08: número inicial e contador', () => {
  it('RN-PED-08: o número inicial acima do contador vira o próximo número e a numeração segue dali', async () => {
    const t = montar();
    await lancar(t); // 1
    const r = await t.chamar('PUT', CAMINHO, { corpo: { numero_inicial: 5000 } });
    expect(r).toMatchObject({ status: 200, corpo: { valores: { numero_inicial: 5000 } } });
    expect(await numerosDeLancamentos(t, 2)).toEqual([5000, 5001]);
  });
  it('RN-PED-08: o pedido do FDV recebe o número do ERP a partir do número inicial e mantém o UUID do FDV', async () => {
    const t = montar();
    await t.chamar('PUT', CAMINHO, { corpo: { numero_inicial: 700 } });
    const recebedor = criarRecebedorFdv({
      ...t.deps, outbox: new OutboxMemoria(), auditoria: new AuditoriaMemoria(), relogio: new RelogioFixo(new Date('2026-11-21T15:00:00Z')),
      licencas: { ler: async () => [{ modulo: 'pedido', ativo: true, valido_ate: null }] },
    });
    const fdv = pedidoFdv();
    const r = await recebedor.receber({ consultar: async () => [] }, fdv);
    expect(r).toMatchObject({ resultado: 'criado', numero: 700 });
    const de = await t.chamar('GET', `/pedidos/${(r as { pedido_id: string }).pedido_id}`);
    expect(de.corpo).toMatchObject({ numero: 700, origem: 'fdv', pedido_uuid: fdv.pedido_uuid });
    // reenvio do mesmo pedido: repetido, sem gastar número
    expect(await recebedor.receber({ consultar: async () => [] }, fdv)).toMatchObject({ resultado: 'repetido', numero: 700 });
    expect(await numerosDeLancamentos(t, 1)).toEqual([701]);
  });
  it('RN-PED-08: número inicial abaixo do último usado é 422 com o código da RN e nada muda', async () => {
    const t = montar();
    await numerosDeLancamentos(t, 3); // 1, 2, 3: contador em 4
    for (const numero_inicial of [1, 3]) {
      const r = await t.chamar('PUT', CAMINHO, { corpo: { numero_inicial } });
      expect(r).toMatchObject({ status: 422, corpo: { codigo: 'RN-PED-08' } });
    }
    expect(t.auditoria.filter((a) => a.acao === 'pedido.parametro.alterado')).toHaveLength(0);
    expect(await numerosDeLancamentos(t, 1)).toEqual([4]);
    expect(await t.chamar('PUT', CAMINHO, { corpo: { numero_inicial: 5 } })).toMatchObject({ status: 200 });
  });
  it('RN-PED-08: o contador não volta: baixar o número inicial depois de saltar é 422', async () => {
    const t = montar();
    await t.chamar('PUT', CAMINHO, { corpo: { numero_inicial: 1000 } });
    await numerosDeLancamentos(t, 2); // 1000, 1001
    expect(await t.chamar('PUT', CAMINHO, { corpo: { numero_inicial: 10 } })).toMatchObject({ status: 422, corpo: { codigo: 'RN-PED-08' } });
    expect(await numerosDeLancamentos(t, 1)).toEqual([1002]);
  });
});

describe('RN-PED-08: prefixo só enfeita a exibição', () => {
  it('RN-PED-08: com prefixo, lista, detalhe e CSV mostram prefixo + número; o número gravado e a busca pelo número seguem', async () => {
    const t = montar();
    await t.chamar('PUT', CAMINHO, { corpo: { prefixo: 'PED-' } });
    const criado = await lancar(t);
    expect(criado.corpo).toMatchObject({ numero: 1, numero_exibicao: 'PED-1' });
    expect((await t.chamar('GET', `/pedidos/${criado.corpo.id}`)).corpo).toMatchObject({ numero: 1, numero_exibicao: 'PED-1' });
    const lista = await t.chamar('GET', '/pedidos');
    expect(lista.corpo.itens[0]).toMatchObject({ numero: 1, numero_exibicao: 'PED-1' });
    expect((await t.chamar('GET', '/pedidos', { consulta: { busca: 'PED-1' } })).corpo.itens).toHaveLength(1);
    expect((await t.chamar('GET', '/pedidos', { consulta: { busca: '1' } })).corpo.itens).toHaveLength(1);
    const csv = await t.chamar('GET', '/pedidos/exportar');
    expect(String(csv.corpo)).toContain('PED-1');
  });
  it('RN-PED-08: tirar o prefixo (vazio) volta ao número puro, sem mexer no que foi gravado', async () => {
    const t = montar();
    await t.chamar('PUT', CAMINHO, { corpo: { prefixo: 'PED-' } });
    const criado = await lancar(t);
    await t.chamar('PUT', CAMINHO, { corpo: { prefixo: '' } });
    expect((await t.chamar('GET', `/pedidos/${criado.corpo.id}`)).corpo).not.toHaveProperty('numero_exibicao');
    expect(t.armazem.pedidos[0]?.numero).toBe(1);
  });
});

describe('idempotência, auditoria e multi-tenant', () => {
  it('PUT com os mesmos valores não grava nem audita; o que mudou audita só o campo alterado, sem dado pessoal', async () => {
    const t = montar();
    await t.chamar('PUT', CAMINHO, { corpo: { prefixo: 'PED-', numero_inicial: 100 } });
    const a = t.auditoria.filter((x) => x.acao === 'pedido.parametro.alterado');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ entidade: 'parametro', antes: { prefixo: '' }, depois: { prefixo: 'PED-', numero_inicial: 100 } });
    expect(await t.chamar('PUT', CAMINHO, { corpo: { prefixo: 'PED-', numero_inicial: 100 } })).toMatchObject({ status: 200 });
    expect(t.auditoria.filter((x) => x.acao === 'pedido.parametro.alterado')).toHaveLength(1);
    await t.chamar('PUT', CAMINHO, { corpo: { prefixo: 'OS-' } });
    const b = t.auditoria.filter((x) => x.acao === 'pedido.parametro.alterado');
    expect(b[1]).toMatchObject({ antes: { prefixo: 'PED-' }, depois: { prefixo: 'OS-' } });
    expect(Object.keys(b[1]?.depois ?? {})).toEqual(['prefixo']);
  });
  it('multi-tenant: o parâmetro e o contador de uma empresa não aparecem na outra', async () => {
    const a = montar();
    const b = montar();
    await a.chamar('PUT', CAMINHO, { corpo: { prefixo: 'A-', numero_inicial: 900 } });
    expect(await numerosDeLancamentos(a, 1)).toEqual([900]);
    expect((await b.chamar('GET', CAMINHO)).corpo.valores).toEqual({ prefixo: '', numero_inicial: 1, frete_modalidade_padrao: 'CIF' });
    expect(await numerosDeLancamentos(b, 1)).toEqual([1]);
    expect((await b.chamar('GET', '/pedidos')).corpo.itens[0]).not.toHaveProperty('numero_exibicao');
  });
});
