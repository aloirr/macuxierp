/**
 * Envio parado da linha de um cadastro na tela da Integração com o Macuxi FDV (T-0145a, RN-INF-14), parte pura. A situação, o selo e a
 * data saem das funções do integracao-fdv (`integracao-tela.ts`): nenhuma cópia aqui. Nenhum dado de cadastro (ADR 0013).
 */
import { type ResumoCadastroFdv } from '@macuxierp/platform-sdk';
import type { LinhaCadastroFdv } from './integracao-fdv';

/** Motivo do "Envio parado" (EP1): o do resumo; sem a leitura do resumo, a falha da ficha vale como lote que falhou. */
export function motivoEnvioParado(l: Pick<LinhaCadastroFdv, 'falha'>, r: ResumoCadastroFdv | undefined): string | null {
  if (r) return r.envio_parado_motivo ?? null;
  return l.falha !== null ? 'lote_falhou' : null;
}
