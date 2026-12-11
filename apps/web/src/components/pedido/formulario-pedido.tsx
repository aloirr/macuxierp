'use client';
/**
 * Novo pedido (T-0158, simulação aprovada): bloco Pedido em 8 colunas e Resumo em 4, Itens em largura cheia; "+ Adicionar item" no rodapé do bloco
 * Itens; Cancelar e "Lançar pedido" na barra do rodapé da página. A regra é do módulo (`@macuxierp/pedido/web`): exclusão entre os quatro
 * ajustes (RN-PED-09), conta do Resumo (RN-PED-10) e validação; a API revalida tudo.
 */
import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { AsteriscoObrigatorio, MenuAcoes, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { formatarValorCentavos, interpretarCentavos, interpretarQuantidade } from '@macuxierp/platform-sdk/formatar';
import {
  AJUSTE_VAZIO,
  OPCOES_FRETE,
  ajusteDoTexto,
  calcularGatilhoFreteCifPedido,
  camposDesabilitados,
  entradaCompleta,
  falhaDaEdicao,
  itensParaEnvio,
  linhasDoResumo,
  opcoesDeEndereco,
  precoDoItem,
  simularImpostosPedido,
  textoCentavos,
  totalDoFormulario,
  validarFormulario,
  type AjusteTexto,
  type CampoAjuste,
  type LinhaItemFormulario,
} from '@macuxierp/pedido/web';

import { telaFormulario } from '@/lib/telas';
import { resultadoErro } from '@/lib/resultado-acao';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { escrever, ler } from '@/lib/acoes-cliente';
import { SeletorBusca } from '@/components/descritor/seletor-busca';
import { avisoSalvoComFiltro, useJanela } from '@/components/descritor/janela-cadastro';
import './pedido.css';

export interface OpcaoPedido { valor: string; rotulo: string }
export interface OpcaoFilial extends OpcaoPedido {
  minimoCifCents?: number;
  minimoFaturamentoCents?: number;
  modalidadeFretePadrao?: string | null;
}
export interface OpcaoCondicao extends OpcaoPedido { financeiroBp: number }

export interface SimilarProdutoResumo {
  readonly produto_id: string;
  readonly codigo: string;
  readonly descricao: string;
  readonly marca?: string | null;
  readonly unidade_comercial: string;
  readonly saldo_escala4: number;
  readonly preco_centavos?: number | null;
}

export interface ConsultaSimilaresProduto {
  readonly produto_id: string;
  readonly filial_id: string;
  readonly saldo_escala4: number;
  readonly previsao_chegada_em?: string | null;
  readonly oc_numero?: string | null;
  readonly oc_quantidade_escala4?: number | null;
  readonly similares: readonly SimilarProdutoResumo[];
}

/** `editado`: o usuário digitou o preço (vale como está); sem edição o preço é o base da tabela (RN-PED-10) e a API o calcula quando vem nulo. */
interface Item extends LinhaItemFormulario { chave: string; codigo: string; descricao: string; editado: boolean }

const FONTE_CLIENTE = '/v1/cadastros/clientes';
const FONTE_PRODUTO = '/v1/cadastros/produtos';
const PrecoVigenteResposta = z.object({ preco_centavos: z.number().int().nonnegative() }).passthrough();
const Enderecos = z.object({ itens: z.array(z.object({ id: z.string(), logradouro: z.string(), numero: z.string(), bairro: z.string(), uf: z.string(), tipo: z.string().optional(), municipio_nome: z.string().nullish() }).passthrough()) });
const SimilarItemSchema = z
  .object({
    produto_id: z.string(),
    codigo: z.string(),
    descricao: z.string(),
    marca: z.string().nullable().optional(),
    unidade_comercial: z.string().default('UN'),
    saldo_escala4: z.number().int().default(0),
    preco_centavos: z.number().int().nullable().optional(),
  })
  .passthrough();
const SimilaresRespostaSchema = z
  .object({
    produto_id: z.string(),
    filial_id: z.string(),
    saldo_escala4: z.number().int(),
    previsao_chegada_em: z.string().nullable().optional(),
    oc_numero: z.string().nullable().optional(),
    oc_quantidade_escala4: z.number().int().nullable().optional(),
    similares: z.array(SimilarItemSchema).default([]),
  })
  .passthrough();

const vazio = (n: number): Item => ({ chave: `item-${n}`, produto_id: '', codigo: '', descricao: '', quantidade: '', preco: '', desconto: '', editado: false });
const reais = (c: number): string => `R$\u00a0${formatarValorCentavos(c)}`;
const dataBr = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};
const qtdEscala4Texto = (q: number): string => {
  const n = q / 10_000;
  return Number.isInteger(n) ? String(n) : n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
};

const ROTULO_AJUSTE: Readonly<Record<CampoAjuste, string>> = { desconto_pct: 'Desconto %', desconto_valor: 'Desconto R$', acrescimo_pct: 'Acréscimo %', acrescimo_valor: 'Acréscimo R$' };

