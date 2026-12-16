import { MENSAGEM_FILIAL_DO_USUARIO, ROTULOS_ACAO_USUARIO, ROTULOS_SITUACAO_USUARIO, ROTULO_ULTIMO_ADMIN, type AcaoUsuario, type FilialConfig, type UsuarioConfig } from '@macuxierp/core/contracts';
import { semAcento } from '../texto-busca';
import { tomAmarelo } from '../usuarios-textos';
import { TOM_SITUACAO_USUARIO } from '@macuxierp/core/web';
import { ROTULOS_PERFIL, formatarDataHora, type Perfil } from '@macuxierp/platform-sdk';

/**
 * Tabela Usuários da Config (v0.3.29, RN-CORE-01, RN-CORE-17). A tela NÃO recalcula regra: o menu "Ações ▾" é exatamente `acoes[]`
 * da linha (já na ordem) e a etiqueta vem de `ultimo_admin_ativo`. Aqui só o que é apresentação.
 */
export interface ItemMenuUsuario {
  chave: AcaoUsuario | 'enviar_senha_temporaria';
  rotulo: string;
  /** Só o Excluir: depois do separador, em vermelho. */
  perigo: boolean;
}

/** RN-CORE-57: "Enviar senha temporária" vai a quem está ativo e tem e-mail (a API oferece "Redefinir senha" só nesse caso); a API revalida (422, 403). */
export const podeEnviarSenha = (u: Pick<UsuarioConfig, 'acoes'> & { email_mascarado?: string | null }): boolean =>
  u.acoes.includes('redefinir_senha') && u.email_mascarado !== null;

/** O menu é `acoes[]` da API na ordem dela; "Enviar senha temporária" (T-0165) entra logo depois de "Redefinir senha" enquanto o contrato não a traz. */
export const itensDoMenuUsuario = (u: Pick<UsuarioConfig, 'acoes'> & { email_mascarado?: string | null }): ItemMenuUsuario[] =>
  u.acoes.flatMap((chave): ItemMenuUsuario[] => [
    { chave, rotulo: ROTULOS_ACAO_USUARIO[chave], perigo: chave === 'excluir' },
    ...(chave === 'redefinir_senha' && u.email_mascarado !== null ? [{ chave: 'enviar_senha_temporaria' as const, rotulo: 'Enviar senha temporária', perigo: false }] : []),
  ]);

/** Selo da situação; `tom` já no vocabulário do `Chip` (o contrato chama o amarelo de 'alerta'). */
export const seloDoUsuario = (u: Pick<UsuarioConfig, 'situacao'>): { texto: string; tom: 'sucesso' | 'aviso' | 'neutro' } => {
  const t = TOM_SITUACAO_USUARIO[u.situacao];
  return { texto: ROTULOS_SITUACAO_USUARIO[u.situacao], tom: t === 'ok' ? 'sucesso' : tomAmarelo(t) };
};

export const etiquetaUltimoAdmin = (u: Pick<UsuarioConfig, 'ultimo_admin_ativo'>): string | null => (u.ultimo_admin_ativo ? ROTULO_ULTIMO_ADMIN : null);

export const rotuloPerfil = (p: Perfil): string => ROTULOS_PERFIL[p];

export const textoUltimoAcesso = (u: Pick<UsuarioConfig, 'ultimo_acesso_em' | 'deve_trocar_senha'>, fuso: string): string =>
  u.ultimo_acesso_em ? formatarDataHora(u.ultimo_acesso_em, fuso) : u.deve_trocar_senha ? 'Ainda não entrou' : '—';

/** Busca por nome ou e-mail (mascarado, o único que a tela tem), sem acento nem caixa. */
export const filtrarUsuarios = (itens: readonly UsuarioConfig[], busca: string): UsuarioConfig[] => {
  const b = semAcento(busca);
  return b === '' ? [...itens] : itens.filter((u) => semAcento(`${u.nome} ${u.email_mascarado ?? ''}`).includes(b));
};

