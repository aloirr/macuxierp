/**
 * Fase 1 do /config (T-0166): o que o SDK ainda não fixa. O nome (`NomeIntegracao`, `IntegracaoFdvRenomeada`, `IntegracaoFdvRevogada`,
 * `CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.nome`) e o `envio_parado_motivo` do `/cadastros` já vêm do SDK. Fica aqui só o caminho do
 * Revogar: o módulo usa `POST .../credencial/revogar` (decisão do gerente); o SDK sugere `DELETE .../credencial?credencial_id=`
 * e o engenheiro-software alinha o caminho no SDK.
 */
import { z } from 'zod';
import { MOTIVOS_ENVIO_PARADO } from './pausa';

export const CAMINHOS_FDV_FASE1 = Object.freeze({
  /** `POST`: revoga a credencial ativa do FDV (vale sem licença do módulo); corpo `RevogarIntegracaoFdvEntrada`, resposta `IntegracaoFdvRevogada`. */
  revogar: '/empresas/:id/integracao-fdv/credencial/revogar',
});

/** O que a leitura do portal ganha por cadastro, além do `IntegracaoFdvPlataforma` do SDK (EP1, RN-INF-14). */
export const CadastroFdvEnvioParado = z.object({ envio_parado_motivo: z.enum(MOTIVOS_ENVIO_PARADO).nullable() });
export type CadastroFdvEnvioParado = z.infer<typeof CadastroFdvEnvioParado>;
