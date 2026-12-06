import type { Perfil } from '@macuxierp/platform-sdk';
import { ordenarPorRotulo, textoCentavos, textoQuantidade } from '@macuxierp/pedido/web';
import { ParametrosVendasEPedido, Pedido } from '@macuxierp/pedido/contracts';
import { lerOrigem } from '@/lib/descritor/origem';
import { ehFalhaDeSessao, getValidado } from '@/lib/api';
import { RespostaFonte, urlDaFonte } from '@/lib/descritor/fontes';
import { opcoesDaFonte } from '@/lib/descritor/opcoes-servidor';
import { buscarRegistro } from '@/lib/api';
import { nomeDaCondicao, nomeDaFilial } from '@/lib/pedido-refs';
import { FormularioPedido, type OpcaoCondicao, type OpcaoFilial, type PedidoInicial } from './formulario-pedido';

const CADASTROS = '/v1/cadastros';

/** Filiais com as regras comerciais de Frete CIF grátis e mínimo de faturamento (T-0225). */
async function filiaisDoPedido(acesso: string): Promise<OpcaoFilial[]> {
  try {
    const r = await getValidado('/v1/cadastros/filiais?limite=200', RespostaFonte, acesso, 'fonte', true);
    return ordenarPorRotulo(
      r.itens.map((f) => ({
        valor: f.id,
        rotulo: nomeDaFilial(f) || f.id,
        minimoCifCents: typeof f.minimo_cif_cents === 'number' ? f.minimo_cif_cents : 0,
        minimoFaturamentoCents: typeof f.minimo_faturamento_cents === 'number' ? f.minimo_faturamento_cents : 0,
        modalidadeFretePadrao: typeof f.modalidade_frete_padrao === 'string' ? f.modalidade_frete_padrao : null,
      })),
    );
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return [];
  }
}

/** Condições com o financeiro do prazo (`ajuste_pct_bp`, pontos-base com sinal), para o campo só de leitura e o Resumo. Falha que não é de sessão: lista vazia. */
async function condicoesDoPedido(acesso: string): Promise<OpcaoCondicao[]> {
  try {
    const r = await getValidado(urlDaFonte(`${CADASTROS}/condicoes-pagamento`), RespostaFonte, acesso, 'fonte', true);
    return ordenarPorRotulo(
      r.itens.map((c) => ({ valor: c.id, rotulo: nomeDaCondicao(c) || c.id, financeiroBp: typeof c.ajuste_pct_bp === 'number' ? c.ajuste_pct_bp : 0 })),
    );
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return [];
  }
}

/** Modalidade padrão do frete do tenant (`frete_modalidade_padrao`, parâmetros do pedido); sem leitura, CIF (o padrão do contrato). */
async function fretePadrao(acesso: string): Promise<'CIF' | 'FOB'> {
  try {
    const p = await buscarRegistro('/v1/pedido/parametros/vendas-e-pedido', ParametrosVendasEPedido, acesso, 'parametros');
    return p?.frete_modalidade_padrao ?? 'CIF';
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return 'CIF';
  }
}

/** Duplicar (S2): o pedido de origem (`?de=`) vira o preenchimento inicial do Novo pedido, só no front: nada é gravado até "Lançar pedido". Falha na leitura = formulário em branco. */
async function inicialDaCopia(de: string | undefined, acesso: string): Promise<PedidoInicial | undefined> {
  const p = await lerOrigem(de, (id) => `/v1/pedido/pedidos/${id}`, Pedido, acesso);
  if (!p) return undefined;
  return {
    cliente: { id: p.cliente_id, rotulo: p.cliente_retrato.razao_social },
    filial: p.filial_id, vendedor: p.vendedor_id ?? '', condicao: p.condicao_pagamento_id ?? '', tabela: p.tabela_preco_id ?? '', observacao: p.observacao ?? '',
    itens: p.itens.map((i) => ({
      produto_id: i.produto_id, codigo: i.produto_retrato.codigo, descricao: i.produto_retrato.descricao,
      quantidade: textoQuantidade(i.quantidade), preco: textoCentavos(i.preco_unitario_centavos), desconto: i.desconto_centavos ? textoCentavos(i.desconto_centavos) : '',
    })),
  };
}

/** Novo pedido com as listas curtas do cadastros (filial, vendedor, condição e tabela, em ordem alfabética) e o frete padrão do tenant. */
export async function NovoPedido({ rota, acesso, perfil, de }: { rota: string; acesso: string; perfil: Perfil; de?: string | undefined }) {
  const [filiais, vendedores, condicoes, tabelas, frete, inicial] = await Promise.all([
    filiaisDoPedido(acesso),
    opcoesDaFonte(`${CADASTROS}/vendedores`, acesso, perfil),
    condicoesDoPedido(acesso),
    opcoesDaFonte(`${CADASTROS}/tabelas-preco`, acesso, perfil),
    fretePadrao(acesso),
    inicialDaCopia(de, acesso),
  ]);
  return <FormularioPedido key={de ?? 'novo'} {...(inicial ? { inicial } : {})} rota={rota} filiais={filiais} vendedores={ordenarPorRotulo(vendedores)} condicoes={condicoes} tabelas={ordenarPorRotulo(tabelas)} fretePadrao={frete} />;
}
