'use server';
import { ConfigurarIntegracaoPlataformaEntrada, DefinirCredencialPlataformaEntrada, EntidadeEnvioFdv, NomeIntegracao, PADRAO_UUID, type IntegracaoFdvPlataforma, type ErrosLoteFdvPlataforma, type LogCadastroFdvPlataforma, type MonitorConectorFdv, type RespostaReprocessarFdv } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { cargaCompletaFdv, configurarIntegracaoFdv,definirCredencialFdv, lerErrosLoteFdv, lerLigacoesFdv, lerLogFdv, lerMonitorFdv, renomearIntegracaoFdv, reprocessarFdv, retomarFdv, revogarIntegracaoFdv, testarConexaoFdv } from '@/lib/config/api';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { ERRO_CHAVE_VAZIA } from '@/lib/config/entrada-textos';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';

/**
 * Ações da aba Integração do /config (T-0056, ADR 0013). Revalidam o contrato (a API revalida de novo, regra 2). A chave do
 * conector só existe no corpo do pedido: nunca vai a log, URL, estado persistente nem à resposta (a resposta traz só o prefixo).
 */
const atualizar = (id: string) => {
  revalidatePath(`/plataforma/empresas/${id}`);
  revalidatePath('/plataforma/integracoes');
};

/** Campo e mensagem FIXA do contrato: nunca o valor digitado. */
function camposDe(erro: { issues: { path: PropertyKey[]; message: string }[] }): Record<string, string> {
  const campos: Record<string, string> = {};
  for (const i of erro.issues) {
    const c = String(i.path[0] ?? 'geral');
    campos[c] ??= i.message;
  }
  return campos;
}

export async function salvarCredencialFdvAcao(
  id: string,
  entrada: { conector_id: string; chave: string; ambiente: string; nome?: string; anterior_id?: string | null },
): Promise<Resultado<IntegracaoFdvPlataforma>> {
  const nomeLimpo = entrada.nome?.trim();
  const p = DefinirCredencialPlataformaEntrada.safeParse({
    conector_id: entrada.conector_id.trim(),
    chave: entrada.chave,
    ambiente: entrada.ambiente,
    ...(nomeLimpo ? { nome: nomeLimpo } : {}),
    ...(entrada.anterior_id !== undefined ? { anterior_id: entrada.anterior_id } : {}),
  });
  // campo vazio pede a chave (o texto do contrato fala do tamanho, o que confunde com o campo em branco)
  if (!p.success) return falha('', { ...camposDe(p.error), ...(entrada.chave.trim() === '' ? { chave: ERRO_CHAVE_VAZIA } : {}) });
  const r = await executarConfig('integracao_fdv', (t) => definirCredencialFdv(t, id, p.data));
  if (r.ok) atualizar(id);
  return r;
}

export async function testarConexaoFdvAcao(id: string, chave: string): Promise<Resultado<{ pedido_em: string }>> {
  const r = await executarConfig('integracao_fdv', (t) => testarConexaoFdv(t, id, chave));
  if (r.ok) atualizar(id);
  return r.ok ? { ok: true, valor: { pedido_em: r.valor.pedido_em } } : r;
}

export async function configurarFdvAcao(
  id: string,
  entrada: { credencial_id?: string; entidades_habilitadas: string[]; limite_registros_lote: number },
  chave: string,
): Promise<Resultado<IntegracaoFdvPlataforma>> {
  const p = ConfigurarIntegracaoPlataformaEntrada.safeParse(entrada);
  if (!p.success) return falha('', camposDe(p.error));
  const r = await executarConfig('integracao_fdv', (t) => configurarIntegracaoFdv(t, id, p.data, chave));
  if (r.ok) atualizar(id);
  return r;
}

/** "Reenviar tudo ao FDV" (Ações ▾ do bloco ERP → Macuxi FDV, T-0137): reenvia tudo da entidade; o domain recusa cadastro desligado ou com lote em voo. */
export async function cargaCompletaFdvAcao(id: string, entidade: string, chave: string): Promise<Resultado<null>> {
  if (!EntidadeEnvioFdv.safeParse(entidade).success) return falha('Cadastro desconhecido.');
  const r = await executarConfig('integracao_fdv', (t) => cargaCompletaFdv(t, id, entidade, chave));
  if (r.ok) atualizar(id);
  return r.ok ? { ok: true, valor: null } : r;
}

