/**
 * T-0145b: RN-CAD-04 (NCM/CEST) e RN-FIS-02 (regime PIS/COFINS pelo CRT) valem igual nos três caminhos de gravação:
 * rota manual (`/v1/cadastros`), carga CSV e `/v1/entrada` (lote do Hub). Cada caso roda nos três e o resultado é o mesmo.
 */
import { AuditoriaMemoria, FilaDeTrabalhosMemoria, OutboxMemoria } from '@macuxierp/platform-sdk/testes';
import { TRABALHO_ENTRADA_LOTE, type Trabalho } from '@macuxierp/platform-sdk';
import type { CorpoLote } from '@macuxierp/platform-sdk/hub-v1';
import { describe, expect, it } from 'vitest';
import type { RelatorioCarga } from '../contracts';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { criarExecutorEntradaLote } from './entrada-lote';
import { EntradaMemoria } from './entrada-memoria';
import { filialValida, produtoValido } from './fixtures-teste';
import { criarPluginCadastros } from './index';
import { dependenciasEmMemoria } from './memoria';

const adm = sessaoDe('administrador');
const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const NCM_ST = '22021000';
const NCM_SEM_ST = '21069030';
const CEST_DO_NCM = '0300100';
const CEST_OUTRO = '0300200';

function montar() {
  const m = dependenciasEmMemoria();
  const o = m.repos.oficiais;
  o.municipiosPorUf.set('AM', [{ ibge: '1302603', nome: 'Manaus' }]);
  o.ncms.add(NCM_ST).add(NCM_SEM_ST);
  o.cests.set(NCM_ST, [CEST_DO_NCM]);
  o.todosCests.add(CEST_DO_NCM).add(CEST_OUTRO);
  const amb = criarAmbiente(criarPluginCadastros(m.deps));
  const entrada = new EntradaMemoria();
  const executor = criarExecutorEntradaLote({
    repositorios: m.deps.repositorios, entrada: () => entrada, outbox: new OutboxMemoria(), auditoria: new AuditoriaMemoria(), fila: new FilaDeTrabalhosMemoria(),
    agora: () => new Date('2026-11-26T16:00:00.000Z'),
  });
  return { ...m, ...amb, entrada, executor };
}
type Ambiente = ReturnType<typeof montar>;

/** Resultado comum aos três caminhos: `ok` ou o campo e o código da primeira recusa. */
type Resultado = { ok: true } | { ok: false; campo: string; codigo: string };

const rotaFilial = async (t: Ambiente, crt: string, regime?: string | null): Promise<Resultado> => {
  const corpo = filialValida({ crt, ...(regime === undefined ? {} : { regime_pis_cofins: regime }) });
  const r = await t.chamar('POST', '/filiais', { sessao: adm, corpo });
  return r.status === 201 ? { ok: true } : { ok: false, campo: 'regime_pis_cofins', codigo: r.corpo.codigo };
};
const cargaFilial = async (t: Ambiente, crt: string, regime = ''): Promise<Resultado> => {
  const csv = `external_id;codigo;nome;alterado_em;ativo;cidade;uf;cnpj;logradouro;numero;complemento;bairro;cep;telefone;crt;ie;regime_pis_cofins\nF1;01;Matriz;;sim;Manaus;AM;99.000.001/0001-01;Rua Exemplo;100;;Centro;69000-000;0000000000;${crt};;${regime}`;
  const rel = (await t.chamar('POST', '/cargas', { sessao: adm, corpo: { modo: 'gravar' }, arquivos: [{ nome: 'filial.csv', conteudo: csv }] })).corpo as RelatorioCarga;
  return rel.erros.length === 0 ? { ok: true } : { ok: false, campo: rel.erros[0]!.campo ?? '', codigo: rel.erros[0]!.codigo ?? '' };
};
async function lote(t: Ambiente, entidade: string, registros: unknown[]) {
  const corpo = { versao_contrato: 'v1', entidade, modo: 'delta', enviado_em: '2026-11-26T15:59:00.000Z', cursor: null, registros, linhas_invalidas: [], linhas_invalidas_omitidas: 0 } as CorpoLote;
  const { lote: l } = await t.entrada.criarLote({ credencial_id: 'c', conector_id: 'k', entidade, modo: 'delta', idempotency_key: `chave-${entidade}-xxxxxxxx`, hash_corpo: 'h'.repeat(64), corpo, recebidos: registros.length });
  const trabalho: Trabalho = { id: 't1', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: TENANT, payload: { lote_id: l.id }, tentativas: 0 };
  await t.executor.executar(trabalho, { consultar: async () => [] });
  return t.entrada.lotes[0]!;
}
const entradaFilial = async (t: Ambiente, crt: string, regime?: string): Promise<Resultado> => {
  const l = await lote(t, 'filial', [{
    external_id: 'F1', alterado_em: '2026-11-25T10:00:00.000Z', ativo: true, codigo: '01', nome: 'Matriz', cidade: 'Manaus', uf: 'AM', cnpj: '99.000.001/0001-01',
    logradouro: 'Rua Exemplo', numero: '100', bairro: 'Centro', cep: '69000000', crt, ...(regime === undefined ? {} : { regime_pis_cofins: regime }),
  }]);
  return l.erros.length === 0 ? { ok: true } : { ok: false, campo: l.erros[0]!.campo ?? '', codigo: l.erros[0]!.codigo };
};

