'use server';
import { ListaPublicacoes } from '@macuxierp/core/contracts';
import { PADRAO_UUID } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { listarPublicacoes, publicarNotificacao, retirarNotificacao } from '@/lib/config/api';
import { ROTA_NOTIFICACOES_CONFIG } from '@/lib/config/menu-config';
import { executarConfig, falha } from '@/lib/config/executar';
import { corpoDaPublicacao, type FormularioPublicacao } from '@macuxierp/core/web';

/**
 * T-0153: publicar e retirar comunicados (RN-CORE-49), só superadministrador. Cada ação refaz a validação do contrato (a API revalida de
 * novo e decide a permissão: 403 vira o texto de "sem permissão"). O `publicacao_id` nasce no formulário e é reusado no reenvio
 * (idempotência). Nada do texto publicado vai a log.
 */
export async function listarPublicacoesAcao(cursor?: string) {
  return executarConfig<ListaPublicacoes>('carregar', (t) => listarPublicacoes(t, cursor));
}

export async function publicarNotificacaoAcao(f: FormularioPublicacao, publicacaoId: string) {
  if (!PADRAO_UUID.test(publicacaoId)) return falha('Não foi possível publicar. Recarregue a página.');
  const r = corpoDaPublicacao(f, publicacaoId);
  if (!r.ok) return falha('Confira os campos marcados.', r.erros);
  const res = await executarConfig('notificacao', (t) => publicarNotificacao(t, r.corpo));
  if (res.ok) revalidatePath(ROTA_NOTIFICACOES_CONFIG);
  return res;
}

export async function retirarNotificacaoAcao(publicacaoId: string) {
  if (!PADRAO_UUID.test(publicacaoId)) return falha('Comunicado não encontrado.');
  const res = await executarConfig('notificacao', (t) => retirarNotificacao(t, publicacaoId));
  if (res.ok) revalidatePath(ROTA_NOTIFICACOES_CONFIG);
  return res;
}
