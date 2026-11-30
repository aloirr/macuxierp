/**
 * Consultas e caminho de escrita da página Parâmetros › Carteira (T-0152, PR 10b). Só o servidor importa este arquivo (puxa os contratos do cadastros, com o
 * zod): o componente de cliente usa `lib/carteira.ts`. O caminho dos GETs fica literal na Server Action (a fumaça das telas lê o literal e confere a rota);
 * aqui só se monta a consulta (`busca`, `limite`, `cursor`), sempre com o valor limpo e nunca dentro do caminho.
 */
import { ROTAS_CARTEIRA } from '@macuxierp/cadastros/contracts';
import type { MovimentoDeEscrita } from './carteira';
import { UUID_COMPLETO } from './uuid';

export const LIMITE_CARTEIRA = 50;
/** `busca` até 80 caracteres (a API recorta o resto). */
const BUSCA_MAXIMA = 80;

const limpar = (t: string | undefined): string => (t ?? '').trim().slice(0, BUSCA_MAXIMA);

function consulta(campos: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(campos)) if (v) q.set(k, v);
  return q.toString();
}

export const idValido = (id: unknown): id is string => typeof id === 'string' && UUID_COMPLETO.test(id);

export const consultaVendedores = (busca?: string): string => consulta({ perfil: 'vendedor', busca: limpar(busca), limite: '20' });
export const consultaClientesParaAcrescentar = (busca: string): string => consulta({ busca: limpar(busca), limite: '20' });
export const consultaCarteira = (o: { busca?: string; cursor?: string } = {}): string =>
  consulta({ busca: limpar(o.busca), limite: String(LIMITE_CARTEIRA), ...(idValido(o.cursor) ? { cursor: o.cursor } : {}) });
/** Sem busca a consulta fica vazia: o resumo é `.../resumo` puro. */
export const consultaResumo = (busca?: string): string => {
  const q = consulta({ busca: limpar(busca) });
  return q ? `?${q}` : '';
};
export const consultaHistorico = (cursor?: string): string => consulta({ limite: '20', ...(idValido(cursor) ? { cursor } : {}) });

export const caminhoEscrita = (movimento: MovimentoDeEscrita, usuarioId: string): string => ROTAS_CARTEIRA[movimento].replace(':usuario_id', usuarioId);
