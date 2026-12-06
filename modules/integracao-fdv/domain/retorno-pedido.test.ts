import { describe, expect, it } from 'vitest';
import { RetornoErp } from '../contracts';
import { corpoCanonicoDoRetorno, ORDEM_HUB, PayloadPedidoLido, PRAZO_AGUARDAR_CHAVE_MS, retornoDoPedido, retornoOperacionalDoPedido, retornoRejeitadoErp, semStIpi, type EventoPedido } from './retorno-pedido';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ev = (nome: string, extra: Record<string, unknown> = {}): EventoPedido => ({
  nome,
  ocorrido_em: '2026-11-21T18:00:00.000Z',
  payload: PayloadPedidoLido.parse({ pedido_id: U(1), numero: 42, origem: 'fdv', pedido_uuid: U(2), status: 'aprovado', ...extra }),
});
const nota = { numero: 10, serie: 1, chave: '1'.repeat(44), emitida_em: '2026-11-21T18:00:00.000Z', total_centavos: 5000 };
const CHAVES = new Map([[U(3), 'P001']]);
const itens = [{ sequencia: 1, produto_id: U(3), quantidade: 20_000, valor_centavos: 5000 }];

describe('retornoDoPedido (RN-PED-05, T-0013 §6.2)', () => {
  it('RN-PED-05: recebido (aprovado ou em análise) vira integrado com numero_erp', () => {
    for (const status of ['aprovado', 'em_analise']) {
      const d = retornoDoPedido(ev('pedido.pedido.recebido@1', { status }), null);
      expect(d).toMatchObject({ acao: 'enviar', corpo: { status: 'integrado', numero_erp: '42', pedido_uuid: U(2) } });
    }
  });
  it('RN-PED-01: recusado@1 não é consumido e não gera retorno (a recusa só existe no pedido bko)', () => {
    expect(retornoDoPedido(ev('pedido.pedido.recusado@1', { status: 'recusado', motivo_codigo: 'credito_insuficiente' }), 'integrado')).toEqual({ acao: 'ignorar', motivo: 'evento_sem_retorno' });
  });
  it('RN-PED-05: cancelado@1 vira cancelado; motivo outro leva o texto livre', () => {
    const d = retornoDoPedido(ev('pedido.pedido.cancelado@1', { status: 'cancelado', motivo_codigo: 'outro', motivo_texto: 'combinado' }), 'integrado');
    expect(d).toMatchObject({ acao: 'enviar', corpo: { status: 'cancelado', motivo: 'combinado' } });
  });
  it('RN-PED-05: motivo outro com 400 caracteres é cortado em 300 (o corpo continua válido para o Hub)', () => {
    const d = retornoDoPedido(ev('pedido.pedido.cancelado@1', { status: 'cancelado', motivo_codigo: 'outro', motivo_texto: 'x'.repeat(400) }), 'integrado');
    expect(d).toMatchObject({ acao: 'enviar' });
    if (d.acao === 'enviar') {
      expect(d.corpo.motivo).toHaveLength(300);
      expect(RetornoErp.safeParse(d.corpo).success).toBe(true);
    }
  });
  it('RN-PED-05: faturado parcial e total trazem nota e itens desta nota, com a quantidade na unidade base', () => {
    const p = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado_parcial', ambiente: 'producao', nota, itens_faturados: itens }), 'integrado', CHAVES);
    expect(p).toMatchObject({ acao: 'enviar', corpo: { status: 'faturado_parcial', nota: { numero: '10', serie: '1', total_cents: 5000, chave_acesso: '1'.repeat(44) }, itens_faturados: [{ sequencia: 1, produto_external_id: 'P001', quantidade: 2, valor_cents: 5000 }] } });
    const t = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota, itens_faturados: itens }), 'faturado_parcial', CHAVES);
    expect(t).toMatchObject({ acao: 'enviar', corpo: { status: 'faturado_total', nota: { chave_acesso: '1'.repeat(44) } } });
    expect(JSON.stringify([p, t])).not.toContain(U(3)); // ADR 0010 item 1: a chave do Hub, nunca o UUID do ERP
  });
  it('RN-INF-07 (T-0097): item faturado fracionário vai no retorno com até 4 casas, junto dos inteiros, sem cálculo novo', () => {
    const mistos = [itens[0]!, { sequencia: 2, produto_id: U(3), quantidade: 25_000, valor_centavos: 100 }, { sequencia: 3, produto_id: U(3), quantidade: 12_345, valor_centavos: 7 }];
    const d = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota, itens_faturados: mistos }), 'integrado', CHAVES);
    expect(d).toMatchObject({ acao: 'enviar', corpo: { itens_faturados: [{ sequencia: 1, quantidade: 2 }, { sequencia: 2, quantidade: 2.5 }, { sequencia: 3, quantidade: 1.2345 }] } });
    expect(d).not.toHaveProperty('itens_fracionarios');
    if (d.acao === 'enviar') expect(RetornoErp.safeParse(d.corpo).success).toBe(true);
  });
  it('T-0085: o contrato RetornoErp recusa itens_faturados [] (minItems 1 no Hub) e aceita null ou ausente', () => {
    const base = { versao_contrato: 'v1', pedido_uuid: U(2), status: 'faturado_total', ocorrido_em: '2026-11-21T18:00:00.000Z' };
    expect(RetornoErp.safeParse({ ...base, itens_faturados: [] }).success).toBe(false);
    expect(RetornoErp.safeParse({ ...base, itens_faturados: null }).success).toBe(true);
    expect(RetornoErp.safeParse(base).success).toBe(true);
  });
  it('D3 (T-0085): a nota do retorno vai com numero e serie em TEXTO (NotaRetorno do Hub) e o corpo passa no contrato; inteiro não passa', () => {
    const d = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota, itens_faturados: itens }), 'integrado', CHAVES);
    if (d.acao !== 'enviar') throw new Error('esperava enviar');
    expect(d.corpo.nota).toMatchObject({ numero: '10', serie: '1' });
    expect(RetornoErp.safeParse(d.corpo).success).toBe(true);
    expect(RetornoErp.safeParse({ ...d.corpo, nota: { ...d.corpo.nota, numero: 10 } }).success).toBe(false);
    expect(RetornoErp.safeParse({ ...d.corpo, nota: { ...d.corpo.nota, serie: 1 } }).success).toBe(false);
    expect(RetornoErp.safeParse({ ...d.corpo, nota: { ...d.corpo.nota, numero: '10', serie: '1' } }).success).toBe(true);
    expect(RetornoErp.safeParse({ ...d.corpo, nota: { ...d.corpo.nota, numero: 1.5 } }).success).toBe(false);
  });
  it('RN-PED-07 (emenda de 24/11): pedido do FDV em análise por prazo incompleto ou não permitido volta como integrado, nunca rejeitado_erp', () => {
    const d = retornoDoPedido(ev('pedido.pedido.recebido@1', { status: 'em_analise', motivo_codigo: null }), null);
    expect(d).toMatchObject({ acao: 'enviar', corpo: { status: 'integrado' } });
    expect(JSON.stringify(d)).not.toContain('rejeitado_erp');
  });
  it('ADR 0010 item 1: produto faturado sem chave do Hub no espelho não segue com o UUID cru: devolve aguardar_chave com os produtos', () => {
    const d = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota, itens_faturados: itens }), 'integrado', new Map());
    expect(d).toEqual({ acao: 'aguardar_chave', produtos: [U(3)] });
  });
  it('RN-PED-05 / A-02: sem a chave, o retorno faturado aguarda só nas primeiras 24 h do evento; depois descarta os itens sem chave, sem UUID cru no corpo', () => {
    const faturado = ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota, itens_faturados: itens });
    const ocorrido = Date.parse(faturado.ocorrido_em);
    const em = (ms: number) => new Date(ocorrido + ms);
    expect(retornoDoPedido(faturado, 'integrado', new Map(), em(0))).toEqual({ acao: 'aguardar_chave', produtos: [U(3)] });
    expect(retornoDoPedido(faturado, 'integrado', new Map(), em(PRAZO_AGUARDAR_CHAVE_MS - 1))).toMatchObject({ acao: 'aguardar_chave' });
    const d = retornoDoPedido(faturado, 'integrado', new Map(), em(PRAZO_AGUARDAR_CHAVE_MS));
    expect(d).toMatchObject({ acao: 'descartar_sem_chave', produtos: [U(3)], corpo: { status: 'faturado_total' } });
    if (d.acao === 'descartar_sem_chave') {
      expect(d.corpo).not.toHaveProperty('itens_faturados');
      expect(RetornoErp.safeParse(d.corpo).success).toBe(true);
    }
    expect(JSON.stringify(d.acao === 'descartar_sem_chave' ? d.corpo : null)).not.toContain(U(3));
    // com a chave, o prazo não importa: envia
    expect(retornoDoPedido(faturado, 'integrado', CHAVES, em(PRAZO_AGUARDAR_CHAVE_MS * 3))).toMatchObject({ acao: 'enviar' });
  });
  it('RN-PED-05: pedido do BKO não gera retorno', () => {
    expect(retornoDoPedido(ev('pedido.pedido.recebido@1', { origem: 'bko', pedido_uuid: null }), null)).toEqual({ acao: 'ignorar', motivo: 'origem_nao_fdv' });
  });
  it('RN-PED-05 / RN-FAT-04/M7: faturado de homologação sem conta_como_real true não gera retorno', () => {
    for (const extra of [{}, { conta_como_real: false }]) {
      expect(retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'homologacao', ...extra, nota, itens_faturados: itens }), 'integrado', CHAVES)).toEqual({ acao: 'ignorar', motivo: 'homologacao' });
    }
  });
  it('RN-FAT-04/M7: nota de homologação com conta_como_real true vai ao FDV com número e série', () => {
    const d = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'homologacao', conta_como_real: true, nota, itens_faturados: itens }), 'integrado', CHAVES);
    expect(d).toMatchObject({ acao: 'enviar', corpo: { status: 'faturado_total', nota: { numero: String(nota.numero), serie: String(nota.serie) } } });
  });
  it('RN-FAT-04/M7: faturado de produção vai ao FDV mesmo com conta_como_real false', () => {
    expect(retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', conta_como_real: false, nota, itens_faturados: itens }), 'integrado', CHAVES).acao).toBe('enviar');
  });
  it('RN-PED-05: depois de status terminal no Hub, nada mais é enviado; integrado repetido é ignorado', () => {
    expect(retornoDoPedido(ev('pedido.pedido.cancelado@1', { status: 'cancelado' }), 'cancelado')).toMatchObject({ acao: 'ignorar', motivo: 'hub_ja_terminal' });
    expect(retornoDoPedido(ev('pedido.pedido.recebido@1'), 'integrado')).toMatchObject({ acao: 'ignorar', motivo: 'hub_ja_adiante' });
  });
  it('RN-PED-05: parcial depois de total aceito é ignorado (hub_ja_terminal) sem olhar o espelho', () => {
    const parcial = ev('pedido.pedido.faturado@1', { status: 'faturado_parcial', ambiente: 'producao', nota, itens_faturados: itens });
    expect(retornoDoPedido(parcial, 'faturado_total', CHAVES)).toMatchObject({ acao: 'ignorar', motivo: 'hub_ja_terminal' });
    // ignora antes de olhar o espelho: nem aguarda chave de produto
    expect(retornoDoPedido(parcial, 'faturado_total', new Map()).acao).toBe('ignorar');
  });
  it('RN-PED-05: cancelado@1 depois de faturado_total aceito vai ao Hub (transição aceita); depois de cancelado ou rejeitado_erp, não', () => {
    const cancelado = ev('pedido.pedido.cancelado@1', { status: 'cancelado' });
    expect(retornoDoPedido(cancelado, 'faturado_total')).toMatchObject({ acao: 'enviar', corpo: { status: 'cancelado' } });
    expect(retornoDoPedido(cancelado, 'cancelado')).toMatchObject({ acao: 'ignorar', motivo: 'hub_ja_terminal' });
    expect(retornoDoPedido(cancelado, 'rejeitado_erp')).toMatchObject({ acao: 'ignorar', motivo: 'hub_ja_terminal' });
  });
  it('T-0105 (RN-INT-08/09 do FDV): chave com letras (CNPJ alfanumérico) vai nula em chave_acesso, porque o Hub recusaria o retorno inteiro', () => {
    const alfa = { ...nota, chave: '13261112ABC34501DE35550010000001231876543214' };
    const r = retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota: alfa, itens_faturados: itens }), null, CHAVES);
    expect(r.acao).toBe('enviar');
    if (r.acao === 'enviar') expect(r.corpo.nota?.chave_acesso).toBeNull();
  });
  it('RN-PED-05: ORDEM_HUB: integrado < parcial < total, e os terminais no mesmo degrau do total', () => {
    expect(ORDEM_HUB).toEqual({ integrado: 1, faturado_parcial: 2, faturado_total: 3, rejeitado_erp: 3, cancelado: 3 });
  });
  it('RN-PED-05: parcial depois de parcial vai se a nota for diferente ou desconhecida; com a mesma nota é ignorado (hub_ja_adiante)', () => {
    const parcial = ev('pedido.pedido.faturado@1', { status: 'faturado_parcial', ambiente: 'producao', nota, itens_faturados: itens });
    expect(retornoDoPedido(parcial, 'faturado_parcial', CHAVES, undefined, '2'.repeat(44))).toMatchObject({ acao: 'enviar', corpo: { status: 'faturado_parcial' } });
    expect(retornoDoPedido(parcial, 'faturado_parcial', CHAVES, undefined, nota.chave)).toMatchObject({ acao: 'ignorar', motivo: 'hub_ja_adiante' });
    // nota desconhecida (parcial aceito sem chave de nota): vai; o Hub deduplica repetidos pelo corpo
    expect(retornoDoPedido(parcial, 'faturado_parcial', CHAVES, undefined, null)).toMatchObject({ acao: 'enviar', corpo: { status: 'faturado_parcial' } });
    expect(retornoDoPedido(parcial, 'faturado_parcial', CHAVES).acao).toBe('enviar');
    // total depois de parcial segue (avanço); parcial depois de integrado também
    expect(retornoDoPedido(ev('pedido.pedido.faturado@1', { status: 'faturado', ambiente: 'producao', nota, itens_faturados: itens }), 'faturado_parcial', CHAVES, undefined, nota.chave).acao).toBe('enviar');
    expect(retornoDoPedido(parcial, 'integrado', CHAVES).acao).toBe('enviar');
  });
  it('RN-PED-05: rejeitado_erp do recebimento recusado leva o motivo do catálogo e nenhum numero_erp', () => {
    const c = retornoRejeitadoErp(U(2), 'cliente_inexistente', new Date('2026-11-21T18:00:00Z'));
    expect(c.numero_erp).toBeUndefined();
  });
  it.each([
    ['modulo_pedido_inativo', 'Módulo de pedidos inativo no ERP'],
    ['cliente_inexistente', 'Cliente não cadastrado no ERP'],
    ['vendedor_inexistente', 'Vendedor não cadastrado no ERP'],
    ['produto_inexistente', 'Produto não cadastrado no ERP'],
    ['filial_inexistente', 'Filial não cadastrada no ERP'],
    ['cliente_inativo', 'Cliente inativo no ERP'],
    ['produto_inativo', 'Produto inativo no ERP'],
    ['filial_nao_emissora', 'Filial inativa ou não emissora no ERP'],
    ['condicao_ausente', 'Pedido sem condição de pagamento'],
    ['condicao_inexistente', 'Condição de pagamento não cadastrada no ERP'],
    ['condicao_inativa', 'Condição de pagamento inativa no ERP'],
    ['item_incoerente', 'Item com desconto maior que o valor do item'],
  ])('RN-PED-05: recusa %s vira rejeitado_erp com o motivo certo, sem numero_erp', (codigo, motivo) => {
    const c = retornoRejeitadoErp(U(2), codigo, new Date('2026-11-21T18:00:00Z'));
    expect(c).toMatchObject({ status: 'rejeitado_erp', motivo });
    expect(c.numero_erp).toBeUndefined();
  });
  it('RN-PED-05: o motivo da recusa do pedido é preferido ao texto do código; ausente ou em branco cai no texto do código', () => {
    const agora = new Date('2026-11-21T18:00:00Z');
    expect(retornoRejeitadoErp(U(2), 'item_incoerente', agora, 'Quantidade fracionada só em KG e M').motivo).toBe('Quantidade fracionada só em KG e M');
    expect(retornoRejeitadoErp(U(2), 'item_incoerente', agora, undefined).motivo).toBe('Item com desconto maior que o valor do item');
    expect(retornoRejeitadoErp(U(2), 'item_incoerente', agora, '   ').motivo).toBe('Item com desconto maior que o valor do item');
    expect(retornoRejeitadoErp(U(2), 'item_incoerente', agora, null).motivo).toBe('Item com desconto maior que o valor do item');
  });
  it('RN-CAD-17: fração imprópria no pedido do FDV volta com o motivo da fração, não com "desconto maior que o valor"', () => {
    const c = retornoRejeitadoErp(U(2), 'item_incoerente', new Date('2026-11-21T18:00:00Z'), 'RN-CAD-17: item 1 não aceita fração');
    expect(c.motivo).toBe('RN-CAD-17: item 1 não aceita fração');
    expect(c.motivo).not.toContain('desconto');
  });
  it('RN-PED-05: o JSON do hash ignora ocorrido_em e a ordem das chaves', () => {
    const a = retornoDoPedido(ev('pedido.pedido.recebido@1'), null);
    const b = retornoDoPedido({ ...ev('pedido.pedido.recebido@1'), ocorrido_em: '2026-11-22T00:00:00.000Z' }, null);
    if (a.acao !== 'enviar' || b.acao !== 'enviar') throw new Error('esperava enviar');
    expect(corpoCanonicoDoRetorno(a.corpo)).toBe(corpoCanonicoDoRetorno(b.corpo));
    expect(corpoCanonicoDoRetorno(a.corpo)).not.toContain('ocorrido_em');
  });
});

