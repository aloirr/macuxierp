'use server';
import { EmpresaEditar } from '@macuxierp/core/contracts';
import { pode } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ApiIndisponivel, NaoAutenticado, escreverJson } from '@/lib/api';
import { SESSAO_EXPIRADA, resultadoDaResposta, type ResultadoEscrita } from '@/lib/descritor/escrita';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { SEM_RESPOSTA } from '@/lib/textos';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';

export interface PedidoEditarEmpresaBko {
  razao_social: string;
  nome_fantasia: string | null;
  ie: string | null;
  updated_at?: string;
  idempotencia: string;
}

/**
 * Grava os dados cadastrais da empresa no BKO (`PATCH /v1/core/empresa`, RF-CORE-01).
 * A API revalida perfil (`core.empresa.editar`), tenant e token de concorrência (`updated_at`).
 */
export async function salvarEmpresaBkoAcao(p: PedidoEditarEmpresaBko): Promise<ResultadoEscrita> {
  if (typeof p.idempotencia !== 'string' || p.idempotencia.length < 8 || p.idempotencia.length > 100) {
    return { ok: false, mensagem: 'Ação não reconhecida.' };
  }
  const { eu } = await contexto();
  if (!pode(eu.usuario.perfil, 'core.empresa.editar')) {
    return { ok: false, mensagem: 'Seu perfil não pode editar os dados da empresa.' };
  }
  const parsed = EmpresaEditar.safeParse({
    razao_social: p.razao_social,
    nome_fantasia: p.nome_fantasia,
    ie: p.ie,
    ...(p.updated_at ? { updated_at: p.updated_at } : {}),
  });
  if (!parsed.success) {
    const campos: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const k = String(issue.path[0] ?? 'razao_social');
      campos[k] = k === 'razao_social' ? 'Informe a razão social (mínimo 2 caracteres).' : 'Confira este campo.';
    }
    return { ok: false, mensagem: 'Confira os campos destacados.', campos, definitivo: true };
  }
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, mensagem: SESSAO_EXPIRADA };
  try {
    const r = await escreverJson('PATCH', '/v1/core/empresa', parsed.data, acesso, { idempotencia: p.idempotencia });
    if (r.ok) revalidatePath('/empresa/dados-cadastrais');
    return resultadoDaResposta(r.status, r.ok, r.corpo);
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    throw e;
  }
}
