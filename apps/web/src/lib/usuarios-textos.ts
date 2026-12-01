/**
 * Textos e tom dos usuários, iguais no BKO (`lib/telas/core.ts`) e na Config (`usuarios.tsx`), RN-CORE-17: Inativar é reversível
 * (Reativar) e Excluir é definitivo (some da lista e libera o e-mail).
 */
export const AVISO_USUARIO = {
  inativar: 'A pessoa deixa de entrar. Dá para reativar depois.',
  reativar: 'A pessoa volta a entrar com a senha atual.',
  excluir: 'O usuário some da lista e o e-mail fica livre para outro cadastro. Não dá para desfazer; para só impedir a entrada, use Inativar.',
} as const;

/** Aviso de sucesso do envio da senha temporária (RN-CORE-58): a senha vai só por e-mail, nunca à tela. */
export const AVISO_SENHA_ENVIADA = 'Senha temporária enviada.';
export const AVISO_USUARIO_CRIADO_COM_EMAIL = 'Usuário criado. Senha temporária enviada.';
/** Confirmação do envio (RN-CORE-57): a temporária vale 24 h, serve uma vez e a pessoa troca no primeiro acesso. */
export const AVISO_ENVIO_SENHA = 'Vale 24 horas, serve uma vez e a pessoa troca no primeiro acesso.';

/** "c***@exemplo.com.br": a confirmação do envio nunca mostra o e-mail inteiro. */
export function mascararEmail(email: string): string {
  const arroba = email.indexOf('@');
  return arroba <= 0 ? '***' : `${email[0]}***${email.slice(arroba)}`;
}

/** 403 `HIERARQUIA` (RN-CORE-54): o texto muda com `detalhes.motivo`; motivo novo ou ausente cai no texto geral. Sem dado do alvo. */
const TEXTO_HIERARQUIA: Readonly<Record<string, string>> = {
  nivel_acima: 'Este usuário tem um perfil acima do seu. Peça a quem tem perfil maior.',
  perfil_acima: 'Você não pode dar a ninguém um perfil acima do seu.',
  ultimo_administrador: 'Este é o último administrador ativo da empresa. Promova outro antes.',
  propria_conta: 'Você não pode fazer isso na própria conta. Peça a outro administrador.',
};
export const textoHierarquia = (motivo: unknown): string => (typeof motivo === 'string' ? TEXTO_HIERARQUIA[motivo] : undefined) ?? 'Você não pode agir sobre este usuário.';

/** 429 do envio ou da confirmação de senha: o tempo vem de `detalhes.retry_after_s` (segundos). */
export function textoEsperaEnvio(segundos: number): string {
  if (!Number.isFinite(segundos) || segundos <= 0) return 'Muitas tentativas. Aguarde um pouco e tente de novo.';
  const quando = segundos < 120 ? `${Math.ceil(segundos)} segundos` : `${Math.ceil(segundos / 60)} minutos`;
  return `Muitas tentativas. Tente de novo em ${quando}.`;
}

/** 400 em `campos.senha_confirmacao`: a senha de quem edita não confere (a API não diz se faltou ou errou). */
export const SENHA_CONFIRMACAO_ERRADA = 'Senha incorreta. Confira e tente de novo.';

/** O contrato chama o amarelo de 'alerta'; o selo e o Chip, de 'aviso'. */
export const tomAmarelo = <T extends string>(t: T): Exclude<T, 'alerta'> | 'aviso' => (t === 'alerta' ? 'aviso' : t) as Exclude<T, 'alerta'> | 'aviso';
