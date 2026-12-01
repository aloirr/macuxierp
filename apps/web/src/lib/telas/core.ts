/**
 * Adaptador do core (T-0087, T-0088): usuários, licenças e auditoria (listas do módulo, com CSV), o formulário de usuário novo, as ações
 * por linha (editar, inativar, reativar e redefinir senha) e os quadros de perfis e de ambiente fiscal. Nenhuma regra de negócio aqui:
 * colunas, filtros, rótulos, validação e o aviso da senha provisória (RN-CORE-10) vêm de `@macuxierp/core/web` e `contracts`; a API revalida
 * perfil, tenant e licença (RN-CORE-02, RN-CORE-09). Sem dado pessoal em log. A senha provisória só passa pela resposta da escrita.
 */
import { AVISO_ENVIO_SENHA, AVISO_SENHA_ENVIADA, AVISO_USUARIO, mascararEmail, tomAmarelo } from '../usuarios-textos';
import {
  COLUNAS_USUARIOS, PAGINAS_CORE, ROTULO_MODULO, ROTULO_SITUACAO_LICENCA, situacaoDaLicenca, tomDaLicenca, TOM_SITUACAO_USUARIO, linhaAuditoria, linhaLicenca, linhaUsuario, opcoesDePerfil, paginaAuditoria, paginaLicencas, paginaUsuarios, quadroEmpresaFiscal, ROTULO_ENTIDADE_AUDITORIA,
} from '@macuxierp/core/web';
import { AuditoriaItemLista, Licenca, ROTULOS_SITUACAO_USUARIO, Usuario, UsuarioCriar, type PerfilComAcoes } from '@macuxierp/core/contracts';
import { PERFIS, ROTULOS_PERFIL, pode, type Perfil } from '@macuxierp/platform-sdk';
import type { AcaoVista, EntradaAcao, ErrosFormulario, Linha, ResultadoAcao, TelaDescrita, TelaFormulario, TelaLista, ValoresFormulario } from '../descritor/tipos';
import { colunasDoModulo, novaChave } from './comum';
import { ESCRITAS_CARTEIRA, LEITURAS_CARTEIRA, TEXTOS_TRANSFERIR_CARTEIRA, podeTransferirCarteira } from './transferir-carteira';
import { OPCOES_PERFIL_USUARIO, PaginaHistoricoSuperior, TEXTOS_JANELA_USUARIO } from './usuario-janela';
import { ListaSuperioresValidos } from '@macuxierp/core/contracts';

const rotaDe = (id: string): string => PAGINAS_CORE.find((p) => p.id === id)?.rota ?? `/core/${id}`;
export const ROTA_USUARIOS = rotaDe('usuarios');
export const ROTA_USUARIO_NOVO = `${ROTA_USUARIOS}/novo`;
export const ROTA_PERFIS = rotaDe('perfis');
export const ROTA_LICENCAS = rotaDe('licencas');
export const ROTA_AUDITORIA = rotaDe('auditoria');
export const ROTA_AMBIENTE_FISCAL = rotaDe('ambiente');
export const ROTA_EMPRESA = rotaDe('empresa');

const USUARIOS = '/v1/core/usuarios';
const GERIR = 'core.usuario.gerir' as const;
const OPCOES_PERFIL = opcoesDePerfil(PERFIS);
const capitalizada = (t: string): string => t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1);
/** Parâmetro da URL que abre a janela "Transferir carteira" sobre a lista (a origem é a linha; T-0151, RN-CAD-21). */
export const PARAM_TRANSFERIR = 'transferir';

// ---- Usuários ----

/** Mensagem em português para o campo que a regra do contrato recusou (o texto do Zod é em inglês). */
const MENSAGEM: Readonly<Record<string, string>> = {
  nome: 'Informe o nome, de 2 a 80 caracteres.',
  email: 'Informe um e-mail válido.',
  perfil: 'Escolha o perfil.',
  filial_ids: 'Escolha a filial.',
};

function errosDe(erro: { issues: readonly { path: readonly (string | number)[] }[] }): ErrosFormulario {
  const saida: Record<string, string> = {};
  for (const i of erro.issues) {
    const campo = String(i.path[0] ?? 'nome');
    saida[campo === 'filial_ids' ? 'filial_id' : campo] = MENSAGEM[campo] ?? 'Confira este campo.';
  }
  return saida;
}

const corpoDoNovo = (v: ValoresFormulario) => ({ nome: v.nome ?? '', email: (v.email ?? '').trim(), perfil: v.perfil ?? '', filial_ids: v.filial_id ? [v.filial_id] : [] });

