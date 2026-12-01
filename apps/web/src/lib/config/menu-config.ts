import { veAuditoriaEquipe, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import { compararTexto } from '@/lib/ordem';
import { BASE_PLATAFORMA, DESTINOS_PLATAFORMA, type DestinoPlataforma } from '@/lib/plataforma-menu';

/**
 * Grupo Plataforma do menu único (T-0159; docs/design/menu-padrao.md): FONTE ÚNICA da árvore, do BKO (botões POST, sem a sessão do portal) e do
 * portal (links, mesma casca). Nome único "Plataforma", sem nível "Macuxi ERP"/"Macuxi FDV": Empresas; Equipe Macuxi (Auditoria, Usuários);
 * Integração; Notificações, em ordem alfabética (pt-BR). Os rótulos e rotas vêm de `DESTINOS_PLATAFORMA` (lista fechada do POST).
 * Os itens do portal seguem `EuPlataforma.permissoes` e o perfil; sem filtro (menu do BKO, só com `acesso_config`) vêm todos, e a API revalida.
 */
export interface ItemPlataforma { tipo: 'item'; chave: DestinoPlataforma; rotulo: string; href: string }
export interface SubgrupoPlataforma { tipo: 'sub'; id: string; rotulo: string; itens: ItemPlataforma[] }
export type EntradaPlataforma = ItemPlataforma | SubgrupoPlataforma;
export interface FiltroPlataforma { permissoes?: readonly string[] | undefined; perfil?: PerfilPlataforma | undefined }

export const ID_EQUIPE = 'equipe';
export const ROTULO_EQUIPE = 'Equipe Macuxi';

/** Rotas do Acesso da equipe, escritas aqui uma vez. */
export const ROTA_ACESSO = DESTINOS_PLATAFORMA.usuarios.rota;
export const ROTA_NOVO_USUARIO = `${ROTA_ACESSO}/novo`;
export const rotaUsuarioEquipe = (id: string): string => `${ROTA_ACESSO}/${id}`;
export const ROTA_AUDITORIA = DESTINOS_PLATAFORMA.auditoria.rota;
/** T-0153: publicação de comunicados do sino (RN-CORE-49); só o Administrador da plataforma (a API revalida). */
export const ROTA_NOTIFICACOES_CONFIG = DESTINOS_PLATAFORMA.notificacoes.rota;
export const ROTA_EMPRESAS = BASE_PLATAFORMA;

const tem = (permissoes: readonly string[] | undefined, p: string): boolean => permissoes === undefined || permissoes.includes(p);
/** Itens do menu pela permissão de navegação de `EuPlataforma.permissoes`; sem o campo (API anterior), todo superadmin vê o que tem tela. */
export const mostraEmpresas = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.empresas');
export const mostraIntegracoes = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.integracoes');
export const mostraAcesso = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.acesso');
/** Auditoria e Notificações só para o Administrador da plataforma (a API informa o perfil; sem ele, não aparecem). */
export const mostraAuditoria = (perfil: PerfilPlataforma | undefined): boolean => perfil !== undefined && veAuditoriaEquipe(perfil);
export const mostraNotificacoes = mostraAuditoria;

const item = (chave: DestinoPlataforma): ItemPlataforma => ({ tipo: 'item', chave, rotulo: DESTINOS_PLATAFORMA[chave].rotulo, href: DESTINOS_PLATAFORMA[chave].rota });

/** Entradas do grupo Plataforma em ordem alfabética (pt-BR); `filtro` ausente = todas (menu do BKO). */
export function entradasPlataforma(filtro?: FiltroPlataforma): EntradaPlataforma[] {
  const todos = filtro === undefined;
  const p = filtro?.permissoes;
  const perfil = filtro?.perfil;
  const entradas: EntradaPlataforma[] = [];
  if (todos || mostraEmpresas(p)) entradas.push(item('empresas'));
  if (todos || mostraIntegracoes(p)) entradas.push(item('integracao'));
  if (todos || mostraAcesso(p)) {
    const itens = [...(todos || mostraAuditoria(perfil) ? [item('auditoria')] : []), item('usuarios')];
    entradas.push({ tipo: 'sub', id: ID_EQUIPE, rotulo: ROTULO_EQUIPE, itens });
  }
  if (todos || mostraNotificacoes(perfil)) entradas.push(item('notificacoes'));
  const ord = (a: { rotulo: string }, b: { rotulo: string }) => compararTexto(a.rotulo, b.rotulo);
  return entradas.map((e) => (e.tipo === 'sub' ? { ...e, itens: [...e.itens].sort(ord) } : e)).sort(ord);
}

/** Itens (folhas) das entradas, na ordem do menu. */
export const folhasPlataforma = (entradas: readonly EntradaPlataforma[]): ItemPlataforma[] => entradas.flatMap((e) => (e.tipo === 'sub' ? e.itens : [e]));
