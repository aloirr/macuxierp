/**
 * Regras dos parâmetros do cadastros (ADR 0026; desenho T-0152, seção 3.2). Funções puras; a API revalida.
 * - Padrão do tenant (RN-CAD-06, RN-CAD-08, RN-CAD-11): uma tabela de preço e uma filial padrão, ativas.
 * - Linha de filial de Faturamento e NF-e: a mesma validação do formulário da filial (D8, RN-FIS-02, RN-CAD-02/03).
 * - Obrigatoriedade parametrizada (RN-CAD-14).
 * - Cliente novo com condição e limite do tenant (parâmetro "a confirmar", sem RN própria).
 */
import type { CampoObrigatorioCliente, CampoObrigatorioProduto, FilialDados, LinhaFilialFaturamento, ObrigatoriosPorCadastro } from '../contracts';
import { validarFilial } from './filial';
import { violacao, type Violacao } from './violacao';

/** O cadastro escolhido como padrão existe (`undefined` = não achou) e está ativo. */
export function validarPadraoDoTenant(alvo: { inativo: boolean } | null | undefined, campo: string): Violacao[] {
  if (!alvo) return [violacao('REF', campo, 'Cadastro inexistente')];
  if (alvo.inativo) return [violacao('RN-CAD-08', campo, 'Cadastro inativo não pode ser o padrão: escolha um ativo')];
  return [];
}

/** O que a linha precisa saber da filial gravada (o resto da validação é da própria linha). */
export interface FilialDaLinha {
  uf: string;
  municipio_ibge: string;
  ie: string | null;
  crt: FilialDados['crt'];
}

/** D8 e RN-FIS-02 sobre a linha da tabela, com o campo prefixado pela posição (`filiais.<i>.<campo>`). */
export function validarLinhaFilialFaturamento(filial: FilialDaLinha, linha: LinhaFilialFaturamento, indice: number): Violacao[] {
  return validarFilial({
    uf: filial.uf, municipio_ibge: filial.municipio_ibge, ie: filial.ie, crt: filial.crt,
    emissora: linha.emissora, nfe_serie: linha.nfe_serie, nfe_numero_inicial: linha.nfe_numero_inicial, regime_pis_cofins: linha.regime_pis_cofins,
  }).map((v) => ({ ...v, campo: `filiais.${indice}.${v.campo}` }));
}

const vazio = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/**
 * RN-CAD-14: cada campo marcado como obrigatório para o cadastro precisa estar preenchido. Zero e `false` são valores.
 * `soCampos` (alteração): só cobra os campos que a alteração mexeu, para o cadastro antigo incompleto seguir editável;
 * ausente (criação), cobra todos.
 */
export function validarObrigatoriedade(
  cadastro: 'cliente' | 'produto',
  registro: Readonly<Record<string, unknown>>,
  obrigatorios: ObrigatoriosPorCadastro,
  soCampos?: readonly string[],
): Violacao[] {
  const marcados: readonly (CampoObrigatorioCliente | CampoObrigatorioProduto)[] = obrigatorios[cadastro] ?? [];
  return marcados
    .filter((c) => (soCampos === undefined || soCampos.includes(c)) && vazio(registro[c]))
    .map((c) => violacao('RN-CAD-14', c, 'Campo obrigatório (Parâmetros › Cadastros)'));
}

/**
 * Cliente novo (POST /clientes): a condição e o limite do tenant entram só onde o cadastro veio sem eles. Padrão `null` = como hoje.
 * `condicaoUsavel` = a condição padrão existe e está ativa; senão não é aplicada (o cliente novo não trava por causa dela).
 */
export function aplicarPadroesClienteNovo<C extends { condicao_pagamento_id?: string | null; limite_credito_centavos?: number }>(
  corpo: C,
  padroes: { condicao_cliente_novo: string | null; limite_credito_cliente_novo: number | null },
  condicaoUsavel: boolean,
): C {
  const novo = { ...corpo };
  if (padroes.condicao_cliente_novo !== null && condicaoUsavel && (novo.condicao_pagamento_id ?? null) === null) novo.condicao_pagamento_id = padroes.condicao_cliente_novo;
  if (padroes.limite_credito_cliente_novo !== null && (novo.limite_credito_centavos ?? 0) === 0) novo.limite_credito_centavos = padroes.limite_credito_cliente_novo;
  return novo;
}