/** T-0130: filiais marcadas ao abrir o formulário. Usuário novo: só a padrão. Edição: as do usuário que a empresa ainda lista. */
export const filiaisIniciais = (filiais: readonly FilialConfig[], atuais: readonly string[] | null): string[] =>
  atuais === null ? filiais.filter((f) => f.padrao).map((f) => f.id) : filiais.filter((f) => atuais.includes(f.id)).map((f) => f.id);

/** Marca ou desmarca uma filial, mantendo a ordem da lista da empresa. */
export const alternarFilial = (filiais: readonly FilialConfig[], marcadas: readonly string[], id: string, marcar: boolean): string[] =>
  filiais.filter((f) => (f.id === id ? marcar : marcadas.includes(f.id))).map((f) => f.id);

export const mesmasFiliais = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** Regra da T-0130: o usuário fica com ao menos 1 filial. Sem a lista da empresa (falha de leitura ou empresa sem filial) não há o que escolher e a regra não barra. */
export const MENSAGEM_ESCOLHA_FILIAL = MENSAGEM_FILIAL_DO_USUARIO;

export type EnvioUsuario =
  | { tipo: 'recusado'; campos: Record<string, string> }
  | { tipo: 'criar'; corpo: { nome: string; email: string; perfil: string; filial_ids?: string[]; data_nascimento?: string; email_recuperacao?: string } }
  | { tipo: 'editar'; corpo: { nome?: string; perfil?: string; filial_ids?: string[]; email?: string; data_nascimento?: string | null; email_recuperacao?: string | null } };

/** O que o formulário envia (ou recusa, sem enviar nada). Na edição só vai o que mudou; sem mudança, `corpo` sai vazio. */
export const montarEnvioUsuario = (
  entrada: { nome: string; email: string; perfil: string; marcadas: readonly string[]; data_nascimento?: string; email_recuperacao?: string },
  filiais: readonly FilialConfig[] | null,
  edicao: (Pick<UsuarioConfig, 'nome' | 'perfil' | 'filial_ids'> & { data_nascimento?: string | null; email_recuperacao?: string | null }) | null,
): EnvioUsuario => {
  const temLista = filiais !== null && filiais.length > 0;
  if (temLista && entrada.marcadas.length === 0) return { tipo: 'recusado', campos: { filial_ids: MENSAGEM_ESCOLHA_FILIAL } };
  const nasc = entrada.data_nascimento?.trim() ?? '';
  const emailRec = entrada.email_recuperacao?.trim().toLowerCase() ?? '';
  if (!edicao) {
    return {
      tipo: 'criar',
      corpo: {
        nome: entrada.nome,
        email: entrada.email,
        perfil: entrada.perfil,
        ...(filiais ? { filial_ids: [...entrada.marcadas] } : {}),
        ...(nasc !== '' ? { data_nascimento: nasc } : {}),
        ...(emailRec !== '' ? { email_recuperacao: emailRec } : {}),
      },
    };
  }
  const mudouFiliais = filiais !== null && !mesmasFiliais(entrada.marcadas, filiaisIniciais(filiais, edicao.filial_ids));
  const nascAtual = edicao.data_nascimento ?? '';
  const mudouNasc = entrada.data_nascimento !== undefined && nasc !== nascAtual;
  const emailRecAtual = (edicao.email_recuperacao ?? '').toLowerCase();
  const mudouEmailRec = entrada.email_recuperacao !== undefined && emailRec !== emailRecAtual;
  return {
    tipo: 'editar',
    corpo: {
      ...(entrada.nome.trim() !== edicao.nome ? { nome: entrada.nome } : {}),
      ...(entrada.perfil !== edicao.perfil ? { perfil: entrada.perfil } : {}),
      ...(mudouFiliais ? { filial_ids: [...entrada.marcadas] } : {}),
      // Na Config o e-mail do usuário é mascarado: campo em branco = manter; preenchido = troca (pede "Sua senha", RN-CORE-56).
      ...(entrada.email.trim() !== '' ? { email: entrada.email.trim() } : {}),
      ...(mudouNasc ? { data_nascimento: nasc === '' ? null : nasc } : {}),
      ...(mudouEmailRec ? { email_recuperacao: emailRec === '' ? null : emailRec } : {}),
    },
  };
};
