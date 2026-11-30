/**
 * Parâmetros do cadastros por seção da tela (ADR 0026; desenho T-0152, seções 3.1 e 3.2). `GET|PUT /v1/cadastros/parametros/<seção>`.
 * Todo campo tem `.default()` igual ao comportamento de hoje (N8 a). Arquivo sem import de `./index`: o `index` o reexporta.
 */
import { RegimePisCofinsFilial } from '@macuxierp/platform-sdk';
import { z } from 'zod';

const Uuid = z.string().uuid();

/** Seção "Vendas e pedido", parte do cadastros. As duas primeiras são as flags `padrao` que já existem (uma por tenant). */
export const ParametrosVendasEPedido = z.object({
  /** Tabela de preço padrão (RN-CAD-06): a flag `padrao` da tabela. `null` = nenhuma marcada. */
  tabela_preco_padrao_id: Uuid.nullable().default(null),
  /** Filial padrão (RN-CAD-06 e RN-CAD-11): a flag `padrao` da filial. `null` = nenhuma marcada. */
  filial_padrao_id: Uuid.nullable().default(null),
  /** "A confirmar": condição de pagamento do cliente novo que veio sem condição (`null` = como hoje, sem condição). */
  condicao_cliente_novo: Uuid.nullable().default(null),
  /** "A confirmar": limite de crédito (centavos) do cliente novo que veio sem limite (`null` = como hoje, zero). */
  limite_credito_cliente_novo: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
});
export type ParametrosVendasEPedido = z.infer<typeof ParametrosVendasEPedido>;

/** Uma linha da tabela por filial da seção "Faturamento e NF-e" (colunas da filial; a validação é a do formulário da filial). */
export const LinhaFilialFaturamento = z
  .object({
    filial_id: Uuid,
    /** Filial emite NF-e (`emissora`). */
    emissora: z.boolean(),
    nfe_serie: z.number().int().min(0).max(999).nullable(),
    nfe_numero_inicial: z.number().int().min(1).max(999_999_999).nullable(),
    /** RN-FIS-02: só no CRT 3; nos demais, `null`. */
    regime_pis_cofins: RegimePisCofinsFilial.nullable(),
    /** Estabelecimento industrial para o IPI (`industrial_ipi`, RN-FIS-02). */
    estabelecimento_industrial: z.boolean(),
  })
  .strict();
export type LinhaFilialFaturamento = z.infer<typeof LinhaFilialFaturamento>;

/** Seção "Faturamento e NF-e", parte do cadastros: uma linha por filial ativa. O PUT traz a tabela inteira. */
export const ParametrosFaturamentoENfe = z.object({
  filiais: z.array(LinhaFilialFaturamento).max(500).default([]),
});
export type ParametrosFaturamentoENfe = z.infer<typeof ParametrosFaturamentoENfe>;

/**
 * RN-CAD-14: campos que o administrador pode marcar como obrigatórios por cadastro. Os exigidos por lei ou pela NF-e e o
 * código ficam de fora (são sempre obrigatórios, regra A0).
 */
export const CAMPOS_OBRIGATORIOS_CLIENTE = [
  'nome_fantasia', 'email_nfe', 'condicao_pagamento_id', 'tabela_preco_id', 'vendedor_id', 'prazo_medio_dias',
] as const;
export const CAMPOS_OBRIGATORIOS_PRODUTO = [
  'marca', 'ean', 'custo_centavos', 'catalogo_no_id', 'marca_codigo', 'aplicacao',
] as const;
export type CampoObrigatorioCliente = (typeof CAMPOS_OBRIGATORIOS_CLIENTE)[number];
export type CampoObrigatorioProduto = (typeof CAMPOS_OBRIGATORIOS_PRODUTO)[number];

/** Lista na forma normal (sem repetição, em ordem): o PUT idêntico fica idempotente. */
const listaNormal = <T extends readonly [string, ...string[]]>(campos: T) =>
  z.array(z.enum(campos)).transform((l) => [...new Set(l)].sort());

/** O que a regra RN-CAD-14 lê: os campos marcados por cadastro (`[]`/ausente = nada além do que já é obrigatório). */
export interface ObrigatoriosPorCadastro {
  cliente?: readonly CampoObrigatorioCliente[];
  produto?: readonly CampoObrigatorioProduto[];
}

/**
 * Seção "Cadastros" (RN-CAD-14), guardada em `cadastros.parametro` nas chaves `cadastros.obrigatorios_cliente` e
 * `cadastros.obrigatorios_produto` (uma lista por cadastro: a tela monta uma caixa por campo em cada painel).
 */
export const ParametrosCadastros = z.object({
  obrigatorios_cliente: listaNormal(CAMPOS_OBRIGATORIOS_CLIENTE).default([]),
  obrigatorios_produto: listaNormal(CAMPOS_OBRIGATORIOS_PRODUTO).default([]),
});
export type ParametrosCadastros = z.infer<typeof ParametrosCadastros>;