/** Novo usuário (RF-CORE-02): a API cria e manda a senha temporária por e-mail ao titular; a tela nunca mostra senha (RN-CORE-58). */
export const NOVO_USUARIO: TelaFormulario = {
  tipo: 'formulario',
  campos: [
    { nome: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true },
    { nome: 'email', rotulo: 'E-mail', tipo: 'texto', obrigatorio: true },
    { nome: 'perfil', rotulo: 'Perfil', tipo: 'selecao', obrigatorio: true, opcoes: OPCOES_PERFIL },
    { nome: 'filial_id', rotulo: 'Filial', tipo: 'cadastro', fonte: '/v1/cadastros/filiais', obrigatorio: true },
  ],
  validar: (v) => {
    const r = UsuarioCriar.safeParse(corpoDoNovo(v));
    return r.success ? {} : errosDe(r.error);
  },
  montar: (v) => {
    const r = UsuarioCriar.safeParse(corpoDoNovo(v));
    if (!r.success) throw new Error('formulário inválido');
    return r.data;
  },
  api: USUARIOS,
  depois: () => ROTA_USUARIOS,
  voltar: ROTA_USUARIOS,
  enviar: 'Criar',
  novaChave,
};

const POR_ID = `${USUARIOS}/:id`;
const ESCRITAS_USUARIO = [
  { metodo: 'PATCH', caminho: POR_ID },
  { metodo: 'POST', caminho: `${POR_ID}/inativar` },
  { metodo: 'POST', caminho: `${POR_ID}/reativar` },
  { metodo: 'POST', caminho: `${POR_ID}/excluir` },
  { metodo: 'POST', caminho: `${POR_ID}/redefinir-senha` },
  { metodo: 'POST', caminho: `${POR_ID}/senha-temporaria` },
] as const;

/** Ações da linha do usuário (só quem gerencia usuários; a API revalida). Inativo ganha "Reativar" no lugar de inativar e redefinir. */
export function acoesDoUsuario(l: Linha, perfil: Perfil): readonly AcaoVista[] {
  if (!pode(perfil, GERIR)) return [];
  const u = l as unknown as Usuario;
  const caminho = `${USUARIOS}/${u.id}`;
  const dados = { nome: u.nome, perfil: u.perfil, updated_at: u.updated_at };
  // T-0151, RN-CAD-21 (H5): "Transferir carteira" só no vendedor e só a quem pode mexer nessa carteira; para os demais a ação nem aparece (o 403 da API é só a defesa).
  const transferir: AcaoVista[] = podeTransferirCarteira({ perfil }, { perfil: u.perfil, superior: u.superior, gerente: u.gerente }) && u.ativo
    ? [{ id: 'transferir-carteira', rotulo: TEXTOS_TRANSFERIR_CARTEIRA.acao, metodo: 'POST', caminho: '', entrada: 'nenhum', rota: `${ROTA_USUARIOS}?${PARAM_TRANSFERIR}=${encodeURIComponent(u.id)}` }]
    : [];
  // RN-CORE-17: Inativar é reversível (Reativar) e Excluir é definitivo (some da lista e libera o e-mail); Excluir fica por último, em vermelho.
  const excluir: AcaoVista = {
    id: 'excluir', rotulo: 'Excluir', metodo: 'POST', caminho: `${caminho}/excluir`, entrada: 'confirmar', destrutivo: true, tituloDialogo: 'Excluir este usuário?',
    aviso: AVISO_USUARIO.excluir, rotuloConfirmar: 'Excluir', textoCarregando: 'Excluindo…', dados,
  };
  // RN-CORE-57: a temporária (24 h) vai ao e-mail, em paralelo à senha atual; só quem acessa o sistema e tem e-mail.
  const enviarSenha: AcaoVista[] = u.acessa_sistema !== false && u.email
    ? [{
      id: 'enviar-senha-temporaria', rotulo: 'Enviar senha temporária', metodo: 'POST', caminho: `${caminho}/senha-temporaria`, entrada: 'confirmar', tituloDialogo: 'Enviar senha temporária?',
      aviso: `Enviar para ${mascararEmail(u.email)}? ${AVISO_ENVIO_SENHA}`, rotuloConfirmar: 'Enviar', textoCarregando: 'Enviando…', avisoSucesso: AVISO_SENHA_ENVIADA, dados,
    }]
    : [];
  if (!u.ativo) {
    return [{ id: 'reativar', rotulo: 'Reativar', metodo: 'POST', caminho: `${caminho}/reativar`, entrada: 'confirmar', tituloDialogo: 'Reativar este usuário?', aviso: AVISO_USUARIO.reativar, rotuloConfirmar: 'Reativar', textoCarregando: 'Reativando…', dados }, excluir];
  }
  return [
    ...transferir,
    ...enviarSenha,
    {
      id: 'redefinir-senha', rotulo: 'Redefinir senha', metodo: 'POST', caminho: `${caminho}/redefinir-senha`, entrada: 'confirmar', tituloDialogo: 'Redefinir a senha?',
      aviso: 'A senha atual deixa de valer e a pessoa recebe uma temporária por e-mail.', rotuloConfirmar: 'Redefinir senha', textoCarregando: 'Redefinindo…', avisoSucesso: AVISO_SENHA_ENVIADA, dados,
    },
    {
      id: 'inativar', rotulo: 'Inativar', metodo: 'POST', caminho: `${caminho}/inativar`, entrada: 'confirmar', tituloDialogo: 'Inativar este usuário?',
      aviso: AVISO_USUARIO.inativar, rotuloConfirmar: 'Inativar', textoCarregando: 'Inativando…', dados,
    },
    excluir,
  ];
}

