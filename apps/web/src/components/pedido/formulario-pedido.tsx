'use client';
/**
 * Novo pedido (T-0158, simulação aprovada): bloco Pedido em 8 colunas e Resumo em 4, Itens em largura cheia; "+ Adicionar item" no rodapé do bloco
 * Itens; Cancelar e "Lançar pedido" na barra do rodapé da página. A regra é do módulo (`@macuxierp/pedido/web`): exclusão entre os quatro
 * ajustes (RN-PED-09), conta do Resumo (RN-PED-10) e validação; a API revalida tudo.
 */
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { formatarValorCentavos } from '@macuxierp/platform-sdk/formatar';
import {
  AJUSTE_VAZIO, OPCOES_FRETE, textoCentavos, ajusteDoTexto, camposDesabilitados, entradaCompleta, linhasDoResumo, opcoesDeEndereco, totalDoFormulario, validarFormulario,
  type AjusteTexto, type CampoAjuste, type LinhaItemFormulario,
} from '@macuxierp/pedido/web';
import { itensParaEnvio, precoDoItem } from '@/lib/preco-do-item';
import { telaFormulario } from '@/lib/telas';
import { resultadoErro } from '@/lib/resultado-acao';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { escrever, ler } from '@/lib/acoes-cliente';
import { SeletorBusca } from '@/components/descritor/seletor-busca';
import './pedido.css';

export interface OpcaoPedido { valor: string; rotulo: string }
export interface OpcaoCondicao extends OpcaoPedido { financeiroBp: number }

/** `editado`: o usuário digitou o preço (vale como está); sem edição o preço é o base da tabela (RN-PED-10) e a API o calcula quando vem nulo. */
interface Item extends LinhaItemFormulario { chave: string; codigo: string; descricao: string; editado: boolean }

const FONTE_CLIENTE = '/v1/cadastros/clientes';
const FONTE_PRODUTO = '/v1/cadastros/produtos';
const PrecoVigenteResposta = z.object({ preco_centavos: z.number().int().nonnegative() }).passthrough();
const Enderecos = z.object({ itens: z.array(z.object({ id: z.string(), logradouro: z.string(), numero: z.string(), bairro: z.string(), uf: z.string(), tipo: z.string().optional(), municipio_nome: z.string().nullish() }).passthrough()) });

const vazio = (n: number): Item => ({ chave: `item-${n}`, produto_id: '', codigo: '', descricao: '', quantidade: '', preco: '', desconto: '', editado: false });
const reais = (c: number): string => `R$\u00a0${formatarValorCentavos(c)}`;

const ROTULO_AJUSTE: Readonly<Record<CampoAjuste, string>> = { desconto_pct: 'Desconto %', desconto_valor: 'Desconto R$', acrescimo_pct: 'Acréscimo %', acrescimo_valor: 'Acréscimo R$' };

