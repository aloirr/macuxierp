/**
 * Parâmetros do faturamento por seção (ADR 0026; T-0152): `GET|PUT /v1/faturamento/parametros/faturamento-e-nfe` e `/parametros/fiscal`, e a leitura
 * deles na emissão. Portas em memória; o adaptador SQL (RLS, upsert) é do `parametros.db.test.ts`.
 */
import { executarAutorizado, type ContextoRota, type Licenca, type Perfil, type RotaModulo, type Sessao } from '@macuxierp/platform-sdk';
import { BancoMemoria } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it } from 'vitest';
import { IDS } from '../domain/fixtures';
import { ParametrosFaturamentoENfe, ParametrosFiscalFaturamento } from '../contracts';
import { configuracaoFake, depsFake, tx, TENANT, uuid } from './apoio-teste';
import { criarServicoEmissao, xmlDaNota } from './emissao';
import { criarPluginFaturamento } from './index';
import type { DepsRotas } from './rotas';

const F1 = uuid(101);
const F2 = uuid(102);
const sessao = (perfil: Perfil = 'administrador'): Sessao => ({ usuario_id: uuid(5), tenant_id: TENANT, perfil, filial_ids: [] });

function ambiente(inicial: Record<string, boolean> = {}, filiaisInexistentes: string[] = []) {
  const f = depsFake();
  const cfg = configuracaoFake(inicial);
  const cadastros = { ...f.deps.cadastros, filial: async (t: typeof tx, id: string) => (filiaisInexistentes.includes(id) ? null : f.deps.cadastros.filial(t, id)) };
  const deps = { ...f.deps, cadastros, configuracao: cfg.repo, titulos: {} } as unknown as DepsRotas;
  const plugin = criarPluginFaturamento(deps);
  const auditoria: { acao: string; entidade: string; entidade_id?: string; antes?: unknown; depois?: unknown }[] = [];
  const ctx = { sessao: sessao(), tx, request_id: 'req-1', agora: new Date('2026-11-30T20:00:00Z'), auditar: async (d: (typeof auditoria)[number]) => void auditoria.push(d) } as unknown as ContextoRota;
  const rota = (metodo: string, caminho: string): RotaModulo => plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho) as RotaModulo;
  const get = async (secao: string) => (await rota('GET', `/parametros/${secao}`).executar(ctx, { corpo: undefined, consulta: undefined, params: {} })).corpo;
  const put = async (secao: string, bruto: unknown) => {
    const r = rota('PUT', `/parametros/${secao}`);
    return (await r.executar(ctx, { corpo: r.corpo!.parse(bruto), consulta: undefined, params: {} })).corpo;
  };
  return { ...f, cfg, plugin, auditoria, rota, get, put, ctx, deps };
}

describe('rotas dos parâmetros do faturamento (RN-CORE-02: perfil, tenant e licença do módulo)', () => {
  it('RN-CORE-02: as duas seções têm GET e PUT, todos com a ação `faturamento.parametro.gerir` (só administrador)', () => {
    const a = ambiente();
    expect(a.plugin.rotas.filter((r) => r.caminho.startsWith('/parametros/')).map((r) => `${r.metodo} ${r.caminho} ${r.acao}`).sort()).toEqual([
      'GET /parametros/faturamento-e-nfe faturamento.parametro.gerir',
      'GET /parametros/fiscal faturamento.parametro.gerir',
      'PUT /parametros/faturamento-e-nfe faturamento.parametro.gerir',
      'PUT /parametros/fiscal faturamento.parametro.gerir',
    ]);
  });

  it('RN-CORE-02: sem a licença do faturamento, 403 MODULO_INATIVO; faturista, gerente e fiscal não gerem parâmetro (403 PERFIL_SEM_PERMISSAO); o administrador passa', async () => {
    const a = ambiente();
    const licencas = (l: Licenca[]) => ({ ler: async () => l });
    const pedir = (l: Licenca[], perfil: Perfil, metodo: 'GET' | 'PUT' = 'PUT') =>
      executarAutorizado({ sessao: sessao(perfil), acao: a.rota(metodo, '/parametros/fiscal').acao, agora: new Date('2026-11-30T20:00:00Z'), banco: new BancoMemoria(), licencas: licencas(l), executar: async () => 'ok' });
    const com: Licenca[] = [{ modulo: 'faturamento', ativo: true, valido_ate: null }];
    await expect(pedir([{ modulo: 'pedido', ativo: true, valido_ate: null }], 'administrador')).rejects.toMatchObject({ status: 403, codigo: 'MODULO_INATIVO' });
    for (const perfil of ['faturista', 'gerente', 'fiscal', 'leitura', 'vendedor'] as Perfil[]) {
      await expect(pedir(com, perfil), perfil).rejects.toMatchObject({ status: 403, codigo: 'PERFIL_SEM_PERMISSAO' });
      await expect(pedir(com, perfil, 'GET'), perfil).rejects.toMatchObject({ status: 403, codigo: 'PERFIL_SEM_PERMISSAO' });
    }
    expect(await pedir(com, 'administrador')).toBe('ok');
  });
});

