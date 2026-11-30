/**
 * Tabela "Cadastros" da Integração com o Macuxi FDV no /config (T-0145a, RN-INF-14), parte pura: do resumo por cadastro às
 * células (Última carga, Situação, Linhas). Só contagens, datas e estados: nenhum dado de cadastro (ADR 0013).
 */
import { plural, type ResumoCadastroFdv, type ResumoCadastrosFdv } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import type { LinhaCadastroFdv } from './integracao-fdv';
import type { Tom } from './operacao-fdv';

export const TEXTO_SEM_CARGA = '—';

export type SituacaoCadastroFdv = 'Em dia' | 'Com falha' | 'Enviando…' | 'Desligado';

/** Texto e tom do selo; o estado nunca vai só por cor. */
export const SELO_SITUACAO_CADASTRO: Readonly<Record<SituacaoCadastroFdv, Tom>> = {
  'Em dia': 'sucesso',
  'Com falha': 'erro',
  'Enviando…': 'neutro',
  Desligado: 'neutro',
};

/**
 * Situação do cadastro (RN-INF-14): sem a ligação, Desligado; com falha atual (pausa ou erro) ou erro na última carga, Com falha;
 * lote em voo, Enviando…; senão Em dia. Sem o resumo (leitura indisponível) vale só o que a ficha da integração diz.
 */
export function situacaoDoCadastro(l: Pick<LinhaCadastroFdv, 'ligada' | 'falha' | 'loteEmVoo'>, r: ResumoCadastroFdv | undefined): { texto: SituacaoCadastroFdv; tom: Tom } {
  const texto: SituacaoCadastroFdv = !l.ligada ? 'Desligado' : l.falha !== null || (r?.com_erro ?? 0) > 0 ? 'Com falha' : l.loteEmVoo || r?.enviando === true ? 'Enviando…' : 'Em dia';
  return { texto, tom: SELO_SITUACAO_CADASTRO[texto] };
}

/** "24/11/2026 15:00 · 3 lotes" no fuso da empresa; "—" sem carga. */
export function textoUltimaCarga(r: ResumoCadastroFdv | undefined, fuso: string): string {
  if (!r || r.ultima_carga_em === null) return TEXTO_SEM_CARGA;
  return `${formatarDataHora(r.ultima_carga_em, fuso)} · ${plural(r.lotes, 'lote', 'lotes')}`;
}

/** "1.180 de 1.200" (aceitas de total, RN-INF-13); "—" sem carga. */
export function textoLinhas(r: ResumoCadastroFdv | undefined): string {
  if (!r || r.ultima_carga_em === null) return TEXTO_SEM_CARGA;
  const n = (v: number) => v.toLocaleString('pt-BR');
  return `${n(r.aceitos)} de ${n(r.registros)}`;
}

export interface LinhaTabelaCadastroFdv extends LinhaCadastroFdv {
  ultimaCarga: string;
  situacao: { texto: SituacaoCadastroFdv; tom: Tom };
  linhas: string;
}

/** Junta a linha da ficha (nome, ligada, falha, lote em voo) ao resumo do cadastro, pela entidade. */
export function linhasDaTabelaCadastros(linhas: readonly LinhaCadastroFdv[], resumo: ResumoCadastrosFdv | null, fuso: string): LinhaTabelaCadastroFdv[] {
  const por = new Map((resumo?.cadastros ?? []).map((r) => [r.entidade, r]));
  return linhas.map((l) => {
    const r = por.get(l.entidade);
    return { ...l, ultimaCarga: textoUltimaCarga(r, fuso), situacao: situacaoDoCadastro(l, r), linhas: textoLinhas(r) };
  });
}