/** Campo com rótulo, erro e a ligação aria entre eles. */
function Campo({ id, rotulo, coluna, erro, obrigatorio, children }: { id: string; rotulo: string; coluna: number; erro?: string | undefined; obrigatorio?: boolean; children: React.ReactNode }) {
  return (
    <div className={`campo c-${coluna}`}>
      <label htmlFor={id}><span>{rotulo}{obrigatorio ? ' *' : ''}</span></label>
      {children}
      {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
    </div>
  );
}

/** Preenchimento inicial (Duplicar): dados e itens de um pedido lido; o preço dos itens vale como está (`editado`). */
export interface PedidoInicial {
  cliente: { id: string; rotulo: string }; filial: string; vendedor: string; condicao: string; tabela: string; observacao: string; frete?: 'CIF' | 'FOB';
  itens: readonly { produto_id: string; codigo: string; descricao: string; quantidade: string; preco: string; desconto: string }[];
}

export function FormularioPedido({ rota, filiais, vendedores, condicoes, tabelas, fretePadrao, inicial }: {
  inicial?: PedidoInicial; rota: string; filiais: readonly OpcaoPedido[]; vendedores: readonly OpcaoPedido[]; condicoes: readonly OpcaoCondicao[]; tabelas: readonly OpcaoPedido[]; fretePadrao: 'CIF' | 'FOB';
}) {
  const tela = telaFormulario(rota);
  const router = useRouter();
  const idForm = useId();
  const [cliente, setCliente] = useState(inicial?.cliente ?? { id: '', rotulo: '' });
  const [filial, setFilial] = useState(inicial?.filial ?? '');
  const [vendedor, setVendedor] = useState(inicial?.vendedor ?? '');
  const [condicao, setCondicao] = useState(inicial?.condicao ?? '');
  const [tabela, setTabela] = useState(inicial?.tabela ?? '');
  const [ajuste, setAjuste] = useState<AjusteTexto>(AJUSTE_VAZIO);
  const [entrega, setEntrega] = useState('');
  const [enderecos, setEnderecos] = useState<readonly OpcaoPedido[]>([]);
  const [frete, setFrete] = useState<'CIF' | 'FOB'>(inicial?.frete ?? fretePadrao);
  const [observacao, setObservacao] = useState(inicial?.observacao ?? '');
  const [itens, setItens] = useState<Item[]>(() => (inicial && inicial.itens.length > 0 ? inicial.itens.map((i, n) => ({ ...i, chave: `item-${n + 1}`, editado: true })) : [vazio(1)]));
  /** Preço vigente da tabela (centavos) por tabela, filial e produto; ausente = ainda não lido ou sem preço na tabela. */
  const [precosTabela, setPrecosTabela] = useState<Readonly<Record<string, number>>>({});
  const pedidos = useRef(new Set<string>());
  const proxima = useRef(inicial ? inicial.itens.length + 1 : 2);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const chave = useRef<EstadoChave | null>(null);

  // Endereços do cliente escolhido: o principal já vem marcado (sem escolha vale o principal, na API também).
  useEffect(() => {
    let atual = true;
    setEnderecos([]);
    setEntrega('');
    if (!cliente.id) return;
    void ler(`${FONTE_CLIENTE}/${cliente.id}/enderecos`).then((r) => {
      if (!atual || !r.ok) return;
      const lido = Enderecos.safeParse(r.dados);
      if (!lido.success) return;
      const lista = lido.data.itens.map((e) => ({ id: e.id, logradouro: e.logradouro, numero: e.numero, bairro: e.bairro, uf: e.uf, tipo: e.tipo === 'principal' ? ('principal' as const) : ('entrega' as const), municipio_nome: e.municipio_nome ?? null }));
      setEnderecos(opcoesDeEndereco(lista));
      setEntrega(lista.find((e) => e.tipo === 'principal')?.id ?? lista[0]?.id ?? '');
    });
    return () => { atual = false; };
  }, [cliente.id]);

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

  const desligado = camposDesabilitados(ajuste);
  const financeiroBp = condicoes.find((c) => c.valor === condicao)?.financeiroBp ?? 0;
  /** Linhas com o preço que a tela mostra: o digitado ou, sem edição, o preço base = tabela × (1 ± financeiro). */
  const linhas = itens.map((i) => precoDoItem(i, i.produto_id ? precosTabela[`${tabela}|${filial}|${i.produto_id}`] : undefined, tabela !== '', financeiroBp, textoCentavos));
  /** produto_id → preço vigente da tabela e filial escolhidas (não o digitado); acompanha a troca de tabela ou filial. */
  const precosVigentes = Object.fromEntries(itens.flatMap((i) => { const v = i.produto_id ? precosTabela[`${tabela}|${filial}|${i.produto_id}`] : undefined; return i.produto_id && v !== undefined ? [[i.produto_id, v]] : []; }));
  const resumo = linhasDoResumo(linhas, ajuste, financeiroBp, precosVigentes);

  const mudaAjuste = (c: CampoAjuste, v: string) => setAjuste((a) => ({ ...a, [c]: v }));
  const mudaItem = (chaveItem: string, p: Partial<Item>) => setItens((l) => l.map((i) => (i.chave === chaveItem ? { ...i, ...p } : i)));
  const escolherProduto = (chaveItem: string, v: string, r: string) => {
    const [codigo, ...resto] = r.split(' · ');
    mudaItem(chaveItem, { produto_id: v, editado: false, preco: '', codigo: resto.length > 0 ? (codigo ?? '') : '', descricao: resto.length > 0 ? resto.join(' · ') : r });
  };
  const remover = (chaveItem: string) => setItens((l) => (l.length === 1 ? [vazio(proxima.current++)] : l.filter((i) => i.chave !== chaveItem)));

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    if (!tela) return;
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
    setOcupado(true);
    const estado = chaveParaEnvio(chave.current ?? novoEstado(tela.novaChave), corpo, tela.novaChave);
    chave.current = estado;
    const r = await escrever({ metodo: 'POST', caminho: tela.api, corpo, idempotencia: estado.chave });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (r.ok) return router.push(r.id ? tela.depois(r.id) : tela.voltar);
    setErros(r.campos ?? {});
    mostrar(resultadoErro(r.mensagem));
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
            <SeletorBusca id={idc('cliente')} fonte={FONTE_CLIENTE} rotulo="Cliente" valor={cliente.id} rotuloDoValor={cliente.rotulo} invalido={Boolean(erros.cliente_id)}
              aoEscolher={(v, r) => setCliente({ id: v, rotulo: r })} />
          </Campo>
          <Campo id={idc('filial')} rotulo="Filial" coluna={3} erro={erros.filial_id} obrigatorio>
            <select id={idc('filial')} value={filial} onChange={(e) => setFilial(e.target.value)} aria-invalid={erros.filial_id ? true : undefined}>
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
          <Campo id={idc('entrega')} rotulo="Entrega" coluna={7} erro={erros.endereco_entrega_id}>
            <select id={idc('entrega')} value={entrega} onChange={(e) => setEntrega(e.target.value)} disabled={enderecos.length === 0}>
              {enderecos.length === 0 && <option value="">{cliente.id ? '—' : 'Escolha o cliente'}</option>}
              {enderecos.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          </Campo>
          <div className="campo c-3">
            <span>Financeiro</span>
            <p className="dado-leitura">{financeiroBp === 0 ? '—' : resumo.linhas.find((l) => l.rotulo === 'Financeiro')?.valor}</p>
          </div>
          <Campo id={idc('frete')} rotulo="Frete" coluna={2}>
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
              <span className="i-2 num" role="columnheader">Preço unit.</span><span className="i-2 num" role="columnheader">Desc. item</span><span className="i-2 num" role="columnheader">Subtotal</span><span className="i-1" role="columnheader"><span className="sr-only">Remover</span></span>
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
                  <span className="i-1 i-rem num" role="cell"><button type="button" className="link-linha" onClick={() => remover(i.chave)} aria-label={`Remover o item ${n + 1}`}>Remover</button></span>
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
      <div className="pedido-rodape">
        <ResultadoAcao resultado={resultado} chave={chaveResultado} />
        <div className="barra-acoes barra-pagina">
          <Link className="mx-botao-secundario" href={tela.voltar}>Cancelar</Link>
          <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>{ocupado ? 'Enviando…' : tela.enviar}</button>
        </div>
      </div>
    </form>
  );
}