describe('T-0132 (63 A): ST e IPI no retorno faturado', () => {
  const R = { st: true, ipi: true };
  const SEM = { st: false, ipi: false };
  const com = (seq: number, st: number, ipi: number) => ({ sequencia: seq, produto_id: U(3), quantidade: 10_000, valor_centavos: 1000, regra_aplicada: R, calc_st: { v_bc: 1200, p_aliq: 180000, v_valor: st }, calc_ipi: { v_bc: 1000, p_aliq: 50000, v_valor: ipi } });
  const sem = (seq: number) => ({ sequencia: seq, produto_id: U(3), quantidade: 10_000, valor_centavos: 1000, regra_aplicada: SEM });
  const fat = (its: unknown[], status = 'faturado', total: Record<string, unknown> = {}) => {
    const d = retornoDoPedido(ev('pedido.pedido.faturado@1', { status, ambiente: 'producao', nota: { ...nota, ...total }, itens_faturados: its }), 'integrado', CHAVES);
    if (d.acao !== 'enviar') throw new Error('esperava enviar');
    return d.corpo;
  };

  it('RN-FIS-05: item com regra leva v_icms_st_cents e v_ipi_cents; 0 COM regra vai como 0; o total vem de nota.calc_*', () => {
    const c = fat([com(1, 360, 500), com(2, 0, 0)], 'faturado', { calc_st: { v_bc: 1200, v_valor: 360 }, calc_ipi: { v_bc: 1000, v_valor: 500 } });
    expect(c.itens_faturados).toMatchObject([{ v_icms_st_cents: 360, v_ipi_cents: 500 }, { v_icms_st_cents: 0, v_ipi_cents: 0 }]);
    expect(c.nota).toMatchObject({ v_icms_st_cents: 360, v_ipi_cents: 500 });
    expect(RetornoErp.safeParse(c).success).toBe(true);
  });
  it('RN-FIS-05: sem regra o campo é omitido, nunca 0 (item e total)', () => {
    const c = fat([sem(1)]);
    expect(c.itens_faturados?.[0]).not.toHaveProperty('v_icms_st_cents');
    expect(c.itens_faturados?.[0]).not.toHaveProperty('v_ipi_cents');
    expect(c.nota).not.toHaveProperty('v_icms_st_cents');
    expect(c.nota).not.toHaveProperty('v_ipi_cents');
  });
  it('RN-FIS-05: emissor antigo (sem regra_aplicada) = sem regra; v_st/v_ipi antigos não são deduzidos', () => {
    const c = fat(itens.map((i) => ({ ...i, v_st: 0, v_ipi: 0 })));
    expect(JSON.stringify(c)).not.toContain('v_icms_st_cents');
    expect(JSON.stringify(c)).not.toContain('v_ipi_cents');
  });
  it('RN-FIS-05: item misto (nota sem calc_*) omite o total, mas o item com regra mantém o seu valor', () => {
    const c = fat([com(1, 360, 500), sem(2)]); // o pedido já omite o total quando o item é misto
    expect(c.itens_faturados?.[0]).toMatchObject({ v_icms_st_cents: 360 });
    expect(c.itens_faturados?.[1]).not.toHaveProperty('v_icms_st_cents');
    expect(c.nota).not.toHaveProperty('v_icms_st_cents');
    expect(c.nota).not.toHaveProperty('v_ipi_cents');
  });
  it('RN-FIS-05: ST com regra e IPI sem regra: o total de ST sai e o de IPI é omitido', () => {
    const it1 = { ...com(1, 360, 0), regra_aplicada: { st: true, ipi: false }, calc_ipi: undefined };
    const c = fat([it1], 'faturado', { calc_st: { v_bc: 1200, v_valor: 360 } });
    expect(c.nota).toMatchObject({ v_icms_st_cents: 360 });
    expect(c.nota).not.toHaveProperty('v_ipi_cents');
  });
  it('RN-FIS-05: nota parcial repassa o total desta nota (nota.calc_*)', () => {
    const c = fat([com(2, 100, 50)], 'faturado_parcial', { calc_st: { v_bc: 1, v_valor: 100 }, calc_ipi: { v_bc: 1, v_valor: 50 } });
    expect(c.nota).toMatchObject({ v_icms_st_cents: 100, v_ipi_cents: 50 });
  });
  it('RN-FIS-05: reenvio sem os dados antigos (regra sem calc_*) omite o campo, nunca 0', () => {
    const it1 = { ...com(1, 360, 500), calc_st: undefined, calc_ipi: undefined };
    const c = fat([it1]);
    expect(c.itens_faturados?.[0]).not.toHaveProperty('v_icms_st_cents');
    expect(c.nota).not.toHaveProperty('v_ipi_cents');
  });
  it('RN-INF-03: o hash ignora ocorrido_em, repete com o mesmo evento e difere com e sem os campos (sem colisão)', () => {
    const a = fat([com(1, 360, 500)]);
    const b = { ...fat([com(1, 360, 500)]), ocorrido_em: '2026-11-22T00:00:00.000Z' };
    expect(corpoCanonicoDoRetorno(a)).toBe(corpoCanonicoDoRetorno(b));
    expect(corpoCanonicoDoRetorno(a)).not.toBe(corpoCanonicoDoRetorno(semStIpi(a)));
    expect(corpoCanonicoDoRetorno(fat([com(1, 360, 500)]))).not.toBe(corpoCanonicoDoRetorno(fat([com(1, 361, 500)])));
  });
  it('T-0132: semStIpi devolve o corpo igual ao de antes (sem os dois campos, em item e nota)', () => {
    const c = semStIpi(fat([com(1, 360, 500)], 'faturado', { calc_st: { v_bc: 1200, v_valor: 360 }, calc_ipi: { v_bc: 1000, v_valor: 500 } }));
    expect(JSON.stringify(c)).not.toMatch(/v_icms_st_cents|v_ipi_cents/);
    expect(c.itens_faturados?.[0]).toEqual({ sequencia: 1, produto_external_id: 'P001', quantidade: 1, valor_cents: 1000 });
  });
});

