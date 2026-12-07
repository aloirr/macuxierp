/** Constantes da sessão do portal /config (sem Next). */
export const COOKIE_CONFIG_WEB = 'mx_config';
/** Fase ERP-1C: cookie na raiz '/' para casca única e menu modular; continua lido e enviado EXCLUSIVAMENTE por `lib/config/api.ts` (ADR 0012). */
export const PATH_CONFIG = '/';
/** Caminho legado do cookie `mx_config`, apagado no logout/encerramento para zero cookie órfão em navegadores antigos. */
export const PATH_CONFIG_LEGADO = '/plataforma';
export const ROTA_ENCERRAR = '/plataforma/sessao/encerrar';
export const ROTA_SENHA = '/plataforma/senha';
/** T-0090 (ADR 0012 §7-A): tela fora da casca para cadastrar TOTP ou informar código de 6 dígitos / recuperação. */
export const ROTA_SEGUNDO_FATOR = '/plataforma/segundo-fator';
/** Identidade sem vínculo de plataforma (403 SEM_ACESSO_CONFIG da entrada pelo BKO): página fora da casca, sem sessão do /config. */
export const ROTA_ACESSO_INDISPONIVEL = '/plataforma/acesso-indisponivel';