const cabProduto = 'external_id;sku;nome;unidade;alterado_em;ativo;ean;marca;custo_cents;preco_venda_cents;desconto_maximo_pct;ncm;cest;origem;grupo_tributacao\n';
const rotaProduto = async (t: Ambiente, ncm: string, cest?: string): Promise<Resultado> => {
  const r = await t.chamar('POST', '/produtos', { sessao: adm, corpo: produtoValido({ ncm, ...(cest === undefined ? {} : { cest }) }) });
  return r.status === 201 ? { ok: true } : { ok: false, campo: Object.keys(r.corpo.campos ?? {})[0] ?? '', codigo: r.corpo.codigo };
};
const cargaProduto = async (t: Ambiente, ncm: string, cest = ''): Promise<Resultado> => {
  const csv = `${cabProduto}P1;SKU1;Produto 1;UN;;sim;;M;500;1000;0;${ncm};${cest};0;BEBIDAS`;
  const rel = (await t.chamar('POST', '/cargas', { sessao: adm, corpo: { modo: 'gravar' }, arquivos: [{ nome: 'produto.csv', conteudo: csv }] })).corpo as RelatorioCarga;
  return rel.erros.length === 0 ? { ok: true } : { ok: false, campo: rel.erros[0]!.campo ?? '', codigo: rel.erros[0]!.codigo ?? '' };
};
const entradaProduto = async (t: Ambiente, ncm: string, cest?: string): Promise<Resultado> => {
  const l = await lote(t, 'produto', [{ external_id: 'P1', alterado_em: '2026-11-25T10:00:00.000Z', ativo: true, sku: 'SKU1', nome: 'Produto 1', unidade: 'UN', ncm, ...(cest === undefined ? {} : { cest }) }]);
  return l.erros.length === 0 ? { ok: true } : { ok: false, campo: l.erros[0]!.campo ?? '', codigo: l.erros[0]!.codigo };
};

