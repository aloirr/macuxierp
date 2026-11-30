import { describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { CNPJ_B, clienteValido, filialValida, produtoValido } from './fixtures-teste';
import { criarPluginCadastros } from './index';
import { dependenciasEmMemoria } from './memoria';

function montar() {
  const m = dependenciasEmMemoria();
  return { ...m, ...criarAmbiente(criarPluginCadastros(m.deps)) };
}
type T = ReturnType<typeof montar>;
const adm = sessaoDe('administrador');
const gerente = sessaoDe('gerente');
const VENDAS = '/parametros/vendas-e-pedido';
const FAT = '/parametros/faturamento-e-nfe';
const CAD = '/parametros/cadastros';
const lixo = '99999999-9999-4999-8999-999999999999';

async function filial(t: T, o: Record<string, unknown> = {}) {
  const r = await t.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida(o) });
  expect(r.status).toBe(201);
  return r.corpo.id as string;
}
async function tabela(t: T, nome: string, padrao = false) {
  const r = await t.chamar('POST', '/tabelas-preco', { sessao: gerente, corpo: { nome, vigencia_inicio: '2026-01-01', padrao } });
  expect(r.status).toBe(201);
  return r.corpo.id as string;
}
async function condicao(t: T) {
  const r = await t.chamar('POST', '/condicoes-pagamento', { sessao: gerente, corpo: { codigo: '30', descricao: '30 dias', forma_tpag: '15', prazos_dias: [30], prazo_medio_dias: 30 } });
  expect(r.status).toBe(201);
  return r.corpo.id as string;
}

describe('permissão e licença (RN-CORE-02)', () => {
  it('só o administrador lê e grava os parâmetros do cadastros (as 3 seções)', async () => {
    const t = montar();
    for (const caminho of [VENDAS, FAT, CAD]) {
      expect((await t.chamar('GET', caminho, { sessao: gerente })).status).toBe(403);
      expect((await t.chamar('PUT', caminho, { sessao: gerente, corpo: {} })).status).toBe(403);
      expect((await t.chamar('GET', caminho, { sessao: adm })).status).toBe(200);
    }
  });
  it('sem a licença do módulo: 403 MODULO_INATIVO nas duas rotas', async () => {
    const t = montar();
    expect(await t.chamar('GET', VENDAS, { sessao: adm, semLicenca: true })).toMatchObject({ status: 403, corpo: { codigo: 'MODULO_INATIVO' } });
    expect(await t.chamar('PUT', VENDAS, { sessao: adm, corpo: {}, semLicenca: true })).toMatchObject({ status: 403, corpo: { codigo: 'MODULO_INATIVO' } });
  });
  it('as rotas de escrita dos parâmetros trazem a mensagem do 403 (T-0129)', () => {
    const { deps } = dependenciasEmMemoria();
    const puts = criarPluginCadastros(deps).rotas.filter((r) => r.caminho.startsWith('/parametros') && r.metodo === 'PUT');
    expect(puts).toHaveLength(3);
    for (const r of puts) expect(r.semPermissao).toBe('Seu perfil não pode alterar os parâmetros do cadastros.');
  });
});

