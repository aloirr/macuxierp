import {
  formatarDataHora,
  FUSO_PADRAO,
  gereEquipePlataforma,
  PERFIS_PLATAFORMA_DA_TELA,
  PerfilPlataforma,
  permiteAcaoPlataforma,
  ROTULO_PERFIL_PLATAFORMA,
  type MatrizPermissoesPlataforma,
  type SituacaoEquipe,
  type UsuarioEquipe,
} from '@macuxierp/platform-sdk';

export { ROTULO_PERFIL_PLATAFORMA, ROTULO_SITUACAO_EQUIPE, SITUACOES_EQUIPE, UsuarioEquipe } from '@macuxierp/platform-sdk';
export { PerfilPlataforma };

/** Acesso da Config (T-0140-B, T-0165): a equipe da Macuxi ERP; o contrato é do platform-sdk. */

/** Tom do selo por situação (o texto vai junto; estado nunca só por cor). */
export const TOM_SITUACAO_EQUIPE: Readonly<Record<SituacaoEquipe, string>> = {
  ativo: 'selo-ativo',
  troca_de_senha: 'selo-aviso',
  bloqueado: 'selo-erro',
  inativo: 'selo-inativo',
};

/** "28/11/2026 10:05" no fuso de Manaus; nulo (nunca entrou) vira "—". */
export const ultimoAcessoTexto = (iso: string | null): string => (iso === null ? '—' : formatarDataHora(iso, FUSO_PADRAO));

/** Os perfis do seletor (T-0165): Administrador e Analista; o Master nasce só pelo operador.sh (RN-CORE-53). */
export const PERFIS_EQUIPE: readonly PerfilPlataforma[] = PERFIS_PLATAFORMA_DA_TELA;

/** A equipe gere (cria, edita e muda a situação) pela matriz vigente; sem `perfil` (API anterior), a tela segue só leitura. */
export const ehAdministrador = (perfil: PerfilPlataforma | undefined, matriz?: MatrizPermissoesPlataforma): boolean =>
  perfil !== undefined && gereEquipePlataforma(perfil, matriz);
export const rotuloPerfilEquipe = (perfil: PerfilPlataforma | undefined): string => (perfil === undefined ? '—' : ROTULO_PERFIL_PLATAFORMA[perfil]);

/** O que a pessoa pode fazer na lista, pela matriz (a API revalida): botões e itens só aparecem com a permissão. */
export interface PermissoesEquipe { criar: boolean; editar: boolean; situacao: boolean; senha: boolean }
export function permissoesEquipe(perfil: PerfilPlataforma | undefined, matriz?: MatrizPermissoesPlataforma): PermissoesEquipe {
  const pode = (acao: Parameters<typeof permiteAcaoPlataforma>[1]) => perfil !== undefined && permiteAcaoPlataforma(perfil, acao, matriz);
  return {
    criar: pode('plataforma.equipe.criar'),
    editar: pode('plataforma.equipe.editar'),
    situacao: pode('plataforma.equipe.situacao'),
    senha: pode('plataforma.equipe.enviar_senha_temporaria'),
  };
}

/** A linha do Master é só leitura para todos (RN-CORE-53, RN-CORE-54). */
export const ehMaster = (u: Pick<UsuarioEquipe, 'perfil'>): boolean => u.perfil === 'superadmin';

/** "c***@exemplo.com.br": a confirmação do envio nunca mostra o e-mail inteiro. */
export function emailMascarado(email: string): string {
  const arroba = email.indexOf('@');
  return arroba <= 0 ? '***' : `${email[0]}***${email.slice(arroba)}`;
}

/** Avisos de sucesso depois de voltar à lista (`?aviso=`): só estas chaves valem, qualquer outra é ignorada. */
export const AVISOS_EQUIPE = Object.freeze({
  criado: 'Usuário criado. Senha temporária enviada.',
  editado: 'Usuário atualizado.',
  promovido: 'Perfil alterado. O usuário precisa entrar novamente.',
  inativado: 'Usuário desativado.',
  reativado: 'Usuário reativado.',
  senha_enviada: 'Senha temporária enviada.',
} as const);
export type ChaveAvisoEquipe = keyof typeof AVISOS_EQUIPE;
export const avisoEquipe = (chave: string | undefined): string | null =>
  chave !== undefined && Object.hasOwn(AVISOS_EQUIPE, chave) ? AVISOS_EQUIPE[chave as ChaveAvisoEquipe] : null;

type EstadoAuditoria = { perfil: string; ativo: boolean | null } | null;

/** Texto da ação na auditoria, no vocabulário da tela (a API manda a ação e o antes/depois, sem nome nem e-mail; `depois` é nulo na migração). */
export function textoAcaoAuditoria(e: { acao: string; antes: EstadoAuditoria; depois: EstadoAuditoria }): string {
  if (e.acao === 'plataforma.equipe.criar') return 'Criou usuário';
  if (e.acao === 'plataforma.equipe.situacao') return e.depois?.ativo ? 'Reativou usuário' : 'Desativou usuário';
  if (e.acao === 'plataforma.equipe.trocar_email') return 'Alterou e-mail';
  if (e.acao === 'plataforma.equipe.enviar_senha_temporaria') return 'Enviou senha temporária';
  if (e.acao === 'plataforma.equipe.migrar_perfil') return 'Migrou perfil';
  if (e.antes && e.depois && e.antes.perfil !== e.depois.perfil) return 'Alterou perfil';
  return 'Editou usuário';
}