describe('RN-FIS-02 (regime PIS/COFINS pelo CRT) e RN-CAD-04 (NCM/CEST), iguais na rota manual, na carga e na /v1/entrada', () => {
  it('RN-FIS-02: CRT 3 sem regime é recusado nos três caminhos, no campo regime_pis_cofins', async () => {
    expect(await rotaFilial(montar(), '3')).toMatchObject({ ok: false, campo: 'regime_pis_cofins', codigo: 'RN-FIS-02' });
    expect(await cargaFilial(montar(), '3')).toMatchObject({ ok: false, campo: 'regime_pis_cofins', codigo: 'RN-FIS-02' });
    expect(await entradaFilial(montar(), '3')).toMatchObject({ ok: false, campo: 'regime_pis_cofins' });
  });
  it('RN-FIS-02: CRT 3 com regime passa nos três caminhos e o regime fica gravado', async () => {
    const [a, b, c] = [montar(), montar(), montar()];
    expect(await rotaFilial(a, '3', 'nao_cumulativo')).toEqual({ ok: true });
    expect(await cargaFilial(b, '3', 'cumulativo')).toEqual({ ok: true });
    expect(await entradaFilial(c, '3', 'nao_cumulativo')).toEqual({ ok: true });
    expect([a, b, c].map((t) => t.repos.filiais.linhas[0]?.regime_pis_cofins)).toEqual(['nao_cumulativo', 'cumulativo', 'nao_cumulativo']);
  });
  it('RN-FIS-02: CRT 1, 2 ou 4 com regime informado é recusado; sem regime passa e o regime fica nulo, nos três caminhos', async () => {
    for (const crt of ['1', '2', '4']) {
      expect(await rotaFilial(montar(), crt, 'cumulativo')).toMatchObject({ ok: false, codigo: 'RN-FIS-02' });
      expect(await cargaFilial(montar(), crt, 'cumulativo')).toMatchObject({ ok: false, campo: 'regime_pis_cofins', codigo: 'RN-FIS-02' });
      expect(await entradaFilial(montar(), crt, 'cumulativo')).toMatchObject({ ok: false, campo: 'regime_pis_cofins' });
      const [a, b, c] = [montar(), montar(), montar()];
      expect(await rotaFilial(a, crt)).toEqual({ ok: true });
      expect(await cargaFilial(b, crt)).toEqual({ ok: true });
      expect(await entradaFilial(c, crt)).toEqual({ ok: true });
      expect([a, b, c].map((t) => t.repos.filiais.linhas[0]?.regime_pis_cofins ?? null)).toEqual([null, null, null]);
    }
  });
  it('RN-FIS-02: trocar o CRT de 3 para 1 sem dizer o regime zera o regime na rota manual, na carga e na /v1/entrada', async () => {
    const c = montar();
    expect(await cargaFilial(c, '3', 'cumulativo')).toEqual({ ok: true });
    expect(await cargaFilial(c, '1')).toEqual({ ok: true });
    expect(c.repos.filiais.linhas[0]?.regime_pis_cofins ?? null).toBeNull();
    const e = montar();
    expect(await entradaFilial(e, '3', 'cumulativo')).toEqual({ ok: true });
    e.entrada.lotes.length = 0;
    expect(await entradaFilial(e, '1')).toEqual({ ok: true });
    expect(e.repos.filiais.linhas[0]?.regime_pis_cofins ?? null).toBeNull();
    const r = montar();
    const id = (await r.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida({ crt: '3', regime_pis_cofins: 'cumulativo' }) })).corpo.id as string;
    expect((await r.chamar('PATCH', `/filiais/${id}`, { sessao: adm, corpo: { crt: '1' } })).corpo).toMatchObject({ crt: '1', regime_pis_cofins: null });
  });

  it('RN-CAD-04: NCM com ST sem CEST é recusado em cest nos três caminhos', async () => {
    expect(await rotaProduto(montar(), NCM_ST)).toMatchObject({ ok: false, campo: 'cest' });
    expect(await cargaProduto(montar(), NCM_ST)).toMatchObject({ ok: false, campo: 'cest', codigo: 'RN-CAD-04' });
    expect(await entradaProduto(montar(), NCM_ST)).toMatchObject({ ok: false, campo: 'cest' });
  });
  it('RN-CAD-04: NCM sem ST aceita o CEST vazio nos três caminhos', async () => {
    expect(await rotaProduto(montar(), NCM_SEM_ST)).toEqual({ ok: true });
    expect(await cargaProduto(montar(), NCM_SEM_ST)).toEqual({ ok: true });
    expect(await entradaProduto(montar(), NCM_SEM_ST)).toEqual({ ok: true });
  });
  it('RN-CAD-04: CEST que não é do NCM é recusado em cest nos três caminhos; o CEST do NCM passa', async () => {
    expect(await rotaProduto(montar(), NCM_ST, CEST_OUTRO)).toMatchObject({ ok: false, campo: 'cest' });
    expect(await cargaProduto(montar(), NCM_ST, CEST_OUTRO)).toMatchObject({ ok: false, campo: 'cest', codigo: 'RN-CAD-04' });
    expect(await entradaProduto(montar(), NCM_ST, CEST_OUTRO)).toMatchObject({ ok: false, campo: 'cest' });
    expect(await rotaProduto(montar(), NCM_ST, CEST_DO_NCM)).toEqual({ ok: true });
    expect(await cargaProduto(montar(), NCM_ST, CEST_DO_NCM)).toEqual({ ok: true });
    expect(await entradaProduto(montar(), NCM_ST, CEST_DO_NCM)).toEqual({ ok: true });
  });
  it('RN-CAD-04: NCM que não existe na tabela é recusado em ncm nos três caminhos', async () => {
    expect(await rotaProduto(montar(), '99999999')).toMatchObject({ ok: false, campo: 'ncm' });
    expect(await cargaProduto(montar(), '99999999')).toMatchObject({ ok: false, campo: 'ncm', codigo: 'RN-CAD-04' });
    expect(await entradaProduto(montar(), '99999999')).toMatchObject({ ok: false, campo: 'ncm' });
  });
});
