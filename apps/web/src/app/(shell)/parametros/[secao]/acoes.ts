'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ApiIndisponivel, NaoAutenticado, escreverJson } from '@/lib/api';
import { SESSAO_EXPIRADA, resultadoDaResposta, type ResultadoEscrita } from '@/lib/descritor/escrita';
import { DESCRITORES_PARAMETROS, caminhoDosParametros, motivoCorpoInvalido } from '@/lib/parametros-descritor';
import { PERFIL_DOS_PARAMETROS, rotaParametros } from '@/lib/parametros';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { SEM_RESPOSTA } from '@/lib/textos';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';

export interface PedidoParametros {
  /** `slug` da seção e módulo dono: só o que um descritor registrou vale; o caminho da API sai daí, nunca do cliente. */
  secao: string;
  modulo: string;
  /** Só os campos alterados (PUT parcial). */
  corpo: unknown;
  idempotencia: string;
}

/**
 * Grava os parâmetros de um módulo em uma seção (`PUT /v1/<módulo>/parametros/<seção>`, ADR 0026). Barreiras do shell: descritor registrado, perfil que
 * administra a empresa, licença do módulo e corpo só com campos do descritor. A API revalida perfil, tenant, licença e valores. Nada do corpo vai a log.
 */
export async function salvarParametros(p: PedidoParametros): Promise<ResultadoEscrita> {
  const descritor = DESCRITORES_PARAMETROS.find((d) => d.secao === p.secao && d.modulo === p.modulo);
  if (!descritor || typeof p.idempotencia !== 'string' || p.idempotencia.length < 8 || p.idempotencia.length > 100) return { ok: false, mensagem: 'Ação não reconhecida.' };
  const { eu } = await contexto();
  if (eu.usuario.perfil !== PERFIL_DOS_PARAMETROS || !eu.modulos.some((m) => m.id === descritor.modulo)) return { ok: false, mensagem: 'Seu perfil ou a licença da empresa não permitem esta ação.' };
  if (motivoCorpoInvalido(descritor, p.corpo)) return { ok: false, mensagem: 'Confira os valores e tente de novo.' };
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, mensagem: SESSAO_EXPIRADA };
  try {
    const r = await escreverJson('PUT', caminhoDosParametros(descritor.modulo, descritor.secao), p.corpo, acesso, { idempotencia: p.idempotencia });
    if (r.ok) revalidatePath(rotaParametros(descritor.secao));
    return resultadoDaResposta(r.status, r.ok, r.corpo);
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    throw e;
  }
}
