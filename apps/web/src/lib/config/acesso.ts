import { formatarDataHora, FUSO_PADRAO, ROTULO_PERFIL_PLATAFORMA, type PerfilPlataforma, type SituacaoEquipe, type UsuarioEquipe } from '@macuxierp/platform-sdk';

export { CODIGO_ULTIMO_ADMIN_EQUIPE, MENSAGEM_ULTIMO_ADMIN_EQUIPE, ROTULO_PERFIL_PLATAFORMA, ROTULO_SITUACAO_EQUIPE, SITUACOES_EQUIPE, UsuarioEquipe } from '@macuxierp/platform-sdk';
export type { PerfilPlataforma } from '@macuxierp/platform-sdk';

/** Acesso da Config (T-0140-B): a equipe da Macuxi ERP; o contrato é do platform-sdk. */

/** Tom do selo por situação (o texto vai junto; estado nunca só por cor). */
export const TOM_SITUACAO_EQUIPE: Readonly<Record<SituacaoEquipe, string>> = {
  ativo: 'selo-ativo',
  troca_de_senha: 'selo-aviso',
  bloqueado: 'selo-erro',
  inativo: 'selo-inativo',
};

/** "28/11/2026 10:05" no fuso de Manaus; nulo (nunca entrou) vira "—". */
export const ultimoAcessoTexto = (iso: string | null): string => (iso === null ? '—' : formatarDataHora(iso, FUSO_PADRAO));

/** Os dois perfis predefinidos, na ordem da tela. */
export const PERFIS_EQUIPE: readonly PerfilPlataforma[] = ['superadmin', 'consulta_equipe'];

/** Só o Administrador da plataforma gere a equipe; sem `perfil` (API anterior), a tela segue só leitura. */
export const ehAdministrador = (perfil: PerfilPlataforma | undefined): boolean => perfil === 'superadmin';
export const rotuloPerfilEquipe = (perfil: PerfilPlataforma | undefined): string => (perfil === undefined ? '—' : ROTULO_PERFIL_PLATAFORMA[perfil]);

/** Busca da lista: nome ou e-mail, sem acento nem caixa. */
const normalizar = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR');
export function filtrarEquipe(usuarios: readonly UsuarioEquipe[], termo: string): UsuarioEquipe[] {
  const q = normalizar(termo.trim());
  return q === '' ? [...usuarios] : usuarios.filter((u) => normalizar(`${u.nome} ${u.email ?? ''}`).includes(q));
}

/** Avisos de sucesso depois de voltar à lista (`?aviso=`): só estas chaves valem, qualquer outra é ignorada. */
export const AVISOS_EQUIPE = Object.freeze({
  criado: 'Usuário criado.',
  editado: 'Usuário atualizado.',
  perfil: 'Perfil alterado. Se o usuário virou Administrador, ele precisa entrar novamente.',
  inativado: 'Usuário inativado.',
  reativado: 'Usuário reativado.',
} as const);
export type ChaveAvisoEquipe = keyof typeof AVISOS_EQUIPE;
export const avisoEquipe = (chave: string | undefined): string | null =>
  chave !== undefined && Object.hasOwn(AVISOS_EQUIPE, chave) ? AVISOS_EQUIPE[chave as ChaveAvisoEquipe] : null;

/** Texto da ação na auditoria, no vocabulário da tela (a API manda a ação e o antes/depois, sem nome nem e-mail). */
export function textoAcaoAuditoria(e: { acao: string; antes: { perfil: string; ativo: boolean } | null; depois: { perfil: string; ativo: boolean } }): string {
  if (e.acao === 'plataforma.equipe.criar') return 'Criou usuário';
  if (e.acao === 'plataforma.equipe.situacao') return e.depois.ativo ? 'Reativou usuário' : 'Inativou usuário';
  if (e.antes && e.antes.perfil !== e.depois.perfil) return 'Alterou perfil';
  return 'Editou usuário';
}
