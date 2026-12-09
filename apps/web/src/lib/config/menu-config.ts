import { permissoesDoPerfilPlataforma, type MatrizPermissoesPlataforma, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import { compararTexto } from '../ordem';
import { DESTINOS_PLATAFORMA, type DestinoPlataforma } from '../plataforma-menu';

/**
 * Grupo Plataforma do menu único (T-0159 + Fase ERP-1D; docs/design/menu-padrao.md): FONTE ÚNICA da árvore exclusiva da Plataforma,
 * do BKO (botões POST, sem a sessão do portal) e do portal (links, mesma casca). Nome único "Plataforma", UM nível só:
 * Assistente IA, Auditoria, Banco de Dados, E-mail, Empresas, Notificações, Perfis, Repositórios de programas e Usuários, em ordem alfabética (pt-BR).
 * Dados cadastrais, Integração e Licenças moram sempre no grupo canônico `Empresa` (`/empresa/*`).
 * Os itens do portal seguem `EuPlataforma.permissoes`, que a API deriva da matriz vigente do perfil (T-0165, RN-CORE-53 a 55); sem filtro (menu do BKO, só com `acesso_config`) vêm os de equipe, menos os exclusivos do Master, e a API revalida.
 */
export interface ItemPlataforma { chave: DestinoPlataforma; rotulo: string; href: string }
export interface FiltroPlataforma {
  permissoes?: readonly string[] | undefined;
  perfil?: PerfilPlataforma | undefined;
  matriz?: MatrizPermissoesPlataforma | undefined;
}

/** Rotas do Acesso da equipe, escritas aqui uma vez. */
export const ROTA_ACESSO = DESTINOS_PLATAFORMA.usuarios.rota;
/** T-0159: "+ Novo" e "Editar" abrem a janela sobre a lista (`?novo=1`, `?editar=<id>`), como no cadastro do cliente. */
export const ROTA_NOVO_USUARIO = `${ROTA_ACESSO}?novo=1`;
export const rotaUsuarioEquipe = (id: string): string => `${ROTA_ACESSO}?editar=${encodeURIComponent(id)}`;
export const ROTA_AUDITORIA = DESTINOS_PLATAFORMA.auditoria.rota;
/** ERP-04 (ADR 0012 §7-A): Plataforma › Meu autenticador (2FA) (Master/Superadmin). */
export const ROTA_AUTENTICADOR = DESTINOS_PLATAFORMA.autenticador.rota;
/** Frente D (ADR 0028, RF-BD-01): Plataforma › Banco de Dados (exclusivo Master). */
export const ROTA_BANCO_DADOS = DESTINOS_PLATAFORMA.bancoDados.rota;
/** T-0238: Painel Unificado Plataforma › Contas (ERP + FDV + E-mail). */
export const ROTA_CONTAS = DESTINOS_PLATAFORMA.contas.rota;
/** Frente E (ADR 0029): Plataforma › E-mail (Macuxi Mail, exclusivo Master). */
export const ROTA_EMAIL = DESTINOS_PLATAFORMA.email.rota;
/** Paridade ADR 0090 (0140): Plataforma › Assistente IA (exclusivo Master). */
export const ROTA_IA = DESTINOS_PLATAFORMA.ia.rota;
/** T-0153: publicação de comunicados do sino (RN-CORE-49); a API revalida. */
export const ROTA_NOTIFICACOES_CONFIG = DESTINOS_PLATAFORMA.notificacoes.rota;
/** T-0165: tela Perfis (só o Master, RN-CORE-55); a edição abre em janela (`?editar=<perfil>`). */
export const ROTA_PERFIS = DESTINOS_PLATAFORMA.perfis.rota;
export const rotaPerfilEditar = (perfil: string): string => `${ROTA_PERFIS}?editar=${encodeURIComponent(perfil)}`;
/** REP (0119): Plataforma › Repositórios de programas (leitura aberta a toda a equipe). */
export const ROTA_PROGRAMAS = DESTINOS_PLATAFORMA.programas.rota;
/** Primeira configuração / SMTP transacional: Plataforma › E-mail (SMTP) (exclusivo Master ou permissão plataforma.smtp.ver). */
export const ROTA_SMTP = DESTINOS_PLATAFORMA.smtp.rota;

/** Sem o campo `permissoes` (API anterior): as do perfil pela matriz; sem perfil, só o que já tinha tela. */
const permissoesDe = (f: FiltroPlataforma): readonly string[] =>
  f.permissoes ?? (f.perfil !== undefined ? permissoesDoPerfilPlataforma(f.perfil, f.matriz) : ['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso']);

const tem = (permissoes: readonly string[] | undefined, p: string): boolean => permissoes === undefined || permissoes.includes(p);
export const mostraEmpresas = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.empresas');
export const mostraIntegracoes = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.integracoes');
export const mostraAcesso = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.acesso');
export const mostraAuditoria = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.auditoria');
export const mostraNotificacoes = (permissoes: readonly string[] | undefined): boolean => tem(permissoes, 'plataforma.notificacoes');
/** Perfis: só o Master (fora da matriz); sem o campo `permissoes`, nunca. */
export const mostraPerfis = (permissoes: readonly string[] | undefined): boolean => permissoes?.includes('plataforma.perfis') === true;
/** Banco de Dados: só o Master (fora da matriz, RN-BD-01); sem o campo `permissoes`, nunca. */
export const mostraBancoDados = (permissoes: readonly string[] | undefined): boolean => permissoes?.includes('plataforma.banco_dados') === true;
/** E-mail (Macuxi Mail): só o Master (fora da matriz, ADR 0029); sem o campo `permissoes`, nunca. */
export const mostraEmail = (permissoes: readonly string[] | undefined): boolean => permissoes?.includes('plataforma.email') === true;
/** Assistente IA: só o Master (fora da matriz, ADR 0090); sem o campo `permissoes`, nunca. */
export const mostraIa = (permissoes: readonly string[] | undefined): boolean => permissoes?.includes('plataforma.ia') === true;
/** Contas (Painel Unificado ERP + FDV + E-mail, T-0238): Master ou quem gere empresas/acesso. */
export const mostraContas = (filtro: FiltroPlataforma | undefined): boolean =>
  filtro !== undefined && (filtro.perfil === 'superadmin' || mostraAcesso(permissoesDe(filtro)));
/** E-mail (SMTP): exclusivo do Master (`superadmin`) ou permissão `plataforma.smtp.ver` (separado do Macuxi Mail). */
export const mostraSmtp = (filtro: FiltroPlataforma | undefined): boolean =>
  filtro !== undefined &&
  (filtro.perfil === 'superadmin' ||
    filtro.permissoes?.includes('plataforma.smtp.ver') === true ||
    mostraBancoDados(filtro.permissoes));
/** Meu autenticador (2FA): visível para Master/Superadmin autenticado na Plataforma (ERP-04). */
export const mostraAutenticador = (filtro: FiltroPlataforma | undefined): boolean =>
  filtro !== undefined && (filtro.perfil === 'superadmin' || mostraBancoDados(filtro.permissoes));

/** O operador da plataforma tem permissão para gerenciar integrações REST da empresa ativa no grupo `Empresa` (`/empresa/integracao`)? */
export function podeVerIntegracaoPlataforma(acessoConfig: boolean | FiltroPlataforma): boolean {
  if (acessoConfig === false) return false;
  if (acessoConfig === true) return true;
  return mostraIntegracoes(permissoesDe(acessoConfig));
}

const item = (chave: DestinoPlataforma): ItemPlataforma => ({ chave, rotulo: DESTINOS_PLATAFORMA[chave].rotulo, href: DESTINOS_PLATAFORMA[chave].rota });

/** Itens exclusivos do grupo Plataforma em ordem alfabética (pt-BR), um nível só; `filtro` ausente = todos da equipe, menos os exclusivos do Master (menu do BKO). */
export function entradasPlataforma(filtro?: FiltroPlataforma): ItemPlataforma[] {
  const todos = filtro === undefined;
  const p = filtro === undefined ? undefined : permissoesDe(filtro);
  const itens: ItemPlataforma[] = [];
  if (todos || mostraAuditoria(p)) itens.push(item('auditoria'));
  if (!todos && mostraAutenticador(filtro)) itens.push(item('autenticador'));
  if (!todos && mostraBancoDados(p)) itens.push(item('bancoDados'));
  if (todos || mostraContas(filtro)) itens.push(item('contas'));
  if (!todos && mostraEmail(p)) itens.push(item('email'));
  if (!todos && mostraSmtp(filtro)) itens.push(item('smtp'));
  if (todos || mostraEmpresas(p)) itens.push(item('empresas'));
  if (!todos && mostraIa(p)) itens.push(item('ia'));
  if (todos || mostraNotificacoes(p)) itens.push(item('notificacoes'));
  if (!todos && mostraPerfis(p)) itens.push(item('perfis'));
  itens.push(item('programas'));
  if (todos || mostraAcesso(p)) itens.push(item('usuarios'));
  return itens.sort((a, b) => compararTexto(a.rotulo, b.rotulo));
}
