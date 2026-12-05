/**
 * Painéis de Parâmetros do core (T-0152, ADR 0026; RN-CORE-52): seção Geral (`/v1/core/parametros/geral`).
 * O fuso é do tenant e vale para datas, horários e documentos fiscais de toda a empresa.
 */
import { FUSO_PADRAO } from '@macuxierp/platform-sdk';
import type { DescritorPainel, OpcaoCampo } from '@macuxierp/platform-sdk/parametros-tela';

/** Fusos IANA do Brasil para o seletor de Parâmetros › Geral e cadastro de empresa. */
export const FUSOS_BRASIL: readonly OpcaoCampo[] = Object.freeze([
  { valor: 'America/Manaus', rotulo: 'Manaus (UTC−4)' },
  { valor: 'America/Sao_Paulo', rotulo: 'Brasília / São Paulo (UTC−3)' },
  { valor: 'America/Boa_Vista', rotulo: 'Boa Vista (UTC−4)' },
  { valor: 'America/Porto_Velho', rotulo: 'Porto Velho (UTC−4)' },
  { valor: 'America/Cuiaba', rotulo: 'Cuiabá (UTC−4)' },
  { valor: 'America/Campo_Grande', rotulo: 'Campo Grande (UTC−4)' },
  { valor: 'America/Rio_Branco', rotulo: 'Rio Branco (UTC−5)' },
  { valor: 'America/Belem', rotulo: 'Belém (UTC−3)' },
  { valor: 'America/Fortaleza', rotulo: 'Fortaleza (UTC−3)' },
  { valor: 'America/Recife', rotulo: 'Recife (UTC−3)' },
  { valor: 'America/Bahia', rotulo: 'Salvador (UTC−3)' },
  { valor: 'America/Noronha', rotulo: 'Fernando de Noronha (UTC−2)' },
]);

export const PAINEIS_PARAMETROS_CORE: readonly DescritorPainel[] = Object.freeze([
  {
    id: 'geral-fuso',
    secao: 'geral',
    modulo: 'core',
    titulo: 'Fuso horário',
    colunas: 6,
    ordem: 10,
    acao: 'core.parametro.gerir',
    rota: '/v1/core/parametros/geral',
    campos: [
      {
        chave: 'fuso',
        tipo: 'fuso',
        rotulo: 'Fuso horário da empresa',
        ajuda: 'Vale para datas, horários, relatórios e emissão de notas.',
        colunas: 6,
        opcoes: FUSOS_BRASIL,
        valorPadrao: FUSO_PADRAO,
      },
    ],
  },
]);
