import { CODIGO_TROCAR_SENHA } from '@macuxierp/platform-sdk';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ErroPlataforma, mensagemDoErro, type ContextoErro } from './erros';
import { ROTA_SEGUNDO_FATOR, ROTA_SENHA, encerrarEVoltar, exigirTokenConfig } from './sessao';

/** Resposta de ação de servidor para o cliente: serializável, sem corpo de erro cru e sem log. */
export type Resultado<T> = { ok: true; valor: T } | { ok: false; erro: string; campos: Record<string, string>; chaveNova: boolean };

export const falha = (erro: string, campos: Record<string, string> = {}): Resultado<never> => ({ ok: false, erro, campos, chaveNova: false });

/**
 * Renova silenciosamente o cookie efêmero `mx_acesso` (TTL 15 min) quando o Superadmin sem `mx_refresh`
 * executa uma Server Action bem-sucedida do portal após o vencimento do token efêmero.
 * Nunca falha a ação principal (ex.: sem empresa ativa 404/403, contexto somente leitura ou mocks parciais em testes).
 */
async function renovarAcessoEfemeroSeAusente(token: string): Promise<void> {
  try {
    const jar = await cookies();
    if (typeof jar?.get !== 'function' || typeof jar?.set !== 'function') return;
    const { COOKIE_ACESSO, COOKIE_REFRESH, opcoesAcessoComTtl } = await import('../sessao');
    if (jar.get(COOKIE_REFRESH)?.value || jar.get(COOKIE_ACESSO)?.value) return;
    const api = await import('./api');
    if (typeof api.emitirTokenEmpresaPlataforma !== 'function') return;
    const novo = await api.emitirTokenEmpresaPlataforma(token);
    if (novo?.token_acesso) {
      jar.set(COOKIE_ACESSO, novo.token_acesso, opcoesAcessoComTtl(novo.expira_em_segundos));
    }
  } catch {
    // Silencioso de propósito: não interrompe a ação do portal.
  }
}

/**
 * Roda uma chamada da API com o token da sessão do /config. 401 apaga o cookie e volta ao login; 403 `TROCAR_SENHA` leva à troca;
 * 401 `SEGUNDO_FATOR_PENDENTE` leva ao segundo fator; o resto vira mensagem (`mensagemDoErro`). Os redirects ficam FORA do try (o redirect do Next é uma exceção).
 */
export async function executarConfig<T>(
  ctx: ContextoErro,
  fn: (token: string) => Promise<T>,
  opcoes?: { renovarAcesso?: boolean },
): Promise<Resultado<T>> {
  const token = await exigirTokenConfig();
  let falhou: unknown;
  try {
    const valor = await fn(token);
    if (opcoes?.renovarAcesso !== false) {
      await renovarAcessoEfemeroSeAusente(token);
    }
    return { ok: true, valor };
  } catch (e) {
    falhou = e;
  }
  if (falhou instanceof ErroPlataforma && falhou.status === 401 && falhou.codigo === 'SEGUNDO_FATOR_PENDENTE') redirect(ROTA_SEGUNDO_FATOR);
  const m = mensagemDoErro(falhou, ctx);
  if (m.expirou) return encerrarEVoltar(true);
  if (falhou instanceof ErroPlataforma && falhou.status === 403 && falhou.codigo === CODIGO_TROCAR_SENHA) redirect(ROTA_SENHA);
  return { ok: false, erro: m.texto, campos: m.campos, chaveNova: m.chaveNova };
}
