/**
 * Contratos da fase 1 do /config (T-0166) que ainda não estão no SDK: renomear e revogar a credencial do FDV, e os campos novos de
 * `GET /v1/plataforma/empresas/:id/integracao-fdv` (`credencial_nome` e, por cadastro, `envio_parado_motivo`; EP1, RN-INF-14).
 * Locais por pedido do T-0166 (o SDK é do engenheiro-software): se o SDK trouxer os mesmos nomes, estes saem.
 */
import { z } from 'zod';
import { MOTIVOS_ENVIO_PARADO } from './pausa';

export const CAMINHOS_FDV_FASE1 = Object.freeze({
  /** `PUT`: renomeia a credencial ativa do FDV. */
  renomear: '/empresas/:id/integracao-fdv/credencial/nome',
  /** `POST`: revoga a credencial ativa do FDV (vale sem licença do módulo). */
  revogar: '/empresas/:id/integracao-fdv/credencial/revogar',
});

/** `credencial_id` é a credencial que a tela leu: se outra já a substituiu, 409 (`MXI02`). */
export const RenomearCredencialFdvEntrada = z.object({ credencial_id: z.string().uuid(), nome: z.string().max(200) }).strict();
export type RenomearCredencialFdvEntrada = z.infer<typeof RenomearCredencialFdvEntrada>;
export const RespostaRenomearCredencialFdv = z.object({ id: z.string().uuid(), nome: z.string().min(1).max(80) });
export type RespostaRenomearCredencialFdv = z.infer<typeof RespostaRenomearCredencialFdv>;

export const RevogarCredencialFdvEntrada = z.object({ credencial_id: z.string().uuid() }).strict();
export type RevogarCredencialFdvEntrada = z.infer<typeof RevogarCredencialFdvEntrada>;
export const RespostaRevogarCredencialFdv = z.object({ id: z.string().uuid(), revogada_em: z.string().datetime() });
export type RespostaRevogarCredencialFdv = z.infer<typeof RespostaRevogarCredencialFdv>;

/** O que a leitura do portal ganha, além do `IntegracaoFdvPlataforma` do SDK. */
export const CadastroFdvEnvioParado = z.object({ envio_parado_motivo: z.enum(MOTIVOS_ENVIO_PARADO).nullable() });
export type CadastroFdvEnvioParado = z.infer<typeof CadastroFdvEnvioParado>;
