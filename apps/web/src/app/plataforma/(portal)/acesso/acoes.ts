'use server';
import { CAMPO_SENHA_CONFIRMACAO, CriarUsuarioEquipeEntrada, EditarUsuarioEquipeEntrada, PADRAO_UUID, SituacaoUsuarioEquipeEntrada } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { criarUsuarioEquipe, editarUsuarioEquipe, enviarSenhaTemporariaEquipe, situacaoUsuarioEquipe } from '@/lib/config/api';
import { EQUIPE_NAO_ENCONTRADA, USUARIO_DADO_RECUSADO } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { executarConfig, falha } from '@/lib/config/executar';

/**
 * Acesso da equipe na Plataforma (T-0140-B, T-0165). Cada ação refaz a validação do contrato (a API revalida de novo, regra 2 e ADR 0012) e
 * nunca decide permissão: o 403 da API vale. Não existe mais senha provisória na tela: a conta nasce e a senha temporária vai ao e-mail do
 * titular (`email_enviado`, RN-CORE-57). A `senha_confirmacao` de quem edita só vai no corpo do editar que troca o e-mail e nunca a log.
 */
const atualizar = () => revalidatePath(ROTA_ACESSO);

const MSG: Readonly<Record<string, string>> = {
  nome: 'Informe o nome, de 2 a 80 caracteres.',
  email: 'E-mail inválido. Confira o endereço.',
  perfil: 'Escolha o perfil.',
  [CAMPO_SENHA_CONFIRMACAO]: 'Informe a sua senha para trocar o e-mail.',
};
const camposDe = (erro: { issues: readonly { path: readonly (string | number)[] }[] }): Record<string, string> =>
  Object.fromEntries(erro.issues.map((i) => [String(i.path[0] ?? 'nome'), MSG[String(i.path[0])] ?? 'Confira este campo.']));
const invalido = (erro: Parameters<typeof camposDe>[0]) => falha(USUARIO_DADO_RECUSADO, camposDe(erro));

export async function criarEquipeAcao(entrada: { nome: string; email: string; perfil: string }, chave: string) {
  const p = CriarUsuarioEquipeEntrada.safeParse({ nome: entrada.nome, email: entrada.email.trim(), perfil: entrada.perfil });
  if (!p.success) return invalido(p.error);
  const r = await executarConfig('equipe_criar', (t) => criarUsuarioEquipe(t, p.data, chave));
  if (r.ok) atualizar();
  return r;
}

export async function editarEquipeAcao(id: string, entrada: { nome?: string; perfil?: string; email?: string; senha_confirmacao?: string }) {
  if (!PADRAO_UUID.test(id)) return falha(EQUIPE_NAO_ENCONTRADA);
  const p = EditarUsuarioEquipeEntrada.safeParse(entrada.email === undefined ? entrada : { ...entrada, email: entrada.email.trim() });
  if (!p.success) return invalido(p.error);
  const r = await executarConfig('equipe', (t) => editarUsuarioEquipe(t, id, p.data));
  if (r.ok) atualizar();
  return r;
}

export async function situacaoEquipeAcao(id: string, ativo: boolean) {
  if (!PADRAO_UUID.test(id)) return falha(EQUIPE_NAO_ENCONTRADA);
  const p = SituacaoUsuarioEquipeEntrada.safeParse({ ativo });
  if (!p.success) return invalido(p.error);
  const r = await executarConfig('equipe', (t) => situacaoUsuarioEquipe(t, id, p.data));
  if (r.ok) atualizar();
  return r;
}

/** RN-CORE-57: manda a senha temporária (24 h) ao e-mail do titular; a resposta não traz a senha. */
export async function enviarSenhaTemporariaAcao(id: string) {
  if (!PADRAO_UUID.test(id)) return falha(EQUIPE_NAO_ENCONTRADA);
  const r = await executarConfig('equipe_senha', (t) => enviarSenhaTemporariaEquipe(t, id));
  if (r.ok) atualizar();
  return r;
}
