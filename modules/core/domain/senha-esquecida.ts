/**
 * "Esqueci a senha" (RN-CORE-13) e recuperação inteligente unificada (3 passos + data de nascimento + e-mail de
 * recuperação + trava brute-force 5 falhas / 15 min).
 * A senha mínima (8 caracteres) e a temporária gerada vêm de RN-CORE-10 (`regrasDescumpridas` do SDK e
 * `gerarSenhaProvisoria` em `usuarios.ts`); nada é duplicado aqui.
 */

import {
  BLOQUEIO_RECUPERACAO_MINUTOS,
  MAX_FALHAS_RECUPERACAO,
  avaliarRecuperacaoUnificada,
  converterDataBrParaIso,
  converterIsoParaDataBr,
  mascararEmailRecuperacao,
  normalizarDataNascimento,
  validarDataNascimentoCalendario,
  type ContaRecuperacaoUnificada,
  type EntradaRecuperacaoUnificada,
  type ResultadoRecuperacaoUnificada,
} from '@macuxierp/platform-sdk';

export {
  BLOQUEIO_RECUPERACAO_MINUTOS,
  MAX_FALHAS_RECUPERACAO,
  avaliarRecuperacaoUnificada,
  converterDataBrParaIso,
  converterIsoParaDataBr,
  converterIsoParaDataBr as converterDataIsoParaBr,
  mascararEmailRecuperacao,
  normalizarDataNascimento,
  normalizarDataNascimento as normalizarDataNascimentoIso,
  validarDataNascimentoCalendario,
  type ContaRecuperacaoUnificada,
  type EntradaRecuperacaoUnificada,
  type ResultadoRecuperacaoUnificada,
};

export interface UsuarioSenhaEsquecida {
  ativo: boolean;
  excluido: boolean;
}

export type MotivoSemEnvio = 'usuario_inexistente' | 'usuario_inativo' | 'empresa_inativa';

export type AvaliacaoPedidoSenha = { enviar: true } | { enviar: false; motivo: MotivoSemEnvio };

/** RN-CORE-13: só envia para usuário existente, ativo e não excluído, em empresa ativa. O chamador responde igual nos dois casos. */
export function avaliarPedidoSenhaEsquecida(usuario: UsuarioSenhaEsquecida | null, empresa: { situacao: string }): AvaliacaoPedidoSenha {
  if (!usuario) return { enviar: false, motivo: 'usuario_inexistente' };
  if (!usuario.ativo || usuario.excluido) return { enviar: false, motivo: 'usuario_inativo' };
  if (empresa.situacao !== 'ativo') return { enviar: false, motivo: 'empresa_inativa' };
  return { enviar: true };
}

/** RN-CORE-13: instante em que a temporária deixa de valer. */
export function expiraEm(agora: Date, horas: number): Date {
  if (!Number.isFinite(horas) || horas <= 0) throw new RangeError('expiraEm: horas deve ser positivo');
  return new Date(agora.getTime() + horas * 3_600_000);
}

/** RN-CORE-13: vale antes do instante de expiração; sem temporária emitida, não vale. */
export function temporariaValida(expiraEmInstante: Date | null, agora: Date): boolean {
  return expiraEmInstante !== null && agora.getTime() < expiraEmInstante.getTime();
}