/** As ações que sobram no menu (Reativar, Redefinir senha, Inativar e Excluir) só confirmam, sem corpo; Editar e Transferir carteira abrem janelas. */
export function validarAcaoUsuario(_a: AcaoVista, _e: EntradaAcao): ResultadoAcao {
  return { ok: true };
}

/** Filtros da lista (ADR 0025): os da consulta da API (`ListaUsuariosConsulta`) e a situação. Superior = supervisores do resumo da empresa (a API filtra pela equipe). */
const FILTROS_USUARIOS = [
  { chave: 'perfil', rotulo: 'Perfil', tipo: 'selecao', opcoes: OPCOES_PERFIL_USUARIO },
  { chave: 'superior_id', rotulo: 'Superior', tipo: 'cadastro', fonte: '/v1/core/usuarios/resumo?perfil=supervisor' },
  { chave: 'acessa_sistema', rotulo: 'Acessa o sistema', tipo: 'selecao', opcoes: [{ valor: 'true', rotulo: 'Sim' }, { valor: 'false', rotulo: 'Não' }] },
  { chave: 'inativos', rotulo: 'Situação', tipo: 'selecao', vazio: 'Só ativos', opcoes: [{ valor: 'true', rotulo: 'Ativos e inativos' }] },
] as const;

/** Leituras que a janela do usuário e a da carteira pedem pelo `ler` (o servidor só atende as declaradas): hierarquia e carteira. */
const LEITURAS_USUARIO = [
  { caminho: `${USUARIOS}/:id/superiores-validos`, schema: ListaSuperioresValidos },
  { caminho: `${USUARIOS}/:id/historico-superior`, schema: PaginaHistoricoSuperior, comConsulta: true },
  ...LEITURAS_CARTEIRA,
] as const;


export const LISTA_USUARIOS: TelaLista = {
  tipo: 'lista',
  pagina: paginaUsuarios as unknown as TelaLista['pagina'],
  rotuloBusca: 'Nome ou e-mail',
  filtrosTela: FILTROS_USUARIOS,
  colunas: () => colunasDoModulo(COLUNAS_USUARIOS),
  // A coluna "Acessa o sistema" do core sai em minúscula ("sim", "não"); a tela mostra "Sim" e "Não", como as demais colunas.
  linha: (item, fuso) => {
    const l = linhaUsuario(item as unknown as Usuario, fuso);
    return { ...l, acessa_sistema: capitalizada(l.acessa_sistema ?? '') };
  },
  selos: (item) => {
    const u = item as unknown as Usuario;
    return { situacao: [{ texto: ROTULOS_SITUACAO_USUARIO[u.situacao], tom: tomAmarelo(TOM_SITUACAO_USUARIO[u.situacao]) }] };
  },
  novo: { rota: ROTA_USUARIO_NOVO, rotulo: 'Novo usuário', criar: GERIR },
  nomeDoRegistro: (l) => String(l.nome ?? ''),
  acaoDaLinha: {
    // T-0147: "Editar" à vista e o "Ações ▾" com o resto (Reativar ou Redefinir senha e Inativar, e Excluir por último). Sem Duplicar: usuário é pessoa.
    acao: () => null,
    maisAcoes: (l, perfil) => acoesDoUsuario(l, perfil),
    validarAcao: validarAcaoUsuario,
    // Escritas do menu da linha, do PATCH e da carteira da janela do usuário (o POST do "novo" vem do formulário `NOVO_USUARIO`).
    escritas: [...ESCRITAS_USUARIO, ...ESCRITAS_CARTEIRA],
    leituras: LEITURAS_USUARIO,
    novaChave,
  },
  // Janela própria (T-0151): Editar e "+ Novo" abrem `JanelaDoUsuario` (abas Dados cadastrais e Carteira) por `?editar=<id>` e `?novo=1`; sem Duplicar.
  cadastro: { editar: (l) => `${ROTA_USUARIOS}?editar=${encodeURIComponent(String(l.id))}`, janela: { nome: 'usuário', salvo: TEXTOS_JANELA_USUARIO.salvo }, janelaPropria: true, permissoes: { editar: GERIR } },
};

