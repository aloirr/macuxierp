'use server';
import { ConectorIdEntrada, CriarCredencialEntrada, NomeIntegracao, PADRAO_UUID, type CredencialEntradaCriada, type EntidadesEntradaPlataforma, type LogEntradaPlataforma, type PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import type { ErrosLoteEntradaPlataforma } from '@macuxierp/cadastros/contracts';
import { revalidatePath } from 'next/cache';
import { criarCredencialEntrada, lerEntidadesEntrada, lerEntrada, lerErrosLoteEntrada, lerLogEntrada, renomearCredencialEntrada, revogarCredencialEntrada } from '@/lib/config/entrada-api';
import { ERRO_CODIGO_REGRA, ERRO_REVOGAR } from '@/lib/config/entrada-textos';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';

/**
 * Ações do bloco "Integração via API" da aba Integração (T-0057 A1, ADR 0014 §3). A chave nova só existe na resposta da
 * ação de gerar: a tela a guarda no estado do diálogo e nunca a loga. A geração não é idempotente: sem Idempotency-Key.
 */
const atualizar = (id: string) => {
  revalidatePath(`/plataforma/empresas/${id}`);
  revalidatePath('/plataforma/integracoes');
};

export async function gerarChaveEntradaAcao(id: string, conectorId: string, nome?: string): Promise<Resultado<CredencialEntradaCriada>> {
  const nomeLimpo = nome?.trim();
  const p = CriarCredencialEntrada.safeParse({ conector_id: conectorId.trim(), ...(nomeLimpo ? { nome: nomeLimpo } : {}) });
  if (!p.success) {
    const erroNome = p.error.issues.find((i) => i.path[0] === 'nome');
    if (erroNome) return falha('', { nome: erroNome.message });
    return falha('', { conector_id: ERRO_CODIGO_REGRA });
  }
  const r = await executarConfig('entrada', (t) => criarCredencialEntrada(t, id, p.data));
  if (r.ok) atualizar(id);
  return r;
}

export async function revogarChaveEntradaAcao(id: string, conectorId: string): Promise<Resultado<null>> {
  const p = CriarCredencialEntrada.safeParse({ conector_id: conectorId.trim() });
  if (!p.success) return falha(ERRO_REVOGAR);
  const r = await executarConfig('entrada_revogar', (t) => revogarCredencialEntrada(t, id, p.data.conector_id));
  if (r.ok) atualizar(id);
  return r.ok ? { ok: true, valor: null } : r;
}

/** "Ver erros" de um lote da entrada (T-0161): registro já mascarado pela API; nenhum nome nem valor de campo. */
export async function lerErrosLoteEntradaAcao(id: string, lote: string): Promise<Resultado<ErrosLoteEntradaPlataforma>> {
  if (!PADRAO_UUID.test(lote)) return falha('Lote desconhecido.');
  return executarConfig('carregar', (t) => lerErrosLoteEntrada(t, id, lote));
}

/** Relê a entrada (credenciais, último sinal e lotes): o Testar conexão da entrada mostra o último uso da chave (IN2, T-0166). Só leitura. */
export async function lerEntradaAcao(id: string): Promise<Resultado<PortalEntradaLeitura>> {
  return executarConfig('carregar', (t) => lerEntrada(t, id));
}

/** Nome editável da integração de entrada (T-0166): só o texto muda; o código (conector) é o mesmo. */
export async function renomearEntradaAcao(id: string, conectorId: string, nome: string): Promise<Resultado<{ nome: string }>> {
  const c = ConectorIdEntrada.safeParse(conectorId.trim());
  const n = NomeIntegracao.safeParse(nome.trim());
  if (!c.success || !n.success) return falha('', { nome: 'Use de 1 a 80 caracteres.' });
  const r = await executarConfig('entrada_renomear', (t) => renomearCredencialEntrada(t, id, { conector_id: c.data, nome: n.data }));
  if (r.ok) atualizar(id);
  return r.ok ? { ok: true, valor: { nome: r.valor.nome } } : r;
}

/** Janela Entidades da entrada (T-0166): uma leitura agregada por integração. Só leitura. */
export async function lerEntidadesEntradaAcao(id: string, conectorId: string): Promise<Resultado<EntidadesEntradaPlataforma>> {
  const c = ConectorIdEntrada.safeParse(conectorId.trim());
  if (!c.success) return falha('Integração desconhecida.');
  return executarConfig('carregar', (t) => lerEntidadesEntrada(t, id, c.data));
}

/** Visualizar log de uma entidade da entrada (T-0166): lotes recentes, só contagens e o código do erro. Só leitura. */
export async function lerLogEntradaAcao(id: string, conectorId: string, entidade: string): Promise<Resultado<LogEntradaPlataforma>> {
  const c = ConectorIdEntrada.safeParse(conectorId.trim());
  if (!c.success) return falha('Integração desconhecida.');
  return executarConfig('carregar', (t) => lerLogEntrada(t, id, c.data, entidade));
}
