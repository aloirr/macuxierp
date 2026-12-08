'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CarteiraResumo, ClienteDaCarteira, MovimentoCarteira } from '@macuxierp/cadastros/contracts';
import type { Perfil } from '@macuxierp/platform-sdk';
import { Dialogo, MenuAcoes, ResultadoAcao, type Resultado } from '@macuxierp/ui';
import { Selo } from '@/components/descritor/ui-cliente';
import {
  escrever, lerClienteParaEdicaoNaCarteira, lerClientesDaCarteira, lerClientesParaAcrescentar, lerHistoricoDaCarteira, lerResumoDaCarteira, lerVendedores, mexerNaCarteira,
} from '@/lib/acoes-cliente';
import type { ResultadoMovimento } from '@/app/(shell)/parametros/carteira/acoes';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import {
  TEXTOS_CARTEIRA, alternarLinha, alternarTodos, cidadeUf, estadoDaMarca, podarSelecao, quandoDoMovimento, textoMovimento, textoSelecao,
  type MovimentoDeEscrita, type Selecao, type VendedorOpcao,
} from '@/lib/carteira';
import { resultadoSucesso } from '@/lib/resultado-acao';
import { JanelaTransferirCarteira } from '@/components/carteira/transferir-carteira';
import { JanelaEditarClienteCarteira, type ClienteSalvoNaCarteira } from './janela-editar-cliente-carteira';
import { JanelaAcrescentar } from './janelas-carteira';
import { ESPERA_BUSCA_MS, SeletorVendedor } from './seletor-vendedor';

/** O que a tela chama da API (as Server Actions; os testes trocam por fakes). */
export interface AcoesCarteira {
  vendedores: typeof lerVendedores;
  clientes: typeof lerClientesDaCarteira;
  resumo: typeof lerResumoDaCarteira;
  historico: typeof lerHistoricoDaCarteira;
  candidatos: typeof lerClientesParaAcrescentar;
  mexer: (p: Parameters<typeof mexerNaCarteira>[0]) => Promise<ResultadoMovimento>;
  clienteParaEdicao?: typeof lerClienteParaEdicaoNaCarteira;
  escreverCliente?: typeof escrever;
}
const ACOES_PADRAO: AcoesCarteira = {
  vendedores: lerVendedores,
  clientes: lerClientesDaCarteira,
  resumo: lerResumoDaCarteira,
  historico: lerHistoricoDaCarteira,
  candidatos: lerClientesParaAcrescentar,
  mexer: mexerNaCarteira,
  clienteParaEdicao: lerClienteParaEdicaoNaCarteira,
  escreverCliente: escrever,
};

type Alvo = { tipo: 'transferir' | 'retirar'; ids: readonly string[] } | { tipo: 'acrescentar' };

export interface EstadoInicialCarteira {
  vendedor?: VendedorOpcao | null;
  busca?: string;
  clientes?: readonly ClienteDaCarteira[];
  proximo?: string | null;
  resumo?: CarteiraResumo | null;
  historico?: readonly MovimentoCarteira[];
  selecionados?: readonly string[];
  alvo?: Alvo | null;
  editarClienteId?: string | null;
  erro?: string | null;
}

const gerar = (): string => crypto.randomUUID();

function sincronizarEditarNaUrlCarteira(clienteId: string | null) {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') return;
  const atual = new URL(window.location.href);
  if (clienteId) atual.searchParams.set('editar', clienteId);
  else atual.searchParams.delete('editar');
  const qs = atual.searchParams.toString();
  window.history.replaceState(null, '', qs ? `${atual.pathname}?${qs}` : atual.pathname);
}