describe('seção faturamento-e-nfe', () => {
  it('N8 a: nada gravado, o GET devolve os padrões de hoje (natureza "VENDA DE MERCADORIA", nenhuma bandeira) e os lista em `padroes`', async () => {
    const a = ambiente();
    expect(await a.get('faturamento-e-nfe')).toEqual({ valores: { filiais: [], natureza_operacao: 'VENDA DE MERCADORIA' }, padroes: ['filiais', 'natureza_operacao'] });
  });

  it('RN-FAT-04: o GET traz a bandeira das filiais com linha de configuração (mesmo valor da rota da filial)', async () => {
    const a = ambiente({ [F1]: true, [F2]: false });
    expect(await a.get('faturamento-e-nfe')).toEqual({ valores: { filiais: [{ filial_id: F1, nfe_simulada: true }, { filial_id: F2, nfe_simulada: false }], natureza_operacao: 'VENDA DE MERCADORIA' }, padroes: ['natureza_operacao'] });
  });

  it('RN-FAT-04: o PUT liga a bandeira da filial como a rota T-0088: grava com o usuário, audita `faturamento.filial.configurar` (antes e depois) e o parâmetro alterado', async () => {
    const a = ambiente();
    await a.put('faturamento-e-nfe', { filiais: [{ filial_id: F1, nfe_simulada: true }] });
    expect(a.cfg.linhas.get(F1)).toEqual({ ligada: true, alterado_por: uuid(5) });
    expect(a.auditoria.map((x) => x.acao).sort()).toEqual(['faturamento.filial.configurar', 'faturamento.parametro.alterado']);
    expect(a.auditoria.find((x) => x.acao === 'faturamento.filial.configurar')).toEqual({
      acao: 'faturamento.filial.configurar', entidade: 'filial', entidade_id: F1, antes: { faturamento_real_nfe_simulada: false }, depois: { faturamento_real_nfe_simulada: true },
    });
  });

  it('RN-FAT-04: o PUT só mexe nas filiais citadas (as outras ficam como estão) e desliga com o mesmo caminho', async () => {
    const a = ambiente({ [F1]: true });
    await a.put('faturamento-e-nfe', { filiais: [{ filial_id: F2, nfe_simulada: true }] });
    expect(a.cfg.linhas.get(F1)?.ligada).toBe(true);
    expect(a.cfg.linhas.get(F2)?.ligada).toBe(true);
    await a.put('faturamento-e-nfe', { filiais: [{ filial_id: F1, nfe_simulada: false }, { filial_id: F2, nfe_simulada: true }] });
    expect(a.cfg.linhas.get(F1)?.ligada).toBe(false);
    expect(a.auditoria.filter((x) => x.acao === 'faturamento.filial.configurar').map((x) => x.entidade_id)).toEqual([F2, F1]); // a F2 repetida não audita de novo
  });

  it('RN-FAT-04: PUT com a bandeira que a filial já tem não grava nem audita a filial (idempotente)', async () => {
    const a = ambiente({ [F1]: true });
    await a.put('faturamento-e-nfe', { filiais: [{ filial_id: F1, nfe_simulada: true }] });
    expect(a.auditoria).toEqual([]);
    // filial sem linha pedida desligada = já está desligada: o PUT chega à gravação, mas nada muda nem é auditado por filial
    await a.put('faturamento-e-nfe', { filiais: [{ filial_id: F1, nfe_simulada: true }, { filial_id: F2, nfe_simulada: false }] });
    expect(a.cfg.linhas.has(F2)).toBe(false);
    expect(a.auditoria.filter((x) => x.acao === 'faturamento.filial.configurar')).toEqual([]);
  });

  it('RN-CAD-01: filial que não é do tenant (ou não existe) é 404 e nada é gravado nem auditado', async () => {
    const a = ambiente({}, [F2]);
    await expect(a.put('faturamento-e-nfe', { filiais: [{ filial_id: F1, nfe_simulada: true }, { filial_id: F2, nfe_simulada: true }] })).rejects.toMatchObject({ status: 404 });
    expect(a.cfg.linhas.size).toBe(0);
    expect(a.auditoria).toEqual([]);
  });

  it('RF-FAT-01: o PUT da natureza grava, audita só o que mudou e devolve o estado novo; o mesmo valor depois não grava de novo', async () => {
    const a = ambiente();
    const r = await a.put('faturamento-e-nfe', { natureza_operacao: 'VENDA DE PRODUCAO DO ESTABELECIMENTO' });
    expect(r).toEqual({ valores: { filiais: [], natureza_operacao: 'VENDA DE PRODUCAO DO ESTABELECIMENTO' }, padroes: ['filiais'] });
    expect(a.cfg.parametros.get('faturamento-e-nfe')).toEqual({ natureza_operacao: 'VENDA DE PRODUCAO DO ESTABELECIMENTO' });
    expect(a.auditoria).toEqual([{ acao: 'faturamento.parametro.alterado', entidade: 'parametro', entidade_id: TENANT, antes: { natureza_operacao: 'VENDA DE MERCADORIA' }, depois: { natureza_operacao: 'VENDA DE PRODUCAO DO ESTABELECIMENTO' } }]);
    await a.put('faturamento-e-nfe', { natureza_operacao: 'VENDA DE PRODUCAO DO ESTABELECIMENTO' });
    expect(a.cfg.estado.gravacoes).toBe(1);
    expect(a.auditoria).toHaveLength(1);
  });

  it('RF-FAT-01: natureza fora da regra (vazia, longa, espaço repetido) é recusada com o campo e nada é gravado nem auditado', async () => {
    const a = ambiente();
    for (const nat of ['', 'A'.repeat(61), 'VENDA  DE', ' VENDA']) {
      await expect(a.put('faturamento-e-nfe', { natureza_operacao: nat }), JSON.stringify(nat)).rejects.toMatchObject({ status: 400, campos: { natureza_operacao: expect.any(String) } });
    }
    expect(a.cfg.estado.gravacoes).toBe(0);
    expect(a.auditoria).toEqual([]);
  });

  it('o corpo é estrito: campo de outro dono (CRT, série, ambiente) é 400', () => {
    const a = ambiente();
    const corpo = a.rota('PUT', '/parametros/faturamento-e-nfe').corpo!;
    expect(corpo.safeParse({ serie: 2 }).success).toBe(false);
    expect(corpo.safeParse({ filiais: [{ filial_id: F1, nfe_simulada: true, ambiente: 'producao' }] }).success).toBe(false);
    expect(corpo.safeParse({ filiais: [{ filial_id: 'x', nfe_simulada: true }] }).success).toBe(false);
    expect(ParametrosFaturamentoENfe.parse({})).toEqual({ filiais: [], natureza_operacao: 'VENDA DE MERCADORIA' });
  });
});

