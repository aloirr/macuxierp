/**
 * Hierarquia de usuários no BKO (T-0151, ADR 0025): rótulos dos perfis novos, textos da aba "Dados cadastrais" e da
 * janela "Transferir carteira" (RN-CAD-21) e funções puras que o `apps/web` consome. Sem regra nova: a regra é a de
 * `../domain/hierarquia` (RN-CORE-43/45/46); a API revalida e o banco defende.
 */
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { NIVEL_HIERARQUIA, PERFIS_HIERARQUIA, PERFIS_SEM_ACESSO_PERMITIDO, type PerfilHierarquia, type ResumoUsuario } from '../contracts';
import { superioresAceitos } from '../domain/hierarquia';

/** Rótulo de todos os perfis, com os dois novos do ADR 0025 (Supervisor e Administrativo). */
export const ROTULOS_PERFIL_HIERARQUIA: Readonly<Record<PerfilHierarquia, string>> = Object.freeze({
  ...ROTULOS_PERFIL,
  supervisor: 'Supervisor',
  administrativo: 'Administrativo',
});

/** Rótulo do perfil para pessoas; o perfil desconhecido sai como veio (nunca quebra a lista). */
export const rotuloPerfil = (perfil: string): string => (ROTULOS_PERFIL_HIERARQUIA as Readonly<Record<string, string>>)[perfil] ?? perfil;

const ehPerfil = (perfil: string): perfil is PerfilHierarquia => (PERFIS_HIERARQUIA as readonly string[]).includes(perfil);

/** Seletor de perfil do formulário de usuário, com os perfis novos. */
export const opcoesDePerfilHierarquia = (perfis: readonly string[] = PERFIS_HIERARQUIA): readonly { valor: string; rotulo: string }[] =>
  perfis.map((valor) => ({ valor, rotulo: rotuloPerfil(valor) }));

/**
 * RN-CORE-43: perfis aceitos como superior imediato do perfil dado, do menor para o maior nível (a regra é a do domain:
 * vendedor aceita supervisor ou gerente; supervisor aceita gerente; os demais não têm superior).
 * A tela filtra a lista de candidatos por estes perfis (`GET /v1/core/usuarios?perfil=`); a API revalida.
 */
export function opcoesDeSuperior(perfil: string): readonly { valor: PerfilHierarquia; rotulo: string }[] {
  if (!ehPerfil(perfil)) return [];
  return superioresAceitos(perfil).map((valor) => ({ valor, rotulo: rotuloPerfil(valor) }));
}

/** Textos da aba "Dados cadastrais" do usuário (a hierarquia entra nesta aba: simulação, seção 10). */
export const TEXTOS_DADOS_CADASTRAIS = Object.freeze({
  superior: 'Superior imediato',
  superiorVazio: 'Sem superior',
  gerente: 'Gerente',
  gerenteSemSuperior: 'Escolha o superior para ver o gerente.',
  gerenteSemGerente: 'Sem gerente',
  gerenteNaoSeAplica: '—',
  acessaOSistema: 'Acessa o sistema',
  /** Ajuda curta do campo (RN-CORE-46: quem não acessa não usa licença). */
  acessaOSistemaAjuda: 'Usa 1 licença.',
  historico: 'Histórico',
});

/** RN-CORE-45: texto do gerente herdado, só leitura, calculado pelo superior; nunca digitado. */
export function textoGerenteHerdado(usuario: { perfil: string; superior?: ResumoUsuario | null; gerente?: ResumoUsuario | null }): string {
  if (usuario.gerente) return usuario.gerente.nome;
  const nivel = ehPerfil(usuario.perfil) ? NIVEL_HIERARQUIA[usuario.perfil] : null;
  // Gerente e administrador não têm gerente acima; vendedor e supervisor herdam pelo superior.
  if (nivel === null || nivel >= 3) return TEXTOS_DADOS_CADASTRAIS.gerenteNaoSeAplica;
  return usuario.superior ? TEXTOS_DADOS_CADASTRAIS.gerenteSemGerente : TEXTOS_DADOS_CADASTRAIS.gerenteSemSuperior;
}

/** RN-CORE-46: `acessa_sistema` ausente = acessa (resposta antiga do contrato). */
export const acessaOSistema = (u: { acessa_sistema?: boolean }): boolean => u.acessa_sistema !== false;

/** RN-CORE-46: o perfil pode ficar sem acesso? (a tela só oferece o "Não" para estes perfis). */
export const perfilPodeFicarSemAcesso = (perfil: string): boolean => (PERFIS_SEM_ACESSO_PERMITIDO as readonly string[]).includes(perfil);

/**
 * RN-CORE-46: o que o formulário exige. Sem acesso ao sistema não exige e-mail nem senha (nem gera senha provisória);
 * com acesso (ou ausente), exige os dois. Nome e perfil são sempre obrigatórios.
 */
export function obrigatoriosDoUsuario(acessa_sistema?: boolean): { nome: true; perfil: true; email: boolean; senha: boolean } {
  const acessa = acessa_sistema !== false;
  return { nome: true, perfil: true, email: acessa, senha: acessa };
}

/** Janela "Transferir carteira" (Ações ▾ do usuário e aba Carteira; RN-CAD-21: só dentro da equipe, a API revalida). */
export const TEXTOS_TRANSFERIR_CARTEIRA = Object.freeze({
  acao: 'Transferir carteira',
  destino: 'Para',
  destinoPlaceholder: 'Buscar vendedor',
  clientes: 'Clientes',
  confirmar: 'Transferir',
  cancelar: 'Cancelar',
  semClientes: 'Este vendedor não tem clientes na carteira.',
});

/** Título da janela: "Transferir 3 clientes de Fulano de Tal para" (o campo "Para" fica ao lado). */
export function tituloTransferirCarteira(p: { quantidade: number; origem: string }): string {
  const clientes = p.quantidade === 1 ? '1 cliente' : `${p.quantidade} clientes`;
  return `Transferir ${clientes} de ${p.origem} para`;
}
