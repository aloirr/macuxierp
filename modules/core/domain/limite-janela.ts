/**
 * Limites em janela deslizante do BKO (RN-CORE-56 e RN-CORE-57, T-0165). Função pura: recebe as marcas (ms) que o processo
 * guarda, o instante e a regra; devolve se vale e as marcas novas. A API guarda as marcas em memória (uma API por VM,
 * ADR 0003) e converte a recusa em 429 `MUITAS_TENTATIVAS` com `Retry-After`.
 */
import { LIMITE_CONFIRMAR_SENHA, LIMITES_ENVIO_SENHA_TEMPORARIA } from '@macuxierp/platform-sdk';

export interface RegraJanela {
  maximo: number;
  janela_s: number;
}

export type ResultadoJanela = { permitido: true; marcas: number[] } | { permitido: false; retry_after_s: number; marcas: number[] };

/** Os mesmos números do `/config` (SDK): a fonte é uma só. */
export const LIMITES_BKO = Object.freeze({
  confirmar_senha: Object.freeze({ maximo: LIMITE_CONFIRMAR_SENHA.maximo, janela_s: LIMITE_CONFIRMAR_SENHA.janela_s }),
  envio_por_remetente: Object.freeze({ maximo: LIMITES_ENVIO_SENHA_TEMPORARIA.por_remetente.maximo, janela_s: LIMITES_ENVIO_SENHA_TEMPORARIA.por_remetente.janela_s }),
  envio_por_alvo: Object.freeze({ maximo: LIMITES_ENVIO_SENHA_TEMPORARIA.por_alvo.maximo, janela_s: LIMITES_ENVIO_SENHA_TEMPORARIA.por_alvo.janela_s }),
});

/** Conta a tentativa se couber; as marcas fora da janela saem. Recusada, não conta (as marcas ficam como estavam). */
export function registrarNaJanela(marcas: readonly number[], agoraMs: number, regra: RegraJanela): ResultadoJanela {
  const janelaMs = regra.janela_s * 1000;
  const vivas = marcas.filter((m) => agoraMs - m < janelaMs);
  if (vivas.length >= regra.maximo) {
    const primeira = vivas[vivas.length - regra.maximo] as number;
    return { permitido: false, retry_after_s: Math.max(1, Math.ceil((primeira + janelaMs - agoraMs) / 1000)), marcas: vivas };
  }
  return { permitido: true, marcas: [...vivas, agoraMs] };
}
