import { violacao, type Violacao } from './violacao';

/** Código IBGE das UFs (2 primeiros dígitos do código do município). */
export const CODIGO_UF: Readonly<Record<string, string>> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24',
  PB: '25', PE: '26', AL: '27', SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42',
  RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
};

/** Sigla da UF a partir do código IBGE de 2 dígitos. */
export const SIGLA_DA_UF: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(CODIGO_UF).map(([sigla, codigo]) => [codigo, sigla])),
);

/** Dígito verificador do código IBGE: pesos 1,2,1,2,1,2 sobre os 6 primeiros, somando os algarismos dos produtos. */
function dvIbge(seis: string): number {
  const soma = [...seis].reduce((acc, d, i) => {
    const p = Number(d) * (i % 2 === 0 ? 1 : 2);
    return acc + Math.floor(p / 10) + (p % 10);
  }, 0);
  return (10 - (soma % 10)) % 10;
}

/** RN-CAD-03: município sempre pelo IBGE de 7 dígitos (com dígito verificador), coerente com a UF e codigo_uf. */
export function validarMunicipio(
  ibge: string,
  uf: string,
  codigoUfInformado?: string,
): { ok: true } | { ok: false; violacao: Violacao } {
  const erro = (m: string) => ({ ok: false as const, violacao: violacao('RN-CAD-03', 'municipio_ibge', m) });
  if (!/^\d{7}$/.test(ibge)) return erro('Município deve ser o código IBGE de 7 dígitos');
  const codigoUf = CODIGO_UF[uf];
  if (!codigoUf) return erro(`UF ${uf} desconhecida`);
  if (codigoUfInformado !== undefined && codigoUfInformado !== codigoUf) {
    return { ok: false, violacao: violacao('RN-CAD-03', 'codigo_uf', `Código IBGE da UF (${codigoUfInformado}) não corresponde à UF ${uf} (${codigoUf})`) };
  }
  if (!ibge.startsWith(codigoUf)) return erro(`Município ${ibge} não pertence à UF ${uf}`);
  if (dvIbge(ibge.slice(0, 6)) !== Number(ibge[6])) return erro('Código IBGE com dígito verificador inválido');
  return { ok: true };
}

/** RN-CAD-03: o cliente tem exatamente um endereço principal. */
export function validarEnderecoPrincipal(enderecos: readonly { tipo: string }[]): { ok: true } | { ok: false; violacao: Violacao } {
  return enderecos.filter((x) => x.tipo === 'principal').length === 1
    ? { ok: true }
    : { ok: false, violacao: violacao('RN-CAD-03', 'enderecos', 'Informe exatamente um endereço principal') };
}

/** RN-CAD-03: o cliente possui exatamente 1 endereço principal e no máximo 1 de cobrança e 1 de entrega. */
export function validarTiposEnderecosCliente(enderecos: readonly { tipo: string }[]): Violacao[] {
  const v: Violacao[] = [];
  const p = validarEnderecoPrincipal(enderecos);
  if (!p.ok) v.push(p.violacao);
  for (const tipo of ['cobranca', 'entrega'] as const) {
    if (enderecos.filter((x) => x.tipo === tipo).length > 1) {
      v.push(violacao('RN-CAD-03', 'enderecos', `Informe no máximo um endereço de ${tipo === 'cobranca' ? 'cobrança' : 'entrega'}`));
    }
  }
  return v;
}
