import { CAMINHOS_ENTRADA_PLATAFORMA, ChaveIntegracaoCopiada } from '@macuxierp/platform-sdk';
import { chamar, idEmpresa, validado } from './api';
import { ErroPlataforma } from './erros';

/**
 * Clientes das duas rotas "Copiar chave" (T-0143, ADR 0024, RN-CORE-42). Só no servidor. A senha vai só no corpo do POST (nunca em
 * URL), a chave volta só na resposta da ação: nada é logado nem guardado. Sem `Idempotency-Key` (a resposta guardada levaria a chave).
 * O 429 traz o `Retry-After` (segundos), que sai em `mensagem` do erro para o texto de espera.
 */

/** Rota do FDV: o SDK ainda não a declara (`CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.copiar`); literal igual ao do módulo. */
export const CAMINHO_COPIAR_FDV = '/empresas/:id/integracao-fdv/credencial/copiar';

async function copiar(token: string, caminho: string, corpo: Record<string, string>): Promise<ChaveIntegracaoCopiada> {
  const r = await chamar('POST', caminho, { token, corpo });
  if (r.status === 429) {
    const espera = Number(r.headers.get('retry-after'));
    throw new ErroPlataforma(429, 'LIMITE', {}, Number.isFinite(espera) && espera > 0 ? String(espera) : '');
  }
  return validado(r, ChaveIntegracaoCopiada);
}

/** Sistema do cliente → ERP: o corpo leva o código do conector da chave ativa e a senha. */
export const copiarChaveEntrada = (token: string, id: string, conectorId: string, senha: string) =>
  copiar(token, CAMINHOS_ENTRADA_PLATAFORMA.copiar.replace(':id', idEmpresa(id)), { conector_id: conectorId, senha });

/** ERP → Macuxi FDV: só a senha no corpo. */
export const copiarChaveFdv = (token: string, id: string, senha: string) => copiar(token, CAMINHO_COPIAR_FDV.replace(':id', idEmpresa(id)), { senha });