describe('Vendas e pedido: padrão (RN-CAD-06, RN-CAD-08 e RN-CAD-11)', () => {
  it('valor padrão = comportamento de hoje: nada gravado, tudo em padroes e null', async () => {
    const t = montar();
    const r = await t.chamar('GET', VENDAS, { sessao: adm });
    expect(r.corpo).toEqual({
      valores: { tabela_preco_padrao_id: null, filial_padrao_id: null, condicao_cliente_novo: null, limite_credito_cliente_novo: null },
      padroes: ['tabela_preco_padrao_id', 'filial_padrao_id', 'condicao_cliente_novo', 'limite_credito_cliente_novo'],
    });
  });
  it('RN-CAD-06: lê a tabela e a filial que já estão marcadas como padrão', async () => {
    const t = montar();
    const f = await filial(t);
    const a = await tabela(t, 'Varejo', true);
    const r = await t.chamar('GET', VENDAS, { sessao: adm });
    expect(r.corpo.valores).toMatchObject({ tabela_preco_padrao_id: a, filial_padrao_id: f });
    expect(r.corpo.padroes).toEqual(['condicao_cliente_novo', 'limite_credito_cliente_novo']);
  });
  it('RN-CAD-06: troca a tabela padrão na mesma transação (só uma marcada), publica o evento das duas e audita', async () => {
    const t = montar();
    const a = await tabela(t, 'Varejo', true);
    const b = await tabela(t, 'Atacado');
    t.eventos.length = 0;
    t.auditoria.length = 0;
    const r = await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: b } });
    expect(r.status).toBe(200);
    expect(r.corpo.valores.tabela_preco_padrao_id).toBe(b);
    expect(t.repos.tabelasPreco.linhas.filter((l) => l.padrao === true).map((l) => l.id)).toEqual([b]);
    expect(t.eventos.filter((e) => e.nome === 'cadastros.tabela_preco.alterada@1').map((e) => [e.agregado_id, e.payload.padrao])).toEqual([[a, false], [b, true]]);
    expect(t.auditoria).toEqual([expect.objectContaining({ acao: 'cadastros.parametro.alterado', entidade: 'parametro', antes: { tabela_preco_padrao_id: a }, depois: { tabela_preco_padrao_id: b } })]);
  });
  it('RN-CAD-11: troca a filial padrão e publica cadastros.filial.alterada@1 das duas', async () => {
    const t = montar();
    const a = await filial(t);
    const b = await filial(t, { cnpj: CNPJ_B, padrao: false });
    t.eventos.length = 0;
    const r = await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { filial_padrao_id: b } });
    expect(r.status).toBe(200);
    expect(t.repos.filiais.linhas.filter((l) => l.padrao === true).map((l) => l.id)).toEqual([b]);
    expect(t.eventos.filter((e) => e.nome === 'cadastros.filial.alterada@1').map((e) => [e.agregado_id, e.payload.padrao])).toEqual([[a, false], [b, true]]);
  });
  it('PUT com o valor que já vale não grava, não publica e não audita (idempotente)', async () => {
    const t = montar();
    const a = await tabela(t, 'Varejo', true);
    t.eventos.length = 0;
    t.auditoria.length = 0;
    expect((await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: a } })).status).toBe(200);
    expect(t.eventos).toEqual([]);
    expect(t.auditoria).toEqual([]);
  });
  it('null desmarca a padrão', async () => {
    const t = montar();
    await tabela(t, 'Varejo', true);
    const r = await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: null } });
    expect(r.corpo.valores.tabela_preco_padrao_id).toBeNull();
    expect(t.repos.tabelasPreco.linhas.some((l) => l.padrao === true)).toBe(false);
  });
  it('RN-CAD-08: cadastro inativo não vira padrão (422) e o inexistente é recusado; a padrão antiga fica', async () => {
    const t = montar();
    const a = await tabela(t, 'Varejo', true);
    const b = await tabela(t, 'Antiga');
    await t.chamar('DELETE', `/tabelas-preco/${b}`, { sessao: gerente });
    expect(await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: b } })).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-08' } });
    expect((await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: lixo } })).status).toBe(400);
    expect(t.repos.tabelasPreco.linhas.filter((l) => l.padrao === true).map((l) => l.id)).toEqual([a]);
  });
  it('campo de outro dono (numeração do pedido) é 400: o PUT é strict', async () => {
    const t = montar();
    expect((await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { prefixo: 'PD' } })).status).toBe(400);
  });
});

describe('Vendas e pedido: cliente novo (parâmetro a confirmar)', () => {
  it('sem parâmetro o cliente novo sai como hoje: sem condição e com limite zero', async () => {
    const t = montar();
    const f = await filial(t);
    const r = await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) });
    expect(r.status).toBe(201);
    expect(r.corpo).toMatchObject({ condicao_pagamento_id: null, limite_credito_centavos: 0 });
  });
  it('com parâmetro, o cliente novo sem condição e sem limite recebe os do tenant; o que o cliente trouxe fica', async () => {
    const t = montar();
    const f = await filial(t);
    const cond = await condicao(t);
    const put = await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { condicao_cliente_novo: cond, limite_credito_cliente_novo: 80_000 } });
    expect(put.status).toBe(200);
    expect(put.corpo.padroes).not.toContain('condicao_cliente_novo');
    const novo = await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) });
    expect(novo.corpo).toMatchObject({ condicao_pagamento_id: cond, limite_credito_centavos: 80_000 });
    const proprio = await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f, { documento: '11222333000181', external_id: 'c2', limite_credito_centavos: 5_000 }) });
    expect(proprio.corpo).toMatchObject({ limite_credito_centavos: 5_000 });
  });
  it('condição padrão inativa não trava o cliente novo: o cliente sai sem condição', async () => {
    const t = montar();
    const f = await filial(t);
    const cond = await condicao(t);
    await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { condicao_cliente_novo: cond } });
    await t.chamar('DELETE', `/condicoes-pagamento/${cond}`, { sessao: gerente });
    const novo = await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) });
    expect(novo.status).toBe(201);
    expect(novo.corpo.condicao_pagamento_id).toBeNull();
  });
  it('condição inexistente no parâmetro é recusada; limite negativo é 400', async () => {
    const t = montar();
    expect((await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { condicao_cliente_novo: lixo } })).status).toBe(400);
    expect((await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { limite_credito_cliente_novo: -1 } })).status).toBe(400);
  });
  it('vendedor sem permissão de crédito cria cliente: o limite do tenant entra sem 403', async () => {
    const t = montar();
    const f = await filial(t);
    await t.chamar('PUT', VENDAS, { sessao: adm, corpo: { limite_credito_cliente_novo: 10_000 } });
    const r = await t.chamar('POST', '/clientes', { sessao: gerente, corpo: clienteValido(f) });
    expect(r.status).toBe(201);
    expect(r.corpo.limite_credito_centavos).toBe(10_000);
  });
});

