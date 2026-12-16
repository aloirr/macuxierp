/**
 * Janela do usuário (T-0151, ADR 0025; padrão T-0147): abas "Dados cadastrais" e "Carteira". Parte pura: valores do formulário, validação local,
 * corpo do POST e do PATCH, de onde vêm os superiores, as abas visíveis e o texto dos erros da API. Regra nenhuma nova: a regra é do core
 * (`modules/core/domain/hierarquia`: RN-CORE-43 superior com o perfil certo, RN-CORE-44 sem ciclo, RN-CORE-45 gerente herdado, RN-CORE-46 sem acesso
 * não exige e-mail nem senha) e a API revalida e devolve a mensagem pronta em português no 422. Sem dado pessoal em log.
 */
import {
  TEXTOS_DADOS_CADASTRAIS, obrigatoriosDoUsuario, opcoesDePerfil, opcoesDeSuperior, perfilPodeFicarSemAcesso, rotuloPerfil, textoGerenteHerdado,
} from '@macuxierp/core/web';
import { PERFIS } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { z } from 'zod';
import { converterDataParaIso, converterIsoParaDataBr } from '../esqueci-resultado';
import { SENHA_CONFIRMACAO_ERRADA } from '../usuarios-textos';
import { CAMINHO_RESUMO_USUARIOS, consulta } from './transferir-carteira';

export { TEXTOS_DADOS_CADASTRAIS, rotuloPerfil, textoGerenteHerdado };

/** Perfis do seletor, com Supervisor e Administrativo (ADR 0025). */
export const OPCOES_PERFIL_USUARIO = opcoesDePerfil(PERFIS);

export const TEXTOS_JANELA_USUARIO = Object.freeze({
  tituloNovo: 'Novo usuário',
  tituloEditar: (nome: string) => `Editar usuário · ${nome}`,
  abaDados: 'Dados cadastrais',
  abaCarteira: 'Carteira',
  nome: 'Nome',
  email: 'E-mail',
  dataNascimento: 'Data de nascimento',
  emailRecuperacao: 'E-mail de recuperação',
  suaSenha: 'Sua senha',
  enviarSenha: 'Enviar senha temporária',
  enviando: 'Enviando…',
  enviar: 'Enviar',
  perfil: 'Perfil',
  filial: 'Filial',
  situacao: 'Situação',
  hierarquia: 'Hierarquia',
  historico: 'Histórico',
  semHistorico: 'Sem trocas de superior.',
  salvar: 'Salvar', criar: 'Criar', cancelar: 'Cancelar',
  salvando: 'Salvando…',
  sim: 'Sim', nao: 'Não',
  salvo: 'Usuário salvo.',
  semSenhaConfirmacao: 'Informe sua senha para trocar o e-mail.',
  semMudanca: 'Nada foi alterado.',
});

/** Valores do formulário (texto, como os campos). `acessa_sistema` é `'true'` ou `'false'`. */
export interface ValoresUsuario {
  nome: string;
  email: string;
  data_nascimento: string;
  email_recuperacao: string;
  perfil: string;
  filial_id: string;
  superior_id: string;
  acessa_sistema: 'true' | 'false';
}

/** Usuário como a janela o recebe do servidor (só os campos que ela usa). */
export interface UsuarioDaJanela {
  id: string;
  nome: string;
  email: string | null;
  data_nascimento?: string | null | undefined;
  email_recuperacao?: string | null | undefined;
  perfil: string;
  filial_ids: readonly string[];
  ativo: boolean;
  situacao?: string | undefined;
  acessa_sistema?: boolean | undefined;
  superior?: { id: string; nome: string } | null | undefined;
  gerente?: { id: string; nome: string } | null | undefined;
  updated_at: string;
}

/** Valores de partida: do usuário aberto, ou em branco no "novo" (acessa o sistema = sim). */
export function valoresIniciais(u?: UsuarioDaJanela): ValoresUsuario {
  if (!u) {
    return {
      nome: '',
      email: '',
      data_nascimento: '',
      email_recuperacao: '',
      perfil: '',
      filial_id: '',
      superior_id: '',
      acessa_sistema: 'true',
    };
  }
  return {
    nome: u.nome,
    email: u.email ?? '',
    data_nascimento: converterIsoParaDataBr(u.data_nascimento),
    email_recuperacao: u.email_recuperacao ?? '',
    perfil: u.perfil,
    filial_id: u.filial_ids[0] ?? '',
    superior_id: u.superior?.id ?? '',
    acessa_sistema: u.acessa_sistema === false ? 'false' : 'true',
  };
}

