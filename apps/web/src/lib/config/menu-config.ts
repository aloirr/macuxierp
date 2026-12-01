import { veAuditoriaEquipe, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import { compararTexto } from '@/lib/ordem';
import { DESTINOS_PLATAFORMA, type DestinoPlataforma } from '@/lib/plataforma-menu';

/**
 * Grupo Plataforma do menu único (T-0159; docs/design/menu-padrao.md): FONTE ÚNICA da árvore, do BKO (botões POST, sem a sessão do portal) e do
 * portal (links, mesma casca). Nome único "Plataforma", UM nível só (sem subgrupo, sem "Macuxi ERP"/"Macuxi FDV"):
 * Auditoria, Empresas, Integração, Notificações, Usuários, em ordem alfabética (pt-BR). Os rótulos e rotas vêm de `DESTINOS_PLATAFORMA` (lista fechada do POST).
 * Os itens do portal seguem `EuPlataforma.permissoes` e o perfil; sem filtro (menu do BKO, só com `acesso_config`) vêm todos, e a API revalida.
 */
export interface ItemPlataforma { chave: DestinoPlataforma; rotulo: string; href: string }
export interface FiltroPlataforma { permissoes?: readonly string[] | undefined; perfil?: PerfilPlataforma | undefined }

/** Rotas do Acesso da equipe, escritas aqui uma vez. */
export const ROTA_ACESSO = DESTINOS_PLATAFORMA.usuarios.rota;
/** T-0159: "+ Novo" e "Editar" abrem a janela sobre a lista (`?novo=1`, `?editar=<id>`), como no cadastro do cliente. */
export const ROTA_NOVO_USUARIO = `${ROTA_ACESSO}?novo=1`;
export const rotaUsuarioEquipe = (id: string): string => `${ROTA_ACESSO}?editar=${encodeURIComponent(id)}`;
export const ROTA_AUDITORIA = DESTINOS_PLATAFORMA.auditoria.rota;
/** T-0153: publicação de comunicados do sino (RN-CORE-49); só o Administrador da plataforma (a API revalida). */
export const ROTA_NOTIFICACOES_CONFIG = DESTINOS_PLATAFORMA.notificacoes.rota;

const tem = (permissoes: readonly string[] | undefined, p: string): boolean => permissoes === undefined || permissoes.includes(p);
/** Itens do menu pela permissão de navegação de `EuPlataforma.permissoes`; sem o campo (API anterior), todo superadmin vê o que tem tela. */
export const mostraEmpresas = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.empresas');
export const mostraIntegracoes = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.integracoes');
export const mostraAcesso = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.acesso');
/** Auditoria e Notificações só para o Administrador da plataforma (a API informa o perfil; sem ele, não aparecem). */
export const mostraAuditoria = (perfil: PerfilPlataforma | undefined): boolean => perfil !== undefined && veAuditoriaEquipe(perfil);
export const mostraNotificacoes = mostraAuditoria;

const item = (chave: DestinoPlataforma): ItemPlataforma => ({ chave, rotulo: DESTINOS_PLATAFORMA[chave].rotulo, href: DESTINOS_PLATAFORMA[chave].rota });

/** Itens do grupo Plataforma em ordem alfabética (pt-BR), um nível só; `filtro` ausente = todos (menu do BKO). */
export function entradasPlataforma(filtro?: FiltroPlataforma): ItemPlataforma[] {
  const todos = filtro === undefined;
  const p = filtro?.permissoes;
  const perfil = filtro?.perfil;
  const itens: ItemPlataforma[] = [];
  if (todos || (mostraAcesso(p) && mostraAuditoria(perfil))) itens.push(item('auditoria'));
  if (todos || mostraEmpresas(p)) itens.push(item('empresas'));
  if (todos || mostraIntegracoes(p)) itens.push(item('integracao'));
  if (todos || mostraNotificacoes(perfil)) itens.push(item('notificacoes'));
  if (todos || mostraAcesso(p)) itens.push(item('usuarios'));
  return itens.sort((a, b) => compararTexto(a.rotulo, b.rotulo));
}
