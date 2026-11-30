/**
 * Origem da cópia (`?de=<id>`, Duplicar, T-0147): a única leitura da URL e da API que as telas de "novo" fazem para pré-preencher.
 * Fica fora de `cadastro.ts` porque este é importado pelo cliente (`lib/telas`) e aqui há `lib/api` (só servidor).
 */
import type { z } from 'zod';
import { buscarRegistro, ehFalhaDeSessao } from '@/lib/api';
import { UUID_COMPLETO } from '@/lib/uuid';

/** `?de=` só vale como UUID inteiro; qualquer outro texto é ignorado (a tela abre em branco). */
export const idDaOrigem = (de: string | null | undefined): string | undefined => (de && UUID_COMPLETO.test(de) ? de : undefined);

/**
 * Lê o registro de origem: `null` quando `de` não é um UUID, o registro não existe (404) ou a leitura falha por outro motivo (perfil, API
 * fora do ar, fora do contrato): o formulário abre em branco. Só a falha de sessão sobe, para o redirect.
 */
export async function lerOrigem<S extends z.ZodTypeAny>(de: string | null | undefined, caminho: (id: string) => string, schema: S, acesso: string): Promise<z.infer<S> | null> {
  const id = idDaOrigem(de);
  if (!id) return null;
  try {
    return await buscarRegistro(caminho(id), schema, acesso, 'registro de origem');
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return null;
  }
}