/**
 * Parâmetros › Carteira (T-0152, PR 10b; ERP-UI-07): a busca de vendedor no topo do bloco Clientes, a tabela com seleção (caixa por linha e no cabeçalho),
 * a faixa "3 selecionados · 6 de 14", Editar (abre popup sobre a carteira sem sair da tela) e Ações ▾ por linha, a barra única do bloco
 * (Transferir selecionados, Acrescentar cliente e, à direita, Retirar selecionados) e o Histórico ao lado. Os dois botões de seleção ficam cinza enquanto nada estiver marcado.
 * Sem `podeMexer` (perfil sem `cadastros.carteira.transferir`) a tela só mostra: sem caixa, sem Ações ▾ de carteira e sem barra. A API decide o escopo da equipe; o 403 aparece como veio.
 */
export function TelaCarteira({
  podeMexer,
  podeEditar,
  fuso,
  perfil = 'administrador',
  editarInicialId = null,
  acoes = ACOES_PADRAO,
  inicial = {},
}: {
  podeMexer: boolean;
  podeEditar: boolean;
  fuso: string;
  perfil?: Perfil;
  editarInicialId?: string | null;
  acoes?: AcoesCarteira;
  inicial?: EstadoInicialCarteira;
}) {
  const [vendedor, setVendedor] = useState<VendedorOpcao | null>(inicial.vendedor ?? null);
  const [busca, setBusca] = useState(inicial.busca ?? '');
  const [clientes, setClientes] = useState<readonly ClienteDaCarteira[]>(inicial.clientes ?? []);
  const [proximo, setProximo] = useState<string | null>(inicial.proximo ?? null);
  const [resumo, setResumo] = useState<CarteiraResumo | null>(inicial.resumo ?? null);
  const [historico, setHistorico] = useState<readonly MovimentoCarteira[]>(inicial.historico ?? []);
  const [proximoHistorico, setProximoHistorico] = useState<string | null>(null);
  const [selecionados, setSelecionados] = useState<Selecao>(new Set(inicial.selecionados ?? []));
  const [alvo, setAlvo] = useState<Alvo | null>(inicial.alvo ?? null);
  const [clienteEditando, setClienteEditando] = useState<{ id: string; nome?: string } | null>(() => {
    const idInicial = inicial.editarClienteId ?? editarInicialId;
    if (!podeEditar || !idInicial) return null;
    const encontrado = (inicial.clientes ?? []).find((c) => c.id === idInicial);
    return { id: idInicial, ...(encontrado ? { nome: encontrado.nome } : {}) };
  });
  const [clienteSalvoId, setClienteSalvoId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(inicial.erro ?? null);
  const [carregando, setCarregando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [envios, setEnvios] = useState(0);
  const chaves = useRef(new Map<string, EstadoChave>());
  const leitura = useRef(0);

  const ids = useMemo(() => clientes.map((c) => c.id), [clientes]);
  const buscarVendedores = useCallback((t: string) => acoes.vendedores(t).then((r) => (r.ok ? { ok: true as const, dados: r.dados.itens.map((u): VendedorOpcao => ({ id: u.id, nome: u.nome, perfil: u.perfil, acessa_sistema: u.acessa_sistema })) } : r)), [acoes]);
  const buscarCandidatos = useCallback((t: string) => acoes.candidatos(t), [acoes]);

  /** Lê os clientes, o "6 de 14" e o histórico do vendedor aberto; leitura antiga que chega depois da nova é descartada. */
  const carregar = useCallback(async (v: VendedorOpcao, texto: string) => {
    const este = ++leitura.current;
    setCarregando(true);
    const [c, r, h] = await Promise.all([acoes.clientes({ usuario_id: v.id, busca: texto }), acoes.resumo({ usuario_id: v.id, busca: texto }), acoes.historico({ usuario_id: v.id })]);
    if (este !== leitura.current) return;
    setCarregando(false);
    const falha = [c, r, h].find((x) => !x.ok);
    setErro(falha && !falha.ok ? falha.mensagem : null);
    if (c.ok) { setClientes(c.dados.itens); setProximo(c.dados.proximo_cursor); setSelecionados((s) => podarSelecao(s, c.dados.itens.map((x) => x.id))); } else { setClientes([]); setProximo(null); setSelecionados(new Set()); }
    setResumo(r.ok ? r.dados : null);
    if (h.ok) { setHistorico(h.dados.itens); setProximoHistorico(h.dados.proximo_cursor); } else { setHistorico([]); setProximoHistorico(null); }
  }, [acoes]);

  // Vendedor novo (ou busca de cliente nova, depois da pausa do digitar): lê tudo de novo. A primeira leitura de um estado inicial de teste não repete.
  const primeira = useRef(inicial.vendedor !== undefined && inicial.vendedor !== null);
  useEffect(() => {
    if (!vendedor) return;
    if (primeira.current) { primeira.current = false; return; }
    const espera = setTimeout(() => void carregar(vendedor, busca), busca === '' ? 0 : ESPERA_BUSCA_MS);
    return () => clearTimeout(espera);
  }, [vendedor, busca, carregar]);

  const escolher = (v: VendedorOpcao | null) => {
    leitura.current++;
    setVendedor(v); setBusca(''); setSelecionados(new Set()); setResultado(null); setErro(null);
    if (!v) { setClientes([]); setProximo(null); setResumo(null); setHistorico([]); setProximoHistorico(null); }
  };

  const maisClientes = async () => {
    if (!vendedor || !proximo) return;
    const r = await acoes.clientes({ usuario_id: vendedor.id, busca, cursor: proximo });
    if (!r.ok) { setErro(r.mensagem); return; }
    setClientes((a) => [...a, ...r.dados.itens]); setProximo(r.dados.proximo_cursor);
  };
  const maisHistorico = async () => {
    if (!vendedor || !proximoHistorico) return;
    const r = await acoes.historico({ usuario_id: vendedor.id, cursor: proximoHistorico });
    if (!r.ok) { setErro(r.mensagem); return; }
    setHistorico((a) => [...a, ...r.dados.itens]); setProximoHistorico(r.dados.proximo_cursor);
  };

  const depoisDeMexer = async (texto: string) => {
    if (!vendedor) return;
    setAlvo(null);
    setResultado(resultadoSucesso(texto));
    setEnvios((x) => x + 1);
    await carregar(vendedor, busca);
  };

  /** Uma tentativa de escrita com Idempotency-Key: reenvio do mesmo corpo reusa a chave. Devolve `null` (deu certo) ou o texto do erro (a janela fica aberta). */
  const executar = async (movimento: MovimentoDeEscrita, corpo: { cliente_ids?: readonly string[] }): Promise<string | null> => {
    if (!vendedor) return null;
    const chaveDe = `${movimento}:${vendedor.id}`;
    const chave = chaveParaEnvio(chaves.current.get(chaveDe) ?? novoEstado(gerar), corpo, gerar);
    const r = await acoes.mexer({ movimento, usuario_id: vendedor.id, corpo, idempotencia: chave.chave });
    chaves.current.set(chaveDe, aposResposta(chave, r.ok ? false : r.definitivo === true));
    if (!r.ok) return r.mensagem;
    chaves.current.delete(chaveDe);
    const n = r.quantidade ?? corpo.cliente_ids?.length ?? 0;
    await depoisDeMexer(movimento === 'acrescentar' ? TEXTOS_CARTEIRA.acrescentou(n) : TEXTOS_CARTEIRA.retirou(n));
    return null;
  };

  /** A janela de transferência (T-0151) escreve sozinha; ao concluir, esta tela mostra o resultado e lê de novo. */
  const concluirTransferencia = (quantidade: number) => depoisDeMexer(TEXTOS_CARTEIRA.transferiu(quantidade));

  const marcados = selecionados.size;
  const semSelecao = marcados === 0;
  const marca = estadoDaMarca(selecionados, ids);
  const colunasTotal = 3 + (podeMexer ? 1 : 0) + (podeMexer || podeEditar ? 1 : 0);
  const idsDaAcao = alvo && alvo.tipo !== 'acrescentar' ? alvo.ids : [];

  return (
    <>
      <div className="paineis-parametros paineis-carteira">
        <section className="painel-parametros painel-carteira-clientes" aria-labelledby="carteira-clientes">
          <header><h2 id="carteira-clientes">{TEXTOS_CARTEIRA.blocoClientes}</h2></header>
          <div className="carteira-topo">
            <SeletorVendedor rotulo={TEXTOS_CARTEIRA.buscarVendedor} placeholder={TEXTOS_CARTEIRA.buscarVendedorPlaceholder} valor={vendedor} aoEscolher={escolher} buscar={buscarVendedores} />
            {vendedor && (
              <label className="campo carteira-busca" htmlFor="carteira-busca-cliente">
                <span>{TEXTOS_CARTEIRA.buscarCliente}</span>
                <input id="carteira-busca-cliente" type="search" autoComplete="off" placeholder={TEXTOS_CARTEIRA.buscarClientePlaceholder} value={busca} onChange={(e) => setBusca(e.target.value)} />
              </label>
            )}
          </div>
          {erro && <p className="erro carteira-erro" role="alert">{erro}</p>}
          {!vendedor ? (
            <p className="apoio carteira-vazio">{TEXTOS_CARTEIRA.semVendedor}</p>
          ) : (
            <>
              <p className="carteira-faixa" aria-live="polite">
                {podeMexer ? <><strong>{marcados === 0 ? 'Nenhum selecionado' : marcados === 1 ? '1 selecionado' : `${marcados} selecionados`}</strong>{resumo && <span className="apoio"> · {resumo.encontrados} de {resumo.total}</span>}</> : <span className="apoio">{resumo ? `${resumo.encontrados} de ${resumo.total}` : ''}</span>}
              </p>
              <div className="tabela-rolavel com-acoes">
                <table>
                  <caption className="pular">{textoSelecao(marcados, resumo)}</caption>
                  <thead>
                    <tr>
                      {podeMexer && (
                        <th scope="col" className="col-marca">
                          <input
                            type="checkbox"
                            className="mx-checkbox"
                            aria-label={TEXTOS_CARTEIRA.selecionarTodos}
                            checked={marca === 'todos'}
                            ref={(el) => { if (el) el.indeterminate = marca === 'alguns'; }}
                            disabled={ids.length === 0}
                            onChange={() => setSelecionados(alternarTodos(selecionados, ids))}
                          />
                        </th>
                      )}
                      <th scope="col">{TEXTOS_CARTEIRA.colunas.codigo}</th>
                      <th scope="col">{TEXTOS_CARTEIRA.colunas.cliente}</th>
                      <th scope="col">{TEXTOS_CARTEIRA.colunas.cidade}</th>
                      {(podeMexer || podeEditar) && <th scope="col" className="col-acoes">{TEXTOS_CARTEIRA.colunas.acoes}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {clientes.length === 0 && (
                      <tr><td colSpan={colunasTotal} className="apoio">{carregando ? TEXTOS_CARTEIRA.carregando : busca.trim() !== '' ? TEXTOS_CARTEIRA.semClientesNaBusca : TEXTOS_CARTEIRA.semClientes}</td></tr>
                    )}
                    {clientes.map((c) => {
                      const classes = [selecionados.has(c.id) ? 'linha-marcada' : '', clienteSalvoId === c.id ? 'linha-salva' : ''].filter(Boolean).join(' ') || undefined;
                      return (
                      <tr key={c.id} className={classes} data-cliente-salvo={clienteSalvoId === c.id ? 'true' : undefined}>
                        {podeMexer && (
                          <td className="col-marca">
                            <input type="checkbox" className="mx-checkbox" aria-label={TEXTOS_CARTEIRA.selecionarLinha(c.nome)} checked={selecionados.has(c.id)} onChange={() => setSelecionados(alternarLinha(selecionados, c.id))} />
                          </td>
                        )}
                        <td className="num col-codigo" data-rotulo="Código">{c.codigo ?? '—'}</td>
                        <td className="col-cliente">
                          {c.nome}
                          {c.bloqueado && <> <Selo selo={{ texto: TEXTOS_CARTEIRA.bloqueado, tom: 'neutro' }} /></>}
                          {c.inativo && <> <Selo selo={{ texto: TEXTOS_CARTEIRA.inativo, tom: 'neutro' }} /></>}
                          {clienteSalvoId === c.id && <span className="selo-destaque-linha">Salvo</span>}
                        </td>
                        <td className="col-cidade">{cidadeUf(c)}</td>
                        {(podeMexer || podeEditar) && (
                          <td className="col-acoes">
                            <MenuAcoes
                              rotuloLinha={c.nome}
                              {...(podeEditar
                                ? {
                                    principal: {
                                      rotulo: TEXTOS_CARTEIRA.editar,
                                      aoAcionar: () => {
                                        setClienteEditando({ id: c.id, nome: c.nome });
                                        sincronizarEditarNaUrlCarteira(c.id);
                                      },
                                    },
                                  }
                                : {})}
                              acoes={podeMexer ? [
                                { chave: 'transferir', rotulo: TEXTOS_CARTEIRA.transferir, aoAcionar: () => setAlvo({ tipo: 'transferir', ids: [c.id] }) },
                                { chave: 'retirar', rotulo: TEXTOS_CARTEIRA.retirarDaCarteira, perigo: true, aoAcionar: () => setAlvo({ tipo: 'retirar', ids: [c.id] }) },
                              ] : []}
                            />
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {proximo && <p className="carteira-mais"><button type="button" className="link-linha" onClick={() => void maisClientes()}>{TEXTOS_CARTEIRA.carregarMais}</button></p>}
              {podeMexer ? (
                <div className="rodape-bloco barra-bloco barra-carteira">
                  <button type="button" className="mx-botao-secundario" disabled={semSelecao} onClick={() => setAlvo({ tipo: 'transferir', ids: [...selecionados] })}>{TEXTOS_CARTEIRA.transferirSelecionados}</button>
                  <button type="button" className="mx-botao-secundario" onClick={() => setAlvo({ tipo: 'acrescentar' })}>{TEXTOS_CARTEIRA.acrescentarCliente}</button>
                  <button type="button" className="mx-botao-destrutivo botao-direita" disabled={semSelecao} onClick={() => setAlvo({ tipo: 'retirar', ids: [...selecionados] })}>{TEXTOS_CARTEIRA.retirarSelecionados}</button>
                  <ResultadoAcao resultado={resultado} chave={envios} />
                </div>
              ) : (
                resultado && <ResultadoAcao resultado={resultado} chave={envios} />
              )}
            </>
          )}
        </section>

        <section className="painel-parametros painel-carteira-historico" aria-labelledby="carteira-historico">
          <header><h2 id="carteira-historico">{TEXTOS_CARTEIRA.blocoHistorico}</h2></header>
          {!vendedor ? (
            <p className="apoio carteira-vazio">{TEXTOS_CARTEIRA.semVendedor}</p>
          ) : (
            <>
              <div className="tabela-rolavel">
                <table>
                  <caption className="pular">{TEXTOS_CARTEIRA.blocoHistorico}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{TEXTOS_CARTEIRA.colunas.quando}</th>
                      <th scope="col">{TEXTOS_CARTEIRA.colunas.movimento}</th>
                      <th scope="col" className="col-numero">{TEXTOS_CARTEIRA.colunas.clientes}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historico.length === 0 && <tr><td colSpan={3} className="apoio">{TEXTOS_CARTEIRA.semHistorico}</td></tr>}
                    {historico.map((m) => (
                      <tr key={m.id}>
                        <td className="num">{quandoDoMovimento(m.ocorrido_em, fuso)}</td>
                        <td>{textoMovimento(m, vendedor.id)}</td>
                        <td className="col-numero num">{m.quantidade}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {proximoHistorico && <p className="carteira-mais"><button type="button" className="link-linha" onClick={() => void maisHistorico()}>{TEXTOS_CARTEIRA.carregarMais}</button></p>}
            </>
          )}
        </section>
      </div>

      {vendedor && alvo?.tipo === 'transferir' && (
        <JanelaTransferirCarteira entrada={{ usuarioOrigemId: vendedor.id, clienteIds: idsDaAcao, aoConcluir: (r) => void concluirTransferencia(r.quantidade) }} origemNome={vendedor.nome} aoFechar={() => setAlvo(null)} />
      )}
      {vendedor && alvo?.tipo === 'acrescentar' && (
        <JanelaAcrescentar destino={vendedor} buscar={buscarCandidatos} aoFechar={() => setAlvo(null)} aoConfirmar={(clienteIds) => executar('acrescentar', { cliente_ids: clienteIds })} />
      )}
      {vendedor && alvo?.tipo === 'retirar' && (
        <JanelaRetirar origem={vendedor} quantidade={idsDaAcao.length} aoFechar={() => setAlvo(null)} aoConfirmar={() => executar('retirar', { cliente_ids: idsDaAcao })} />
      )}
      {podeEditar && clienteEditando && (
        <JanelaEditarClienteCarteira
          clienteId={clienteEditando.id}
          nomeInicial={clienteEditando.nome}
          perfil={perfil}
          lerCliente={acoes.clienteParaEdicao ?? lerClienteParaEdicaoNaCarteira}
          escreverCliente={acoes.escreverCliente ?? escrever}
          aoFechar={() => {
            setClienteEditando(null);
            sincronizarEditarNaUrlCarteira(null);
          }}
          aoSalvar={(salvo: ClienteSalvoNaCarteira) => {
            setClientes((atuais) =>
              atuais.map((c) =>
                c.id === salvo.id
                  ? {
                      ...c,
                      nome: salvo.nome || c.nome,
                      ...(salvo.uf ? { uf: salvo.uf } : {}),
                    }
                  : c,
              ),
            );
            setClienteEditando(null);
            sincronizarEditarNaUrlCarteira(null);
            setClienteSalvoId(salvo.id);
            setResultado(resultadoSucesso('Cliente salvo.'));
            setEnvios((x) => x + 1);
          }}
        />
      )}
    </>
  );
}

/** Confirmação de "Retirar da carteira": o cliente fica sem vendedor (RN-CAD-21), então pede um sim antes. Retirar (vermelho) à esquerda e Cancelar, na barra da janela. */
export function JanelaRetirar({ origem, quantidade, aoConfirmar, aoFechar, erroInicial = null }: { origem: VendedorOpcao; quantidade: number; aoConfirmar: () => Promise<string | null>; aoFechar: () => void; erroInicial?: string | null }) {
  const [erro, setErro] = useState<string | null>(erroInicial);
  const [enviando, setEnviando] = useState(false);
  const confirmar = async () => {
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    const msg = await aoConfirmar();
    setEnviando(false);
    if (msg) setErro(msg);
  };
  return (
    <Dialogo
      titulo={`Retirar ${quantidade === 1 ? '1 cliente' : `${quantidade} clientes`} da carteira`}
      tamanho="media"
      aoFechar={aoFechar}
      rodape={
        <>
          <button type="button" className="mx-botao-destrutivo" onClick={() => void confirmar()} disabled={enviando} aria-busy={enviando}>{TEXTOS_CARTEIRA.retirarDaCarteira}</button>
          <button type="button" className="mx-botao-secundario" onClick={aoFechar} disabled={enviando}>{TEXTOS_CARTEIRA.janelaCancelar}</button>
        </>
      }
    >
      <p>{`Os clientes saem da carteira de ${origem.nome} e ficam sem vendedor até alguém acrescentá-los a outra carteira.`}</p>
      {erro && <p className="erro" role="alert">{erro}</p>}
    </Dialogo>
  );
}
