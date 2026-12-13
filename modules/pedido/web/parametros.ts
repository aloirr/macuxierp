/**
 * Painéis de Parâmetros do pedido (ADR 0026; desenho T-0152, seção 3.2). A página `/parametros/[secao]` do shell junta as
 * listas dos módulos e confere com `validarDescritores`. A validação dos valores é do contrato (`ParametrosVendasEPedido`)
 * e a API revalida (RN-CORE-02, RN-PED-08).
 */
import type { DescritorPainel } from '@macuxierp/platform-sdk/parametros-tela';
import { NUMERO_INICIAL_MAXIMO, PREFIXO_MAXIMO } from '../contracts';

export const PAINEIS_PARAMETROS_PEDIDO: readonly DescritorPainel[] = [
  {
    id: 'vendas-e-pedido-numeracao',
    secao: 'vendas-e-pedido',
    modulo: 'pedido',
    titulo: 'Pedido',
    // Parâmetro proposto (P5 do desenho): entra com o padrão de hoje e o selo "a confirmar".
    aConfirmar: true,
    colunas: 12,
    ordem: 20,
    acao: 'pedido.parametro.gerir',
    rota: '/v1/pedido/parametros/vendas-e-pedido',
    campos: [
      {
        chave: 'prefixo',
        tipo: 'texto',
        rotulo: 'Prefixo do número',
        ajuda: 'Só enfeita o número na tela e no CSV (ex.: PED-1002); o número gravado não muda. Letras, dígitos e hífen.',
        colunas: 2,
        max: PREFIXO_MAXIMO,
        valorPadrao: 'sem prefixo',
      },
      {
        chave: 'numero_inicial',
        tipo: 'numero',
        rotulo: 'Número inicial',
        ajuda: 'O próximo pedido do ERP sai a partir deste número. Não pode ficar abaixo do último usado: a numeração não volta. O pedido do FDV mantém a numeração do FDV.',
        colunas: 2,
        min: 1,
        max: NUMERO_INICIAL_MAXIMO,
        passo: 1,
        valorPadrao: 'o contador atual',
      },
      {
        // Modalidade do frete padrão (RN-PED-10); código interno fica só no comentário.
        chave: 'frete_modalidade_padrao',
        tipo: 'selecao',
        rotulo: 'Frete padrão',
        ajuda: 'Modalidade do frete quando o pedido não informa. Só a modalidade; o frete não entra no total.',
        colunas: 8,
        opcoes: [
          { valor: 'CIF', rotulo: 'CIF (por conta do emitente)' },
          { valor: 'FOB', rotulo: 'FOB (por conta do destinatário)' },
        ],
        valorPadrao: 'CIF',
      },
    ],
  },
];
