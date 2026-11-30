import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import { criarPluginCadastros } from './index';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { CNPJ_A, CNPJ_B, filialValida, clienteValido } from './fixtures-teste';
import { dependenciasEmMemoria } from './memoria';

const adm = sessaoDe('administrador');
const GERENTE = '77777777-7777-4777-8777-777777777777';
const U = { ana: '33333333-3333-4333-8333-333333333333', beto: '44444444-4444-4444-8444-444444444444', caio: '55555555-5555-4555-8555-555555555555', sup: '66666666-6666-4666-8666-666666666666' };

/** Dublê da porta do core: Ana e Beto são da equipe do gerente; Caio é vendedor de outra equipe; o supervisor não é vendedor. */
function hierarquiaFalsa(): PortaHierarquia {
  const perfis: Record<string, string> = { [U.ana]: 'vendedor', [U.beto]: 'vendedor', [U.caio]: 'vendedor', [U.sup]: 'supervisor' };
  const nomes: Record<string, string> = { [U.ana]: 'Ana', [U.beto]: 'Beto', [U.caio]: 'Caio', [GERENTE]: 'Gerente' };
  return {
    async hierarquiaDe(id) { return perfis[id] ? { usuario_id: id, perfil: perfis[id] as never, superior_id: null, supervisor_id: null, gerente_id: null } : null; },
    async subordinados(id) { return id === GERENTE ? [U.ana, U.beto, U.sup] : id === U.sup ? [U.caio] : []; },
    async resumos(ids) { return ids.filter((i) => nomes[i]).map((i) => ({ id: i, nome: nomes[i] as string, external_id: null })); },
    async garantirVendedorSemAcesso() {},
  };
}

async function cenario(opcoes: { hierarquia?: PortaHierarquia } = { hierarquia: hierarquiaFalsa() }) {
  const m = dependenciasEmMemoria(opcoes);
  const amb = criarAmbiente(criarPluginCadastros(m.deps));
  const t = { ...m, ...amb };
  const f = (await t.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida() })).corpo.id as string;
  const vend = async (codigo: string, nome: string, usuario_id: string) =>
    (await t.chamar('POST', '/vendedores', { sessao: adm, corpo: { codigo, nome, filial_id: f, usuario_id } })).corpo.id as string;
  const vAna = await vend('V1', 'Ana', U.ana);
  const vBeto = await vend('V2', 'Beto', U.beto);
  const vCaio = await vend('V3', 'Caio', U.caio);
  const cli = async (doc: string, nome: string, vendedor_id: string | null) =>
    (await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f, { documento: doc, razao_social: nome, vendedor_id }) })).corpo.id as string;
  const c1 = await cli(CNPJ_A, 'Mercado Um', vAna);
  const c2 = await cli('21333444000119', 'Padaria Dois', vAna);
  const c3 = await cli(CNPJ_B, 'Bar Tres', vBeto);
  const c4 = await cli('45997418000153', 'Loja Quatro', vCaio);
  const livre = await cli('00360305000104', 'Sem Dono', null);
  t.eventos.length = 0;
  const gerente = sessaoDe('gerente', GERENTE);
  const chave = () => ({ 'idempotency-key': randomUUID() });
  return { t, f, vAna, vBeto, vCaio, c1, c2, c3, c4, livre, gerente, chave };
}

