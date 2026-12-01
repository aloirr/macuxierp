import type { Perfil } from '@macuxierp/platform-sdk';
import { ordenarPorRotulo } from '@macuxierp/pedido/web';
import { ParametrosVendasEPedido } from '@macuxierp/pedido/contracts';
import { ehFalhaDeSessao, getValidado } from '@/lib/api';
import { RespostaFonte, urlDaFonte } from '@/lib/descritor/fontes';
import { opcoesDaFonte } from '@/lib/descritor/opcoes-servidor';
import { buscarRegistro } from '@/lib/api';
import { nomeDaCondicao } from '@/lib/pedido-refs';
import { FormularioPedido, type OpcaoCondicao } from './formulario-pedido';

const CADASTROS = '/v1/cadastros';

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

/** Novo pedido com as listas curtas do cadastros (filial, vendedor, condição e tabela, em ordem alfabética) e o frete padrão do tenant. */
export async function NovoPedido({ rota, acesso, perfil }: { rota: string; acesso: string; perfil: Perfil }) {
  const [filiais, vendedores, condicoes, tabelas, frete] = await Promise.all([
    opcoesDaFonte(`${CADASTROS}/filiais`, acesso, perfil),
    opcoesDaFonte(`${CADASTROS}/vendedores`, acesso, perfil),
    condicoesDoPedido(acesso),
    opcoesDaFonte(`${CADASTROS}/tabelas-preco`, acesso, perfil),
    fretePadrao(acesso),
  ]);
  return <FormularioPedido rota={rota} filiais={ordenarPorRotulo(filiais)} vendedores={ordenarPorRotulo(vendedores)} condicoes={condicoes} tabelas={ordenarPorRotulo(tabelas)} fretePadrao={frete} />;
}
