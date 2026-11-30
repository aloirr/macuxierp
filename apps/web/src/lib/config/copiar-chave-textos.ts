/**
 * Textos de "Copiar chave" das duas ligações do /config (T-0143, ADR 0024, RN-CORE-42). Só texto fixo: nunca a chave, a senha
 * nem o corpo de erro da API. Sem imports, para o `erros.ts` poder usar. Os avisos "Chave copiada." e "Não foi possível copiar..."
 * vêm do catálogo do `packages/ui` (`TEXTOS_COPIA`).
 */
export const ROTULO_CAMPO_CHAVE = 'Chave de integração';
/** "Chave de integração (começa com X)": `chave` é o texto da ficha ("Começa com X"), com o c minúsculo dentro dos parênteses. */
export const rotuloComInicio = (chave: string): string => `${ROTULO_CAMPO_CHAVE} (${chave.charAt(0).toLowerCase()}${chave.slice(1)})`;
export const TITULO_SENHA = 'Confirme sua senha';
export const AVISO_SENHA = 'Para ver ou copiar a chave, digite a sua senha. Ela não é guardada.';
export const ROTULO_SENHA = 'Sua senha';
export const ROTULO_CONFIRMAR = 'Confirmar';
export const ROTULO_CANCELAR = 'Cancelar';
export const ERRO_SENHA_VAZIA = 'Digite a sua senha.';
export const ERRO_SENHA_ERRADA = 'Senha incorreta. Confira e tente de novo.';
/** 422 RN-CORE-42: a chave é anterior à regra; só trocar resolve (igual ao `MENSAGEM_TROQUE_PARA_COPIAR` do SDK). */
export const ERRO_SEM_COPIA = 'Troque uma vez para poder copiar depois.';
export const ERRO_INDISPONIVEL = 'Copiar chave está indisponível no servidor agora. Avise o responsável pelo servidor.';
export const ERRO_FALHA = 'Não foi possível confirmar a senha agora. Tente de novo.';

/** 429: o tempo de espera vem do `Retry-After` (segundos); sem ele, o texto fica sem tempo. */
export function textoEspera(segundos: number | null): string {
  if (segundos === null || !Number.isFinite(segundos) || segundos <= 0) return 'Muitas tentativas. Aguarde um pouco e tente de novo.';
  if (segundos < 90) return `Muitas tentativas. Aguarde ${Math.ceil(segundos)} segundos e tente de novo.`;
  return `Muitas tentativas. Aguarde ${Math.ceil(segundos / 60)} minutos e tente de novo.`;
}
