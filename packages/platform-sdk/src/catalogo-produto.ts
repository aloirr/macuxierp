/**
 * T-0146: corte do catálogo do produto pelos tetos de NEGÓCIO (RN-CAT-09/11 do FDV, 40f5752), numa função pura, para a
 * `/v1/entrada`, o cadastros e a publicação ao FDV usarem a mesma regra. O shape (`ProdutoHub`) só barra os tetos de proteção;
 * acima do teto de negócio o valor é cortado e a linha segue, com aviso (`CODIGOS_AVISO_LINHA_HUB`).
 *
 * - `aplicacao` acima de `limites.aplicacao` → cortada (`aplicacao_cortada`).
 * - Referência com código vazio ou acima de `LIMITES_REFERENCIA.codigo`, ou marca acima de `LIMITES_REFERENCIA.marcaNome`, é
 *   descartada sozinha (`referencia_descartada`, uma por referência); depois, acima de `limites.referencias`, a lista é cortada
 *   (`referencias_cortadas`).
 * - `oferece_junto` acima de `limites.ofereceJunto` → cortado (`oferece_junto_cortado`).
 * - Ausente e `null` não são tocados (ausente = não altera; `null` = limpa). A entrada nunca é alterada; o aviso não leva o valor.
 */
import type { CODIGOS_AVISO_LINHA_HUB, ReferenciaCruzada } from './hub-v1';

/** Tetos de negócio do catálogo no produto. */
export interface LimitesCatalogo {
  readonly aplicacao: number;
  readonly referencias: number;
  readonly ofereceJunto: number;
}

/** Proteção de entrada, anterior ao corte com aviso dos limites de negócio. */
export const LIMITES_PROTECAO_CATALOGO = Object.freeze({ aplicacao: 40_000, referencias: 64 } as const);

/** Os do Hub do FDV (`LIMITES_CATALOGO_PRODUTO`): acima deles o Hub corta e avisa. */
export const LIMITES_CATALOGO_HUB: LimitesCatalogo = Object.freeze({ aplicacao: 20_000, referencias: 32, ofereceJunto: 5 });
/**
 * Os do ERP: o cross-sell guarda até 3 (decisão do Alexandre de 30/11; a regra é a RN-CAD-20, do cadastros). A `/v1/entrada` e
 * o cadastros usam estes.
 */
export const LIMITES_CATALOGO_ERP: LimitesCatalogo = Object.freeze({ aplicacao: 20_000, referencias: 32, ofereceJunto: 3 });
/** Limites da referência cruzada (`LIMITES_REFERENCIA` do FDV): a referência fora deles é descartada sozinha, com aviso. */
export const LIMITES_REFERENCIA = Object.freeze({ codigo: 30, marcaNome: 120 } as const);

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

/** O banco e o catálogo contam pontos de código. Evita materializar listas para textos pequenos. */
export function excedeAplicacaoCatalogo(texto: string, limite: number): boolean {
  return texto.length > limite && (texto.length > 2 * limite || Array.from(texto).length > limite);
}

export function limitarCatalogoDoProduto<T extends CamposCatalogoProduto>(
  payload: T,
  limites: LimitesCatalogo,
): { payload: T; avisos: AvisoCatalogoProduto[] } {
  const avisos: AvisoCatalogoProduto[] = [];
  const saida: T = { ...payload };

  const { aplicacao } = payload;
  if (typeof aplicacao === 'string' && excedeAplicacaoCatalogo(aplicacao, limites.aplicacao)) {
    saida.aplicacao = Array.from(aplicacao).slice(0, limites.aplicacao).join('');
    avisos.push({ codigo: 'aplicacao_cortada', campo: 'aplicacao', mensagem: `Aplicação cortada em ${limites.aplicacao} caracteres.` });
  }

  const { referencias } = payload;
  if (Array.isArray(referencias)) {
    const validas: ReferenciaCruzada[] = [];
    referencias.forEach((r, i) => {
      if (referenciaValida(r)) validas.push(r);
      else
        avisos.push({
          codigo: 'referencia_descartada',
          campo: `referencias[${i}]`,
          mensagem: `Referência descartada: código de 1 a ${LIMITES_REFERENCIA.codigo} caracteres e marca até ${LIMITES_REFERENCIA.marcaNome}.`,
        });
    });
    if (validas.length > limites.referencias) {
      avisos.push({ codigo: 'referencias_cortadas', campo: 'referencias', mensagem: `Só as ${limites.referencias} primeiras referências foram mantidas.` });
    }
    if (validas.length !== referencias.length || validas.length > limites.referencias) {
      saida.referencias = validas.slice(0, limites.referencias);
    }
  }

  const { oferece_junto } = payload;
  if (Array.isArray(oferece_junto) && oferece_junto.length > limites.ofereceJunto) {
    saida.oferece_junto = oferece_junto.slice(0, limites.ofereceJunto);
    avisos.push({ codigo: 'oferece_junto_cortado', campo: 'oferece_junto', mensagem: `Só os ${limites.ofereceJunto} primeiros de "oferece junto" foram mantidos.` });
  }

  return { payload: saida, avisos };
}
