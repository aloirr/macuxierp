'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  COOKIE_CONFIG,
  EMAIL_SUPORTE_TECNICO,
  SuporteChamadoEntrada,
  SuporteChamadoResposta,
} from '@macuxierp/platform-sdk';
import { ApiIndisponivel, buscarNaApi, usaApiFalsaAgora } from '@/lib/api';
import { tokenConfig } from '@/lib/config/sessao';
import { COOKIE_ACESSO } from '@/lib/sessao';
import { SEM_RESPOSTA } from '@/lib/textos';

export type ResultadoChamadoSuporte =
  | {
      ok: true;
      protocolo: string;
      email_destino: string;
      status_envio: 'enviado' | 'enfileirado' | 'pendente_smtp';
    }
  | {
      ok: false;
      erro: string;
      campos?: Record<string, string>;
    };

/** Envia chamado de Suporte Técnico para `POST /v1/suporte/chamados` (e-mail interno `suporte@macuxifdv.com.br`). */
export async function enviarChamadoSuporteAcao(entradaBruta: unknown): Promise<ResultadoChamadoSuporte> {
  const validado = SuporteChamadoEntrada.safeParse(entradaBruta);
  if (!validado.success) {
    const campos: Record<string, string> = {};
    for (const issue of validado.error.issues) {
      const k = String(issue.path[0] ?? 'geral');
      if (!campos[k]) campos[k] = issue.message;
    }
    return {
      ok: false,
      erro: validado.error.issues[0]?.message ?? 'Revise os campos obrigatórios antes de enviar.',
      campos,
    };
  }

  if (usaApiFalsaAgora()) {
    return {
      ok: true,
      protocolo: `SUP-DEMO-${Date.now().toString().slice(-6)}`,
      email_destino: EMAIL_SUPORTE_TECNICO,
      status_envio: 'enviado',
    };
  }

  const jar = await cookies();
  const acesso = jar.get(COOKIE_ACESSO)?.value;
  const cfg = await tokenConfig();
  if (!acesso && !cfg) redirect('/sessao/renovar');

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (acesso) headers.authorization = `Bearer ${acesso}`;
  else if (cfg) headers.cookie = `${COOKIE_CONFIG}=${cfg}`;

  try {
    const r = await buscarNaApi('/v1/suporte/chamados', {
      method: 'POST',
      headers,
      body: JSON.stringify(validado.data),
    });
    if (r.status === 401) redirect('/sessao/renovar');
    const corpo = (await r.json().catch(() => null)) as { mensagem?: string; detalhes?: Record<string, string> } | null;
    if (!r.ok) {
      return {
        ok: false,
        erro: corpo?.mensagem ?? 'Não foi possível enviar o chamado de suporte agora.',
        ...(corpo?.detalhes ? { campos: corpo.detalhes } : {}),
      };
    }
    const resp = SuporteChamadoResposta.parse(corpo);
    return {
      ok: true,
      protocolo: resp.protocolo,
      email_destino: resp.email_destino,
      status_envio: resp.status_envio,
    };
  } catch (e) {
    if (e instanceof ApiIndisponivel) return { ok: false, erro: SEM_RESPOSTA };
    throw e;
  }
}