/** RN-CORE-56: trocar o e-mail de quem já existe pede a senha de quem edita (`senha_confirmacao`); e-mail em branco não é troca. */
export function emailMudou(v: Pick<ValoresUsuario, 'email'>, original: UsuarioDaJanela | undefined): boolean {
  const novo = v.email.trim().toLowerCase();
  return original !== undefined && novo !== '' && novo !== (original.email ?? '').toLowerCase();
}

/** RN-CORE-57: a temporária só vai a quem acessa o sistema, está ativo e já tem e-mail salvo. */
export const podeEnviarSenhaTemporaria = (u: UsuarioDaJanela | undefined): boolean => u !== undefined && u.ativo && u.acessa_sistema !== false && Boolean(u.email);

export const acessaDosValores = (v: Pick<ValoresUsuario, 'acessa_sistema'>): boolean => v.acessa_sistema !== 'false';

/** RN-CORE-46: o "Não" só é oferecido aos perfis que podem ficar sem acesso. */
export const podeEscolherSemAcesso = (perfil: string): boolean => perfilPodeFicarSemAcesso(perfil);

/** Troca de perfil: sem acesso só vale nos perfis permitidos e o superior escolhido (de outro nível) é descartado, a pessoa escolhe de novo (RN-CORE-43). */
export function aoTrocarPerfil(v: ValoresUsuario, perfil: string): ValoresUsuario {
  return { ...v, perfil, superior_id: '', acessa_sistema: perfilPodeFicarSemAcesso(perfil) ? v.acessa_sistema : 'true' };
}

const EMAIL = z.string().email();

/**
 * Validação local do formulário (a API revalida, regra 6). RN-CORE-46: sem acesso ao sistema, e-mail não é exigido (e, se vier, tem de ser válido);
 * com acesso, é obrigatório. Nome de 2 a 80 caracteres, perfil, filial e data de nascimento (na criação).
 */
export function validarUsuario(v: ValoresUsuario, original?: UsuarioDaJanela, senha = ''): Record<string, string> {
  const e: Record<string, string> = {};
  const exige = obrigatoriosDoUsuario(acessaDosValores(v));
  const nome = v.nome.trim();
  if (nome.length < 2 || nome.length > 80) e.nome = 'Informe o nome, de 2 a 80 caracteres.';
  if (!v.perfil) e.perfil = 'Escolha o perfil.';
  if (!v.filial_id) e.filial_id = 'Escolha a filial.';
  const email = v.email.trim();
  if (exige.email && email === '') e.email = 'Informe o e-mail para dar acesso ao sistema.';
  else if (email !== '' && !EMAIL.safeParse(email).success) e.email = 'Informe um e-mail válido.';
  const nasc = v.data_nascimento.trim();
  if (!original && nasc === '') e.data_nascimento = 'Informe a data de nascimento (DD/MM/AAAA).';
  else if (nasc !== '' && !converterDataParaIso(nasc)) e.data_nascimento = 'Informe a data de nascimento no formato DD/MM/AAAA.';
  const emailRec = v.email_recuperacao.trim().toLowerCase();
  if (emailRec !== '') {
    if (!EMAIL.safeParse(emailRec).success) e.email_recuperacao = 'Informe um e-mail de recuperação válido.';
    else if (email !== '' && emailRec === email.toLowerCase()) e.email_recuperacao = 'O e-mail de recuperação deve ser diferente do e-mail de acesso.';
  }
  if (!e.email && emailMudou(v, original) && senha === '') e.senha_confirmacao = TEXTOS_JANELA_USUARIO.semSenhaConfirmacao;
  return e;
}

