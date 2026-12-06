'use server';
import {
  FichaAssinaturaSchema,
  TrocarPlanoSchema,
  type FichaAssinatura,
  type TrocarPlanoEntrada,
} from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { ApiIndisponivel, NaoAutenticado, escreverJson } from '@/lib/api';
import { COOKIE_ACESSO } from '@/lib/sessao';

export type ResultadoAssinaturaBko =
  | { ok: true; valor: FichaAssinatura }
  | { ok: false; erro: string };

const RespostaAssinaturaSchema = z.object({ assinatura: FichaAssinaturaSchema });

/**
 * PUT /v1/core/assinatura (0135): ajusta adicionais (steppers sem mudar o plano) ou troca plano no BKO.
 * Somente administrador (`core.licenca.ver`); a API revalida RN-PLA-05 e o banco confere com FOR UPDATE.
 */
export async function alterarAssinaturaBkoAcao(entrada: TrocarPlanoEntrada): Promise<ResultadoAssinaturaBko> {
  const p = TrocarPlanoSchema.safeParse(entrada);
  if (!p.success) return { ok: false, erro: 'Confira o plano, o ciclo e os adicionais informados.' };
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, erro: 'Sessão expirada. Entre novamente.' };
  try {
    const r = await escreverJson('PUT', '/v1/core/assinatura', p.data, acesso);
    if (!r.ok) {
      const msg = (r.corpo as { mensagem?: unknown } | null)?.mensagem;
      return {
        ok: false,
        erro: typeof msg === 'string' && msg.trim() ? msg.trim() : 'Não foi possível salvar as alterações de licenças agora.',
      };
    }
    const parsed = RespostaAssinaturaSchema.safeParse(r.corpo);
    if (!parsed.success) return { ok: false, erro: 'Resposta fora do contrato ao salvar licenças.' };
    revalidatePath('/empresa/licencas');
    return { ok: true, valor: parsed.data.assinatura };
  } catch (e) {
    if (e instanceof NaoAutenticado) return { ok: false, erro: 'Sessão expirada. Entre novamente.' };
    if (e instanceof ApiIndisponivel) return { ok: false, erro: 'Serviço indisponível no momento. Tente novamente.' };
    return { ok: false, erro: 'Não foi possível salvar as alterações de licenças agora.' };
  }
}
