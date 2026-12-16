'use server';
import { UsuarioConfigCriar, UsuarioConfigEditar, UsuarioConfigEditarEnvio } from '@macuxierp/core/contracts';
import { PADRAO_UUID } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { criarUsuario, editarUsuario, enviarSenhaTemporariaUsuario, excluirUsuario, inativarUsuario, reativarUsuario, redefinirSenhaUsuario } from '@/lib/config/api';
import { USUARIO_DADO_RECUSADO, USUARIO_NAO_ENCONTRADO } from '@/lib/config/erros';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';

/**
 * Usuários da empresa na Config (v0.3.29, RN-CORE-01, RN-CORE-17). Cada ação refaz a validação do contrato (a API revalida de novo,
 * regra 2) e a tela só obedece a `acoes` e `ultimo_admin_ativo` da linha. RN-CORE-58: nenhuma resposta traz senha (`email_enviado`); a
 * `senha_confirmacao` de quem edita só vai no editar que troca o e-mail (RN-CORE-56) e nunca a log. A repetição da Idempotency-Key dá 409.
 */
const atualizar = (id: string) => revalidatePath(`/plataforma/empresas/${id}`);
const semUsuario = () => falha(USUARIO_NAO_ENCONTRADO);

/** Mensagens de campo em português (o texto do Zod é em inglês). */
const MSG: Readonly<Record<string, string>> = {
  nome: 'Informe o nome, de 2 a 80 caracteres.',
  email: 'E-mail inválido. Confira o endereço.',
  data_nascimento: 'Informe a data de nascimento no formato DD/MM/AAAA.',
  email_recuperacao: 'Informe um e-mail de recuperação válido e diferente do e-mail de acesso.',
  perfil: 'Escolha o perfil.',
  filial_ids: 'Escolha ao menos uma filial.',
};
const camposDe = (erro: { issues: readonly { path: readonly (string | number)[] }[] }): Record<string, string> =>
  Object.fromEntries(erro.issues.map((i) => [String(i.path[0] ?? 'nome'), MSG[String(i.path[0])] ?? 'Confira este campo.']));
const invalido = (erro: Parameters<typeof camposDe>[0]) => falha(USUARIO_DADO_RECUSADO, camposDe(erro));

export async function criarUsuarioAcao(
  id: string,
  entrada: { nome: string; email: string; perfil: string; filial_ids?: string[]; data_nascimento?: string; email_recuperacao?: string },
  chave: string,
) {
  const p = UsuarioConfigCriar.safeParse({
    nome: entrada.nome,
    email: entrada.email.trim(),
    perfil: entrada.perfil,
    filial_ids: entrada.filial_ids ?? [],
    ...(entrada.data_nascimento !== undefined ? { data_nascimento: entrada.data_nascimento } : {}),
    ...(entrada.email_recuperacao !== undefined && entrada.email_recuperacao.trim() !== '' ? { email_recuperacao: entrada.email_recuperacao.trim().toLowerCase() } : {}),
  });
  if (!p.success) return invalido(p.error);
  const r = await executarConfig('usuario', (t) => criarUsuario(t, id, p.data, chave));
  if (r.ok) atualizar(id);
  return r;
}

export async function editarUsuarioAcao(
  id: string,
  usuario: string,
  entrada: {
    nome?: string;
    perfil?: string;
    filial_ids?: string[];
    email?: string;
    data_nascimento?: string | null;
    email_recuperacao?: string | null;
    senha_confirmacao?: string;
  },
) {
  if (!PADRAO_UUID.test(usuario)) return semUsuario();
  const { senha_confirmacao: senha, ...dados } = entrada;
  const p = UsuarioConfigEditar.safeParse(dados.email === undefined ? dados : { ...dados, email: dados.email.trim() });
  if (!p.success) return invalido(p.error);
  // RN-CORE-56: trocar o e-mail exige a senha de quem edita; sem ela nem chama a API (o 400 da API cai no mesmo campo).
  if (p.data.email !== undefined && !senha) return falha(USUARIO_DADO_RECUSADO, { senha_confirmacao: 'Informe sua senha para trocar o e-mail.' });
  const envio = UsuarioConfigEditarEnvio.safeParse(p.data.email !== undefined ? { ...p.data, senha_confirmacao: senha } : p.data);
  if (!envio.success) return invalido(envio.error);
  const r = await executarConfig('usuario', (t) => editarUsuario(t, id, usuario, envio.data));
  if (r.ok) atualizar(id);
  return r;
}

export async function redefinirSenhaUsuarioAcao(id: string, usuario: string, chave: string) {
  if (!PADRAO_UUID.test(usuario)) return semUsuario();
  const r = await executarConfig('usuario_senha', (t) => redefinirSenhaUsuario(t, id, usuario, chave));
  if (r.ok) atualizar(id);
  return r;
}

/** RN-CORE-57: manda ao titular a senha temporária de 24 h, em paralelo à senha atual; sem corpo e sem senha na resposta. */
export async function enviarSenhaTemporariaUsuarioAcao(id: string, usuario: string) {
  if (!PADRAO_UUID.test(usuario)) return semUsuario();
  const r = await executarConfig('usuario_senha', (t) => enviarSenhaTemporariaUsuario(t, id, usuario));
  if (r.ok) atualizar(id);
  return r;
}

export async function inativarUsuarioAcao(id: string, usuario: string) {
  if (!PADRAO_UUID.test(usuario)) return semUsuario();
  const r = await executarConfig('usuario', (t) => inativarUsuario(t, id, usuario));
  if (r.ok) atualizar(id);
  return r;
}

export async function reativarUsuarioAcao(id: string, usuario: string) {
  if (!PADRAO_UUID.test(usuario)) return semUsuario();
  const r = await executarConfig('usuario', (t) => reativarUsuario(t, id, usuario));
  if (r.ok) atualizar(id);
  return r;
}

export async function excluirUsuarioAcao(id: string, usuario: string): Promise<Resultado<{ id: string; situacao: 'excluido' }>> {
  if (!PADRAO_UUID.test(usuario)) return semUsuario();
  const r = await executarConfig('usuario', (t) => excluirUsuario(t, id, usuario));
  if (r.ok) atualizar(id);
  return r;
}