describe('carteira: leitura (RN-CORE-47)', () => {
  it('RN-CORE-47: o administrador lista a carteira do usuário vendedor; resumo traz total, encontrados e bloqueados', async () => {
    const { t, c1, c2 } = await cenario();
    const l = await t.chamar('GET', `/carteira/${U.ana}`, { sessao: adm });
    expect(l.status).toBe(200);
    expect(l.corpo.itens.map((i: { id: string }) => i.id).sort()).toEqual([c1, c2].sort());
    expect(l.corpo).not.toHaveProperty('total');
    expect(l.corpo.itens[0]).toMatchObject({ bloqueado: false, inativo: false });
    const r = await t.chamar('GET', `/carteira/${U.ana}/resumo`, { sessao: adm, consulta: { busca: 'padaria' } });
    expect(r.corpo).toEqual({ total: 2, encontrados: 1, bloqueados: 0 });
  });
  it('RN-CORE-47: o CPF nunca sai (documento só de PJ)', async () => {
    const { t, f, vAna } = await cenario();
    await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f, { tipo_pessoa: 'PF', documento: '52998224725', razao_social: 'Pessoa Fisica', vendedor_id: vAna }) });
    const l = await t.chamar('GET', `/carteira/${U.ana}`, { sessao: adm });
    expect(l.corpo.itens.find((i: { nome: string }) => i.nome === 'Pessoa Fisica').documento).toBeNull();
    expect(JSON.stringify(l.corpo)).not.toContain('52998224725');
  });
  it('RN-CORE-47: o vendedor lê só a própria carteira; a de outro é 403', async () => {
    const { t } = await cenario();
    expect((await t.chamar('GET', `/carteira/${U.ana}`, { sessao: sessaoDe('vendedor', U.ana) })).status).toBe(200);
    expect((await t.chamar('GET', `/carteira/${U.beto}`, { sessao: sessaoDe('vendedor', U.ana) })).status).toBe(403);
  });
  it('RN-CORE-47: o gerente lê a equipe e não lê vendedor de outra equipe (403)', async () => {
    const { t, gerente } = await cenario();
    expect((await t.chamar('GET', `/carteira/${U.beto}`, { sessao: gerente })).status).toBe(200);
    expect((await t.chamar('GET', `/carteira/${U.caio}`, { sessao: gerente })).status).toBe(403);
    expect((await t.chamar('GET', `/carteira/${U.caio}/resumo`, { sessao: gerente })).status).toBe(403);
    expect((await t.chamar('GET', `/carteira/${U.caio}/historico`, { sessao: gerente })).status).toBe(403);
  });
  it('usuário que não é vendedor: 404', async () => {
    const { t } = await cenario();
    expect((await t.chamar('GET', `/carteira/${U.sup}`, { sessao: adm })).status).toBe(404);
  });
  it('sem a porta da hierarquia ligada, a carteira responde 503 (nunca abre nem fecha por engano)', async () => {
    const { t } = await cenario({});
    expect((await t.chamar('GET', `/carteira/${U.ana}/historico`, { sessao: adm })).status).toBe(503);
  });
});

