/**
 * Regras dos parâmetros do módulo (ADR 0026; desenho T-0152, seção 3.2). Funções puras: a API (`api/parametros.ts`) revalida e grava,
 * e o worker lê o valor na hora do uso (sem cache entre pedidos).
 */
import { violacao, type Violacao } from '@macuxierp/platform-sdk/erros';
import {
  CODIGO_INTEGRACAO_NAO_CONFIGURADA,
  FREQUENCIA_BUSCA_PEDIDOS_MAX_S,
  FREQUENCIA_BUSCA_PEDIDOS_MIN_S,
  FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S,
  MENSAGEM_INTEGRACAO_NAO_CONFIGURADA,
  type ParametrosIntegracao,
} from '../contracts';
import { validarConfiguracao } from './configuracao';

/** RN-FIS-05: o retorno ao FDV leva `v_icms_st_cents` e `v_ipi_cents` só com o parâmetro ligado (`true` gravado); sem valor, desligado. */
export function enviaStIpiDoParametro(gravado: unknown): boolean {
  return gravado === true;
}

const frequenciaValida = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= FREQUENCIA_BUSCA_PEDIDOS_MIN_S && n <= FREQUENCIA_BUSCA_PEDIDOS_MAX_S;

/** Frequência de busca de pedidos do FDV (s): o valor gravado se estiver na faixa; sem valor ou fora dela, o padrão de 60 s. */
export function frequenciaBuscaPedidosS(gravado: unknown): number {
  return frequenciaValida(gravado) ? gravado : FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S;
}

/** Quanto esperar pela próxima busca depois de um erro do Hub: nunca menos que a frequência, nem que o atraso da retentativa (backoff, Retry-After). */
export function esperaProximaBuscaPedidosS(frequenciaS: number, atrasoRetentativaS: number): number {
  return Math.max(frequenciaS, atrasoRetentativaS);
}

/**
 * Seção Integração inteira, depois de aplicar o que mudou (RN-INF-02 para lote e cadastros, a mesma validação do `PUT /configuracao` do
 * portal; faixa da frequência de busca). Sem dado pessoal na mensagem.
 */
export function validarParametrosIntegracao(p: ParametrosIntegracao): Violacao[] {
  // o campo da seção é `cadastros_enviados`; a validação da configuração do portal o chama de `entidades_habilitadas`
  const v = validarConfiguracao({ entidades_habilitadas: p.cadastros_enviados, limite_registros_lote: p.limite_registros_lote }).map((x) =>
    x.campo === 'entidades_habilitadas' ? { ...x, campo: 'cadastros_enviados' } : x,
  );
  if (!frequenciaValida(p.frequencia_busca_s)) {
    v.push(violacao('T-0152', 'frequencia_busca_s', `Informe um número inteiro de ${FREQUENCIA_BUSCA_PEDIDOS_MIN_S} a ${FREQUENCIA_BUSCA_PEDIDOS_MAX_S} segundos.`));
  }
  return v;
}

export type DecisaoGravarIntegracao = { ok: true } | { ok: false; codigo: typeof CODIGO_INTEGRACAO_NAO_CONFIGURADA; mensagem: string };

/** Sem credencial do Hub (a ligação é do superadmin), o painel é só leitura: o PUT é recusado (422 `INTEGRACAO_NAO_CONFIGURADA`). */
export function decidirGravarIntegracao(e: { credencial: boolean }): DecisaoGravarIntegracao {
  return e.credencial ? { ok: true } : { ok: false, codigo: CODIGO_INTEGRACAO_NAO_CONFIGURADA, mensagem: MENSAGEM_INTEGRACAO_NAO_CONFIGURADA };
}