// ---- Licenças e auditoria (só leitura, com CSV) ----

export const LISTA_LICENCAS: TelaLista = {
  tipo: 'lista',
  pagina: paginaLicencas as unknown as TelaLista['pagina'],
  filtrosTela: [],
  colunas: () => colunasDoModulo(paginaLicencas.colunas, { ativo: 'status' }),
  linha: (item, fuso) => linhaLicenca(item as unknown as Licenca, fuso),
  // Ativa, Inativa ou Vencida (RN-CORE-02), com o vocabulário do core; "Vencida" é o único em âmbar.
  selos: (item) => {
    const s = situacaoDaLicenca(item as unknown as Licenca, new Date());
    return { ativo: [{ texto: ROTULO_SITUACAO_LICENCA[s], tom: tomAmarelo(tomDaLicenca(s)) }] };
  },
};

/** Opções do filtro de entidade: os rótulos do core (RD-2419), um por texto (carga e carga_portal dizem o mesmo), com a chave da primeira. */
const OPCOES_ENTIDADE_AUDITORIA = [...new Map(Object.entries(ROTULO_ENTIDADE_AUDITORIA).map(([valor, rotulo]) => [rotulo, { valor, rotulo }] as const)).values()];

/** `de` e `ate` chegam à API como datetime ISO completo (início e fim do dia no fuso da empresa); a tela guarda só o dia na URL. */
export const LISTA_AUDITORIA: TelaLista = {
  tipo: 'lista',
  pagina: paginaAuditoria as unknown as TelaLista['pagina'],
  filtrosTela: [
    { chave: 'entidade', rotulo: 'Entidade', tipo: 'selecao', vazio: 'Todas', opcoes: OPCOES_ENTIDADE_AUDITORIA },
    { chave: 'usuario', rotulo: 'Usuário', tipo: 'texto' },
    { chave: 'de', rotulo: 'De', tipo: 'data', instante: 'inicio' },
    { chave: 'ate', rotulo: 'Até', tipo: 'data', instante: 'fim' },
  ],
  colunas: () => colunasDoModulo(paginaAuditoria.colunas, { ocorrido_em: 'data' }),
  linha: (item, fuso) => linhaAuditoria(item as unknown as AuditoriaItemLista, fuso),
};

export const TELAS_CORE: Readonly<Record<string, TelaDescrita>> = {
  [ROTA_USUARIOS]: LISTA_USUARIOS,
  [ROTA_USUARIO_NOVO]: NOVO_USUARIO,
  [ROTA_LICENCAS]: LISTA_LICENCAS,
  [ROTA_AUDITORIA]: LISTA_AUDITORIA,
};

// ---- Perfis e permissões (quadro só de leitura) ----

export interface MatrizDePerfis {
  perfis: readonly { perfil: Perfil; rotulo: string }[];
  grupos: readonly { modulo: string; rotulo: string; linhas: readonly { acao: string; por_perfil: readonly boolean[] }[] }[];
}

/** Permissões por perfil, agrupadas por módulo (prefixo da ação) e em ordem alfabética: uma linha por ação, uma coluna por perfil. */
export function matrizDePerfis(itens: readonly PerfilComAcoes[]): MatrizDePerfis {
  const perfis = itens.map((i) => ({ perfil: i.perfil, rotulo: ROTULOS_PERFIL[i.perfil] ?? i.perfil }));
  const acoes = [...new Set(itens.flatMap((i) => i.acoes))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const porModulo = new Map<string, { acao: string; por_perfil: boolean[] }[]>();
  for (const acao of acoes) {
    const modulo = acao.split('.')[0] ?? acao;
    const linhas = porModulo.get(modulo) ?? [];
    linhas.push({ acao, por_perfil: itens.map((i) => i.acoes.includes(acao)) });
    porModulo.set(modulo, linhas);
  }
  return { perfis, grupos: [...porModulo].map(([modulo, linhas]) => ({ modulo, rotulo: ROTULO_MODULO[modulo] ?? modulo, linhas })) };
}

// ---- Ambiente fiscal (só exibição: a troca para produção NÃO tem botão no BKO, RN-CORE-08) ----

export { quadroEmpresaFiscal };
