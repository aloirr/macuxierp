/**
 * Tabela "Cadastros" da Integração com o Macuxi FDV no /config (T-0145a, RN-INF-14), parte pura: do resumo por cadastro às
 * células (Última carga, Situação, Linhas). Só contagens, datas e estados: nenhum dado de cadastro (ADR 0013).
 */
import { type ResumoCadastroFdv, type ResumoCadastrosFdv } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { ROTULO_SITUACAO_CADASTRO, situacaoDoCadastro } from '@macuxierp/integracao-fdv/web';
import type { LinhaCadastroFdv } from './integracao-fdv';
import type { Tom } from './operacao-fdv';

export const TEXTO_SEM_CARGA = '—';

/** Tom do módulo (`ok`) para o selo do ERP (`sucesso`); os demais seguem iguais. */
const TOM_DO_SELO: Readonly<Record<(typeof ROTULO_SITUACAO_CADASTRO)[keyof typeof ROTULO_SITUACAO_CADASTRO]['tom'], Tom>> = { ok: 'sucesso', aviso: 'aviso', erro: 'erro', neutro: 'neutro' };

/**
 * Situação do cadastro (RN-INF-14): a regra de precedência é do módulo (`situacaoDoCadastro`); aqui só se monta a entrada a
 * partir da ficha e do resumo e se traduz o rótulo para o selo. Sem o resumo (leitura indisponível) vale só a ficha.
 */
export function situacaoDoCadastroLinha(l: Pick<LinhaCadastroFdv, 'ligada' | 'falha' | 'loteEmVoo'>, r: ResumoCadastroFdv | undefined): { texto: string; tom: Tom } {
  const s = situacaoDoCadastro({ ligada: l.ligada, comErro: r?.com_erro ?? 0, envioParadoMotivo: motivoEnvioParado(l, r), enviando: l.loteEmVoo || r?.enviando === true });
  const { texto, tom } = ROTULO_SITUACAO_CADASTRO[s];
  return { texto, tom: TOM_DO_SELO[tom] };
}

/** Motivo do "Envio parado" (EP1): o do resumo; sem a leitura do resumo, a falha da ficha vale como lote que falhou. */
export function motivoEnvioParado(l: Pick<LinhaCadastroFdv, 'falha'>, r: ResumoCadastroFdv | undefined): string | null {
  if (r) return r.envio_parado_motivo ?? null;
  return l.falha !== null ? 'lote_falhou' : null;
}

/** "24/11/2026 15:00" no fuso da empresa; "—" sem carga. Os lotes têm coluna própria (T-0166). */
export function textoUltimaCarga(r: ResumoCadastroFdv | undefined, fuso: string): string {
  if (!r || r.ultima_carga_em === null) return TEXTO_SEM_CARGA;
  return formatarDataHora(r.ultima_carga_em, fuso);
}

/** "1.180 de 1.200" (aceitas de total, RN-INF-13); "—" sem carga. */
export function textoLinhas(r: ResumoCadastroFdv | undefined): string {
  if (!r || r.ultima_carga_em === null) return TEXTO_SEM_CARGA;
  const n = (v: number) => v.toLocaleString('pt-BR');
  return `${n(r.aceitos)} de ${n(r.registros)}`;
}

/** Registros com erro do cadastro, como na entrada; "—" sem carga. */
export function textoComErro(r: ResumoCadastroFdv | undefined): string {
  if (!r || r.ultima_carga_em === null) return TEXTO_SEM_CARGA;
  return r.com_erro.toLocaleString('pt-BR');
}

export interface LinhaTabelaCadastroFdv extends LinhaCadastroFdv {
  ultimaCarga: string;
  situacao: { texto: string; tom: Tom };
  linhas: string;
  /** Lotes com erro do cadastro (T-0161); "—" sem o resumo ou sem carga. */
  comErro: string;
}

/** Junta a linha da ficha (nome, ligada, falha, lote em voo) ao resumo do cadastro, pela entidade. */
export function linhasDaTabelaCadastros(linhas: readonly LinhaCadastroFdv[], resumo: ResumoCadastrosFdv | null, fuso: string): LinhaTabelaCadastroFdv[] {
  const por = new Map((resumo?.cadastros ?? []).map((r) => [r.entidade, r]));
  return linhas.map((l) => {
    const r = por.get(l.entidade);
    return { ...l, ultimaCarga: textoUltimaCarga(r, fuso), situacao: situacaoDoCadastroLinha(l, r), linhas: textoLinhas(r), comErro: textoComErro(r) };
  });
}