describe('carteira: transferir, acrescentar e retirar (RN-CAD-21, ADR 0025 §5.3.1)', () => {
  it('RN-CAD-21: transferir a carteira inteira publica o @2, o @1 e o cliente de cada troca, e grava o lote no histórico', async () => {
    const { t, vAna, vBeto, c1, c2, gerente, chave } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo: { para_usuario_id: U.beto }, cabecalhos: chave() });
    expect(r.status).toBe(200);
    expect(r.corpo.quantidade).toBe(2);
    const lote = r.corpo.lote_id as string;
    const nomes = t.eventos.map((e) => e.nome).sort();
    expect(nomes).toEqual(['cadastros.carteira.alterada@1', 'cadastros.carteira.alterada@2', 'cadastros.cliente.alterado@1', 'cadastros.cliente.alterado@1']);
    const e2 = t.eventos.find((e) => e.nome === 'cadastros.carteira.alterada@2');
    expect(e2).toMatchObject({ agregado_id: lote, payload: { lote_id: lote, movimento: 'transferir', para: vBeto } });
    expect((e2?.payload.itens as { cliente_id: string; de: string }[]).map((i) => [i.cliente_id, i.de]).sort()).toEqual([[c1, vAna], [c2, vAna]].sort());
    expect(t.eventos.find((e) => e.nome === 'cadastros.carteira.alterada@1')?.payload).toMatchObject({ de: vAna, para: vBeto });
    expect(t.auditoria.at(-1)).toMatchObject({ acao: 'carteira.transferir', entidade: 'vendedor' });
    expect(t.repos.carteira.ajusteAtual()).toMatchObject({ lote, autor: GERENTE, origem: 'bko' });
    const h = await t.chamar('GET', `/carteira/${U.beto}/historico`, { sessao: gerente });
    expect(h.corpo.itens[0]).toMatchObject({ id: lote, lote_id: lote, movimento: 'transferir', quantidade: 2, origem: 'bko', de: { id: U.ana, nome: 'Ana' }, para: { id: U.beto, nome: 'Beto' }, autor_nome: 'Gerente' });
  });
  it('RN-CAD-21: a mesma Idempotency-Key devolve a mesma resposta sem repetir; sem a chave é 400', async () => {
    const { t, gerente, c1 } = await cenario();
    const k = { 'idempotency-key': randomUUID() };
    const corpo = { para_usuario_id: U.beto, cliente_ids: [c1] };
    const a = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo, cabecalhos: k });
    const b = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo, cabecalhos: k });
    expect(b.corpo).toEqual(a.corpo);
    expect(t.eventos.filter((e) => e.nome === 'cadastros.carteira.alterada@2')).toHaveLength(1);
    await expect(t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo })).resolves.toMatchObject({ status: 400 });
  });
  it('RN-CAD-21 e RN-CORE-47: origem ou destino fora da equipe é 403 e nada é gravado', async () => {
    const { t, vAna, gerente, chave, c1 } = await cenario();
    const fora = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo: { para_usuario_id: U.caio }, cabecalhos: chave() });
    expect(fora.status).toBe(403);
    const origemFora = await t.chamar('POST', `/carteira/${U.caio}/retirar`, { sessao: gerente, corpo: { cliente_ids: [c1] }, cabecalhos: chave() });
    expect(origemFora.status).toBe(403);
    expect(t.eventos).toHaveLength(0);
    expect(await t.repos.carteira.carteiraViva(vAna)).toHaveLength(2);
  });
  it('RN-CAD-21: o administrador mexe em qualquer carteira', async () => {
    const { t, chave } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.caio}/transferir`, { sessao: adm, corpo: { para_usuario_id: U.ana }, cabecalhos: chave() });
    expect(r.status).toBe(200);
  });
  it('RN-CAD-21: o perfil sem a ação não transfere (403 do perfil)', async () => {
    const { t, chave } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.ana}/retirar`, { sessao: sessaoDe('faturista'), corpo: { cliente_ids: [randomUUID()] }, cabecalhos: chave() });
    expect(r.status).toBe(403);
  });
  it('RN-CAD-21: o destino precisa ser vendedor (422); transferir para a própria carteira é 422', async () => {
    const { t, gerente, chave } = await cenario();
    const naoVendedor = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo: { para_usuario_id: U.sup }, cabecalhos: chave() });
    expect(naoVendedor).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-21' } });
    const mesmo = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo: { para_usuario_id: U.ana }, cabecalhos: chave() });
    expect(mesmo).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-21' } });
  });
  it('RN-CAD-21: transferir cliente que não está na carteira de origem é 422', async () => {
    const { t, gerente, chave, c3 } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.ana}/transferir`, { sessao: gerente, corpo: { para_usuario_id: U.beto, cliente_ids: [c3] }, cabecalhos: chave() });
    expect(r).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-21' } });
  });
  it('RN-CAD-21: retirar deixa o cliente sem vendedor e publica só o @2 (sem @1: não há destino)', async () => {
    const { t, c1, vAna, gerente, chave } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.ana}/retirar`, { sessao: gerente, corpo: { cliente_ids: [c1] }, cabecalhos: chave() });
    expect(r.corpo.quantidade).toBe(1);
    expect((await t.chamar('GET', `/clientes/${c1}`, { sessao: adm })).corpo.vendedor_id).toBeNull();
    expect(t.eventos.filter((e) => e.nome.startsWith('cadastros.carteira')).map((e) => e.nome)).toEqual(['cadastros.carteira.alterada@2']);
    expect(t.eventos.find((e) => e.nome === 'cadastros.carteira.alterada@2')?.payload).toMatchObject({ movimento: 'retirar', para: null, itens: [{ cliente_id: c1, de: vAna }] });
  });
  it('RN-CAD-21: acrescentar traz cliente sem vendedor ou de outro da equipe; de outra equipe é 403', async () => {
    const { t, c3, c4, livre, vBeto, gerente, chave } = await cenario();
    const ok = await t.chamar('POST', `/carteira/${U.ana}/acrescentar`, { sessao: gerente, corpo: { cliente_ids: [c3, livre] }, cabecalhos: chave() });
    expect(ok.corpo.quantidade).toBe(2);
    const e2 = t.eventos.find((e) => e.nome === 'cadastros.carteira.alterada@2');
    expect((e2?.payload.itens as { cliente_id: string; de: string | null }[]).find((i) => i.cliente_id === c3)?.de).toBe(vBeto);
    expect((e2?.payload.itens as { cliente_id: string; de: string | null }[]).find((i) => i.cliente_id === livre)?.de).toBeNull();
    t.eventos.length = 0;
    const fora = await t.chamar('POST', `/carteira/${U.ana}/acrescentar`, { sessao: gerente, corpo: { cliente_ids: [c4] }, cabecalhos: chave() });
    expect(fora.status).toBe(403);
    expect(t.eventos).toHaveLength(0);
  });
  it('RN-CAD-21: acrescentar quem já é da carteira não muda nada (quantidade 0, sem evento)', async () => {
    const { t, c1, gerente, chave } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.ana}/acrescentar`, { sessao: gerente, corpo: { cliente_ids: [c1] }, cabecalhos: chave() });
    expect(r.corpo.quantidade).toBe(0);
    expect(t.eventos).toHaveLength(0);
  });
  it('as entradas são estritas: campo a mais é 400', async () => {
    const { t, gerente, chave } = await cenario();
    const r = await t.chamar('POST', `/carteira/${U.ana}/retirar`, { sessao: gerente, corpo: { cliente_ids: [randomUUID()], extra: 1 }, cabecalhos: chave() });
    expect(r.status).toBe(400);
  });
});

describe('clientes: escopo de leitura (RN-CORE-47)', () => {
  const ids = (r: { corpo: { itens: { id: string }[] } }) => r.corpo.itens.map((i) => i.id).sort();

  it('RN-CORE-47 (H6): o gerente lista os clientes da equipe e os sem vendedor (os de outra equipe ficam fora); o supervisor não vê os sem vendedor', async () => {
    const { t, gerente, c1, c2, c3, livre } = await cenario();
    expect(ids(await t.chamar('GET', '/clientes', { sessao: gerente }))).toEqual([c1, c2, c3, livre].sort());
    expect(ids(await t.chamar('GET', '/clientes', { sessao: sessaoDe('supervisor', U.sup) }))).not.toContain(livre);
    expect((await t.chamar('GET', `/clientes/${livre}`, { sessao: sessaoDe('supervisor', U.sup) })).status).toBe(404);
  });
  it('RN-CORE-47: o filtro vendedor_id da URL não alarga o escopo do gerente', async () => {
    const { t, gerente, vCaio } = await cenario();
    expect((await t.chamar('GET', '/clientes', { sessao: gerente, consulta: { vendedor_id: vCaio } })).corpo.itens).toEqual([]);
  });
  it('RN-CORE-47: o supervisor lista os clientes da equipe dele', async () => {
    const { t, c4 } = await cenario();
    expect(ids(await t.chamar('GET', '/clientes', { sessao: sessaoDe('supervisor', U.sup) }))).toEqual([c4]);
  });
  it('RN-CORE-47: o administrador e o perfil sem equipe veem todos', async () => {
    const { t } = await cenario();
    expect((await t.chamar('GET', '/clientes', { sessao: adm })).corpo.itens).toHaveLength(5);
    expect((await t.chamar('GET', '/clientes', { sessao: sessaoDe('faturista') })).corpo.itens).toHaveLength(5);
  });
  it('RN-CORE-47: detalhe, endereços e contatos de cliente fora da equipe são 404; da equipe, 200', async () => {
    const { t, gerente, c1, c4, livre } = await cenario();
    expect((await t.chamar('GET', `/clientes/${c1}`, { sessao: gerente })).status).toBe(200);
    expect((await t.chamar('GET', `/clientes/${c4}`, { sessao: gerente })).status).toBe(404);
    expect((await t.chamar('GET', `/clientes/${livre}`, { sessao: gerente })).status).toBe(200); // H6: sem vendedor, o gerente vê
    expect((await t.chamar('GET', `/clientes/${c4}/enderecos`, { sessao: gerente })).status).toBe(404);
    expect((await t.chamar('GET', `/clientes/${c4}/contatos`, { sessao: gerente })).status).toBe(404);
    expect((await t.chamar('PATCH', `/clientes/${c4}`, { sessao: gerente, corpo: { nome_fantasia: 'X' } })).status).toBe(404);
  });
  it('RN-CORE-47 (H6): gerente sem equipe vê só os clientes sem vendedor', async () => {
    const { t, livre } = await cenario();
    expect(ids(await t.chamar('GET', '/clientes', { sessao: sessaoDe('gerente', '88888888-8888-4888-8888-888888888888') }))).toEqual([livre]);
  });
  it('RN-CORE-47: sem a porta da hierarquia, a leitura do gerente é 503 (não abre nem fecha por engano)', async () => {
    const { t, f } = await cenario({});
    void f;
    expect((await t.chamar('GET', '/clientes', { sessao: sessaoDe('gerente', GERENTE) })).status).toBe(503);
  });
  it('RN-CORE-47: multi-tenant, o escopo vale por tenant (o vendedor do outro tenant não aparece na equipe)', async () => {
    const { t, gerente, f, c1 } = await cenario();
    // O vendedor de um segundo tenant tem outro usuário e não está na equipe do gerente: o cliente dele não entra na lista deste.
    const alheio = await t.chamar('POST', '/vendedores', { sessao: adm, corpo: { codigo: 'V9', nome: 'Zeca', filial_id: f, usuario_id: '99999999-9999-4999-8999-999999999999' } });
    await t.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(f, { documento: '13244555000112', razao_social: 'Alheio', vendedor_id: alheio.corpo.id }) });
    const l = ids(await t.chamar('GET', '/clientes', { sessao: gerente }));
    expect(l).toContain(c1);
    expect(l).toHaveLength(4); // equipe (3) + o sem vendedor (H6); o do outro tenant fica fora
  });
});

describe('carteira antiga POST /carteira/transferir: equipe e lote (RN-CORE-47, RN-CAD-21)', () => {
  it('RN-CORE-47: o gerente transfere entre vendedores da equipe, com lote, autor e origem bko', async () => {
    const { t, vAna, vBeto, gerente } = await cenario();
    const r = await t.chamar('POST', '/carteira/transferir', { sessao: gerente, corpo: { de: vAna, para: vBeto } });
    expect(r.status).toBe(200);
    expect(t.repos.carteira.ajusteAtual()).toMatchObject({ autor: GERENTE, origem: 'bko' });
    expect(t.repos.carteira.ajusteAtual()?.lote).toEqual(expect.any(String));
  });
  it('RN-CORE-47: vendedor de fora da equipe, na origem ou no destino, é 403 e nada muda', async () => {
    const { t, vAna, vCaio, gerente, c4 } = await cenario();
    expect((await t.chamar('POST', '/carteira/transferir', { sessao: gerente, corpo: { de: vCaio, para: vAna } })).status).toBe(403);
    expect((await t.chamar('POST', '/carteira/transferir', { sessao: gerente, corpo: { de: vAna, para: vCaio } })).status).toBe(403);
    expect((await t.chamar('GET', `/clientes/${c4}`, { sessao: adm })).corpo.vendedor_id).toBe(vCaio);
    expect(t.eventos).toHaveLength(0);
  });
  it('RN-CORE-47: o administrador transfere entre quaisquer vendedores', async () => {
    const { t, vAna, vCaio } = await cenario();
    expect((await t.chamar('POST', '/carteira/transferir', { sessao: adm, corpo: { de: vCaio, para: vAna } })).status).toBe(200);
  });
});
