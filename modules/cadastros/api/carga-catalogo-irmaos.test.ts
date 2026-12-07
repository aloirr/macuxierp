/**
 * T-0162 (RN-CAD-18): o código do nó do catálogo é único só entre irmãos. A carga casa o nó por external_id e, na falta, por (pai, código);
 * o conflito diz o irmão e o filho de pai recusado no lote sai com "Pai recusado antes no mesmo lote". Em memória (o banco real:
 * carga-catalogo-irmaos.db.test.ts).
 */
import { TRABALHO_ENTRADA_LOTE, type Trabalho } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, FilaDeTrabalhosMemoria, OutboxMemoria } from '@macuxierp/platform-sdk/testes';
import type { CorpoLote } from '@macuxierp/platform-sdk/hub-v1';
import { describe, expect, it } from 'vitest';
import { MSG_PAI_RECUSADO, resultadoDoLote, type LoteGuardado } from '../domain';
import { EntradaMemoria } from './entrada-memoria';
import { criarExecutorEntradaLote } from './entrada-lote';
import { dependenciasEmMemoria } from './memoria';

const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const AGORA = new Date('2026-11-26T16:00:00.000Z');

const no = (ext: string, codigo: string, nivel: number, pai?: string, extra: Record<string, unknown> = {}) => ({
  external_id: ext, alterado_em: '2026-11-26T10:00:00.000Z', ativo: true, codigo, nome: `Nó ${ext}`, nivel, ordem: 0, ...(pai ? { pai_external_id: pai } : {}), ...extra,
});
const DEPOIS = { alterado_em: '2026-11-26T11:00:00.000Z' };
const corpo = (registros: unknown[]): CorpoLote => ({
  versao_contrato: 'v1', entidade: 'catalogo_no', modo: 'delta', enviado_em: '2026-11-26T15:59:00.000Z', cursor: null, registros, linhas_invalidas: [], linhas_invalidas_omitidas: 0,
}) as unknown as CorpoLote;

function montar() {
  const m = dependenciasEmMemoria();
  const entrada = new EntradaMemoria();
  const executor = criarExecutorEntradaLote({
    repositorios: m.deps.repositorios, entrada: () => entrada, outbox: new OutboxMemoria(), auditoria: new AuditoriaMemoria(), fila: new FilaDeTrabalhosMemoria(), agora: () => AGORA,
  });
  let n = 0;
  const enviar = async (registros: unknown[]) => {
    n += 1;
    const c = corpo(registros);
    const { lote } = await entrada.criarLote({
      credencial_id: 'cred', conector_id: 'conector-1', entidade: c.entidade, modo: c.modo, idempotency_key: `chave-irmaos-${n}-xxxx`, hash_corpo: 'h'.repeat(64), corpo: c, recebidos: registros.length,
    });
    const t: Trabalho = { id: `t-${n}`, tipo: TRABALHO_ENTRADA_LOTE, tenant_id: TENANT, payload: { lote_id: lote.id }, tentativas: 0 };
    await executor.executar(t, { consultar: async () => [] });
    return entrada.lotes[n - 1] as unknown as LoteGuardado & { erros: { indice: number; external_id: string | null; campo: string | null; codigo: string; mensagem_hub?: string }[] };
  };
  const codigos = () => m.repos.catalogo.linhas.map((x) => `${x.external_id}:${x.codigo}`);
  return { ...m, enviar, codigos };
}

