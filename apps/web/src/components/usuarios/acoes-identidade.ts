'use server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { buscarRegistro, escreverJson } from '@/lib/api';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';

const ContextoSubdominioSchema = z.object({
  slug_subdominio: z.string().nullable().optional(),
  dominio_completo: z.string().nullable().optional(),
});

export interface ContextoSubdominioUsuario {
  slug_subdominio: string | null;
  dominio_completo: string | null;
}

export interface VerificacaoIdentidadeUsuario {
  encontrada: boolean;
  sistema?: 'erp' | 'fdv';
  nome?: string;
  mensagem?: string;
}

async function tokenBko(): Promise<string | null> {
  try {
    await contexto();
    return (await cookies()).get(COOKIE_ACESSO)?.value ?? null;
  } catch {
    return null;
  }
}

export async function lerSubdominioUsuarioAcao(): Promise<ContextoSubdominioUsuario> {
  const token = await tokenBko();
  if (!token) return { slug_subdominio: null, dominio_completo: null };
  try {
    const r = await buscarRegistro('/v1/core/usuarios/contexto-subdominio', ContextoSubdominioSchema, token, 'subdominio-usuario');
    if (r) {
      return {
        slug_subdominio: r.slug_subdominio ?? null,
        dominio_completo: r.dominio_completo ?? null,
      };
    }
  } catch {
    // fallback silencioso
  }
  return { slug_subdominio: null, dominio_completo: null };
}

export async function verificarIdentidadeUsuarioAcao(email: string): Promise<VerificacaoIdentidadeUsuario> {
  const token = await tokenBko();
  if (!token) return { encontrada: false };
  try {
    const r = await escreverJson('POST', '/v1/core/usuarios/verificar-identidade', { email: email.trim().toLowerCase() }, token);
    if (r.ok && r.corpo && typeof r.corpo === 'object') {
      const d = r.corpo as { encontrada?: unknown; sistema?: unknown; nome?: unknown; mensagem?: unknown };
      if (d.encontrada === true) {
        return {
          encontrada: true,
          sistema: d.sistema === 'erp' || d.sistema === 'fdv' ? d.sistema : 'fdv',
          nome: typeof d.nome === 'string' ? d.nome : undefined,
          mensagem: typeof d.mensagem === 'string' ? d.mensagem : undefined,
        };
      }
    }
  } catch {
    // fallback silencioso
  }
  return { encontrada: false };
}

export async function liberarAcessoUsuarioAcao(entrada: {
  email: string;
  perfil: string;
  filial_ids: string[];
}): Promise<{ ok: boolean; mensagem: string }> {
  const token = await tokenBko();
  if (!token) return { ok: false, mensagem: 'Sessão expirada. Entre novamente.' };
  try {
    const r = await escreverJson('POST', '/v1/core/usuarios/liberar-acesso', entrada, token);
    if (r.ok) return { ok: true, mensagem: 'Acesso liberado no Macuxi ERP.' };
    const corpo = r.corpo as { mensagem?: unknown } | null;
    return {
      ok: false,
      mensagem: typeof corpo?.mensagem === 'string' ? corpo.mensagem : 'Não foi possível liberar o acesso.',
    };
  } catch {
    return { ok: false, mensagem: 'Não foi possível liberar o acesso.' };
  }
}
