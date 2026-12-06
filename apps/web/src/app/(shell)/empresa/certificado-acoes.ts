'use server';
import { CertificadoEnviar, CertificadoResumo } from '@macuxierp/core/contracts';
import { pode } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ApiIndisponivel, NaoAutenticado, escreverMultipart } from '@/lib/api';
import { SESSAO_EXPIRADA, resultadoDaResposta } from '@/lib/descritor/escrita';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { SEM_RESPOSTA } from '@/lib/textos';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';

const LIMITE_PFX_BYTES = 50 * 1024;

export type ResultadoEnviarCertificado =
  | { ok: true; certificado: CertificadoResumo }
  | { ok: false; mensagem: string; campos?: Record<string, string>; definitivo?: boolean };

/**
 * Envia o certificado digital A1 (`.pfx` / `.p12`) da filial para `POST /v1/core/certificados` (T-0082 / RF-CORE-04).
 * A API valida permissão (`core.certificado.gerir`), abertura do PFX, cadeia ICP-Brasil em produção (`T-0079`) e
 * cifra o arquivo e a senha no cofre (`RN-CORE-06`). Nunca registra arquivo nem senha em log.
 */
export async function enviarCertificadoBkoAcao(formData: FormData): Promise<ResultadoEnviarCertificado> {
  const { eu } = await contexto();
  if (!pode(eu.usuario.perfil, 'core.certificado.gerir')) {
    return { ok: false, mensagem: 'Seu perfil não pode enviar certificado A1.' };
  }

  const filial_id = String(formData.get('filial_id') ?? '').trim();
  const senha = String(formData.get('senha') ?? '');
  const arquivo = formData.get('arquivo');

  const validado = CertificadoEnviar.safeParse({ filial_id, senha });
  if (!validado.success) {
    const campos: Record<string, string> = {};
    for (const issue of validado.error.issues) {
      const k = String(issue.path[0] ?? 'filial_id');
      campos[k] = k === 'filial_id' ? 'Escolha a filial.' : 'Informe a senha do certificado.';
    }
    return { ok: false, mensagem: 'Confira os campos destacados.', campos, definitivo: true };
  }

  if (!(arquivo instanceof File) || arquivo.size === 0) {
    return {
      ok: false,
      mensagem: 'Selecione o arquivo do certificado (.pfx ou .p12).',
      campos: { arquivo: 'Selecione o arquivo .pfx ou .p12.' },
      definitivo: true,
    };
  }
  if (arquivo.size > LIMITE_PFX_BYTES) {
    return {
      ok: false,
      mensagem: 'O arquivo do certificado ultrapassa o limite de 50 KB.',
      campos: { arquivo: 'Arquivo acima de 50 KB.' },
      definitivo: true,
    };
  }

  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, mensagem: SESSAO_EXPIRADA };

  const envio = new FormData();
  envio.set('filial_id', validado.data.filial_id);
  envio.set('senha', validado.data.senha);
  envio.set('arquivo', arquivo, arquivo.name || 'certificado.pfx');

  try {
    const r = await escreverMultipart('/v1/core/certificados', envio, acesso);
    if (r.ok) {
      const resumo = CertificadoResumo.safeParse(r.corpo);
      revalidatePath('/empresa/dados-cadastrais/certificado');
      revalidatePath('/core/empresa/certificado');
      if (resumo.success) return { ok: true, certificado: resumo.data };
      return { ok: false, mensagem: 'Certificado enviado, mas a resposta da API veio fora do contrato.' };
    }
    const erro = resultadoDaResposta(r.status, false, r.corpo);
    if (!erro.ok) {
      return {
        ok: false,
        mensagem: erro.mensagem,
        ...(erro.campos ? { campos: erro.campos } : {}),
        ...(erro.definitivo !== undefined ? { definitivo: erro.definitivo } : {}),
      };
    }
    return { ok: false, mensagem: 'Não foi possível enviar o certificado.' };
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    throw e;
  }
}