describe('T-0162: nó do catálogo casa por (pai, código)', () => {
  it('RN-CAD-18: o mesmo código sob pais diferentes (LEVE em FREIO e em MOTOR) são nós distintos', async () => {
    const t = montar();
    const l = await t.enviar([
      no('PECAS', 'PECAS', 1), no('FREIO', 'FREIO', 2, 'PECAS'), no('MOTOR', 'MOTOR', 2, 'PECAS'),
      no('FREIO-LEVE', 'LEVE', 3, 'FREIO'), no('MOTOR-LEVE', 'LEVE', 3, 'MOTOR'), no('FREIO-PESADA', 'PESADA', 3, 'FREIO'), no('MOTOR-PESADA', 'PESADA', 3, 'MOTOR'),
    ]);
    expect(l.erros).toEqual([]);
    expect(t.codigos()).toHaveLength(7);
  });

  it('RN-CAD-18: o nó pode ter o mesmo código do pai (ACESSORIOS dentro de ACESSORIOS)', async () => {
    const t = montar();
    const l = await t.enviar([no('A1', 'ACESSORIOS', 1), no('A2', 'ACESSORIOS', 2, 'A1')]);
    expect(l.erros).toEqual([]);
    expect(t.codigos()).toEqual(['A1:ACESSORIOS', 'A2:ACESSORIOS']);
  });

  it('RN-CAD-18: reenviar o mesmo external_id não é conflito (casa por external_id)', async () => {
    const t = montar();
    await t.enviar([no('P', 'P', 1), no('F', 'LEVE', 2, 'P')]);
    const l = await t.enviar([no('P', 'P', 1, undefined, DEPOIS), no('F', 'LEVE', 2, 'P', DEPOIS)]);
    expect(l.erros).toEqual([]);
    expect(t.codigos()).toHaveLength(2);
  });

  it('RN-CAD-18: código repetido entre irmãos com outro external_id é CARGA_CONFLITO com o irmão na mensagem, preserva o irmão intacto e o Hub a mostra', async () => {
    const t = montar();
    await t.enviar([no('P', 'P', 1), no('F1', 'LEVE', 2, 'P', { nome: 'Freio leve' })]);
    const l = await t.enviar([no('F2', 'LEVE', 2, 'P', { ...DEPOIS, nome: 'Outro nome invasor' })]);
    const esperado = 'O código já é usado pelo nó irmão "Freio leve" (external_id F1) debaixo do mesmo pai.';
    expect(l.erros).toMatchObject([{ external_id: 'F2', campo: 'codigo', codigo: 'regra_invalida', mensagem_hub: esperado }]);
    const r = resultadoDoLote({ ...l, erros: l.erros } as never, 10);
    expect(r.erros[0]).toMatchObject({ codigo: 'regra_invalida', campo: 'codigo', mensagem: esperado });
    const f1 = t.repos.catalogo.linhas.find((x) => x.external_id === 'F1');
    expect(f1).toMatchObject({ external_id: 'F1', nome: 'Freio leve', codigo: 'LEVE' });
    expect(t.repos.catalogo.linhas.find((x) => x.external_id === 'F2')).toBeUndefined();
  });

  it('RN-CAD-18: as raízes são irmãs entre si (código repetido na raiz é conflito)', async () => {
    const t = montar();
    await t.enviar([no('R1', 'RAIZ', 1)]);
    const l = await t.enviar([no('R2', 'RAIZ', 1, undefined, DEPOIS)]);
    expect(l.erros).toMatchObject([{ external_id: 'R2', campo: 'codigo', mensagem_hub: expect.stringContaining('nó irmão') }]);
  });

  it('RN-CAD-18: filho, neto e bisneto de nó recusado saem com "Pai recusado antes no mesmo lote"', async () => {
    const t = montar();
    await t.enviar([no('P', 'P', 1), no('F1', 'LEVE', 2, 'P')]);
    const l = await t.enviar([no('F2', 'LEVE', 2, 'P', DEPOIS), no('N1', 'X', 3, 'F2', DEPOIS), no('B1', 'Y', 4, 'N1', DEPOIS), no('T1', 'Z', 5, 'B1', DEPOIS)]);
    expect(l.erros.map((e) => [e.external_id, e.campo, e.codigo, e.mensagem_hub])).toEqual([
      ['F2', 'codigo', 'regra_invalida', expect.stringContaining('nó irmão')],
      ['N1', 'pai_external_id', 'referencia_ausente', MSG_PAI_RECUSADO],
      ['B1', 'pai_external_id', 'referencia_ausente', MSG_PAI_RECUSADO],
      ['T1', 'pai_external_id', 'referencia_ausente', MSG_PAI_RECUSADO],
    ]);
    expect(resultadoDoLote(l as never, 10).erros[1]).toMatchObject({ mensagem: MSG_PAI_RECUSADO, reprocessavel: true });
    expect(t.codigos()).toEqual(['P:P', 'F1:LEVE']);
  });

  it('RN-CAD-18: trocar o código para o de um irmão é CARGA_CONFLITO com o irmão na mensagem', async () => {
    const t = montar();
    await t.enviar([no('P', 'P', 1), no('F1', 'LEVE', 2, 'P', { nome: 'Freio leve' }), no('F2', 'PESADA', 2, 'P')]);
    const l = await t.enviar([no('F2', 'LEVE', 2, 'P', DEPOIS)]);
    expect(l.erros).toMatchObject([{ external_id: 'F2', campo: 'codigo', codigo: 'regra_invalida', mensagem_hub: 'O código já é usado pelo nó irmão "Freio leve" (external_id F1) debaixo do mesmo pai.' }]);
    expect(t.codigos()).toContain('F2:PESADA');
  });

  it('RN-CAD-18: mover o nó para um pai que já tem irmão com o mesmo código é CARGA_CONFLITO com o irmão', async () => {
    const t = montar();
    await t.enviar([no('P', 'P', 1), no('Q', 'Q', 1), no('F1', 'LEVE', 2, 'P', { nome: 'Freio leve' }), no('F2', 'LEVE', 2, 'Q')]);
    const l = await t.enviar([no('F2', 'LEVE', 2, 'P', DEPOIS)]);
    expect(l.erros).toMatchObject([{ external_id: 'F2', campo: 'codigo', codigo: 'regra_invalida', mensagem_hub: expect.stringContaining('"Freio leve" (external_id F1)') }]);
  });

  it('RN-CAD-18: trocar o código para um que só existe em outro pai é aceito', async () => {
    const t = montar();
    await t.enviar([no('P', 'P', 1), no('Q', 'Q', 1), no('F1', 'LEVE', 2, 'P'), no('F2', 'PESADA', 2, 'Q')]);
    const l = await t.enviar([no('F2', 'LEVE', 2, 'Q', DEPOIS)]);
    expect(l.erros).toEqual([]);
    expect(t.codigos()).toContain('F2:LEVE');
  });
});
