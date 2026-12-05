/** Preço vigente em lote (RN-CAD-06 / RN-CAD-24), comum à rota `GET /precos/vigente` e à consulta do pedido. */
import type { PrecoVigente } from '../contracts';
import { precoVigente, resolverPrecoProdutoUnidade } from '../domain';
import type { Repositorios } from './portas';

export type PrecoDoProduto =
  | { produto_id: string; ok: true; preco: PrecoVigente }
  | { produto_id: string; ok: false; motivo: 'fora_da_vigencia' | 'sem_preco' | 'unidade_invalida' };

export const unicos = (ids: readonly string[]) => [...new Set(ids)];

/** Um resultado por produto (sem repetição). `null` quando a tabela não existe. Preço da filial; sem item nela, o da filial padrão. Suporta unidade base e Caixa Master (RN-CAD-24). */
export async function precosVigentesDe(
  r: Repositorios,
  c: { tabela_preco_id: string; filial_id: string; produto_ids: readonly string[]; data: string; unidade?: string },
): Promise<PrecoDoProduto[] | null> {
  const tabela = await r.tabelasPreco.obter(c.tabela_preco_id);
  if (!tabela) return null;
  const produto_ids = unicos(c.produto_ids);
  if (produto_ids.length === 0) return [];
  const padrao = (await r.filiais.padrao())?.id ?? c.filial_id;
  const [itens, produtos] = await Promise.all([
    r.tabelasPreco.itensDosProdutos(tabela.id, produto_ids, unicos([c.filial_id, padrao])),
    r.produtos.porIds(produto_ids),
  ]);
  const prodPorId = new Map(produtos.map((p) => [p.id, p]));

  return produto_ids.map((produto_id): PrecoDoProduto => {
    const prod = prodPorId.get(produto_id);
    if (prod) {
      const res = resolverPrecoProdutoUnidade({
        tabela: { vigencia_inicio: tabela.vigencia_inicio, vigencia_fim: tabela.vigencia_fim, inativa: tabela.inativo },
        itens,
        produto: prod,
        produto_id,
        filial_id: c.filial_id,
        filial_padrao_id: padrao,
        data: c.data,
        unidade: c.unidade,
      });
      if (!res.ok) return { produto_id, ok: false, motivo: res.motivo };
      return {
        produto_id,
        ok: true,
        preco: {
          tabela_preco_id: tabela.id,
          filial_id: res.origem_filial_id,
          produto_id,
          unidade: res.unidade,
          preco_centavos: res.preco_centavos,
          desconto_maximo_bp: res.desconto_maximo_bp,
          origem_filial_id: res.origem_filial_id,
          vigencia_inicio: tabela.vigencia_inicio,
          vigencia_fim: tabela.vigencia_fim,
          origem_preco: res.origem,
          quantidade_embalagem: res.quantidade_embalagem,
        },
      };
    }

    const res = precoVigente({
      tabela: { vigencia_inicio: tabela.vigencia_inicio, vigencia_fim: tabela.vigencia_fim, inativa: tabela.inativo },
      itens,
      produto_id,
      filial_id: c.filial_id,
      filial_padrao_id: padrao,
      data: c.data,
      unidade: c.unidade,
    });
    if (!res.ok) return { produto_id, ok: false, motivo: res.motivo };
    return {
      produto_id,
      ok: true,
      preco: {
        ...res.item,
        tabela_preco_id: tabela.id,
        origem_filial_id: res.origem_filial_id,
        vigencia_inicio: tabela.vigencia_inicio,
        vigencia_fim: tabela.vigencia_fim,
      },
    };
  });
}
