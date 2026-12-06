import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { Licenca } from '@macuxierp/core/contracts';
import {
  FichaAssinaturaSchema,
  ListaPlanosSchema,
  type FichaAssinatura,
  type ModuloId,
  type Plano,
} from '@macuxierp/platform-sdk';
import { montarLinhasBko } from '@/components/licencas/modelo-licencas';
import { TelaLicencas } from '@/components/licencas/tela-licencas';
import { getValidado } from '@/lib/api';
import { MANIFESTOS } from '@/lib/manifestos';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';

export const metadata: Metadata = { title: 'Licenças' };

async function lerLicencasBko(): Promise<Map<ModuloId, { ativo: boolean; validoAte: string | null }> | null> {
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return null;
  try {
    const r = await getValidado('/v1/core/licencas', z.object({ itens: z.array(Licenca) }), acesso, 'licencas', true);
    return new Map(r.itens.map((l) => [l.modulo, { ativo: l.ativo, validoAte: l.valido_ate }]));
  } catch {
    return null;
  }
}

async function assinaturaAtual(): Promise<FichaAssinatura | null> {
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return null;
  try {
    const r = await getValidado('/v1/core/assinatura', z.object({ assinatura: FichaAssinaturaSchema.nullable() }), acesso, 'assinatura', true);
    return r.assinatura;
  } catch {
    return null;
  }
}

async function listarPlanosBko(): Promise<Plano[]> {
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return [];
  try {
    const r = await getValidado('/v1/core/planos', ListaPlanosSchema, acesso, 'planos', true);
    return r.planos;
  } catch {
    return [];
  }
}

/** Empresa › Licenças no BKO: mesma tabela Modelo 1, steppers de adicionais (+15%) e bloco de 4 KPIs compartilhados com o Superadmin. */
export default async function Licencas() {
  const { eu } = await contexto();
  const [lidas, assinatura, planos] = await Promise.all([lerLicencasBko(), assinaturaAtual(), listarPlanosBko()]);
  const vigentes = new Set<ModuloId>(eu.modulos.map((m) => m.id));
  const entradas = MANIFESTOS.filter((m) => m.id !== 'core').flatMap((m) => {
    const l = lidas ? lidas.get(m.id) : vigentes.has(m.id) ? { ativo: true, validoAte: undefined } : undefined;
    return l ? [{ modulo: m.id, ativo: l.ativo, validoAte: l.validoAte }] : [];
  });
  const linhas = montarLinhasBko({ licencas: entradas, assinatura });
  const modulosAtivos = entradas.filter((e) => e.ativo).map((e) => e.modulo);
  const podeGerir = eu.usuario?.perfil === 'administrador';

  return (
    <TelaLicencas
      modo="bko"
      fuso={eu.empresa.fuso}
      linhas={linhas}
      assinatura={assinatura}
      planos={planos}
      modulosAtivos={modulosAtivos}
      podeVerUsuarios={podeGerir}
      editavel={podeGerir}
    />
  );
}
