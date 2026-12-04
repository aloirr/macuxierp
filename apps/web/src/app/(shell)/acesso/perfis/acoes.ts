'use server';
import {
  PerfilAcessoCriar,
  PerfilAcessoEditar,
  PerfilAcessoSituacao,
  type PerfilAcessoCriar as DadosPerfilAcesso,
} from '@macuxierp/core/contracts';
import { PADRAO_UUID, pode } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ApiIndisponivel, NaoAutenticado, escreverJson } from '@/lib/api';
import { SESSAO_EXPIRADA } from '@/lib/descritor/escrita';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { SEM_RESPOSTA } from '@/lib/textos';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';

const ROTA_PERFIS_PUBLICA = '/acesso/perfis';
const BASE_API = '/v1/core/perfis-acesso';

export type ResultadoPerfilAcessoAcao =
  | { ok: true }
  | { ok: false; erro: string; campos?: Record<string, string>; chaveNova?: boolean };

function camposZod(issues: readonly { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const campos: Record<string, string> = {};
  for (const i of issues) {
    const k = String(i.path[0] ?? '');
    if (k && !campos[k]) campos[k] = i.message;
  }
  return campos;
}

function extrairErroApi(status: number, corpo: unknown): ResultadoPerfilAcessoAcao {
  const j = corpo as { mensagem?: unknown; campos?: Record<string, unknown> } | null;
  const msg = typeof j?.mensagem === 'string' && j.mensagem.trim() && j.mensagem.length <= 240 ? j.mensagem.trim() : '';
  const campos: Record<string, string> = {};
  if (j?.campos && typeof j.campos === 'object') {
    for (const [k, v] of Object.entries(j.campos)) {
      if (typeof v === 'string' && v.trim()) campos[k] = v.trim();
    }
  }
  const transitorio = status >= 500 || status === 408 || status === 429;
  const padrao =
    status === 403 ? 'Seu perfil não tem permissão para alterar perfis de acesso.'
    : status === 404 ? 'Perfil de acesso não encontrado.'
    : status === 409 ? 'Já existe um perfil com este nome ou há usuários vinculados.'
    : status === 422 ? 'Esta alteração não é permitida pelas regras do perfil.'
    : status === 400 ? 'Confira os dados preenchidos.'
    : 'Não foi possível concluir agora. Tente de novo em instantes.';
  return {
    ok: false,
    erro: msg || padrao,
    ...(Object.keys(campos).length > 0 ? { campos } : {}),
    ...(!transitorio ? { chaveNova: true } : {}),
  };
}

async function autorizar(): Promise<{ ok: true; acesso: string } | { ok: false; erro: string; chaveNova?: boolean }> {
  const { eu } = await contexto();
  const temCore = eu.modulos.some((m) => m.id === 'core');
  if (!temCore || !pode(eu.usuario.perfil, 'core.usuario.gerir')) {
    return { ok: false, erro: 'Seu perfil ou a licença da empresa não permitem gerir perfis de acesso.', chaveNova: true };
  }
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, erro: SESSAO_EXPIRADA, chaveNova: true };
  return { ok: true, acesso };
}

async function executar(
  metodo: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  caminho: string,
  corpo: unknown,
  idempotencia?: string,
): Promise<ResultadoPerfilAcessoAcao> {
  try {
    const auth = await autorizar();
    if (!auth.ok) return { ok: false, erro: auth.erro, ...(auth.chaveNova ? { chaveNova: true } : {}) };
    const r = await escreverJson(metodo, caminho, corpo, auth.acesso, idempotencia ? { idempotencia } : {});
    if (r.ok) {
      revalidatePath(ROTA_PERFIS_PUBLICA);
      return { ok: true };
    }
    return extrairErroApi(r.status, r.corpo);
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, erro: SESSAO_EXPIRADA, chaveNova: true };
    if (e instanceof ApiIndisponivel) return { ok: false, erro: SEM_RESPOSTA };
    throw e;
  }
}

export async function criarPerfilAcessoAcao(entrada: DadosPerfilAcesso, chave: string): Promise<ResultadoPerfilAcessoAcao> {
  const p = PerfilAcessoCriar.safeParse(entrada);
  if (!p.success) {
    return { ok: false, erro: p.error.issues[0]?.message ?? 'Confira os dados do perfil.', campos: camposZod(p.error.issues), chaveNova: true };
  }
  return executar('POST', BASE_API, p.data, chave);
}

export async function editarPerfilAcessoAcao(id: string, entrada: DadosPerfilAcesso, chave: string): Promise<ResultadoPerfilAcessoAcao> {
  if (!PADRAO_UUID.test(id)) return { ok: false, erro: 'Perfil inválido.', chaveNova: true };
  const p = PerfilAcessoEditar.safeParse(entrada);
  if (!p.success) {
    return { ok: false, erro: p.error.issues[0]?.message ?? 'Confira os dados do perfil.', campos: camposZod(p.error.issues), chaveNova: true };
  }
  return executar('PUT', `${BASE_API}/${id}`, p.data, chave);
}

export async function alterarSituacaoPerfilAcessoAcao(id: string, ativo: boolean, chave: string): Promise<ResultadoPerfilAcessoAcao> {
  if (!PADRAO_UUID.test(id)) return { ok: false, erro: 'Perfil inválido.', chaveNova: true };
  const p = PerfilAcessoSituacao.safeParse({ ativo });
  if (!p.success) return { ok: false, erro: 'Situação inválida.', chaveNova: true };
  return executar('PATCH', `${BASE_API}/${id}/situacao`, p.data, chave);
}

export async function excluirPerfilAcessoAcao(id: string): Promise<ResultadoPerfilAcessoAcao> {
  if (!PADRAO_UUID.test(id)) return { ok: false, erro: 'Perfil inválido.', chaveNova: true };
  return executar('DELETE', `${BASE_API}/${id}`, undefined);
}