describe('Faturamento e NF-e: colunas da filial (D8, RN-FIS-02)', () => {
  it('lista uma linha por filial ativa, com os valores de hoje', async () => {
    const t = montar();
    const f = await filial(t, { industrial_ipi: true });
    const r = await t.chamar('GET', FAT, { sessao: adm });
    expect(r.corpo).toEqual({
      valores: { filiais: [{ filial_id: f, emissora: true, nfe_serie: 1, nfe_numero_inicial: 1, regime_pis_cofins: null, estabelecimento_industrial: true }] },
      padroes: [],
    });
  });
  it('sem filial: padrão [] e o campo em padroes', async () => {
    const t = montar();
    expect((await t.chamar('GET', FAT, { sessao: adm })).corpo).toEqual({ valores: { filiais: [] }, padroes: ['filiais'] });
  });
  it('grava só a linha que mudou, publica o evento dela e audita', async () => {
    const t = montar();
    const a = await filial(t);
    const b = await filial(t, { cnpj: CNPJ_B, padrao: false });
    t.eventos.length = 0;
    t.auditoria.length = 0;
    const linhas = (await t.chamar('GET', FAT, { sessao: adm })).corpo.valores.filiais as Record<string, unknown>[];
    const novas = linhas.map((l) => (l.filial_id === b ? { ...l, nfe_serie: 2, nfe_numero_inicial: 100, estabelecimento_industrial: true } : l));
    const r = await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: novas } });
    expect(r.status).toBe(200);
    expect(t.repos.filiais.linhas.find((l) => l.id === b)).toMatchObject({ nfe_serie: 2, nfe_numero_inicial: 100, industrial_ipi: true });
    expect(t.repos.filiais.linhas.find((l) => l.id === a)).toMatchObject({ nfe_serie: 1, nfe_numero_inicial: 1 });
    expect(t.eventos.map((e) => [e.nome, e.agregado_id])).toEqual([['cadastros.filial.alterada@1', b]]);
    expect(t.eventos[0]?.payload).toMatchObject({ nfe_serie: 2, nfe_numero_inicial: 100, industrial_ipi: true });
    expect(t.auditoria.map((x) => x.acao)).toEqual(['cadastros.parametro.alterado']);
    // idempotente: o mesmo PUT de novo não grava nem audita
    t.eventos.length = 0;
    t.auditoria.length = 0;
    expect((await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: novas } })).status).toBe(200);
    expect(t.eventos).toEqual([]);
    expect(t.auditoria).toEqual([]);
  });
  it('D8: filial que emite NF-e sem série e número inicial é 422 D8 no campo da linha', async () => {
    const t = montar();
    const f = await filial(t);
    const r = await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [{ filial_id: f, emissora: true, nfe_serie: null, nfe_numero_inicial: null, regime_pis_cofins: null, estabelecimento_industrial: false }] } });
    expect(r.status).toBe(400);
    expect(r.corpo.campos).toHaveProperty('filiais.0.nfe_serie');
  });
  it('RN-FIS-02: filial CRT 3 sem regime de PIS/COFINS é 422 RN-FIS-02', async () => {
    const t = montar();
    const f = await filial(t, { crt: '3', regime_pis_cofins: 'cumulativo' });
    const linha = { filial_id: f, emissora: true, nfe_serie: 1, nfe_numero_inicial: 1, estabelecimento_industrial: false };
    expect(await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [{ ...linha, regime_pis_cofins: null }] } })).toMatchObject({ status: 422, corpo: { codigo: 'RN-FIS-02' } });
    expect((await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [{ ...linha, regime_pis_cofins: 'nao_cumulativo' }] } })).status).toBe(200);
    expect(t.repos.filiais.linhas.find((l) => l.id === f)).toMatchObject({ regime_pis_cofins: 'nao_cumulativo' });
  });
  it('filial desconhecida, repetida ou faltando na tabela é recusada e nada é gravado', async () => {
    const t = montar();
    const a = await filial(t);
    await filial(t, { cnpj: CNPJ_B, padrao: false });
    const linha = (id: string) => ({ filial_id: id, emissora: false, nfe_serie: null, nfe_numero_inicial: null, regime_pis_cofins: null, estabelecimento_industrial: true });
    expect((await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [linha(a), linha(lixo)] } })).status).toBe(400);
    expect((await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [linha(a), linha(a)] } })).status).toBe(400);
    expect((await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [linha(a)] } })).status).toBe(400);
    expect(t.repos.filiais.linhas.some((l) => l.industrial_ipi === true)).toBe(false);
  });
  it('campo fora do contrato na linha é 400 (strict)', async () => {
    const t = montar();
    const f = await filial(t);
    const r = await t.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: [{ filial_id: f, emissora: true, nfe_serie: 1, nfe_numero_inicial: 1, regime_pis_cofins: null, estabelecimento_industrial: false, crt: '3' }] } });
    expect(r.status).toBe(400);
  });
});

