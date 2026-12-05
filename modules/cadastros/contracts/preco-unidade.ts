/**
 * RN-CAD-24: resolução de preço por produto e unidade (unidade base ou Caixa Master).
 * Única definição pura da regra: cadastros (domínio, API e grade de preços) e pedido importam daqui.
 * Arredondamento monetário em centavos pelo Manual da NF-e (meio para cima, RN-CORE-03).
 */
export interface ProdutoUnidadePreco {
  readonly unidade_comercial: string;
  readonly caixa_master_unidade?: string | null;
  readonly caixa_master_quantidade?: number | null;
}

export interface ItemPrecoUnidade {
  readonly filial_id: string;
  readonly produto_id: string;
  readonly unidade?: string | null;
  readonly preco_centavos: number;
  readonly desconto_maximo_bp: number;
}

export interface TabelaVigenciaPreco {
  readonly vigencia_inicio: string;
  readonly vigencia_fim: string | null;
  readonly inativa: boolean;
}

export type OrigemPrecoResolvido = 'proprio' | 'calculado_caixa_master';

export type ResultadoPrecoProdutoUnidade =
  | {
      readonly ok: true;
      readonly unidade: string;
      readonly preco_centavos: number;
      readonly desconto_maximo_bp: number;
      readonly origem: OrigemPrecoResolvido;
      readonly quantidade_embalagem: number;
      readonly origem_filial_id: string;
    }
  | {
      readonly ok: false;
      readonly motivo: 'fora_da_vigencia' | 'sem_preco' | 'unidade_invalida';
    };

/** Normaliza a sigla/nome da unidade (maiúsculas sem espaços nas pontas). */
export function normalizarUnidade(u: string | null | undefined): string {
  return (u ?? '').trim().toUpperCase();
}

/** Unidades válidas para precificação de um produto: unidade base e, quando cadastrada, Caixa Master (RN-CAD-24). */
export function unidadesPermitidasDoProduto(produto: ProdutoUnidadePreco): string[] {
  const base = normalizarUnidade(produto.unidade_comercial);
  const cm = normalizarUnidade(produto.caixa_master_unidade);
  const lista: string[] = [];
  if (base) lista.push(base);
  if (cm && cm !== base && typeof produto.caixa_master_quantidade === 'number' && produto.caixa_master_quantidade > 0) {
    lista.push(cm);
  }
  return lista;
}

/** Arredondamento em centavos inteiros conforme Manual da NF-e (meio para cima para valores não negativos). */
export function calcularPrecoCaixaMasterCentavos(precoBaseCentavos: number, quantidadePorCaixa: number): number {
  return Math.floor(precoBaseCentavos * quantidadePorCaixa + 0.5);
}

/**
 * RN-CAD-24 / RN-CAD-06: resolve o preço de `(produto, unidade)` na tabela vigente:
 * 1. Confere vigência da tabela (limites inclusivos, RN-CAD-06);
 * 2. Confere se `unidade` corresponde à unidade base ou à Caixa Master cadastrada no produto;
 * 3. Se existir registro na tabela para `(produto, unidade)` na filial (ou fallback na filial padrão), retorna o `preco_centavos` próprio;
 * 4. Se `unidade === produto.caixa_master_unidade` e NÃO existir preço próprio para a Caixa Master, mas existir preço para a unidade base
 *    e `caixa_master_quantidade > 0`, calcula automaticamente `round(preco_unidade_base_centavos * caixa_master_quantidade)`.
 */
export function resolverPrecoProdutoUnidade(p: {
  readonly tabela: TabelaVigenciaPreco;
  readonly itens: readonly ItemPrecoUnidade[];
  readonly produto: ProdutoUnidadePreco;
  readonly produto_id: string;
  readonly filial_id: string;
  readonly filial_padrao_id: string;
  readonly data: string;
  readonly unidade?: string | null;
}): ResultadoPrecoProdutoUnidade {
  const { tabela, data, produto } = p;
  if (tabela.inativa || data < tabela.vigencia_inicio || (tabela.vigencia_fim !== null && data > tabela.vigencia_fim)) {
    return { ok: false, motivo: 'fora_da_vigencia' };
  }

  const unidadeBase = normalizarUnidade(produto.unidade_comercial);
  const unidadeCm = normalizarUnidade(produto.caixa_master_unidade);
  const qtdCm = typeof produto.caixa_master_quantidade === 'number' && produto.caixa_master_quantidade > 0
    ? produto.caixa_master_quantidade
    : null;
  const temCaixaMaster = unidadeCm !== '' && unidadeCm !== unidadeBase && qtdCm !== null;

  const desejada = normalizarUnidade(p.unidade) || unidadeBase;
  const ehBase = desejada === unidadeBase;
  const ehCaixaMaster = temCaixaMaster && desejada === unidadeCm;

  if (!ehBase && !ehCaixaMaster) {
    return { ok: false, motivo: 'unidade_invalida' };
  }

  const filiais = p.filial_id === p.filial_padrao_id ? [p.filial_id] : [p.filial_id, p.filial_padrao_id];

  const buscarItem = (unidadeAlvo: string): { item: ItemPrecoUnidade; origem_filial_id: string } | null => {
    for (const filial of filiais) {
      const achado = p.itens.find((i) => {
        if (i.filial_id !== filial || i.produto_id !== p.produto_id) return false;
        const uItem = normalizarUnidade(i.unidade) || unidadeBase;
        return uItem === unidadeAlvo;
      });
      if (achado) return { item: achado, origem_filial_id: filial };
    }
    return null;
  };

  // 1) Preço próprio cadastrado para a unidade pedida
  const proprio = buscarItem(desejada);
  if (proprio) {
    return {
      ok: true,
      unidade: desejada,
      preco_centavos: proprio.item.preco_centavos,
      desconto_maximo_bp: proprio.item.desconto_maximo_bp,
      origem: 'proprio',
      quantidade_embalagem: ehCaixaMaster && qtdCm !== null ? qtdCm : 1,
      origem_filial_id: proprio.origem_filial_id,
    };
  }

  // 2) Fallback automático da Caixa Master a partir do preço da unidade base (RN-CAD-24)
  if (ehCaixaMaster && qtdCm !== null) {
    const base = buscarItem(unidadeBase);
    if (base) {
      return {
        ok: true,
        unidade: unidadeCm,
        preco_centavos: calcularPrecoCaixaMasterCentavos(base.item.preco_centavos, qtdCm),
        desconto_maximo_bp: base.item.desconto_maximo_bp,
        origem: 'calculado_caixa_master',
        quantidade_embalagem: qtdCm,
        origem_filial_id: base.origem_filial_id,
      };
    }
  }

  return { ok: false, motivo: 'sem_preco' };
}
