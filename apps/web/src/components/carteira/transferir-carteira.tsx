'use client';
/**
 * Transferir carteira (T-0151, RN-CAD-21): formulário "Para" e a janela média que o envolve. REUTILIZÁVEL: Ações ▾ do usuário, aba Carteira do usuário e,
 * na T-0152, Parâmetros › Carteira ("Transferir selecionados") passam só `EntradaTransferirCarteira` (`usuarioOrigemId`, `clienteIds?` e `aoConcluir`).
 * Botões embaixo e juntos (regra 12): Transferir e Cancelar na barra do rodapé da janela. A API revalida (equipe, perfil, licença); o 403 vira texto.
 * Sem dado pessoal em log.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AsteriscoObrigatorio, Dialogo, RegiaoErros } from '@macuxierp/ui';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import {
  CarteiraResumo, ListaUsuariosResumo, TEXTOS_TRANSFERIR_CARTEIRA, caminhoDoResumoDaCarteira, caminhoDosVendedores, caminhoTransferir, corpoTransferirCarteira,
  textoDoErroDaCarteira, tituloDaTransferencia, validarTransferirCarteira, type EntradaTransferirCarteira,
} from '@/lib/telas/transferir-carteira';
import { escrever, ler } from '@/lib/acoes-cliente';
import { novaChave } from '@/lib/telas/comum';
import { compararTexto } from '@/lib/ordem';

interface Vendedor { id: string; nome: string }

/** Campo "Para" (busca + lista de vendedores) e a barra Transferir · Cancelar. Com `rodape`, a barra vai para o rodapé da janela que o envolve. */
export function FormularioTransferirCarteira({ entrada, rodape, aoCancelar, aoTotal }: {
  entrada: EntradaTransferirCarteira; rodape?: HTMLElement | null | undefined; aoCancelar: () => void; aoTotal?: (total: number | null) => void;
}) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const [vendedores, setVendedores] = useState<readonly Vendedor[]>([]);
  const [destino, setDestino] = useState('');
  const [total, setTotal] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const chave = useRef<EstadoChave | null>(null);
  const semSelecao = (entrada.clienteIds?.length ?? 0) === 0;

  // Vendedores que recebem (só vendedor, RN-CAD-21), já filtrados pela equipe do ator pela API; a origem não entra na lista.
  useEffect(() => {
    let vivo = true;
    const t = setTimeout(() => {
      void ler(caminhoDosVendedores(busca)).then((r) => {
        if (!vivo) return;
        if (!r.ok) return setErro(r.mensagem);
        const p = ListaUsuariosResumo.safeParse(r.dados);
        setVendedores(p.success ? p.data.itens.filter((u) => u.id !== entrada.usuarioOrigemId).map((u) => ({ id: u.id, nome: u.nome })) : []);
      });
    }, busca === '' ? 0 : 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [busca, entrada.usuarioOrigemId]);

  // Sem clientes escolhidos, a janela transfere a carteira inteira: o título e o aviso trazem o total do `/resumo`.
  useEffect(() => {
    if (!semSelecao) return;
    let vivo = true;
    void ler(caminhoDoResumoDaCarteira(entrada.usuarioOrigemId)).then((r) => {
      if (!vivo || !r.ok) return;
      const p = CarteiraResumo.safeParse(r.dados);
      if (p.success) { setTotal(p.data.total); aoTotal?.(p.data.total); }
    });
    return () => { vivo = false; };
  }, [semSelecao, entrada.usuarioOrigemId, aoTotal]);

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    const e = validarTransferirCarteira({ usuarioOrigemId: entrada.usuarioOrigemId, destinoId: destino });
    setErro(e);
    if (e) return;
    const corpo = corpoTransferirCarteira({ destinoId: destino, clienteIds: entrada.clienteIds });
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), corpo, novaChave);
    chave.current = estado;
    setOcupado(true);
    const r = await escrever({ metodo: 'POST', caminho: caminhoTransferir(entrada.usuarioOrigemId), corpo, idempotencia: estado.chave });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (!r.ok) return setErro(textoDoErroDaCarteira(r));
    entrada.aoConcluir({ quantidade: entrada.clienteIds && entrada.clienteIds.length > 0 ? entrada.clienteIds.length : (total ?? 0) });
  }

  const barra: ReactNode = (
    <>
      <button className="mx-botao" type="submit" form={id} disabled={ocupado}>{ocupado ? 'Transferindo…' : TEXTOS_TRANSFERIR_CARTEIRA.confirmar}</button>
      <button className="mx-botao-secundario" type="button" onClick={aoCancelar} disabled={ocupado}>{TEXTOS_TRANSFERIR_CARTEIRA.cancelar}</button>
    </>
  );
  return (
    <form id={id} className="formulario" onSubmit={(ev) => void enviar(ev)} noValidate aria-busy={ocupado}>
      <RegiaoErros temErro={erro !== null} />
      {semSelecao && <p className="apoio" style={{ gridColumn: '1 / -1' }}>{total === null ? 'Carteira inteira.' : `Carteira inteira: ${total === 1 ? '1 cliente' : `${total} clientes`}.`}</p>}
      <label className="campo campo-col-4" htmlFor={`${id}-busca`}>
        <span>{TEXTOS_TRANSFERIR_CARTEIRA.destinoPlaceholder}</span>
        <input id={`${id}-busca`} type="search" value={busca} maxLength={80} onChange={(e) => setBusca(e.target.value)} />
      </label>
      <label className="campo campo-col-8" htmlFor={`${id}-vendedor`}>
        <span>{TEXTOS_TRANSFERIR_CARTEIRA.destino}<AsteriscoObrigatorio /></span>
        <select id={`${id}-vendedor`} value={destino} required aria-required="true" onChange={(e) => { setDestino(e.target.value); setErro(null); }} aria-invalid={erro ? true : undefined} aria-describedby={erro ? `${id}-erro` : undefined}>
          <option value="">Selecione</option>
          {[...vendedores].sort((a, b) => compararTexto(a.nome, b.nome)).map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
        </select>
        {erro && <span id={`${id}-erro`} className="erro-campo" role="alert">{erro}</span>}
      </label>
      {rodape ? createPortal(barra, rodape) : <div className="barra-acoes">{barra}</div>}
    </form>
  );
}

/**
 * Janela média "Transferir N clientes de X para" sobre a tela de quem a abre. `aoFechar` é de quem chama (tira o `?transferir=` da URL ou fecha o estado);
 * `aoConcluir` roda depois do sucesso. Dentro de outra janela não use esta: use `FormularioTransferirCarteira` na própria aba (janela sobre janela não existe).
 */
export function JanelaTransferirCarteira({ entrada, origemNome, aoFechar }: { entrada: EntradaTransferirCarteira; origemNome: string; aoFechar: () => void }) {
  const [rodape, setRodape] = useState<HTMLElement | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  return (
    <Dialogo titulo={tituloDaTransferencia({ clienteIds: entrada.clienteIds, total, origem: origemNome })} tamanho="media" aoFechar={aoFechar} rodape={<div ref={setRodape} style={{ display: 'contents' }} />}>
      <FormularioTransferirCarteira entrada={{ ...entrada, aoConcluir: (r) => { entrada.aoConcluir(r); aoFechar(); } }} rodape={rodape} aoCancelar={aoFechar} aoTotal={setTotal} />
    </Dialogo>
  );
}