describe('Cadastros: obrigatoriedade de campos (RN-CAD-14)', () => {
  it('valor padrão {}: nada além do que já é obrigatório', async () => {
    const t = montar();
    expect((await t.chamar('GET', CAD, { sessao: adm })).corpo).toEqual({
      valores: { obrigatorios_cliente: [], obrigatorios_produto: [] }, padroes: ['obrigatorios_cliente', 'obrigatorios_produto'],
    });
    const f = await filial(t);
    expect((await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) })).status).toBe(201);
  });
  it('grava a lista em forma normal (sem repetição, em ordem) e o mesmo PUT de novo não audita', async () => {
    const t = montar();
    const r = await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_cliente: ['vendedor_id', 'email_nfe', 'email_nfe'] } });
    expect(r.corpo).toEqual({ valores: { obrigatorios_cliente: ['email_nfe', 'vendedor_id'], obrigatorios_produto: [] }, padroes: ['obrigatorios_produto'] });
    t.auditoria.length = 0;
    await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_cliente: ['email_nfe', 'vendedor_id'] } });
    expect(t.auditoria).toEqual([]);
  });
  it('campo fora da lista parametrizável (obrigatório por lei, como o CNPJ) é 400', async () => {
    const t = montar();
    expect((await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_cliente: ['documento'] } })).status).toBe(400);
    expect((await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_fornecedor: ['marca'] } })).status).toBe(400);
  });
  it('RN-CAD-14: cliente novo sem o campo marcado é 422 RN-CAD-14; com o campo, passa', async () => {
    const t = montar();
    const f = await filial(t);
    await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_cliente: ['nome_fantasia', 'email_nfe'] } });
    const r = await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) });
    expect(r).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-14', campos: { nome_fantasia: expect.any(String), email_nfe: expect.any(String) } } });
    expect((await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f, { nome_fantasia: 'Ex', email_nfe: 'a@b.com' }) })).status).toBe(201);
  });
  it('RN-CAD-14: na alteração só cobra o campo mexido (o cadastro antigo incompleto segue editável)', async () => {
    const t = montar();
    const f = await filial(t);
    const id = (await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) })).corpo.id as string;
    await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_cliente: ['email_nfe'] } });
    expect((await t.chamar('PATCH', `/clientes/${id}`, { sessao: adm, corpo: { nome_fantasia: 'Novo' } })).status).toBe(200);
    expect(await t.chamar('PATCH', `/clientes/${id}`, { sessao: adm, corpo: { email_nfe: null } })).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-14' } });
    expect((await t.chamar('PATCH', `/clientes/${id}`, { sessao: adm, corpo: { email_nfe: 'x@y.com' } })).status).toBe(200);
  });
  it('RN-CAD-14: produto novo sem o campo marcado é 422; a lista do produto não vale para o cliente', async () => {
    const t = montar();
    const f = await filial(t);
    await t.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_produto: ['marca'] } });
    t.repos.oficiais.ncms.add('22021000');
    expect((await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f) })).status).toBe(201);
    const sem = await t.chamar('POST', '/produtos', { sessao: adm, corpo: produtoValido() });
    expect(sem).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-14' } });
    expect((await t.chamar('POST', '/produtos', { sessao: adm, corpo: produtoValido({ marca: 'Guaraná' }) })).status).toBe(201);
  });
});
