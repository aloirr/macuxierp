import type { PorteEmpresa } from '../contracts';

/** Opções padronizadas do tipo de empresa (porte), em paridade com o FDV e a Ficha da Receita. */
export const OPCOES_PORTE_EMPRESA: readonly { valor: PorteEmpresa; rotulo: string }[] = [
  { valor: 'MEI', rotulo: 'MEI — Microempreendedor Individual' },
  { valor: 'ME', rotulo: 'ME — Microempresa' },
  { valor: 'EPP', rotulo: 'EPP — Empresa de Pequeno Porte' },
  { valor: 'DEMAIS', rotulo: 'Demais (Médio / Grande porte)' },
];

export const ROTULO_PORTE_EMPRESA: Readonly<Record<PorteEmpresa, string>> = {
  MEI: 'MEI — Microempreendedor Individual',
  ME: 'ME — Microempresa',
  EPP: 'EPP — Empresa de Pequeno Porte',
  DEMAIS: 'Demais (Médio / Grande porte)',
};

const limparTexto = (v: string | null | undefined): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();

/**
 * Normaliza o porte retornado pela Receita Federal (BrasilAPI / Receita Aberta) ou digitado no cadastro
 * para o domínio fechado `MEI | ME | EPP | DEMAIS` (ou `''` quando ausente/não reconhecido).
 * Quando `regimeReceita === 'mei'`, prevalece `'MEI'` mesmo que o porte bruto da Receita venha como `MICRO EMPRESA`.
 */
export function normalizarPorteEmpresa(porte?: string | null, regimeReceita?: string | null): PorteEmpresa | '' {
  const reg = limparTexto(regimeReceita);
  const p = limparTexto(porte);
  if (reg === 'MEI' || /(^|[^A-Z])MEI([^A-Z]|$)/.test(p) || p.includes('MICROEMPREENDEDOR')) return 'MEI';
  if (p === 'ME' || p === '01' || p.includes('MICRO EMPRESA') || p.includes('MICROEMPRESA')) return 'ME';
  if (p === 'EPP' || p === '03' || p.includes('PEQUENO PORTE')) return 'EPP';
  if (p === 'DEMAIS' || p === '05' || p.includes('DEMAIS') || p.includes('MEDIO') || p.includes('GRANDE')) return 'DEMAIS';
  return '';
}
