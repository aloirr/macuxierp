/**
 * Consulta de cadastros para o módulo pedido (T-0013 §3.2, pedido da T-0015). O pedido declara a porta
 * `ConsultaCadastrosPedido` em `modules/pedido/api/portas.ts`; os tipos abaixo são estruturalmente compatíveis com ela,
 * sem o cadastros importar o pedido. Toda consulta roda na transação do chamador (RLS do tenant), em lote, e devolve
 * também o inativo (a decisão é do pedido). O produto sai sem custo (nunca vai ao pedido nem ao FDV).
 */
import type { Transacao } from '@macuxierp/platform-sdk';
import { EnderecoClienteItem, type Cliente, type CondicaoPagamento, Filial, PrecoVigente, Produto, SaldoEstoque } from '../contracts';
import { comNomeMunicipio } from './enderecos';
import { precosVigentesDe, unicos } from './precos-vigentes';
import type { Repositorios } from './portas';
import { escolher } from './util';

const CAMPOS_CLIENTE = ['id', 'tipo_pessoa', 'documento', 'razao_social', 'nome_fantasia', 'ind_ie_dest', 'ie', 'limite_credito_centavos', 'prazo_medio_dias', 'condicao_pagamento_id', 'tabela_preco_id', 'filial_id', 'vendedor_id', 'enderecos', 'inativo'] as const;
const CAMPOS_FILIAL = ['id', 'emissora', 'padrao', 'inativo'] as const;
const CAMPOS_ENDERECO = Object.keys(EnderecoClienteItem.shape) as (keyof EnderecoClienteItem)[];
const CAMPOS_PRODUTO = ['id', 'external_id', 'codigo', 'descricao', 'unidade_comercial', 'ean', 'ncm', 'origem', 'caixa_master_unidade', 'caixa_master_quantidade', 'caixa_master_ean', 'inativo'] as const;

/** Endereço com o `id` e o nome do IBGE (`null` se o código não está na tabela oficial), como no evento C-1/C-3. */
export type EnderecoParaPedido = EnderecoClienteItem & { municipio_nome: string | null };
export type ClienteParaPedido = Omit<Pick<Cliente, (typeof CAMPOS_CLIENTE)[number]>, 'enderecos'> & { enderecos: EnderecoParaPedido[] };
export type FilialParaPedido = Pick<Filial, (typeof CAMPOS_FILIAL)[number]>;
export type ProdutoParaPedido = Pick<Produto, (typeof CAMPOS_PRODUTO)[number]> & { unidades: { unidade: string; fator: number }[] };

export interface ConsultaCadastrosParaPedido {
  cliente(tx: Transacao, id: string): Promise<ClienteParaPedido | null>;
  filial(tx: Transacao, id: string): Promise<FilialParaPedido | null>;
  filialPadrao(tx: Transacao): Promise<string | null>;
  produtos(tx: Transacao, ids: readonly string[]): Promise<ProdutoParaPedido[]>;
  tabelaPadrao(tx: Transacao, data: string): Promise<string | null>;
  precosVigentes(tx: Transacao, c: { tabela_preco_id: string; filial_id: string; produto_ids: readonly string[]; data: string; unidade?: string }): Promise<PrecoVigente[]>;
  saldos(tx: Transacao, filial_id: string, produto_ids: readonly string[]): Promise<SaldoEstoque[]>;
  condicao(tx: Transacao, id: string): Promise<CondicaoPagamento | null>;
  vendedorDoUsuario(tx: Transacao, usuario_id: string): Promise<string | null>;
  /** ADR 0025 §5.4: o usuário do vendedor (`cadastros.vendedor.usuario_id`), inclusive o vendedor inativo; `null` = não existe. */
  usuarioDoVendedor(tx: Transacao, vendedor_id: string): Promise<string | null>;
  /** RN-CORE-47: os vendedores ligados a estes usuários (a equipe), inclusive inativos; usuário que não é vendedor fica fora. */
  vendedoresDosUsuarios(tx: Transacao, usuario_ids: readonly string[]): Promise<string[]>;
}

export function criarConsultaParaPedido(repositorios: (tx: Transacao) => Repositorios): ConsultaCadastrosParaPedido {
  return {
    async cliente(tx, id) {
      const r = repositorios(tx);
      const c = await r.clientes.obter(id);
      if (!c) return null;
      // Cópia tipada só das chaves do item, sem validar de novo: dado antigo não derruba a consulta com 500.
      const itens = ((c.enderecos ?? []) as EnderecoClienteItem[]).map((e) => escolher(e, CAMPOS_ENDERECO));
      return { ...escolher(c, CAMPOS_CLIENTE), enderecos: await comNomeMunicipio(r, itens) };
    },
    async filial(tx, id) {
      const f = await repositorios(tx).filiais.obter(id);
      return f ? escolher(f, CAMPOS_FILIAL) : null;
    },
    async filialPadrao(tx) {
      return (await repositorios(tx).filiais.padrao())?.id ?? null;
    },
    async produtos(tx, ids) {
      const r = repositorios(tx);
      const lista = unicos(ids);
      const [produtos, unidades] = await Promise.all([r.produtos.porIds(lista), r.produtos.unidadesDe(lista)]);
      return produtos.map((p) => {
        const uns = unidades.filter((u) => u.produto_id === p.id).map(({ unidade, fator }) => ({ unidade, fator }));
        if (
          p.caixa_master_unidade &&
          typeof p.caixa_master_quantidade === 'number' &&
          p.caixa_master_quantidade > 0 &&
          !uns.some((u) => u.unidade.toUpperCase() === p.caixa_master_unidade!.toUpperCase())
        ) {
          uns.push({ unidade: p.caixa_master_unidade.toUpperCase(), fator: Math.round(p.caixa_master_quantidade * 10_000) });
        }
        return { ...escolher(p, CAMPOS_PRODUTO), unidades: uns };
      });
    },
    async tabelaPadrao(tx, data) {
      return (await repositorios(tx).tabelasPreco.padraoEm(data))?.id ?? null;
    },
    /** RN-CAD-06 / RN-CAD-24: preço da filial; sem item nela, o da filial padrão. Tabela inexistente, inativa ou fora da vigência, ou produto sem preço: fica fora do resultado. */
    async precosVigentes(tx, c) {
      const res = await precosVigentesDe(repositorios(tx), c);
      return (res ?? []).flatMap((p) => (p.ok ? [p.preco] : []));
    },
    saldos: (tx, filial_id, produto_ids) => repositorios(tx).estoque.saldosDe(filial_id, unicos(produto_ids)),
    condicao: async (tx, id) => (await repositorios(tx).condicoesPagamento.obter(id)) ?? null,
    async vendedorDoUsuario(tx, usuario_id) {
      return (await repositorios(tx).vendedores.vendedoresDosUsuarios([usuario_id], { soAtivos: true })).get(usuario_id) ?? null;
    },
    async usuarioDoVendedor(tx, vendedor_id) {
      return (await repositorios(tx).vendedores.usuariosDosVendedores([vendedor_id])).get(vendedor_id) ?? null;
    },
    async vendedoresDosUsuarios(tx, usuario_ids) {
      return [...(await repositorios(tx).vendedores.vendedoresDosUsuarios(unicos(usuario_ids))).values()];
    },
  };
}