/** Corpo do POST (novo): sem acesso não leva e-mail em branco; o superior só vai quando escolhido. A senha provisória é da API (RN-CORE-10). */
export function corpoDoNovoUsuario(v: ValoresUsuario): Record<string, unknown> {
  const email = v.email.trim();
  const dataIso = converterDataParaIso(v.data_nascimento);
  const emailRec = v.email_recuperacao.trim().toLowerCase();
  return {
    nome: v.nome.trim(),
    perfil: v.perfil,
    filial_ids: [v.filial_id],
    acessa_sistema: acessaDosValores(v),
    ...(email !== '' ? { email } : {}),
    ...(dataIso ? { data_nascimento: dataIso } : {}),
    ...(emailRec !== '' ? { email_recuperacao: emailRec } : {}),
    ...(v.superior_id ? { superior_id: v.superior_id } : {}),
  };
}

/** Corpo do PATCH com só o que mudou (e o token `updated_at`); `null` = nada mudou. Trocar o superior para "sem superior" envia `superior_id: null`. */
export function corpoDaEdicao(v: ValoresUsuario, original: UsuarioDaJanela, senha = ''): Record<string, unknown> | null {
  const mudou: Record<string, unknown> = {};
  const nome = v.nome.trim();
  if (nome !== original.nome) mudou.nome = nome;
  if (v.perfil !== original.perfil) mudou.perfil = v.perfil;
  if (v.filial_id !== (original.filial_ids[0] ?? '')) mudou.filial_ids = [v.filial_id];
  const acessa = acessaDosValores(v);
  if (acessa !== (original.acessa_sistema !== false)) mudou.acessa_sistema = acessa;
  const email = v.email.trim();
  if (email !== (original.email ?? '') && (email !== '' || acessa)) mudou.email = email;
  const nascLimpo = v.data_nascimento.trim();
  const novoNasc = nascLimpo === '' ? null : converterDataParaIso(nascLimpo);
  if (novoNasc !== (original.data_nascimento ?? null)) mudou.data_nascimento = novoNasc;
  const emailRec = v.email_recuperacao.trim().toLowerCase();
  const novoEmailRec = emailRec === '' ? null : emailRec;
  if (novoEmailRec !== (original.email_recuperacao ?? null)) mudou.email_recuperacao = novoEmailRec;
  if (v.superior_id !== (original.superior?.id ?? '')) mudou.superior_id = v.superior_id === '' ? null : v.superior_id;
  return Object.keys(mudou).length === 0 ? null : { ...mudou, ...(mudou.email !== undefined && senha !== '' ? { senha_confirmacao: senha } : {}), updated_at: original.updated_at };
}

/**
 * De onde vêm os candidatos a superior (RN-CORE-43): usuário já salvo e perfil igual ao salvo = `GET /usuarios/:id/superiores-validos`; usuário novo ou perfil
 * trocado na tela = `GET /usuarios/resumo?perfil=<perfil do superior>` (um por perfil aceito: vendedor aceita supervisor e gerente; supervisor, gerente). Perfil sem superior = nenhum.
 */
export function leiturasDeSuperiores(p: { usuarioId?: string | undefined; perfilSalvo?: string | undefined; perfil: string }): readonly string[] {
  if (p.usuarioId && p.perfilSalvo === p.perfil) return [`/v1/core/usuarios/${encodeURIComponent(p.usuarioId)}/superiores-validos`];
  return opcoesDeSuperior(p.perfil).map((o) => `${CAMINHO_RESUMO_USUARIOS}${consulta({ perfil: o.valor, acessa_sistema: undefined, limite: 100 })}`);
}

/** Candidato a superior em texto: "Carlos Pereira · Supervisor" (o perfil ajuda quando o vendedor aceita dois níveis). */
export const rotuloDoSuperior = (u: { nome: string; perfil?: string | undefined }, comPerfil: boolean): string => (comPerfil && u.perfil ? `${u.nome} · ${rotuloPerfil(u.perfil)}` : u.nome);

/** Aba Carteira só no usuário já salvo com perfil vendedor (a carteira é do vendedor; o usuário novo ainda não tem id). */
export const mostraAbaCarteira = (u: { perfil: string } | undefined): boolean => u?.perfil === 'vendedor';

/** Superior e Gerente só aparecem para quem tem superior (vendedor e supervisor, RN-CORE-43); gerente herdado só vendedor e supervisor (RN-CORE-45). */
export const mostraHierarquia = (perfil: string): boolean => opcoesDeSuperior(perfil).length > 0;