describe('T-0220: estágios operacionais, críticas estruturadas e itens cortados no retorno do pedido', () => {
  const criticas = [
    {
      codigo: 'BLOQ_CREDITO',
      severidade: 'erro' as const,
      mensagem: 'Limite de crédito excedido',
      registrado_em: '2026-11-21T18:00:00.000Z',
    },
  ];
  const itensCortados = [
    {
      sequencia: 1,
      produto_external_id: 'P001',
      quantidade_pedida: 10,
      quantidade_atendida: 6,
      quantidade_cortada: 4,
      motivo: 'Saldo insuficiente no estoque',
    },
  ];

  it('T-0220: evento legado sem campos operacionais omite chaves novas e preserva hash idêntico', () => {
    const legado = retornoDoPedido(ev('pedido.pedido.recebido@1'), null);
    const comVazios = retornoDoPedido(ev('pedido.pedido.recebido@1', { posicao_operacional: null, criticas: [], itens_cortados: [] }), null);
    if (legado.acao !== 'enviar' || comVazios.acao !== 'enviar') throw new Error('esperava enviar');
    expect(legado.corpo).not.toHaveProperty('posicao_operacional');
    expect(legado.corpo).not.toHaveProperty('criticas');
    expect(legado.corpo).not.toHaveProperty('itens_cortados');
    expect(corpoCanonicoDoRetorno(legado.corpo)).toBe(corpoCanonicoDoRetorno(comVazios.corpo));
  });

  it('T-0220: evento com posicao_operacional, criticas e itens_cortados repassa no RetornoErp e diferencia o hash', () => {
    const legado = retornoDoPedido(ev('pedido.pedido.recebido@1'), null);
    const rico = retornoDoPedido(
      ev('pedido.pedido.recebido@1', { posicao_operacional: 'bloqueado_credito', criticas, itens_cortados: itensCortados }),
      null,
    );
    if (legado.acao !== 'enviar' || rico.acao !== 'enviar') throw new Error('esperava enviar');
    expect(RetornoErp.safeParse(rico.corpo).success).toBe(true);
    expect(rico.corpo).toMatchObject({
      status: 'integrado',
      posicao_operacional: 'bloqueado_credito',
      criticas,
      itens_cortados: itensCortados,
    });
    expect(corpoCanonicoDoRetorno(rico.corpo)).not.toBe(corpoCanonicoDoRetorno(legado.corpo));
  });

  it('T-0220: retornoOperacionalDoPedido constrói e valida payload v1 completo e omite listas vazias', () => {
    const r = retornoOperacionalDoPedido({
      pedido_uuid: U(2),
      status: 'integrado',
      numero_erp: '42',
      posicao_operacional: 'em_separacao',
      criticas,
      itens_cortados: itensCortados,
      ocorrido_em: '2026-11-21T18:00:00.000Z',
    });
    expect(RetornoErp.safeParse(r).success).toBe(true);
    expect(r.posicao_operacional).toBe('em_separacao');
    expect(r.criticas).toEqual(criticas);
    expect(r.itens_cortados).toEqual(itensCortados);

    const minimo = retornoOperacionalDoPedido({
      pedido_uuid: U(2),
      status: 'integrado',
      criticas: [],
      itens_cortados: [],
      ocorrido_em: '2026-11-21T18:00:00.000Z',
    });
    expect(minimo).not.toHaveProperty('posicao_operacional');
    expect(minimo).not.toHaveProperty('criticas');
    expect(minimo).not.toHaveProperty('itens_cortados');
  });
});