describe('seção fiscal', () => {
  it('N8 a: o GET sem nada gravado devolve o CST 99 e o lista em `padroes`', async () => {
    const a = ambiente();
    expect(await a.get('fiscal')).toEqual({ valores: { cst_pis_cofins_simples: '99' }, padroes: ['cst_pis_cofins_simples'] });
    expect(ParametrosFiscalFaturamento.parse({})).toEqual({ cst_pis_cofins_simples: '99' });
  });

  it('RN-FIS-02: o PUT grava o CST válido do PIS/COFINS e audita antes e depois', async () => {
    const a = ambiente();
    expect(await a.put('fiscal', { cst_pis_cofins_simples: '49' })).toEqual({ valores: { cst_pis_cofins_simples: '49' }, padroes: [] });
    expect(a.cfg.parametros.get('fiscal')).toEqual({ cst_pis_cofins_simples: '49' });
    expect(a.auditoria).toEqual([{ acao: 'faturamento.parametro.alterado', entidade: 'parametro', entidade_id: TENANT, antes: { cst_pis_cofins_simples: '99' }, depois: { cst_pis_cofins_simples: '49' } }]);
  });

  it('RN-FIS-02: CST tributado ou de entrada é 422 RN-FIS-02 e nada é gravado nem auditado', async () => {
    const a = ambiente();
    for (const cst of ['01', '03', '50', '98', 'xx']) {
      await expect(a.put('fiscal', { cst_pis_cofins_simples: cst }), cst).rejects.toMatchObject({ status: 422, codigo: 'RN-FIS-02' });
    }
    expect(a.cfg.estado.gravacoes).toBe(0);
    expect(a.auditoria).toEqual([]);
  });
});

