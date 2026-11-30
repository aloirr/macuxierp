/**
 * T-0146: corte do catálogo do produto pelos tetos de NEGÓCIO do Hub do FDV (RN-CAT-09/11 do FDV, 40f5752), numa função pura,
 * para a `/v1/entrada` e a publicação ao FDV usarem a mesma regra. O shape (`ProdutoHub`) só barra os tetos de proteção;
 * acima do teto de negócio o valor é cortado e a linha segue, com aviso (`CODIGOS_AVISO_LINHA_HUB`).
 *
 * - `aplicacao` acima de `LIMITES_CATALOGO_PRODUTO.aplicacao` → cortada (`aplicacao_cortada`).
 * - Referência com código vazio ou acima de `LIMITES_REFERENCIA.codigo`, ou marca acima de `LIMITES_REFERENCIA.marcaNome`, é
 *   descartada sozinha (`referencia_descartada`, uma por referência); depois, acima de `LIMITES_CATALOGO_PRODUTO.referencias`,
 *   a lista é cortada (`referencias_cortadas`).
 * - `oferece_junto` acima de `LIMITES_CATALOGO_PRODUTO.ofereceJunto` → cortado (`oferece_junto_cortado`).
 * - Ausente e `null` não são tocados (ausente = não altera; `null` = limpa). A entrada nunca é alterada.
 */
import { LIMITES_CATALOGO_PRODUTO, LIMITES_REFERENCIA, type CODIGOS_AVISO_LINHA_HUB, type ReferenciaCruzada } from './hub-v1';

export { LIMITES_CATALOGO_PRODUTO, LIMITES_REFERENCIA } from './hub-v1';

/** Os avisos do corte, um subconjunto de `CODIGOS_AVISO_LINHA_HUB`. */
export const CODIGOS_AVISO_CATALOGO_PRODUTO = [
  'aplicacao_cortada',
  'referencias_cortadas',
  'referencia_descartada',
  'oferece_junto_cortado',
] as const satisfies readonly (typeof CODIGOS_AVISO_LINHA_HUB)[number][];
export type CodigoAvisoCatalogoProduto = (typeof CODIGOS_AVISO_CATALOGO_PRODUTO)[number];

/** Aviso da linha: código do Hub, o campo (caminho do payload) e a mensagem, sem o valor do campo. */
export interface AvisoCatalogoProduto {
  codigo: CodigoAvisoCatalogoProduto;
  campo: string;
  mensagem: string;
}

/** Os campos de catálogo que a função lê; o resto do payload passa intacto. */
export interface CamposCatalogoProduto {
  aplicacao?: string | null;
  referencias?: readonly ReferenciaCruzada[] | null;
  oferece_junto?: readonly string[] | null;
}

const referenciaValida = (r: ReferenciaCruzada): boolean => {
  const codigo = r.codigo.trim();
  return codigo.length > 0 && codigo.length <= LIMITES_REFERENCIA.codigo && (r.marca_nome ?? '').length <= LIMITES_REFERENCIA.marcaNome;
};

export function limitarCatalogoDoProduto<T extends CamposCatalogoProduto>(payload: T): { payload: T; avisos: AvisoCatalogoProduto[] } {
  const avisos: AvisoCatalogoProduto[] = [];
  const saida: T = { ...payload };

  const { aplicacao } = payload;
  if (typeof aplicacao === 'string' && aplicacao.length > LIMITES_CATALOGO_PRODUTO.aplicacao) {
    saida.aplicacao = aplicacao.slice(0, LIMITES_CATALOGO_PRODUTO.aplicacao);
    avisos.push({ codigo: 'aplicacao_cortada', campo: 'aplicacao', mensagem: `Aplicação cortada em ${LIMITES_CATALOGO_PRODUTO.aplicacao} caracteres.` });
  }

  const { referencias } = payload;
  if (Array.isArray(referencias)) {
    const validas: ReferenciaCruzada[] = [];
    referencias.forEach((r, i) => {
      if (referenciaValida(r)) validas.push(r);
      else avisos.push({ codigo: 'referencia_descartada', campo: `referencias[${i}]`, mensagem: `Referência descartada: código de 1 a ${LIMITES_REFERENCIA.codigo} caracteres e marca até ${LIMITES_REFERENCIA.marcaNome}.` });
    });
    if (validas.length > LIMITES_CATALOGO_PRODUTO.referencias) {
      avisos.push({ codigo: 'referencias_cortadas', campo: 'referencias', mensagem: `Só as ${LIMITES_CATALOGO_PRODUTO.referencias} primeiras referências foram mantidas.` });
    }
    if (validas.length !== referencias.length || validas.length > LIMITES_CATALOGO_PRODUTO.referencias) {
      saida.referencias = validas.slice(0, LIMITES_CATALOGO_PRODUTO.referencias);
    }
  }

  const { oferece_junto } = payload;
  if (Array.isArray(oferece_junto) && oferece_junto.length > LIMITES_CATALOGO_PRODUTO.ofereceJunto) {
    saida.oferece_junto = oferece_junto.slice(0, LIMITES_CATALOGO_PRODUTO.ofereceJunto);
    avisos.push({ codigo: 'oferece_junto_cortado', campo: 'oferece_junto', mensagem: `Só os ${LIMITES_CATALOGO_PRODUTO.ofereceJunto} primeiros de "oferece junto" foram mantidos.` });
  }

  return { payload: saida, avisos };
}
