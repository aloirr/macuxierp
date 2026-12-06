import { permissoesDoPerfilPlataforma, type MatrizPermissoesPlataforma, type PerfilPlataforma } from '@macuxierp/platform-sdk';
import { compararTexto } from '@/lib/ordem';
import { DESTINOS_PLATAFORMA, type DestinoPlataforma } from '@/lib/plataforma-menu';

/**
 * Grupo Plataforma do menu único (T-0159; docs/design/menu-padrao.md): FONTE ÚNICA da árvore, do BKO (botões POST, sem a sessão do portal) e do
 * portal (links, mesma casca). Nome único "Plataforma", UM nível só (sem subgrupo, sem "Macuxi ERP"/"Macuxi FDV"):
 * Auditoria, Empresas, Integração, Notificações, Perfis (só o Master), Repositórios de programas e Usuários, em ordem alfabética (pt-BR). Os rótulos e rotas vêm de `DESTINOS_PLATAFORMA` (lista fechada do POST).
 * Os itens do portal seguem `EuPlataforma.permissoes`, que a API deriva da matriz vigente do perfil (T-0165, RN-CORE-53 a 55); sem filtro (menu do BKO, só com `acesso_config`) vêm todos, menos Perfis, e a API revalida.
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
/** Frente D (ADR 0028, RF-BD-01): Plataforma › Banco de Dados (exclusivo Master). */
export const ROTA_BANCO_DADOS = DESTINOS_PLATAFORMA.bancoDados.rota;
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
/** Licenças da empresa ativa no portal (paridade 1:1 com o Superadmin do FDV). */
export const ROTA_LICENCAS_PLATAFORMA = '/plataforma/licencas';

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

const item = (chave: DestinoPlataforma): ItemPlataforma => ({ chave, rotulo: DESTINOS_PLATAFORMA[chave].rotulo, href: DESTINOS_PLATAFORMA[chave].rota });

/**
 * Itens do grupo `Empresa` no portal do Superadmin quando há uma empresa selecionada na caixinha lateral
 * (paridade 1:1 com o FDV): Dados cadastrais, Integração e Licenças, em ordem alfabética (pt-BR).
 */
export function itensEmpresaPlataforma(empresaId: string, filtro?: FiltroPlataforma): { rotulo: string; href: string }[] {
  const todos = filtro === undefined;
  const p = filtro === undefined ? undefined : permissoesDe(filtro);
  const itens: { rotulo: string; href: string }[] = [];
  if (todos || mostraEmpresas(p)) {
    itens.push({ rotulo: 'Dados cadastrais', href: `/plataforma/empresas/${empresaId}` });
    itens.push({ rotulo: 'Licenças', href: ROTA_LICENCAS_PLATAFORMA });
  }
  if (todos || mostraIntegracoes(p)) {
    itens.push({ rotulo: 'Integração', href: DESTINOS_PLATAFORMA.integracao.rota });
  }
  return itens.sort((a, b) => compararTexto(a.rotulo, b.rotulo));
}

/** Itens do grupo Plataforma em ordem alfabética (pt-BR), um nível só; `filtro` ausente = todos, menos Perfis, Banco de Dados, E-mail e Assistente IA (menu do BKO). */
export function entradasPlataforma(filtro?: FiltroPlataforma, opcoes?: { semIntegracao?: boolean }): ItemPlataforma[] {
  const todos = filtro === undefined;
  const p = filtro === undefined ? undefined : permissoesDe(filtro);
  const itens: ItemPlataforma[] = [];
  if (todos || mostraAuditoria(p)) itens.push(item('auditoria'));
  if (!todos && mostraBancoDados(p)) itens.push(item('bancoDados'));
  if (!todos && mostraEmail(p)) itens.push(item('email'));
  if (todos || mostraEmpresas(p)) itens.push(item('empresas'));
  if (!todos && mostraIa(p)) itens.push(item('ia'));
  if (!opcoes?.semIntegracao && (todos || mostraIntegracoes(p))) itens.push(item('integracao'));
  if (todos || mostraNotificacoes(p)) itens.push(item('notificacoes'));
  if (!todos && mostraPerfis(p)) itens.push(item('perfis'));
  itens.push(item('programas'));
  if (todos || mostraAcesso(p)) itens.push(item('usuarios'));
  return itens.sort((a, b) => compararTexto(a.rotulo, b.rotulo));
}
