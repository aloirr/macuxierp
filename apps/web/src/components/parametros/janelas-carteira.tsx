'use client';
import { useEffect, useRef, useState } from 'react';
import { Dialogo } from '@macuxierp/ui';
import type { ClienteBuscado, Leitura } from '@/app/(shell)/parametros/carteira/acoes';
import { TEXTOS_CARTEIRA, tituloTransferir, type VendedorOpcao } from '@/lib/carteira';
import { formatarDocumento } from '@macuxierp/platform-sdk/formatar';
import { SeletorVendedor, type BuscarVendedores, ESPERA_BUSCA_MS } from './seletor-vendedor';

/** Quem confirma devolve `null` (deu certo: a tela fecha a janela) ou o texto do erro (a janela fica aberta, com o que foi escolhido). */
export type Confirmar<T> = (valor: T) => Promise<string | null>;

/**
 * Janela "Transferir N clientes de X para" (simulação 11): a busca do vendedor de destino e, no rodapé da janela, Transferir à esquerda e Cancelar (regra 12:
 * uma barra só). Quem pode ser destino e se o destino está na equipe é da API (403 com a mensagem dela). O destino nunca é a própria origem.
 */
export function JanelaTransferir({ origem, quantidade, buscar, aoConfirmar, aoFechar, destinoInicial = null, erroInicial = null }: {
  origem: VendedorOpcao;
  quantidade: number;
  buscar: BuscarVendedores;
  aoConfirmar: Confirmar<VendedorOpcao>;
  aoFechar: () => void;
  destinoInicial?: VendedorOpcao | null;
  erroInicial?: string | null;
}) {
  const [destino, setDestino] = useState<VendedorOpcao | null>(destinoInicial);
  const [erro, setErro] = useState<string | null>(erroInicial);
  const [enviando, setEnviando] = useState(false);
  const semOrigem: BuscarVendedores = async (t) => {
    const r = await buscar(t);
    return r.ok ? { ok: true, dados: r.dados.filter((v) => v.id !== origem.id) } : r;
  };
  const confirmar = async () => {
    if (enviando) return;
    if (!destino) { setErro(TEXTOS_CARTEIRA.janelaSemDestino); return; }
    setEnviando(true);
    setErro(null);
    const msg = await aoConfirmar(destino);
    setEnviando(false);
    if (msg) setErro(msg);
  };
  return (
    <Dialogo
      titulo={tituloTransferir(quantidade, origem.nome)}
      tamanho="media"
      aoFechar={aoFechar}
      rodape={
        <>
          <button type="button" className="mx-botao" onClick={() => void confirmar()} disabled={enviando} aria-busy={enviando}>{TEXTOS_CARTEIRA.janelaConfirmar}</button>
          <button type="button" className="mx-botao-secundario" onClick={aoFechar} disabled={enviando}>{TEXTOS_CARTEIRA.janelaCancelar}</button>
        </>
      }
    >
      <SeletorVendedor rotulo={TEXTOS_CARTEIRA.janelaDestino} placeholder={TEXTOS_CARTEIRA.janelaDestinoPlaceholder} valor={destino} aoEscolher={(v) => { setDestino(v); setErro(null); }} buscar={semOrigem} autoFoco />
      {erro && <p className="erro" role="alert">{erro}</p>}
    </Dialogo>
  );
}

export type BuscarClientes = (busca: string) => Promise<Leitura<ClienteBuscado[]>>;

/**
 * Janela "Acrescentar cliente" (RN-CAD-21): busca o cliente (de outro vendedor ou sem vendedor) por nome, código ou CNPJ, marca os que entram na carteira aberta e
 * confirma no rodapé da janela. O que sai da carteira de outro vendedor depende da equipe, e é a API quem decide (403 com a mensagem dela).
 */
export function JanelaAcrescentar({ destino, buscar, aoConfirmar, aoFechar, resultadosIniciais = [], erroInicial = null }: {
  destino: VendedorOpcao;
  buscar: BuscarClientes;
  aoConfirmar: Confirmar<string[]>;
  aoFechar: () => void;
  resultadosIniciais?: ClienteBuscado[];
  erroInicial?: string | null;
}) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState<ClienteBuscado[]>(resultadosIniciais);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [erro, setErro] = useState<string | null>(erroInicial);
  const [carregando, setCarregando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const pedido = useRef(0);

  useEffect(() => {
    if (texto.trim().length < 2) { setResultados([]); return; }
    const este = ++pedido.current;
    const espera = setTimeout(() => {
      setCarregando(true);
      void buscar(texto).then((r) => {
        if (este !== pedido.current) return;
        setCarregando(false);
        if (r.ok) { setResultados(r.dados); setErro(null); } else { setResultados([]); setErro(r.mensagem); }
      });
    }, ESPERA_BUSCA_MS);
    return () => clearTimeout(espera);
  }, [texto, buscar]);

  const alternar = (id: string) => setMarcados((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const confirmar = async () => {
    if (enviando) return;
    if (marcados.size === 0) { setErro(TEXTOS_CARTEIRA.acrescentarSemMarcados); return; }
    setEnviando(true);
    setErro(null);
    const msg = await aoConfirmar([...marcados]);
    setEnviando(false);
    if (msg) setErro(msg);
  };
  return (
    <Dialogo
      titulo={TEXTOS_CARTEIRA.acrescentarTitulo(destino.nome)}
      tamanho="media"
      aoFechar={aoFechar}
      rodape={
        <>
          <button type="button" className="mx-botao" onClick={() => void confirmar()} disabled={enviando} aria-busy={enviando}>{TEXTOS_CARTEIRA.acrescentarConfirmar}{marcados.size > 0 ? ` (${marcados.size})` : ''}</button>
          <button type="button" className="mx-botao-secundario" onClick={aoFechar} disabled={enviando}>{TEXTOS_CARTEIRA.janelaCancelar}</button>
        </>
      }
    >
      <label className="campo" htmlFor="carteira-acrescentar-busca">
        <span>{TEXTOS_CARTEIRA.buscarCliente}</span>
        <input id="carteira-acrescentar-busca" type="search" autoComplete="off" placeholder={TEXTOS_CARTEIRA.buscarClientePlaceholder} value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus />
      </label>
      <p className="apoio">{TEXTOS_CARTEIRA.acrescentarDica}</p>
      {resultados.length > 0 && (
        <ul className="lista-marcaveis" aria-label="Clientes encontrados">
          {resultados.map((c) => (
            <li key={c.id}>
              <label>
                <input type="checkbox" className="mx-checkbox" checked={marcados.has(c.id)} onChange={() => alternar(c.id)} />
                <span>{c.nome}</span>
                {c.documento && <span className="apoio">{formatarDocumento(c.documento)}</span>}
                <span className="apoio">{c.comVendedor ? 'de outro vendedor' : 'sem vendedor'}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {!carregando && resultados.length === 0 && texto.trim().length >= 2 && !erro && <p className="apoio">{TEXTOS_CARTEIRA.acrescentarSemResultado}</p>}
      {erro && <p className="erro" role="alert">{erro}</p>}
    </Dialogo>
  );
}