describe('a emissão lê os parâmetros na hora do uso (sem cache entre pedidos)', () => {
  const comLogs = () => Object.assign(ambiente(), { logs: [] as unknown[] });
  const emitir = async (a: ReturnType<typeof comLogs>, idem: string) => {
    const r = await criarServicoEmissao({ ...a.deps, configuracao: a.cfg.repo, log: (e) => a.logs.push(e) }).emitirNota(tx, TENANT, { pedido_id: IDS.pedido, idempotencia: idem });
    if (!r.ok) throw new Error(JSON.stringify(r.violacoes));
    return r.nota;
  };

  it('RN-FIS-02: nada gravado, a NF-e sai como hoje: natOp "VENDA DE MERCADORIA", sem CST do parâmetro no conteúdo', async () => {
    const a = comLogs();
    const nota = await emitir(a, 'idem-param-0001');
    const c = a.r.conteudos.get(nota.id)!;
    expect(c.natOp).toBe('VENDA DE MERCADORIA');
    expect(c).not.toHaveProperty('cstPisCofinsSimples');
    expect(a.logs).toEqual([]);
  });

  it('RF-FAT-01: a natureza gravada vai para o conteúdo e para o XML (ide/natOp) no lugar da constante', async () => {
    const a = comLogs();
    await a.put('faturamento-e-nfe', { natureza_operacao: 'VENDA DE PRODUCAO PROPRIA' });
    const nota = await emitir(a, 'idem-param-0002');
    const c = a.r.conteudos.get(nota.id)!;
    expect(c.natOp).toBe('VENDA DE PRODUCAO PROPRIA');
    expect(xmlDaNota(a.deps.emissor, nota, c)).toContain('<natOp>VENDA DE PRODUCAO PROPRIA</natOp>');
  });

  it('RN-FIS-02: o CST gravado diferente de 99 fica no conteúdo da nota (a remontagem do worker usa o mesmo)', async () => {
    const a = comLogs();
    await a.put('fiscal', { cst_pis_cofins_simples: '07' });
    const nota = await emitir(a, 'idem-param-0003');
    expect(a.r.conteudos.get(nota.id)?.cstPisCofinsSimples).toBe('07');
  });

  it('RN-FIS-02: valor gravado fora da regra (banco editado à mão) cai no padrão, e falha na leitura vale o padrão com log: a emissão nunca é derrubada', async () => {
    const a = comLogs();
    a.cfg.parametros.set('faturamento-e-nfe', { natureza_operacao: ' ruim  ' });
    a.cfg.parametros.set('fiscal', { cst_pis_cofins_simples: '01' });
    const nota = await emitir(a, 'idem-param-0005');
    expect(a.r.conteudos.get(nota.id)).toMatchObject({ natOp: 'VENDA DE MERCADORIA' });
    expect(a.r.conteudos.get(nota.id)).not.toHaveProperty('cstPisCofinsSimples');

    const b = comLogs();
    b.cfg.estado.falharLeituraDosParametros = true;
    const n2 = await emitir(b, 'idem-param-0006');
    expect(b.r.conteudos.get(n2.id)?.natOp).toBe('VENDA DE MERCADORIA');
    expect(b.logs).toEqual([{ evento: 'faturamento.parametro.leitura_falhou', motivo: 'falha ao ler os parâmetros (fake)' }]);
  });
});
