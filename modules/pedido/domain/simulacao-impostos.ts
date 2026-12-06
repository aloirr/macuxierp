/**
 * Simulação pura de impostos por fora (ICMS-ST, IPI e Desconto SUFRAMA — T-0224, RN-PED-12) e cálculo do gatilho
 * de Frete CIF grátis da filial (T-0225, RN-PED-13).
 *
 * Regras de aritmética (Regra 4 / RN-CORE-03 / Manual da NF-e):
 * - 100% em centavos inteiros (`bigint` nos intermediários, zero `float`);
 * - Arredondamento meio para cima (*half-up*): `(2n * n + d) / (2n * d)`;
 * - Percentuais e alíquotas em pontos-base (`0..10000`, onde `10000 = 100,00%`; MVA até `50000 = 500,00%`);
 * - Quantidades em escala 4 (`10000 = 1,0000` unidade).
 */
import type {
  GatilhoFreteCif,
  SimulacaoImpostosEntrada,
  SimulacaoImpostosItemResposta,
  SimulacaoImpostosResposta,
} from '@macuxierp/platform-sdk';

const BASE_BP = 10_000n;
const ESCALA_QTD = 10_000n;

/** Divisão inteira não negativa arredondada ao inteiro mais próximo, meio para cima (Manual da NF-e). */
function divHalfUp(numerador: bigint, denominador: bigint): bigint {
  if (numerador <= 0n) return 0n;
  return (2n * numerador + denominador) / (2n * denominador);
}

/**
 * RN-PED-12: simula impostos por fora (ICMS-ST, IPI e desconto SUFRAMA) por item e total em centavos inteiros.
 * - `subtotal_cents = max(0, arredondar(qtd_escala4 * valor_unitario_cents / 10000) - desconto_cents)`
 * - `ipi_cents = arredondar(subtotal_cents * aliquota_ipi_bp / 10000)`
 * - `icms_proprio = arredondar(subtotal_cents * aliquota_icms_proprio_bp / 10000)`
 * - Se `aliquota_icms_st_bp > 0`:
 *     `base_st = arredondar((subtotal_cents + ipi_cents) * (10000 + mva_bp) / 10000)`
 *     `icms_st_cents = max(0, arredondar(base_st * aliquota_icms_st_bp / 10000) - icms_proprio)`
 * - Se `suframa_ativo && desconto_suframa_bp > 0`:
 *     `desconto_suframa_cents = arredondar(subtotal_cents * desconto_suframa_bp / 10000)`
 * - `total_com_impostos_cents = max(0, subtotal_cents + icms_st_cents + ipi_cents - desconto_suframa_cents)`
 */
export function simularImpostosPedido(entrada: SimulacaoImpostosEntrada): SimulacaoImpostosResposta {
  const suframaAtivo = entrada.suframa_ativo === true;
  const itensSaida: SimulacaoImpostosItemResposta[] = [];

  let totalSubtotal = 0;
  let totalIcmsSt = 0;
  let totalIpi = 0;
  let totalSuframa = 0;
  let totalComImpostos = 0;

  entrada.itens.forEach((item, idx) => {
    const sequencia = item.sequencia ?? idx + 1;
    const qtdEscala4 =
      item.quantidade_escala4 !== undefined
        ? BigInt(item.quantidade_escala4)
        : item.quantidade !== undefined
          ? BigInt(Math.round(item.quantidade * 10_000))
          : ESCALA_QTD;

    const brutoCents = Number(divHalfUp(qtdEscala4 * BigInt(item.valor_unitario_cents), ESCALA_QTD));
    const descontoCents = item.desconto_cents ?? 0;
    const subtotalCents = Math.max(0, brutoCents - descontoCents);

    const aliqIpiBp = BigInt(item.aliquota_ipi_bp ?? 0);
    const ipiCents = aliqIpiBp > 0n ? Number(divHalfUp(BigInt(subtotalCents) * aliqIpiBp, BASE_BP)) : 0;

    const aliqStBp = BigInt(item.aliquota_icms_st_bp ?? 0);
    let icmsStCents = 0;
    if (aliqStBp > 0n) {
      const mvaBp = BigInt(item.mva_bp ?? 0);
      const aliqProprioBp = BigInt(item.aliquota_icms_proprio_bp ?? 0);
      const icmsProprio = divHalfUp(BigInt(subtotalCents) * aliqProprioBp, BASE_BP);
      const baseSt = divHalfUp(BigInt(subtotalCents + ipiCents) * (BASE_BP + mvaBp), BASE_BP);
      const icmsStBruto = divHalfUp(baseSt * aliqStBp, BASE_BP);
      icmsStCents = icmsStBruto > icmsProprio ? Number(icmsStBruto - icmsProprio) : 0;
    }

    const suframaBp = BigInt(item.desconto_suframa_bp ?? 0);
    const descontoSuframaCents =
      suframaAtivo && suframaBp > 0n
        ? Number(divHalfUp(BigInt(subtotalCents) * suframaBp, BASE_BP))
        : 0;

    const totalItemCents = Math.max(0, subtotalCents + icmsStCents + ipiCents - descontoSuframaCents);

    totalSubtotal += subtotalCents;
    totalIcmsSt += icmsStCents;
    totalIpi += ipiCents;
    totalSuframa += descontoSuframaCents;
    totalComImpostos += totalItemCents;

    itensSaida.push({
      sequencia,
      produto_id: item.produto_id ?? null,
      codigo: item.codigo ?? null,
      subtotal_cents: subtotalCents,
      icms_st_cents: icmsStCents,
      ipi_cents: ipiCents,
      desconto_suframa_cents: descontoSuframaCents,
      total_com_impostos_cents: totalItemCents,
    });
  });

  return {
    subtotal_cents: totalSubtotal,
    icms_st_cents: totalIcmsSt,
    ipi_cents: totalIpi,
    desconto_suframa_cents: totalSuframa,
    total_com_impostos_cents: totalComImpostos,
    itens: itensSaida,
  };
}

/**
 * RN-PED-13: calcula o gatilho de Frete CIF grátis da filial frente ao valor atual do pedido (100% centavos e bps).
 * `minimo_cif_cents === 0` indica ausência de regra de gatilho CIF (`atingido = false`, `faltam_cents = 0`, `percentual_bps = 0`).
 */
export function calcularGatilhoFreteCifPedido(entrada: {
  readonly minimo_cif_cents: number;
  readonly valor_pedido_cents: number;
}): GatilhoFreteCif {
  const minimo = entrada.minimo_cif_cents;
  const valor = entrada.valor_pedido_cents;
  if (!Number.isSafeInteger(minimo) || minimo < 0) {
    throw new RangeError('RN-PED-13: minimo_cif_cents deve ser inteiro não negativo.');
  }
  if (!Number.isSafeInteger(valor) || valor < 0) {
    throw new RangeError('RN-PED-13: valor_pedido_cents deve ser inteiro não negativo.');
  }
  if (minimo === 0) {
    return {
      minimo_cif_cents: 0,
      valor_pedido_cents: valor,
      atingido: false,
      faltam_cents: 0,
      percentual_bps: 0,
    };
  }
  const atingido = valor >= minimo;
  const faltam_cents = atingido ? 0 : minimo - valor;
  const percentual_bps = atingido
    ? 10_000
    : Math.min(10_000, Number(divHalfUp(BigInt(valor) * BASE_BP, BigInt(minimo))));
  return {
    minimo_cif_cents: minimo,
    valor_pedido_cents: valor,
    atingido,
    faltam_cents,
    percentual_bps,
  };
}
