/**
 * Situação da entidade na tela (RN-INF-14): selo (texto e tom do shell), "Última carga" e rótulo da entidade, num lugar só para a
 * tabela de Cadastros e a entrada do /config. Só contagens, datas e estados: nenhum dado de cadastro (ADR 0013).
 */
import { plural } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { situacaoDaEntidade, type EntradaSituacaoEntidade, type SituacaoCadastro } from '../domain/situacao-cadastro';
import { ROTULO_SITUACAO_CADASTRO } from './rotulos';

export const TEXTO_SEM_CARGA = '—';

/** Tom do selo como o shell do ERP aceita (`ok` do módulo vira `sucesso`). */
export type TomSeloErp = 'sucesso' | 'aviso' | 'erro' | 'neutro';
const TOM_DO_SELO: Readonly<Record<'ok' | 'aviso' | 'erro' | 'neutro', TomSeloErp>> = { ok: 'sucesso', aviso: 'aviso', erro: 'erro', neutro: 'neutro' };

/** Selo da situação da entidade: `situacaoDaEntidade` (precedência única) já traduzida em texto e tom do shell. */
export function seloDaEntidade(e: EntradaSituacaoEntidade): { texto: string; tom: TomSeloErp } {
  return seloDaSituacao(situacaoDaEntidade(e));
}

export function seloDaSituacao(situacao: SituacaoCadastro): { texto: string; tom: TomSeloErp } {
  const { texto, tom } = ROTULO_SITUACAO_CADASTRO[situacao];
  return { texto, tom: TOM_DO_SELO[tom] };
}

/** "24/11/2026 15:00 · 3 lotes" no fuso da empresa; "—" sem carga. Sem o número de lotes, só a data. */
export function textoDaUltimaCarga(ultimaCargaEm: string | null | undefined, lotes: number | null | undefined, fuso: string): string {
  if (!ultimaCargaEm) return TEXTO_SEM_CARGA;
  const data = formatarDataHora(ultimaCargaEm, fuso);
  return lotes == null ? data : `${data} · ${plural(lotes, 'lote', 'lotes')}`;
}