/** Reprocessar (T-0086): só falhas e pendentes. Com lote em voo a API responde 409 `CONFLITO` e a tela mostra a mensagem. */
export async function reprocessarFdvAcao(id: string, entidade: string, chave: string): Promise<Resultado<RespostaReprocessarFdv>> {
  if (!EntidadeEnvioFdv.safeParse(entidade).success) return falha('Cadastro desconhecido.');
  const r = await executarConfig('integracao_fdv', (t) => reprocessarFdv(t, id, entidade, chave));
  if (r.ok) atualizar(id);
  return r;
}

/** Atualizar (T-0086): relê o Monitor; a tela mostra `lido_em` em "Atualizado às hh:mm". Só leitura. */
export async function lerMonitorFdvAcao(id: string): Promise<Resultado<MonitorConectorFdv>> {
  return executarConfig('integracao_fdv', (t) => lerMonitorFdv(t, id));
}

/** Log do cadastro (T-0086): só códigos, campos e contagens. */
export async function lerLogFdvAcao(id: string, entidade: string): Promise<Resultado<LogCadastroFdvPlataforma>> {
  if (!EntidadeEnvioFdv.safeParse(entidade).success) return falha('Cadastro desconhecido.');
  return executarConfig('integracao_fdv', (t) => lerLogFdv(t, id, entidade));
}

/** "Ver erros" de um lote (T-0145a): o código do registro já vem mascarado da API; nenhum nome nem valor de campo. */
export async function lerErrosLoteFdvAcao(id: string, lote: string): Promise<Resultado<ErrosLoteFdvPlataforma>> {
  if (!PADRAO_UUID.test(lote)) return falha('Lote desconhecido.');
  return executarConfig('integracao_fdv', (t) => lerErrosLoteFdv(t, id, lote));
}

export async function retomarFdvAcao(id: string, entidade: string, chave: string): Promise<Resultado<{ retomada: boolean }>> {
  if (!EntidadeEnvioFdv.safeParse(entidade).success) return falha('Cadastro desconhecido.');
  const r = await executarConfig('integracao_fdv', (t) => retomarFdv(t, id, entidade, chave));
  if (r.ok) atualizar(id);
  return r;
}

/** Relê o sinal do FDV (`ligacoes`): o Testar conexão da tela única reconsulta até o sinal passar do `pedido_em` (T-0166). Só leitura. */
export async function lerLigacoesFdvAcao(id: string): Promise<Resultado<LigacoesResposta>> {
  return executarConfig('integracao_fdv', (t) => lerLigacoesFdv(t, id));
}

/** Nome editável da integração com o FDV (T-0166): `credencial_id` é a que a tela leu (outra = 409). */
export async function renomearFdvAcao(id: string, credencialId: string, nome: string): Promise<Resultado<{ nome: string }>> {
  const n = NomeIntegracao.safeParse(nome.trim());
  if (!PADRAO_UUID.test(credencialId) || !n.success) return falha('', { nome: 'Use de 1 a 80 caracteres.' });
  const r = await executarConfig('integracao_fdv', (t) => renomearIntegracaoFdv(t, id, { credencial_id: credencialId, nome: n.data }));
  if (r.ok) atualizar(id);
  return r.ok ? { ok: true, valor: { nome: r.valor.nome } } : r;
}

/** Revogar a chave do FDV (T-0166): vale na hora e sem licença do módulo; sem chave ativa a API responde 409. */
export async function revogarFdvAcao(id: string, credencialId: string): Promise<Resultado<null>> {
  if (!PADRAO_UUID.test(credencialId)) return falha('Integração desconhecida.');
  const r = await executarConfig('integracao_fdv', (t) => revogarIntegracaoFdv(t, id, { credencial_id: credencialId }));
  if (r.ok) atualizar(id);
  return r.ok ? { ok: true, valor: null } : r;
}
