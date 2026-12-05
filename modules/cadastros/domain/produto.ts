import { violacao, type Violacao } from './violacao';

/** O que a API apurou nas tabelas oficiais (`cadastros.ncm`, `cest`, `cest_ncm`) para a data da validação. */
export interface FatosFiscaisProduto {
  ncm: string;
  cest: string | null;
  ncmVigente: boolean;
  /** O NCM está em segmento com substituição tributária (tem CEST vigente em `cest_ncm`). */
  ncmExigeCest: boolean;
  cestVigente: boolean;
  cestCombinaComNcm: boolean;
}

/** NCM no formato 0000.00.00 (só formata quando tem 8 dígitos). */
export const formatarNcm = (ncm: string): string => (/^\d{8}$/.test(ncm) ? `${ncm.slice(0, 4)}.${ncm.slice(4, 6)}.${ncm.slice(6)}` : ncm);

/** RN-CAD-04: NCM existente e vigente; CEST obrigatório quando o NCM tem ST; CEST informado vigente e do NCM. Formato A0: o código e a ação. */
export function validarFiscalProduto(f: FatosFiscaisProduto): Violacao[] {
  const v: Violacao[] = [];
  const ncm = formatarNcm(f.ncm);
  if (!f.ncmVigente) v.push(violacao('RN-CAD-04', 'ncm', `NCM ${ncm} não existe ou não está vigente: confira a coluna ncm.`));
  if (f.cest === null) {
    if (f.ncmVigente && f.ncmExigeCest) v.push(violacao('RN-CAD-04', 'cest', `O NCM ${ncm} exige CEST: preencha a coluna cest.`));
  } else if (!f.cestVigente) {
    v.push(violacao('RN-CAD-04', 'cest', `CEST ${f.cest} não existe ou não está vigente: confira a coluna cest.`));
  } else if (!f.cestCombinaComNcm) {
    v.push(violacao('RN-CAD-04', 'cest', `O CEST ${f.cest} não pertence ao NCM ${ncm}: confira as colunas ncm e cest.`));
  }
  return v;
}

const PADRAO_EAN = /^(\d{8}|\d{12,14}|SEM GTIN)$/;

/** RN-CAD-24: validação pura da Caixa Master no cadastro do produto. */
export function validarCaixaMaster(p: {
  readonly unidade_comercial: string;
  readonly caixa_master_unidade?: string | null;
  readonly caixa_master_quantidade?: number | null;
  readonly caixa_master_ean?: string | null;
}): Violacao[] {
  const un = (p.caixa_master_unidade ?? '').trim().toUpperCase();
  const qtd = p.caixa_master_quantidade ?? null;
  const ean = (p.caixa_master_ean ?? '').trim();
  const algumPreenchido = un !== '' || qtd !== null || ean !== '';
  if (!algumPreenchido) return [];

  const v: Violacao[] = [];
  if (un === '') {
    v.push(violacao('RN-CAD-24', 'caixa_master_unidade', 'Informe a unidade da Caixa Master (ex.: CX, CAIXA, FD).'));
  } else if (un.length > 10) {
    v.push(violacao('RN-CAD-24', 'caixa_master_unidade', 'A unidade da Caixa Master deve ter até 10 caracteres.'));
  } else if (un === (p.unidade_comercial ?? '').trim().toUpperCase()) {
    v.push(violacao('RN-CAD-24', 'caixa_master_unidade', 'A unidade da Caixa Master deve ser diferente da unidade base.'));
  }

  if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) {
    v.push(violacao('RN-CAD-24', 'caixa_master_quantidade', 'Informe uma quantidade maior que zero por Caixa Master.'));
  }

  if (ean !== '' && !PADRAO_EAN.test(ean)) {
    v.push(violacao('RN-CAD-24', 'caixa_master_ean', 'Informe um EAN válido (8, 12 a 14 dígitos) ou "SEM GTIN".'));
  }
  return v;
}
