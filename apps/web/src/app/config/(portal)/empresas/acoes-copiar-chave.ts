'use server';
import { CriarCredencialEntrada, type ChaveIntegracaoCopiada } from '@macuxierp/platform-sdk';
import { copiarChaveEntrada, copiarChaveFdv } from '@/lib/config/copiar-chave-api';
import { ERRO_FALHA, ERRO_SENHA_VAZIA } from '@/lib/config/copiar-chave-textos';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';

/**
 * "Copiar chave" das duas ligações do /config (T-0143, ADR 0024, RN-CORE-42). POST pela ação de servidor: a senha e a chave só
 * existem na memória desta chamada e na resposta; nada vai a URL, log, cache nem `revalidatePath` (a leitura da tela não muda).
 * A API revalida perfil, senha, limite e licença (regra 2). 400 → `campos.senha`; 422 → `erro` = "Troque uma vez..."; 429 e 503 → `erro`.
 */
export async function copiarChaveEntradaAcao(id: string, conectorId: string, senha: string): Promise<Resultado<ChaveIntegracaoCopiada>> {
  if (senha === '') return falha('', { senha: ERRO_SENHA_VAZIA });
  const c = CriarCredencialEntrada.safeParse({ conector_id: conectorId.trim() });
  if (!c.success) return falha(ERRO_FALHA);
  return executarConfig('copiar_chave', (t) => copiarChaveEntrada(t, id, c.data.conector_id, senha));
}

export async function copiarChaveFdvAcao(id: string, senha: string): Promise<Resultado<ChaveIntegracaoCopiada>> {
  if (senha === '') return falha('', { senha: ERRO_SENHA_VAZIA });
  return executarConfig('copiar_chave', (t) => copiarChaveFdv(t, id, senha));
}