/** Gerente herdado do superior escolhido (texto, só leitura, RN-CORE-45): o da resposta quando o superior não mudou; senão, "Escolha o superior…" ou o do superior novo, se for gerente. */
export function gerenteDaTela(p: { perfil: string; superiorId: string; original?: UsuarioDaJanela | undefined; superiores: readonly { id: string; nome: string; perfil?: string | undefined }[] }): string {
  const mesmo = p.original && (p.original.superior?.id ?? '') === p.superiorId && p.original.perfil === p.perfil;
  if (mesmo) return textoGerenteHerdado({ perfil: p.perfil, superior: p.original?.superior ? { ...p.original.superior, external_id: null } : null, gerente: p.original?.gerente ? { ...p.original.gerente, external_id: null } : null });
  const escolhido = p.superiorId ? p.superiores.find((s) => s.id === p.superiorId) : undefined;
  // Superior novo que é gerente: ele mesmo é o gerente; superior supervisor: o gerente dele vem da API depois de salvar.
  if (escolhido?.perfil === 'gerente') return escolhido.nome;
  return textoGerenteHerdado({ perfil: p.perfil, superior: escolhido ? { id: escolhido.id, nome: escolhido.nome, external_id: null } : null });
}

// ---- Histórico do superior ----
export const ItemHistoricoSuperior = z.object({
  id: z.string(), superior_de: z.object({ nome: z.string() }).nullable(), superior_para: z.object({ nome: z.string() }).nullable(),
  perfil: z.string(), alterado_em: z.string(), alterado_por_nome: z.string().nullable(),
});
export const PaginaHistoricoSuperior = z.object({ itens: z.array(ItemHistoricoSuperior), proximo_cursor: z.string().nullable().optional() });
export type ItemHistoricoSuperior = z.infer<typeof ItemHistoricoSuperior>;

/** Linha da tabela "Histórico": Quando (data), Superior (de → para) e Quem alterou. A criação (sem superior antes e depois) sai como "Criado (Vendedor)". */
export function linhaDoHistorico(i: ItemHistoricoSuperior, fuso: string): { quando: string; troca: string; quem: string } {
  const quando = formatarDataHora(i.alterado_em, fuso).slice(0, 10);
  const troca = !i.superior_de && !i.superior_para ? `Criado (${rotuloPerfil(i.perfil)})` : `${i.superior_de?.nome ?? '—'} → ${i.superior_para?.nome ?? '—'}`;
  return { quando, troca, quem: i.alterado_por_nome ?? '—' };
}

// ---- Erros da API ----
/**
 * Mensagem da API por campo: usa `campos` quando a API aponta; senão leva o 422 (mensagem pronta em português) ao campo que ele cita ("Escolha um superior com
 * perfil …" e "… ciclo …" = superior; "Troque o superior dos N subordinados antes." e "Transfira a carteira antes de trocar o perfil." = perfil; "Informe o e-mail …" = e-mail).
 * 403 = "Seu perfil não pode fazer esta ação." (a janela nem abre para quem não gerencia usuários; o 403 é só a defesa). O que não casa fica como erro geral (`geral`).
 */
export function errosDaApi(r: { status?: number | undefined; mensagem: string; campos?: Readonly<Record<string, string>> | undefined }): { campos: Record<string, string>; geral: string | null } {
  if (r.campos && Object.keys(r.campos).length > 0) return { campos: { ...r.campos, ...(r.campos.senha_confirmacao !== undefined ? { senha_confirmacao: SENHA_CONFIRMACAO_ERRADA } : {}) }, geral: null };
  const m = r.mensagem;
  if (r.status === 422) {
    if (/superior|ciclo/i.test(m) && !/subordinados/i.test(m)) return { campos: { superior_id: m }, geral: null };
    if (/perfil|subordinados/i.test(m)) return { campos: { perfil: m }, geral: null };
    if (/e-?mail/i.test(m)) return { campos: { email: m }, geral: null };
    if (/filial/i.test(m)) return { campos: { filial_id: m }, geral: null };
  }
  return { campos: {}, geral: m };
}
