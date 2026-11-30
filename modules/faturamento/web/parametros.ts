/**
 * Painéis do faturamento no menu Parâmetros (ADR 0026; desenho T-0152, seção 3.2 e simulação 11/13). Só descreve: a página `/parametros/[secao]` do shell junta
 * os descritores dos módulos, confere com `validarDescritores` e monta; a validação dos valores é do contrato Zod e a API revalida (RN-CORE-02).
 * Cada painel tem o consumidor lendo o valor (ADR 0026, item 8): a bandeira na emissão (RN-FAT-04) e a natureza e o CST na montagem da NF-e (`api/emissao.ts`).
 */
import type { DescritorPainel } from '@macuxierp/platform-sdk/parametros-tela';
import { CST_PIS_COFINS_SIMPLES_PADRAO, NATUREZA_OPERACAO_PADRAO } from '../contracts';
import { CSTS_PIS_COFINS_SIMPLES, NATUREZA_MAX } from '../domain/parametros';

const ROTULO_CST: Readonly<Record<string, string>> = {
  '04': '04 · Operação tributável, alíquota zero (monofásica)',
  '05': '05 · Operação tributável, substituição tributária',
  '06': '06 · Operação tributável, alíquota zero',
  '07': '07 · Operação isenta da contribuição',
  '08': '08 · Operação sem incidência da contribuição',
  '09': '09 · Operação com suspensão da contribuição',
  '49': '49 · Outras operações de saída',
  '99': '99 · Outras operações',
};

export const PAINEIS_PARAMETROS_FATURAMENTO: readonly DescritorPainel[] = Object.freeze([
  {
    // A coluna "NF-e simulada" da tabela de filiais da seção (a bandeira que tinha tela própria, T-0088); as demais colunas são do cadastros e do core.
    id: 'faturamento-e-nfe-bandeira',
    secao: 'faturamento-e-nfe',
    modulo: 'faturamento',
    titulo: 'NF-e simulada por filial',
    colunas: 9,
    ordem: 20,
    acao: 'faturamento.parametro.gerir',
    rota: '/v1/faturamento/parametros/faturamento-e-nfe',
    campos: [
      {
        chave: 'filiais',
        tipo: 'tabela-por-filial',
        rotulo: 'Faturamento real com NF-e simulada',
        ajuda: 'Liga o faturamento real com a NF-e de homologação (sem valor fiscal). O ambiente fiscal da filial não muda.',
        colunas: 12,
        valorPadrao: 'Desligada',
        colunasFilial: [{ chave: 'nfe_simulada', tipo: 'booleano', rotulo: 'NF-e simulada', colunas: 2, valorPadrao: 'Não' }],
      },
    ],
  },
  {
    id: 'faturamento-e-nfe-padroes',
    secao: 'faturamento-e-nfe',
    modulo: 'faturamento',
    titulo: 'Padrões',
    aConfirmar: true,
    colunas: 3,
    ordem: 30,
    acao: 'faturamento.parametro.gerir',
    rota: '/v1/faturamento/parametros/faturamento-e-nfe',
    campos: [
      {
        chave: 'natureza_operacao',
        tipo: 'texto',
        rotulo: 'Natureza da operação padrão',
        ajuda: `De 1 a ${NATUREZA_MAX} caracteres. Vale para as próximas NF-e.`,
        colunas: 12,
        max: NATUREZA_MAX,
        valorPadrao: NATUREZA_OPERACAO_PADRAO,
      },
    ],
  },
  {
    id: 'fiscal-padroes',
    secao: 'fiscal',
    modulo: 'faturamento',
    titulo: 'PIS/COFINS do Simples',
    aConfirmar: true,
    colunas: 6,
    ordem: 20,
    acao: 'faturamento.parametro.gerir',
    rota: '/v1/faturamento/parametros/fiscal',
    campos: [
      {
        chave: 'cst_pis_cofins_simples',
        tipo: 'selecao',
        rotulo: 'CST padrão do Simples no PIS/COFINS',
        ajuda: 'Vale para o item que o cálculo fiscal deixa sem PIS/COFINS. O ICMS do Simples segue o CSOSN.',
        colunas: 12,
        valorPadrao: CST_PIS_COFINS_SIMPLES_PADRAO,
        opcoes: CSTS_PIS_COFINS_SIMPLES.map((valor) => ({ valor, rotulo: ROTULO_CST[valor] ?? valor })),
      },
    ],
  },
]);
