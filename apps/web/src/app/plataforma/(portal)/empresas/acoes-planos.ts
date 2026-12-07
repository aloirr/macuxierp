'use server';
import { MarcarIsencaoLicencaSchema, PADRAO_UUID, TrocarPlanoSchema, type IsencaoLicenca } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { marcarIsencaoLicencaPlataforma, trocarPlanoPlataforma } from '@/lib/config/api';
import { EMPRESA_NAO_ENCONTRADA, USUARIO_NAO_ENCONTRADO } from '@/lib/config/erros';
import { executarConfig, falha } from '@/lib/config/executar';

/** T-0054 (ADR 0022): ações de servidor de planos, troca de plano e isenção de licença. */
const atualizar = (id: string) => {
  revalidatePath('/plataforma');
  revalidatePath(`/plataforma/empresas/${id}`);
  revalidatePath('/plataforma/licencas');
  revalidatePath('/empresa/licencas');
};

export async function trocarPlanoAcao(
  empresaId: string,
  entrada: {
    plano_id: string;
    ciclo: 'mensal' | 'anual';
    adicionais: Record<string, number>;
    vendedores_fdv?: number | null;
    pedido_id?: string;
  },
) {
  if (!PADRAO_UUID.test(empresaId)) return falha(EMPRESA_NAO_ENCONTRADA);
  const p = TrocarPlanoSchema.safeParse(entrada);
  if (!p.success) return falha('Confira o plano, o ciclo e os adicionais informados.');
  const r = await executarConfig('planos', (t) => trocarPlanoPlataforma(t, empresaId, p.data));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function marcarIsencaoLicencaAcao(
  empresaId: string,
  usuarioId: string,
  isencao: IsencaoLicenca | null,
) {
  if (!PADRAO_UUID.test(empresaId)) return falha(EMPRESA_NAO_ENCONTRADA);
  if (!PADRAO_UUID.test(usuarioId)) return falha(USUARIO_NAO_ENCONTRADO);
  const p = MarcarIsencaoLicencaSchema.safeParse({ isencao_licenca: isencao });
  if (!p.success) return falha('Tipo de isenção inválido.');
  const r = await executarConfig('planos', (t) =>
    marcarIsencaoLicencaPlataforma(t, empresaId, usuarioId, p.data.isencao_licenca),
  );
  if (r.ok) atualizar(empresaId);
  return r;
}
