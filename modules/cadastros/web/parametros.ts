/**
 * Painéis de Parâmetros do cadastros (T-0152, ADR 0026; desenho seção 3.2). A página `/parametros/<seção>` do shell junta os
 * descritores dos módulos, confere com `validarDescritores` e monta cada painel; a rota e a ação são as de cada painel
 * (`GET|PUT /v1/cadastros/parametros/<seção>`, `cadastros.parametro.gerir`). As chaves dos campos são as do contrato
 * (`contracts/parametros.ts`). Cada painel só entra na tela porque o consumidor já lê o valor (sem botão morto).
 */
import type { DescritorPainel } from '@macuxierp/platform-sdk/parametros-tela';
import type { CAMPOS_OBRIGATORIOS_CLIENTE, CAMPOS_OBRIGATORIOS_PRODUTO } from '../contracts';
import { opcoes } from './edicao';
import { ROTULO_REGIME_PIS_COFINS } from './filiais';

const ACAO = 'cadastros.parametro.gerir' as const;
const rota = (secao: string) => `/v1/cadastros/parametros/${secao}`;

const ROTULO_OBRIGATORIO_CLIENTE: Readonly<Record<(typeof CAMPOS_OBRIGATORIOS_CLIENTE)[number], string>> = {
  nome_fantasia: 'Nome fantasia', email_nfe: 'E-mail da NF-e', condicao_pagamento_id: 'Condição de pagamento', tabela_preco_id: 'Tabela de preço',
  vendedor_id: 'Vendedor', prazo_medio_dias: 'Prazo médio',
};
const ROTULO_OBRIGATORIO_PRODUTO: Readonly<Record<(typeof CAMPOS_OBRIGATORIOS_PRODUTO)[number], string>> = {
  marca: 'Marca', ean: 'Código de barras (EAN)', custo_centavos: 'Custo', catalogo_no_id: 'Categoria do catálogo', marca_codigo: 'Código da marca', aplicacao: 'Aplicação',
};

export const PARAMETROS_CADASTROS: readonly DescritorPainel[] = [
  {
    id: 'vendas-e-pedido-padroes', secao: 'vendas-e-pedido', modulo: 'cadastros', titulo: 'Padrões', colunas: 6, ordem: 10, acao: ACAO, rota: rota('vendas-e-pedido'),
    campos: [
      { chave: 'tabela_preco_padrao_id', tipo: 'selecao', rotulo: 'Tabela de preço padrão', ajuda: 'Vale para o cliente sem tabela.', colunas: 6, opcoesDe: '/v1/cadastros/tabelas-preco' },
      { chave: 'filial_padrao_id', tipo: 'selecao', rotulo: 'Filial padrão', colunas: 6, opcoesDe: '/v1/cadastros/filiais' },
    ],
  },
  {
    id: 'vendas-e-pedido-cliente-novo', secao: 'vendas-e-pedido', modulo: 'cadastros', titulo: 'Cliente novo', aConfirmar: true, colunas: 6, ordem: 30, acao: ACAO, rota: rota('vendas-e-pedido'),
    campos: [
      { chave: 'condicao_cliente_novo', tipo: 'selecao', rotulo: 'Condição de pagamento', ajuda: 'Só entra no cliente cadastrado sem condição.', colunas: 6, opcoesDe: '/v1/cadastros/condicoes-pagamento', valorPadrao: 'sem condição' },
      { chave: 'limite_credito_cliente_novo', tipo: 'numero', rotulo: 'Limite de crédito (centavos)', ajuda: 'Só entra no cliente cadastrado sem limite.', colunas: 6, min: 0, passo: 1, valorPadrao: 'zero' },
    ],
  },
  {
    id: 'faturamento-e-nfe-filiais', secao: 'faturamento-e-nfe', modulo: 'cadastros', titulo: 'Filiais', colunas: 12, ordem: 10, acao: ACAO, rota: rota('faturamento-e-nfe'),
    campos: [
      {
        chave: 'filiais', tipo: 'tabela-por-filial', rotulo: 'Emissão da NF-e por filial', colunas: 12,
        colunasFilial: [
          { chave: 'emissora', tipo: 'booleano', rotulo: 'Emite NF-e', colunas: 2 },
          { chave: 'nfe_serie', tipo: 'numero', rotulo: 'Série', colunas: 2, min: 0, max: 999, passo: 1 },
          { chave: 'nfe_numero_inicial', tipo: 'numero', rotulo: 'Número inicial', colunas: 2, min: 1, max: 999_999_999, passo: 1 },
          { chave: 'regime_pis_cofins', tipo: 'selecao', rotulo: 'Regime PIS/COFINS', ajuda: 'Só no regime normal (CRT 3).', colunas: 3, opcoes: opcoes(ROTULO_REGIME_PIS_COFINS) },
          { chave: 'estabelecimento_industrial', tipo: 'booleano', rotulo: 'Estabelecimento industrial (IPI)', colunas: 3 },
        ],
      },
    ],
  },
  {
    id: 'cadastros-obrigatorios-cliente', secao: 'cadastros', modulo: 'cadastros', titulo: 'Campos obrigatórios do cliente', colunas: 6, ordem: 10, acao: ACAO, rota: rota('cadastros'),
    campos: [
      { chave: 'obrigatorios_cliente', tipo: 'multiselecao-caixas', rotulo: 'Obrigatórios além dos exigidos por lei', ajuda: 'CNPJ/CPF, IE, razão social, endereço e código são sempre obrigatórios.', colunas: 12, opcoes: opcoes(ROTULO_OBRIGATORIO_CLIENTE), valorPadrao: 'nenhum' },
    ],
  },
  {
    id: 'cadastros-obrigatorios-produto', secao: 'cadastros', modulo: 'cadastros', titulo: 'Campos obrigatórios do produto', colunas: 6, ordem: 20, acao: ACAO, rota: rota('cadastros'),
    campos: [
      { chave: 'obrigatorios_produto', tipo: 'multiselecao-caixas', rotulo: 'Obrigatórios além dos exigidos por lei', ajuda: 'Código, descrição, NCM, unidade e grupo de tributação são sempre obrigatórios.', colunas: 12, opcoes: opcoes(ROTULO_OBRIGATORIO_PRODUTO), valorPadrao: 'nenhum' },
    ],
  },
];