/** Campo com rótulo, erro e a ligação aria entre eles. */
function Campo({ id, rotulo, coluna, erro, obrigatorio, children }: { id: string; rotulo: string; coluna: number; erro?: string | undefined; obrigatorio?: boolean; children: React.ReactNode }) {
  return (
    <div className={`campo c-${coluna}`}>
      <label htmlFor={id}><span>{rotulo}{obrigatorio ? <AsteriscoObrigatorio /> : null}</span></label>
      {children}
      {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
    </div>
  );
}

/** Preenchimento inicial (Duplicar ou Editar): dados e itens de um pedido lido; o preço dos itens vale como está (`editado`). */
export interface PedidoInicial {
  cliente: { id: string; rotulo: string }; filial: string; vendedor: string; condicao: string; tabela: string; observacao: string; frete?: 'CIF' | 'FOB';
  entrega?: string;
  ajuste?: AjusteTexto;
  itens: readonly { produto_id: string; codigo: string; descricao: string; quantidade: string; preco: string; desconto: string }[];
}

export interface SnapshotPedidoFormulario {
  clienteId: string;
  filial: string;
  vendedor: string;
  condicao: string;
  tabela: string;
  ajuste: AjusteTexto;
  entrega: string;
  frete: 'CIF' | 'FOB';
  observacao: string;
  itens: readonly { produto_id: string; quantidade: string; preco: string; desconto: string }[];
}

/** Regra pura: detecta se houve qualquer alteração não salva no cabeçalho ou nos itens do pedido. */
export function pedidoAlterado(inicial: SnapshotPedidoFormulario, atual: SnapshotPedidoFormulario): boolean {
  if (
    inicial.clienteId !== atual.clienteId
    || inicial.filial !== atual.filial
    || inicial.vendedor !== atual.vendedor
    || inicial.condicao !== atual.condicao
    || inicial.tabela !== atual.tabela
    || inicial.entrega !== atual.entrega
    || inicial.frete !== atual.frete
    || inicial.observacao !== atual.observacao
    || inicial.ajuste.desconto_pct !== atual.ajuste.desconto_pct
    || inicial.ajuste.desconto_valor !== atual.ajuste.desconto_valor
    || inicial.ajuste.acrescimo_pct !== atual.ajuste.acrescimo_pct
    || inicial.ajuste.acrescimo_valor !== atual.ajuste.acrescimo_valor
  ) return true;
  if (inicial.itens.length !== atual.itens.length) return true;
  for (let i = 0; i < atual.itens.length; i++) {
    const a = atual.itens[i];
    const b = inicial.itens[i];
    if (!a || !b) return true;
    if (a.produto_id !== b.produto_id || a.quantidade !== b.quantidade || a.preco !== b.preco || a.desconto !== b.desconto) {
      return true;
    }
  }
  return false;
}

/** Regra pura: verifica se o pedido salvo continua atendendo aos filtros ativos da lista de pedidos. */
export function pedidoAtendeFiltrosLista(
  dados: { filial_id: string; vendedor_id: string; status?: string },
  filtros: Readonly<Record<string, string>>,
): boolean {
  if (filtros.filial_id && dados.filial_id !== filtros.filial_id) return false;
  if (filtros.vendedor_id && dados.vendedor_id !== filtros.vendedor_id) return false;
  if (filtros.status && dados.status && dados.status !== filtros.status) return false;
  return true;
}

export function FormularioPedido({ rota, filiais, vendedores, condicoes, tabelas, fretePadrao, inicial, consultasIniciais, edicao, filtrosAtivos }: {
  inicial?: PedidoInicial;
  consultasIniciais?: Readonly<Record<string, ConsultaSimilaresProduto>>;
  /** Presente na edição (`PUT /v1/pedido/pedidos/:id` com `If-Match = versao`). */
  edicao?: { id: string; versao: string };
  /** Filtros ativos na lista de pedidos (para manter filtros e avisar caso o registro salvo saia do filtro). */
  filtrosAtivos?: Readonly<Record<string, string>>;
  rota: string;
  filiais: readonly OpcaoFilial[];
  vendedores: readonly OpcaoPedido[];
  condicoes: readonly OpcaoCondicao[];
  tabelas: readonly OpcaoPedido[];
  fretePadrao: 'CIF' | 'FOB';
}) {
  const tela = telaFormulario(rota);
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();
  const [cliente, setCliente] = useState(inicial?.cliente ?? { id: '', rotulo: '' });
  const [filial, setFilial] = useState(inicial?.filial ?? '');
  const [vendedor, setVendedor] = useState(inicial?.vendedor ?? '');
  const [condicao, setCondicao] = useState(inicial?.condicao ?? '');
  const [tabela, setTabela] = useState(inicial?.tabela ?? '');
  const [ajuste, setAjuste] = useState<AjusteTexto>(inicial?.ajuste ?? AJUSTE_VAZIO);
  const [entrega, setEntrega] = useState(inicial?.entrega ?? '');
  const [enderecos, setEnderecos] = useState<readonly OpcaoPedido[]>([]);
  const [frete, setFrete] = useState<'CIF' | 'FOB'>(inicial?.frete ?? fretePadrao);
  const [observacao, setObservacao] = useState(inicial?.observacao ?? '');
  const itensIniciais = useMemo<Item[]>(
    () => (inicial && inicial.itens.length > 0 ? inicial.itens.map((i, n) => ({ ...i, chave: `item-${n + 1}`, editado: true })) : [vazio(1)]),
    [inicial],
  );
  const [itens, setItens] = useState<Item[]>(itensIniciais);
  /** Preço vigente da tabela (centavos) por tabela, filial e produto; ausente = ainda não lido ou sem preço na tabela. */
  const [precosTabela, setPrecosTabela] = useState<Readonly<Record<string, number>>>({});
  /** T-0223: estoque, previsão de chegada e similares consultados por `${filial}|${produto_id}`. */
  const [similaresPorChave, setSimilaresPorChave] = useState<Readonly<Record<string, ConsultaSimilaresProduto>>>(consultasIniciais ?? {});
  const pedidos = useRef(new Set<string>());
  const pedidosSimilares = useRef(new Set<string>());
  const proxima = useRef(inicial ? inicial.itens.length + 1 : 2);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const [recarregar, setRecarregar] = useState(false);
  const enviandoRef = useRef(false);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const chave = useRef<EstadoChave | null>(null);
  const entregaInicialRef = useRef<string>(inicial?.entrega ?? '');

  const snapshotInicial = useMemo<SnapshotPedidoFormulario>(
    () => ({
      clienteId: inicial?.cliente.id ?? '',
      filial: inicial?.filial ?? '',
      vendedor: inicial?.vendedor ?? '',
      condicao: inicial?.condicao ?? '',
      tabela: inicial?.tabela ?? '',
      ajuste: inicial?.ajuste ?? AJUSTE_VAZIO,
      entrega: entregaInicialRef.current,
      frete: inicial?.frete ?? fretePadrao,
      observacao: inicial?.observacao ?? '',
      itens: itensIniciais.map(({ produto_id, quantidade, preco, desconto }) => ({ produto_id, quantidade, preco, desconto })),
    }),
    [inicial, fretePadrao, itensIniciais],
  );

  const estaAlterado = useMemo(
    () =>
      pedidoAlterado(snapshotInicial, {
        clienteId: cliente.id,
        filial,
        vendedor,
        condicao,
        tabela,
        ajuste,
        entrega,
        frete,
        observacao,
        itens: itens.map(({ produto_id, quantidade, preco, desconto }) => ({ produto_id, quantidade, preco, desconto })),
      }),
    [snapshotInicial, cliente.id, filial, vendedor, condicao, tabela, ajuste, entrega, frete, observacao, itens],
  );

  useEffect(() => {
    if (!janela) return;
    janela.marcarAlterado(estaAlterado);
    return () => janela.marcarAlterado(false);
  }, [estaAlterado, janela]);

  // Endereços do cliente escolhido: o principal já vem marcado (ou o endereço salvo na edição).
  useEffect(() => {
    let atual = true;
    setEnderecos([]);
    const manterEntregaSalva = Boolean(inicial?.entrega && cliente.id === inicial.cliente.id);
    if (!manterEntregaSalva) setEntrega('');
    if (!cliente.id) return;
    void ler(`${FONTE_CLIENTE}/${cliente.id}/enderecos`).then((r) => {
      if (!atual || !r.ok) return;
      const lido = Enderecos.safeParse(r.dados);
      if (!lido.success) return;
      const lista = lido.data.itens.map((e) => ({ id: e.id, logradouro: e.logradouro, numero: e.numero, bairro: e.bairro, uf: e.uf, tipo: e.tipo === 'principal' ? ('principal' as const) : ('entrega' as const), municipio_nome: e.municipio_nome ?? null }));
      setEnderecos(opcoesDeEndereco(lista));
      const padrao = (manterEntregaSalva && lista.some((e) => e.id === inicial?.entrega) ? inicial?.entrega : undefined)
        ?? lista.find((e) => e.tipo === 'principal')?.id
        ?? lista[0]?.id
        ?? '';
      setEntrega(padrao);
      if (cliente.id === (inicial?.cliente.id ?? '') && !entregaInicialRef.current) {
        entregaInicialRef.current = padrao;
      }
    });
    return () => { atual = false; };
  }, [cliente.id, inicial?.cliente.id, inicial?.entrega]);

  // Preço vigente da tabela escolhida, por produto (API de preços do cadastros); sem tabela escolhida o preço é digitado.
  const produtos = itens.map((i) => i.produto_id).join(',');
  useEffect(() => {
    if (!tabela || !filial) return;
    for (const produto of new Set(produtos.split(',').filter(Boolean))) {
      const k = `${tabela}|${filial}|${produto}`;
      if (pedidos.current.has(k)) continue;
      pedidos.current.add(k);
      void ler(`/v1/cadastros/precos/vigente?${new URLSearchParams({ produto_id: produto, filial_id: filial, tabela_preco_id: tabela })}`).then((r) => {
        const lido = r.ok ? PrecoVigenteResposta.safeParse(r.dados) : null;
        if (lido?.success) setPrecosTabela((m) => ({ ...m, [k]: lido.data.preco_centavos }));
        else pedidos.current.delete(k);
      });
    }
  }, [tabela, filial, produtos]);

  // T-0223: consulta estoque, previsão de chegada e similares para cada produto selecionado na filial.
  useEffect(() => {
    if (!filial) return;
    for (const produto of new Set(produtos.split(',').filter(Boolean))) {
      const k = `${filial}|${produto}`;
      if (pedidosSimilares.current.has(k) || similaresPorChave[k]) continue;
      pedidosSimilares.current.add(k);
      const q = new URLSearchParams({ filial_id: filial, ...(tabela ? { tabela_preco_id: tabela } : {}) });
      void ler(`/v1/cadastros/produtos/${produto}/similares?${q}`).then((r) => {
        const lido = r.ok ? SimilaresRespostaSchema.safeParse(r.dados) : null;
        if (lido?.success) setSimilaresPorChave((m) => ({ ...m, [k]: lido.data }));
        else pedidosSimilares.current.delete(k);
      });
    }
  }, [filial, tabela, produtos, similaresPorChave]);

  const desligado = camposDesabilitados(ajuste);
  const financeiroBp = condicoes.find((c) => c.valor === condicao)?.financeiroBp ?? 0;
  /** Linhas com o preço que a tela mostra: o digitado ou, sem edição, o preço base = tabela × (1 ± financeiro). */
  const linhas = itens.map((i) => precoDoItem(i, i.produto_id ? precosTabela[`${tabela}|${filial}|${i.produto_id}`] : undefined, tabela !== '', financeiroBp, textoCentavos));
  /** produto_id → preço vigente da tabela e filial escolhidas (não o digitado); acompanha a troca de tabela ou filial. */
  const precosVigentes = Object.fromEntries(itens.flatMap((i) => { const v = i.produto_id ? precosTabela[`${tabela}|${filial}|${i.produto_id}`] : undefined; return i.produto_id && v !== undefined ? [[i.produto_id, v]] : []; }));
  const resumo = linhasDoResumo(linhas, ajuste, financeiroBp, precosVigentes);

  // T-0225: regra comercial da filial selecionada e gatilho de Frete CIF grátis
  const filialAtual = filiais.find((f) => f.valor === filial) ?? (filiais.length === 1 ? filiais[0] : undefined);
  const subtotalAtualCents = totalDoFormulario(linhas).centavos;
  const minimoCifCents = filialAtual?.minimoCifCents ?? 0;
  const minimoFatCents = filialAtual?.minimoFaturamentoCents ?? 0;
  const cif = calcularGatilhoFreteCifPedido({ valor_pedido_cents: subtotalAtualCents, minimo_cif_cents: minimoCifCents });
  const pctCif = Math.min(100, Math.round(cif.percentual_bps / 100));

  // T-0224: simulação fiscal por fora (ICMS-ST, IPI, SUFRAMA) sobre as linhas válidas do pedido
  const itensSimulacao = linhas
    .map((l, idx) => {
      const qtd = interpretarQuantidade(l.quantidade) ?? 0;
      const preco = interpretarCentavos(l.preco) ?? 0;
      const desc = l.desconto ? (interpretarCentavos(l.desconto) ?? 0) : 0;
      if (qtd <= 0 || preco <= 0) return null;
      return {
        sequencia: idx + 1,
        ...(l.produto_id ? { produto_id: l.produto_id } : {}),
        quantidade_escala4: qtd,
        valor_unitario_cents: preco,
        desconto_cents: Math.min(desc, Math.round((qtd * preco) / 10_000)),
        mva_bp: 0,
        aliquota_icms_proprio_bp: 0,
        aliquota_icms_st_bp: 0,
        aliquota_ipi_bp: 0,
        desconto_suframa_bp: 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const simulacaoFiscal =
    itensSimulacao.length > 0
      ? simularImpostosPedido({ suframa_ativo: false, itens: itensSimulacao })
      : { subtotal_cents: 0, icms_st_cents: 0, ipi_cents: 0, desconto_suframa_cents: 0, total_com_impostos_cents: 0, itens: [] };

  // T-0223: primeiro item do pedido com estoque zerado na filial selecionada (exibe exceção + previsão + similares)
  const itemSemEstoque = linhas
    .map((l) => {
      if (!l.produto_id || !filial) return null;
      const consulta = similaresPorChave[`${filial}|${l.produto_id}`];
      if (!consulta || consulta.saldo_escala4 > 0) return null;
      return { item: l, consulta };
    })
    .find((x): x is NonNullable<typeof x> => x !== null);

  const mudaAjuste = (c: CampoAjuste, v: string) => setAjuste((a) => ({ ...a, [c]: v }));
  const mudaItem = (chaveItem: string, p: Partial<Item>) => setItens((l) => l.map((i) => (i.chave === chaveItem ? { ...i, ...p } : i)));
  const escolherProduto = (chaveItem: string, v: string, r: string) => {
    const [codigo, ...resto] = r.split(' · ');
    mudaItem(chaveItem, { produto_id: v, editado: false, preco: '', codigo: resto.length > 0 ? (codigo ?? '') : '', descricao: resto.length > 0 ? resto.join(' · ') : r });
  };
  const trocarPorSimilar = (chaveItem: string, sim: SimilarProdutoResumo) => {
    mudaItem(chaveItem, {
      produto_id: sim.produto_id,
      codigo: sim.codigo,
      descricao: sim.descricao,
      preco: typeof sim.preco_centavos === 'number' ? textoCentavos(sim.preco_centavos) : '',
      editado: typeof sim.preco_centavos === 'number',
    });
  };
  const remover = (chaveItem: string) => setItens((l) => (l.length === 1 ? [vazio(proxima.current++)] : l.filter((i) => i.chave !== chaveItem)));

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    if (!tela || enviandoRef.current || ocupado) return;
    limpar();
    const base = validarFormulario({ filial_id: filial, cliente_id: cliente.id, condicao_pagamento_id: condicao, endereco_entrega_id: entrega, observacao, itens: linhas.map(({ produto_id, quantidade, preco, desconto }) => ({ produto_id, quantidade, preco, desconto })) });
    const lido = ajusteDoTexto(ajuste);
    const e: Record<string, string> = { ...(base.ok ? {} : base.erros), ...(lido.ok ? {} : lido.erros) };
    setErros(e);
    if (!base.ok || !lido.ok || resumo.erro) {
      if (resumo.erro && Object.keys(e).length === 0) mostrar(resultadoErro(resumo.erro));
      return;
    }
    let corpo;
    try {
      corpo = entradaCompleta({ ...base.entrada, itens: itensParaEnvio(base.entrada.itens, linhas) }, { vendedor_id: vendedor, tabela_preco_id: tabela, frete_modalidade: frete === fretePadrao ? null : frete, ajuste: lido.ajuste });
    } catch {
      return mostrar(resultadoErro('Confira os dados do pedido e tente de novo.'));
    }
    enviandoRef.current = true;
    setOcupado(true);
    setRecarregar(false);
    const estado = chaveParaEnvio(chave.current ?? novoEstado(tela.novaChave), corpo, tela.novaChave);
    chave.current = estado;
    const r = await escrever(
      edicao
        ? { metodo: 'PUT', caminho: `${tela.api}/${edicao.id}`, corpo, idempotencia: estado.chave, versao: edicao.versao, recarregar: janela?.urlDaLista ?? tela.voltar }
        : { metodo: 'POST', caminho: tela.api, corpo, idempotencia: estado.chave, recarregar: janela?.urlDaLista ?? tela.voltar },
    );
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    enviandoRef.current = false;
    setOcupado(false);
    if (r.ok) {
      if (janela) {
        janela.marcarAlterado(false);
        const atende = pedidoAtendeFiltrosLista({ filial_id: filial, vendedor_id: vendedor, status: 'em_analise' }, filtrosAtivos ?? {});
        const avisoBase = edicao ? 'Pedido salvo.' : 'Pedido lançado.';
        return janela.salvou(avisoSalvoComFiltro(avisoBase, atende));
      }
      if (edicao) return router.push(tela.edicao?.voltarPara ? tela.edicao.voltarPara(edicao.id) : tela.voltar);
      return router.push(r.id ? tela.depois(r.id) : tela.voltar);
    }
    setErros(r.campos ?? {});
    const falha = edicao ? falhaDaEdicao({ status: r.status ?? (r.desatualizado ? 412 : 0), codigo: r.codigo ?? '', message: r.mensagem }) : null;
    if (falha?.recarregar) setRecarregar(true);
    mostrar(resultadoErro(falha?.mensagem ?? r.mensagem));
  }

  if (!tela) return <p className="erro" role="alert">Formulário não encontrado.</p>;
  const idc = (n: string) => `pedido-${n}`;
  return (
    <form id={idForm} className="pedido-grade" onSubmit={(ev) => void enviar(ev)} noValidate aria-busy={ocupado}>
      <RegiaoErros temErro={Object.keys(erros).length > 0 || resultado !== null} />
      <section className="bloco-pedido bloco-8" aria-labelledby={idc('t-pedido')}>
        <h2 id={idc('t-pedido')}>Pedido</h2>
        <div className="cartao-pedido grade-12">
          <Campo id={idc('cliente')} rotulo="Cliente" coluna={4} erro={erros.cliente_id} obrigatorio>
            <SeletorBusca id={idc('cliente')} fonte={FONTE_CLIENTE} rotulo="Cliente" valor={cliente.id} rotuloDoValor={cliente.rotulo} obrigatorio invalido={Boolean(erros.cliente_id)}
              aoEscolher={(v, r) => setCliente({ id: v, rotulo: r })} />
          </Campo>
          <Campo id={idc('filial')} rotulo="Filial" coluna={3} erro={erros.filial_id} obrigatorio>
            <select id={idc('filial')} required aria-required="true" value={filial} onChange={(e) => setFilial(e.target.value)} aria-invalid={erros.filial_id ? true : undefined}>
              <option value="">Selecione</option>
              {filiais.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          <Campo id={idc('vendedor')} rotulo="Vendedor" coluna={3}>
            <select id={idc('vendedor')} value={vendedor} onChange={(e) => setVendedor(e.target.value)}>
              <option value="">Selecione</option>
              {vendedores.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          <Campo id={idc('condicao')} rotulo="Condição" coluna={2} erro={erros.condicao_pagamento_id}>
            <select id={idc('condicao')} value={condicao} onChange={(e) => setCondicao(e.target.value)} aria-invalid={erros.condicao_pagamento_id ? true : undefined}>
              <option value="">Selecione</option>
              {condicoes.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          <Campo id={idc('tabela')} rotulo="Tabela de preço" coluna={4}>
            <select id={idc('tabela')} value={tabela} onChange={(e) => setTabela(e.target.value)}>
              <option value="">Do cliente</option>
              {tabelas.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          {(['desconto_pct', 'desconto_valor', 'acrescimo_pct', 'acrescimo_valor'] as const).map((c) => (
            <Campo key={c} id={idc(c)} rotulo={ROTULO_AJUSTE[c]} coluna={2} erro={erros[c]}>
              <input id={idc(c)} className="num" type="text" inputMode="decimal" lang="pt-BR" value={ajuste[c]} placeholder="0,00" disabled={desligado[c]} onChange={(e) => mudaAjuste(c, e.target.value)} aria-invalid={erros[c] ? true : undefined} />
            </Campo>
          ))}
          <Campo id={idc('entrega')} rotulo="Entrega" coluna={8} erro={erros.endereco_entrega_id}>
            <select id={idc('entrega')} value={entrega} onChange={(e) => setEntrega(e.target.value)} disabled={enderecos.length === 0}>
              {enderecos.length === 0 && <option value="">{cliente.id ? '—' : 'Escolha o cliente'}</option>}
              {enderecos.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          <Campo id={idc('frete')} rotulo="Frete" coluna={4}>
            <select id={idc('frete')} value={frete} onChange={(e) => setFrete(e.target.value === 'FOB' ? 'FOB' : 'CIF')}>
              {OPCOES_FRETE.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          <Campo id={idc('observacao')} rotulo="Observação" coluna={12}>
            <input id={idc('observacao')} type="text" maxLength={500} value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Opcional" />
          </Campo>
        </div>
      </section>
      <section className="bloco-pedido bloco-4" aria-labelledby={idc('t-resumo')}>
        <h2 id={idc('t-resumo')}>Resumo</h2>
        <div className="cartao-pedido">
          <dl className="resumo-pedido" aria-live="polite">
            {resumo.linhas.map((l) => (
              <div key={l.rotulo} className={`resumo-${l.tipo}`}>
                <dt>{l.rotulo}</dt>
                <dd data-testid={l.tipo === 'total' ? 'total-pedido' : undefined}>{l.valor}</dd>
              </div>
            ))}
          </dl>
          {resumo.erro && <p className="erro-campo">{resumo.erro}</p>}
        </div>
      </section>
      <section className="bloco-pedido bloco-12" aria-labelledby={idc('t-itens')}>
        <h2 id={idc('t-itens')}>Itens</h2>
        <div className="cartao-pedido cartao-itens">
          {erros.itens && <p className="erro-campo" role="alert">{erros.itens}</p>}
          <div className="itens-pedido" role="table" aria-label="Itens do pedido">
            <div className="item-pedido item-cabeca" role="row">
              <span className="i-1" role="columnheader">Código</span><span className="i-3" role="columnheader">Descrição</span><span className="i-1 num" role="columnheader">Qtd</span>
              <span className="i-2 num" role="columnheader">Preço unit.</span><span className="i-2 num" role="columnheader">Desc. item</span><span className="i-2 num" role="columnheader">Subtotal</span><span className="i-1 i-rem" role="columnheader">Ações</span>
            </div>
            {linhas.map((i, n) => {
              const erroLinha = [erros[`itens.${n}.produto_id`], erros[`itens.${n}.quantidade`], erros[`itens.${n}.preco`], erros[`itens.${n}.desconto`]].filter(Boolean).join(' ');
              return (
                <div key={i.chave} className="item-pedido" role="row">
                  <span className="i-1 cod" data-rotulo="Código" role="cell">{i.codigo || '—'}</span>
                  <span className="i-3" data-rotulo="Descrição" role="cell">
                    <SeletorBusca fonte={FONTE_PRODUTO} rotulo={`Produto do item ${n + 1}`} valor={i.produto_id} rotuloDoValor={i.descricao} placeholder="Buscar produto" aoEscolher={(v, r) => (v === '' ? mudaItem(i.chave, { produto_id: '', codigo: '', descricao: '' }) : escolherProduto(i.chave, v, r))} />
                  </span>
                  <span className="i-1" data-rotulo="Qtd" role="cell"><input className="num" type="text" inputMode="decimal" lang="pt-BR" aria-label={`Quantidade do item ${n + 1}`} value={i.quantidade} onChange={(e) => mudaItem(i.chave, { quantidade: e.target.value })} aria-invalid={erros[`itens.${n}.quantidade`] ? true : undefined} /></span>
                  <span className="i-2" data-rotulo="Preço unit." role="cell"><input className="num" type="text" inputMode="decimal" lang="pt-BR" aria-label={`Preço unitário do item ${n + 1}`} value={i.preco} onChange={(e) => mudaItem(i.chave, { preco: e.target.value, editado: true })} aria-invalid={erros[`itens.${n}.preco`] ? true : undefined} /></span>
                  <span className="i-2" data-rotulo="Desc. item" role="cell"><input className="num" type="text" inputMode="decimal" lang="pt-BR" aria-label={`Desconto do item ${n + 1}`} value={i.desconto} placeholder="0,00" onChange={(e) => mudaItem(i.chave, { desconto: e.target.value })} aria-invalid={erros[`itens.${n}.desconto`] ? true : undefined} /></span>
                  <span className="i-2 num" data-rotulo="Subtotal" role="cell">{reais(totalDoFormulario([i]).centavos)}</span>
                  <span className="i-1 i-rem num" role="cell"><MenuAcoes rotuloLinha={`item ${n + 1}`} acoes={[{ chave: 'remover', rotulo: 'Excluir', perigo: true, aoAcionar: () => remover(i.chave) }]} /></span>
                  {erroLinha && <span className="erro-campo i-todas" role="alert">{erroLinha}</span>}
                </div>
              );
            })}
          </div>
          <div className="barra-acoes barra-bloco">
            <button type="button" className="mx-botao-secundario" onClick={() => setItens((l) => [...l, vazio(proxima.current++)])}>+ Adicionar item</button>
          </div>
        </div>
      </section>

      {/* T-0223: Produto sem estoque + Previsão de chegada + Produtos similares em estoque */}
      {itemSemEstoque && (
        <section className="bloco-pedido bloco-12" aria-labelledby={idc('t-similares')}>
          <h2 id={idc('t-similares')}>Estoque, previsão de chegada e similares</h2>
          <div className="produto-sem-estoque" aria-label="Produto sem estoque">
            <div className="prod-ident">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span className="cod-cell">{itemSemEstoque.item.codigo || itemSemEstoque.item.produto_id}</span>
                <span className="selo-excecao selo-excecao-erro">Sem estoque</span>
              </div>
              <span className="prod-nome">{itemSemEstoque.item.descricao}</span>
            </div>
            <div className="regra-item">
              <span className="rotulo-micro">Saldo na filial</span>
              <span className="regra-valor">0 UN</span>
            </div>
            <div className="previsao-box">
              <span className="rotulo-micro">Previsão de chegada</span>
              <span className="previsao-data">
                {itemSemEstoque.consulta.previsao_chegada_em
                  ? `Previsto: ${dataBr(itemSemEstoque.consulta.previsao_chegada_em)}`
                  : 'Sem previsão informada'}
              </span>
              {(itemSemEstoque.consulta.oc_numero || itemSemEstoque.consulta.oc_quantidade_escala4) && (
                <span className="texto-sec">
                  {[
                    itemSemEstoque.consulta.oc_numero ? `OC ${itemSemEstoque.consulta.oc_numero}` : null,
                    typeof itemSemEstoque.consulta.oc_quantidade_escala4 === 'number'
                      ? `${qtdEscala4Texto(itemSemEstoque.consulta.oc_quantidade_escala4)} UN`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
          </div>

          {itemSemEstoque.consulta.similares.length > 0 && (
            <div className="cartao-pedido">
              <div className="cif-linha-topo">
                <span className="rotulo-micro">
                  Produtos similares em estoque ({itemSemEstoque.consulta.similares.length})
                </span>
                <span className="texto-sec">
                  Substitutos diretos para {itemSemEstoque.item.codigo || itemSemEstoque.item.descricao}
                </span>
              </div>
              <div className="tabela-modelo1-wrap">
                <table className="tabela-modelo1">
                  <thead>
                    <tr>
                      <th scope="col">Código</th>
                      <th scope="col">Marca</th>
                      <th scope="col" className="col-num">Saldo</th>
                      <th scope="col" className="col-num">Preço unit.</th>
                      <th scope="col">UN</th>
                      <th scope="col">Produto similar</th>
                      <th scope="col" className="col-num">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itemSemEstoque.consulta.similares.map((sim) => (
                      <tr key={sim.produto_id}>
                        <td className="cod-cell">{sim.codigo}</td>
                        <td>{sim.marca ?? '—'}</td>
                        <td className="col-num">
                          {qtdEscala4Texto(sim.saldo_escala4)} {sim.unidade_comercial}
                        </td>
                        <td className="col-num texto-forte">
                          {typeof sim.preco_centavos === 'number' ? reais(sim.preco_centavos) : '—'}
                        </td>
                        <td>{sim.unidade_comercial}</td>
                        <td>{sim.descricao}</td>
                        <td className="col-num">
                          <MenuAcoes
                            rotuloLinha={sim.codigo || sim.descricao}
                            principal={{
                              rotulo: 'Trocar por similar',
                              aoAcionar: () => trocarPorSimilar(itemSemEstoque.item.chave, sim),
                            }}
                            acoes={[]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* T-0225 + T-0224: Bloco inferior 12 colunas — Regra da filial e Frete CIF grátis (7) + Simulação fiscal (5) */}
      <section className="bloco-pedido bloco-7" aria-labelledby={idc('t-cif')}>
        <h2 id={idc('t-cif')}>Regra da filial e Frete CIF grátis</h2>
        <div className="cartao-pedido">
          <div className="cif-linha-topo">
            <span className="rotulo-micro">Gatilho CIF</span>
            {minimoCifCents > 0 ? (
              cif.atingido ? (
                <span className="cif-destaque-ok">Frete CIF grátis atingido</span>
              ) : (
                <span className="cif-destaque-falta">Faltam {reais(cif.faltam_cents)} para Frete CIF grátis</span>
              )
            ) : (
              <span className="cif-destaque-ok">Sem mínimo CIF configurado</span>
            )}
          </div>
          {minimoCifCents > 0 && (
            <div
              className="cif-barra-trilha"
              role="progressbar"
              aria-valuenow={pctCif}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progresso para Frete CIF grátis"
            >
              <div className={`cif-barra-fill${cif.atingido ? '' : ' falta'}`} style={{ width: `${pctCif}%` }} />
            </div>
          )}
          <div className="regra-grid">
            <div className="regra-item">
              <span className="rotulo-micro">Pedido atual</span>
              <span className="regra-valor">{reais(subtotalAtualCents)}</span>
            </div>
            <div className="regra-item">
              <span className="rotulo-micro">Mínimo CIF grátis</span>
              <span className="regra-valor">{minimoCifCents > 0 ? reais(minimoCifCents) : '—'}</span>
            </div>
            <div className="regra-item">
              <span className="rotulo-micro">Mínimo faturamento</span>
              <span className="regra-valor">{minimoFatCents > 0 ? reais(minimoFatCents) : '—'}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="bloco-pedido bloco-5" aria-labelledby={idc('t-sim-fiscal')}>
        <h2 id={idc('t-sim-fiscal')}>Simulação fiscal (ST / IPI / SUFRAMA)</h2>
        <div className="cartao-pedido">
          <div className="resumo-fiscal-lista">
            <div className="fiscal-linha">
              <span className="texto-sec">Subtotal mercadorias</span>
              <span className="num texto-forte">{reais(simulacaoFiscal.subtotal_cents)}</span>
            </div>
            <div className="fiscal-linha">
              <span className="texto-sec">ICMS-ST (por fora)</span>
              <span className="num">{reais(simulacaoFiscal.icms_st_cents)}</span>
            </div>
            <div className="fiscal-linha">
              <span className="texto-sec">IPI</span>
              <span className="num">{reais(simulacaoFiscal.ipi_cents)}</span>
            </div>
            <div className="fiscal-linha">
              <span className="texto-sec">Desconto SUFRAMA (ZFM)</span>
              <span className="num">
                {simulacaoFiscal.desconto_suframa_cents > 0 ? `- ${reais(simulacaoFiscal.desconto_suframa_cents)}` : reais(0)}
              </span>
            </div>
            <div className="fiscal-linha total">
              <span>Total estimado com impostos</span>
              <span className="num">{reais(simulacaoFiscal.total_com_impostos_cents)}</span>
            </div>
          </div>
        </div>
      </section>

      <div className="pedido-rodape">
        <ResultadoAcao resultado={resultado} chave={chaveResultado} />
        {janela ? (
          janela.rodape ? (
            createPortal(
              <>
                <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>
                  {ocupado ? 'Enviando…' : edicao ? 'Salvar alterações' : tela.enviar}
                </button>
                {recarregar && (
                  <button className="mx-botao-secundario" type="button" onClick={() => router.refresh()}>
                    Recarregar pedido
                  </button>
                )}
                <button className="mx-botao-secundario" type="button" disabled={ocupado} onClick={() => janela.pedirFechar()}>
                  Cancelar
                </button>
              </>,
              janela.rodape,
            )
          ) : (
            <div className="barra-acoes barra-pagina">
              <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>
                {ocupado ? 'Enviando…' : edicao ? 'Salvar alterações' : tela.enviar}
              </button>
              <Link className="mx-botao-secundario" href={janela.urlDaLista} replace scroll={false} onClick={(e) => { e.preventDefault(); janela.pedirFechar(); }}>
                Cancelar
              </Link>
            </div>
          )
        ) : (
          <div className="barra-acoes barra-pagina">
            <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>
              {ocupado ? 'Enviando…' : edicao ? 'Salvar alterações' : tela.enviar}
            </button>
            {recarregar && (
              <button className="mx-botao-secundario" type="button" onClick={() => router.refresh()}>
                Recarregar pedido
              </button>
            )}
            <Link className="mx-botao-secundario" href={edicao && tela.edicao?.voltarPara ? tela.edicao.voltarPara(edicao.id) : tela.voltar}>
              Cancelar
            </Link>
          </div>
        )}
      </div>
    </form>
  );
}
