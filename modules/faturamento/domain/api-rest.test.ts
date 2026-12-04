/**
 * Testes unitários puros das regras de domínio da API REST Central (`/v1/titulos` e `/v1/notas-fiscais`,
 * T-0168 Fase 3B, ADR 0027): RN-FAT-03, RN-FAT-04, RN-FAT-06, RN-FAT-08, RN-INF-18, RN-INF-19, RN-INF-20.
 */
import { describe, expect, it } from 'vitest';
import {
  avaliarUpsertTituloExistente,
  dataExclusaoLogicaTitulo,
  ErroViolacao,
  resolverInstanteBaixaRest,
  tituloEstaAtivo,
  validarAlteracaoVencimentoTitulo,
  validarCancelamentoTitulo,
  validarCriacaoTituloRest,
  validarLeituraDanfeNotaRest,
  validarLeituraXmlNotaRest,
} from './index';

const NOTA_AUT = {
  id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01',
  filial_id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e02',
  cliente_id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e03',
  ambiente: 'homologacao' as const,
  status: 'autorizada' as const,
  conta_como_real: true,
};

describe('domain/api-rest — regras puras de títulos e notas fiscais (T-0168 Fase 3B)', () => {
  it('RN-FAT-03 / RN-FAT-06: valida criação de título em nota autorizada e deriva filial/cliente/ambiente/conta_como_real', () => {
    const validado = validarCriacaoTituloRest(NOTA_AUT, {
      nota_id: NOTA_AUT.id,
      parcela: 1,
      total_parcelas: 2,
      vencimento: '2026-12-30',
      valor_cents: 15000,
      external_id: 'TIT-001',
    });
    expect(validado).toEqual({
      nota_id: NOTA_AUT.id,
      filial_id: NOTA_AUT.filial_id,
      cliente_id: NOTA_AUT.cliente_id,
      ambiente: 'homologacao',
      conta_como_real: true,
      parcela: 1,
      total_parcelas: 2,
      vencimento: '2026-12-30',
      valor_centavos: 15000,
      external_id: 'TIT-001',
    });
  });

  it('RN-FAT-03: recusa criação de título para nota não autorizada', () => {
    expect(() =>
      validarCriacaoTituloRest(
        { ...NOTA_AUT, status: 'rascunho' },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000 },
      ),
    ).toThrow(ErroViolacao);
    try {
      validarCriacaoTituloRest(
        { ...NOTA_AUT, status: 'rejeitada' },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000 },
      );
    } catch (e) {
      expect((e as ErroViolacao).violacoes[0]?.rn).toBe('RN-FAT-03');
    }
  });

  it('RN-FAT-04 / RN-FAT-06: recusa parcela > total_parcelas, cliente divergente ou conta_como_real=true em produção', () => {
    try {
      validarCriacaoTituloRest(
        { ...NOTA_AUT, ambiente: 'producao', conta_como_real: false },
        {
          nota_id: NOTA_AUT.id,
          cliente_id: '0193c9a4-7b2e-7000-8000-ffffffffffff',
          parcela: 3,
          total_parcelas: 2,
          vencimento: '2026-12-30',
          valor_cents: 5000,
          conta_como_real: true,
        },
      );
      expect.unreachable();
    } catch (e) {
      const rns = (e as ErroViolacao).violacoes.map((v) => v.rn);
      expect(rns).toContain('RN-FAT-06');
      expect(rns).toContain('RN-FAT-04');
    }
  });

  it('RN-FAT-04: exige coerência de conta_como_real com a nota fiscal e deriva sempre contaComoReal(nota.ambiente, nota.conta_como_real)', () => {
    // Homologação com nota.conta_como_real = false não aceita entrada.conta_como_real = true
    try {
      validarCriacaoTituloRest(
        { ...NOTA_AUT, ambiente: 'homologacao', conta_como_real: false },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000, conta_como_real: true },
      );
      expect.unreachable();
    } catch (e) {
      expect((e as ErroViolacao).violacoes).toEqual([
        expect.objectContaining({ rn: 'RN-FAT-04', campo: 'conta_como_real' }),
      ]);
    }

    // Homologação com nota.conta_como_real = true não aceita entrada.conta_como_real = false
    try {
      validarCriacaoTituloRest(
        { ...NOTA_AUT, ambiente: 'homologacao', conta_como_real: true },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000, conta_como_real: false },
      );
      expect.unreachable();
    } catch (e) {
      expect((e as ErroViolacao).violacoes).toEqual([
        expect.objectContaining({ rn: 'RN-FAT-04', campo: 'conta_como_real' }),
      ]);
    }

    // Coerente em homologação (true == true e false == false) ou omitido: deriva da nota
    expect(
      validarCriacaoTituloRest(
        { ...NOTA_AUT, ambiente: 'homologacao', conta_como_real: false },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000, conta_como_real: false },
      ).conta_como_real,
    ).toBe(false);
    expect(
      validarCriacaoTituloRest(
        { ...NOTA_AUT, ambiente: 'homologacao', conta_como_real: true },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000, conta_como_real: true },
      ).conta_como_real,
    ).toBe(true);
    // Produção sempre deriva false mesmo se omitido
    expect(
      validarCriacaoTituloRest(
        { ...NOTA_AUT, ambiente: 'producao', conta_como_real: true },
        { nota_id: NOTA_AUT.id, parcela: 1, total_parcelas: 1, vencimento: '2026-12-30', valor_cents: 5000 },
      ).conta_como_real,
    ).toBe(false);
  });

  it('RN-FAT-06: avaliarUpsertTituloExistente distingue idempotente, troca de vencimento e conflito em todos os campos imutáveis', () => {
    const existente = {
      id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e99',
      nota_id: NOTA_AUT.id,
      cliente_id: NOTA_AUT.cliente_id,
      filial_id: NOTA_AUT.filial_id,
      ambiente: 'homologacao' as const,
      conta_como_real: true,
      parcela: 1,
      total_parcelas: 2,
      valor_cents: 10000,
      vencimento: '2026-12-20',
      status: 'aberto' as const,
    };
    const baseEntrada = {
      nota_id: NOTA_AUT.id,
      cliente_id: NOTA_AUT.cliente_id,
      filial_id: NOTA_AUT.filial_id,
      ambiente: 'homologacao' as const,
      conta_como_real: true,
      parcela: 1,
      total_parcelas: 2,
      valor_cents: 10000,
      vencimento: '2026-12-20',
    };

    expect(avaliarUpsertTituloExistente(existente, baseEntrada)).toEqual({ ok: true, alterarVencimento: false });
    expect(avaliarUpsertTituloExistente(existente, { ...baseEntrada, vencimento: '2027-01-15' })).toEqual({
      ok: true,
      alterarVencimento: true,
    });
    expect(avaliarUpsertTituloExistente(existente, { ...baseEntrada, valor_cents: 9999 })).toEqual({
      ok: false,
      motivo: 'campos_imutaveis_divergentes',
      campo: 'valor_cents',
    });
    expect(
      avaliarUpsertTituloExistente(existente, { ...baseEntrada, cliente_id: '0193c9a4-7b2e-7000-8000-ffffffffffff' }),
    ).toEqual({ ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'cliente_id' });
    expect(
      avaliarUpsertTituloExistente(existente, { ...baseEntrada, filial_id: '0193c9a4-7b2e-7000-8000-eeeeeeeeeeee' }),
    ).toEqual({ ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'filial_id' });
    expect(avaliarUpsertTituloExistente(existente, { ...baseEntrada, ambiente: 'producao' })).toEqual({
      ok: false,
      motivo: 'campos_imutaveis_divergentes',
      campo: 'ambiente',
    });
    expect(avaliarUpsertTituloExistente(existente, { ...baseEntrada, conta_como_real: false })).toEqual({
      ok: false,
      motivo: 'campos_imutaveis_divergentes',
      campo: 'conta_como_real',
    });

    expect(() =>
      avaliarUpsertTituloExistente(
        { ...existente, status: 'baixado' },
        { ...baseEntrada, vencimento: '2027-01-15' },
      ),
    ).toThrow(ErroViolacao);
  });

  it('RN-FAT-06: alteração de vencimento só em título aberto; cancelamento recusa título com baixa e é idempotente no já cancelado', () => {
    expect(validarAlteracaoVencimentoTitulo({ status: 'aberto' }, '2027-01-10')).toBe('2027-01-10');
    expect(() => validarAlteracaoVencimentoTitulo({ status: 'baixado' }, '2027-01-10')).toThrow(ErroViolacao);

    expect(validarCancelamentoTitulo({ status: 'aberto', valor_cents: 10000, saldo_cents: 10000 })).toEqual({ jaCancelado: false });
    expect(validarCancelamentoTitulo({ status: 'cancelado', valor_cents: 10000, saldo_cents: 10000 })).toEqual({ jaCancelado: true });
    expect(() => validarCancelamentoTitulo({ status: 'aberto', valor_cents: 10000, saldo_cents: 5000 })).toThrow(ErroViolacao);
    expect(() => validarCancelamentoTitulo({ status: 'baixado', valor_cents: 10000, saldo_cents: 0 })).toThrow(ErroViolacao);
  });

  it('RN-FAT-06 / RN-INF-20: resolverInstanteBaixaRest aceita data presente/passada em UTC ou civil, bloqueia futura e recusa divergência pago_em x data_baixa', () => {
    const agora = new Date('2026-12-04T16:00:00.000Z'); // 12h00 Manaus
    const r1 = resolverInstanteBaixaRest({ pago_em: '2026-12-04T15:00:00.000Z' }, agora);
    expect(r1.dataCivil).toBe('2026-12-04');
    expect(r1.baixadoEm.toISOString()).toBe('2026-12-04T15:00:00.000Z');

    const r2 = resolverInstanteBaixaRest({ data_baixa: '2026-12-03' }, agora);
    expect(r2.dataCivil).toBe('2026-12-03');

    // pago_em e data_baixa coerentes (mesma data civil Manaus)
    const r3 = resolverInstanteBaixaRest({ pago_em: '2026-12-04T02:00:00.000Z', data_baixa: '2026-12-03' }, agora);
    expect(r3.dataCivil).toBe('2026-12-03');

    // pago_em e data_baixa divergentes -> RN-FAT-06
    expect(() =>
      resolverInstanteBaixaRest({ pago_em: '2026-12-04T15:00:00.000Z', data_baixa: '2026-12-03' }, agora),
    ).toThrow(ErroViolacao);
    try {
      resolverInstanteBaixaRest({ pago_em: '2026-12-04T02:00:00.000Z', data_baixa: '2026-12-04' }, agora);
      expect.unreachable();
    } catch (e) {
      expect((e as ErroViolacao).violacoes).toEqual([
        expect.objectContaining({ rn: 'RN-FAT-06', campo: 'data_baixa' }),
      ]);
    }

    expect(() => resolverInstanteBaixaRest({ pago_em: '2026-12-06T12:00:00.000Z' }, agora)).toThrow(ErroViolacao);
    expect(() => resolverInstanteBaixaRest({ data_baixa: '2026-12-05' }, agora)).toThrow(ErroViolacao);
  });

  it('RN-INF-18: título cancelado é inativo e expõe data de exclusão lógica coerente', () => {
    expect(tituloEstaAtivo({ status: 'aberto', deleted_at: null })).toBe(true);
    expect(tituloEstaAtivo({ status: 'baixado', deleted_at: null })).toBe(true);
    expect(tituloEstaAtivo({ status: 'cancelado', deleted_at: null })).toBe(false);
    expect(dataExclusaoLogicaTitulo({ status: 'aberto', deleted_at: null, updated_at: '2026-12-04T12:00:00.000Z' })).toBeNull();
    expect(dataExclusaoLogicaTitulo({ status: 'cancelado', deleted_at: null, updated_at: '2026-12-04T12:00:00.000Z' })).toBe(
      '2026-12-04T12:00:00.000Z',
    );
  });

  it('RN-FAT-03 / RN-FAT-08 / RN-INF-19: leitura de XML autorizado e DANFE só após guarda definitiva ou EPEC registrada', () => {
    expect(() => validarLeituraXmlNotaRest({ status: 'autorizada' })).not.toThrow();
    expect(() => validarLeituraXmlNotaRest({ status: 'cancelada' })).not.toThrow();
    expect(() => validarLeituraXmlNotaRest({ status: 'autorizada_guarda_pendente' })).toThrow(ErroViolacao);
    expect(() => validarLeituraXmlNotaRest({ status: 'rascunho' })).toThrow(ErroViolacao);

    expect(validarLeituraDanfeNotaRest({ status: 'autorizada', tipo_emissao: 1 })).toEqual({ emEpec: false });
    expect(
      validarLeituraDanfeNotaRest({
        status: 'emitida_contingencia',
        tipo_emissao: 4,
        epec_protocolo: '123456789012345',
        epec_autorizada_em: '2026-12-04T12:00:00.000Z',
      }),
    ).toEqual({ emEpec: true });
    expect(() => validarLeituraDanfeNotaRest({ status: 'rascunho', tipo_emissao: 1 })).toThrow(ErroViolacao);
  });
});
