/**
 * Painéis de Parâmetros do integracao-fdv (ADR 0026; desenho T-0152, seção 3.2): as seções Integração e Fiscal (parte do módulo). A página
 * `/parametros/[secao]` do shell junta as listas dos módulos e confere com `validarDescritores`. Cada painel só entra aqui porque o consumidor
 * já lê o valor (sem botão morto):
 * - Envio ao FDV: registros por lote, lido pelo envio do lote (`limiteRegistrosDoLote`);
 * - Pedidos do FDV: frequência de busca, lida pela agenda de busca de pedidos (selo "a confirmar", P5);
 * - Retorno ao FDV (Fiscal): ST e IPI, lido pelo consumidor do retorno do pedido.
 * Os cadastros enviados (`cadastros_enviados`, mesma rota da Integração) viram a coluna **Enviar** da aba Conector (N6 a): não há painel aqui.
 */
import type { DescritorPainel } from '@macuxierp/platform-sdk/parametros-tela';
import {
  FREQUENCIA_BUSCA_PEDIDOS_MAX_S,
  FREQUENCIA_BUSCA_PEDIDOS_MIN_S,
  FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S,
  SECAO_PARAMETROS_FISCAL,
  SECAO_PARAMETROS_INTEGRACAO,
} from '../contracts/parametros';

const ACAO = 'integracao-fdv.parametro.gerir' as const;
const ROTA_INTEGRACAO = `/v1/integracao-fdv/parametros/${SECAO_PARAMETROS_INTEGRACAO}`;
const ROTA_FISCAL = `/v1/integracao-fdv/parametros/${SECAO_PARAMETROS_FISCAL}`;

/** Registros por lote: o teto do Hub (doc 06) vem do contrato, o mesmo que a API valida. */
const TETO_REGISTROS_LOTE = 5000;

export const PAINEIS_PARAMETROS_INTEGRACAO_FDV: readonly DescritorPainel[] = Object.freeze([
  {
    id: 'integracao-envio-ao-fdv',
    secao: 'integracao',
    modulo: 'integracao-fdv',
    titulo: 'Envio ao FDV',
    colunas: 4,
    ordem: 10,
    acao: ACAO,
    rota: ROTA_INTEGRACAO,
    campos: [
      {
        chave: 'limite_registros_lote',
        tipo: 'numero',
        rotulo: 'Registros por lote',
        ajuda: 'máx. 5.000',
        colunas: 6,
        min: 1,
        max: TETO_REGISTROS_LOTE,
        passo: 1,
        valorPadrao: '5.000',
      },
    ],
  },
  {
    id: 'integracao-pedidos-do-fdv',
    secao: 'integracao',
    modulo: 'integracao-fdv',
    titulo: 'Pedidos do FDV',
    aConfirmar: true,
    colunas: 4,
    ordem: 20,
    acao: ACAO,
    rota: ROTA_INTEGRACAO,
    campos: [
      {
        chave: 'frequencia_busca_s',
        tipo: 'numero',
        rotulo: 'Frequência de busca',
        ajuda: 'em segundos',
        colunas: 6,
        min: FREQUENCIA_BUSCA_PEDIDOS_MIN_S,
        max: FREQUENCIA_BUSCA_PEDIDOS_MAX_S,
        passo: 1,
        valorPadrao: `${FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S} segundos`,
      },
    ],
  },
  {
    id: 'fiscal-retorno-ao-fdv',
    secao: 'fiscal',
    modulo: 'integracao-fdv',
    titulo: 'Retorno ao FDV',
    colunas: 6,
    ordem: 10,
    acao: ACAO,
    rota: ROTA_FISCAL,
    campos: [
      {
        chave: 'envia_st_ipi',
        tipo: 'booleano',
        rotulo: 'Enviar ST e IPI no retorno ao FDV',
        ajuda: 'O retorno do pedido faturado leva o valor do ICMS-ST e do IPI.',
        colunas: 12,
        valorPadrao: 'Não',
      },
    ],
  },
]);
