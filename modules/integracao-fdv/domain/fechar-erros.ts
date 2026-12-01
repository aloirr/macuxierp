/**
 * Fechamento dos erros por linha que o ERP reavaliou (TST-0017; RN-INF-14: "Com erro" só com erro aberto de verdade). Pura:
 * decide se a carga do cadastro terminou sem erro; a SQL (`api/envio-lote.ts`, `fecharErrosReavaliados`) só roda se for sim.
 * O que fecha: registro aceito pelo Hub, fora do espelho ativo ou válido agora. O inválido firme sem alteração fica aberto.
 */

export interface EntradaCargaSemErro {
  status: 'concluido' | 'concluido_com_erros' | 'falhou';
  modo: 'completo' | 'delta';
  /** Última parte da sessão da carga completa (`lote_envio.sessao_ultimo`); nulo fora da carga completa. */
  sessaoUltimo: boolean | null;
  /** `contagens.com_erro` do Hub (ou as linhas listadas, se o Hub não contou). */
  comErroNoHub: number;
  /** O Hub contou mais erros do que listou. */
  listaCortada: boolean;
  /** Linhas inválidas do ERP declaradas no lote (`contagens.invalidas`). */
  invalidas: number;
  /** Linhas retidas na montagem por referência ausente (`contagens.retidas`). */
  retidas: number;
}

/** Carga completa (última parte) ou delta que o Hub concluiu sem erro e sem inválidas nem retidas do ERP. */
export function cargaConcluidaSemErro(e: EntradaCargaSemErro): boolean {
  if (e.status !== 'concluido') return false;
  if (e.comErroNoHub > 0 || e.listaCortada) return false;
  if (e.invalidas > 0 || e.retidas > 0) return false;
  return e.modo === 'delta' || e.sessaoUltimo === true;
}
