/**
 * Detecção de sessão em modo suporte (Fase ERP-1A/1B, PR #1594): token efêmero emitido pela plataforma
 * (`/v1/plataforma/auth/token-empresa`) com `suporte: true` para o superadmin operar o BKO da empresa ativa.
 *
 * Nestas sessões, `sessao.usuario_id` é o `superadmin_id` e NÃO existe linha correspondente em `plataforma.usuario`
 * do tenant cliente — qualquer operação com FK para `plataforma.usuario` ou leitura de `senha_hash` do operador
 * precisa tratar este modo explicitamente.
 */
import type { Sessao } from '@macuxierp/platform-sdk';

export type SessaoComSuporte = Sessao & { readonly suporte?: true };

export const CODIGO_ACAO_INDISPONIVEL_EM_SUPORTE = 'ACAO_INDISPONIVEL_EM_SUPORTE';
export const MENSAGEM_TROCA_EMAIL_EM_SUPORTE =
  'A troca de e-mail de usuário exige a senha pessoal de um usuário da empresa. Em modo suporte, faça esta alteração pelo portal de plataforma (/config).';

export function ehSessaoSuporte(sessao: Sessao): boolean {
  return (sessao as SessaoComSuporte).suporte === true;
}
