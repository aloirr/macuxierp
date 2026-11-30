'use client';
import { useEffect, useId, useRef, useState } from 'react';
import type { Leitura } from '@/app/(shell)/parametros/carteira/acoes';
import { TEXTOS_CARTEIRA, rotuloVendedor, type VendedorOpcao } from '@/lib/carteira';

export type BuscarVendedores = (busca: string) => Promise<Leitura<readonly VendedorOpcao[]>>;

/** Espera do digitar antes de perguntar à API (ms). */
export const ESPERA_BUSCA_MS = 250;

/** Próxima opção ativa com as setas (circular); `-1` é "nenhuma". */
export function proximaOpcao(atual: number, total: number, tecla: 'ArrowDown' | 'ArrowUp'): number {
  if (total <= 0) return -1;
  if (tecla === 'ArrowDown') return atual + 1 >= total ? 0 : atual + 1;
  return atual <= 0 ? total - 1 : atual - 1;
}

/**
 * Busca de vendedor (combobox): digita, a API devolve quem a pessoa pode ver (a equipe, para gerente e supervisor; todos, para o administrador, inclusive quem não acessa
 * o sistema) e a escolha vira uma caixa com "Nome · Perfil" e o X para trocar. O shell não filtra: o que a API não devolve não existe aqui. Lista aberta por Esc fecha;
 * setas e Enter escolhem. `abertoInicial` e `opcoesIniciais` existem só para o SSR dos testes.
 */
export function SeletorVendedor({ rotulo, placeholder, valor, aoEscolher, buscar, autoFoco = false, abertoInicial = false, opcoesIniciais = [] }: {
  rotulo: string;
  placeholder?: string;
  valor: VendedorOpcao | null;
  aoEscolher: (v: VendedorOpcao | null) => void;
  buscar: BuscarVendedores;
  autoFoco?: boolean;
  abertoInicial?: boolean;
  opcoesIniciais?: readonly VendedorOpcao[];
}) {
  const id = useId();
  const [texto, setTexto] = useState('');
  const [aberto, setAberto] = useState(abertoInicial);
  const [opcoes, setOpcoes] = useState<readonly VendedorOpcao[]>(opcoesIniciais);
  const [ativa, setAtiva] = useState(-1);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const pedido = useRef(0);
  const entrada = useRef<HTMLInputElement>(null);

  // Pergunta à API depois da pausa do digitar; resposta de pergunta antiga é descartada (a mais nova vale).
  useEffect(() => {
    if (!aberto || valor) return;
    const este = ++pedido.current;
    const espera = setTimeout(() => {
      setCarregando(true);
      void buscar(texto).then((r) => {
        if (este !== pedido.current) return;
        setCarregando(false);
        if (r.ok) { setOpcoes(r.dados); setErro(null); setAtiva(-1); } else { setOpcoes([]); setErro(r.mensagem); }
      });
    }, texto === '' ? 0 : ESPERA_BUSCA_MS);
    return () => clearTimeout(espera);
  }, [texto, aberto, valor, buscar]);

  useEffect(() => { if (autoFoco) entrada.current?.focus(); }, [autoFoco]);

  const escolher = (v: VendedorOpcao) => { setAberto(false); setTexto(''); aoEscolher(v); };
  const trocar = () => { aoEscolher(null); setTexto(''); setAberto(false); queueMicrotask(() => entrada.current?.focus()); };

  if (valor) {
    return (
      <div className="seletor-vendedor">
        <span className="seletor-rotulo" id={`${id}-rotulo`}>{rotulo}</span>
        <div className="seletor-escolhido" role="group" aria-labelledby={`${id}-rotulo`}>
          <span>{rotuloVendedor(valor)}</span>
          <button type="button" className="seletor-limpar" aria-label={TEXTOS_CARTEIRA.limparVendedor} onClick={trocar}>×</button>
        </div>
      </div>
    );
  }
  const listaId = `${id}-lista`;
  return (
    <div className="seletor-vendedor">
      <label className="seletor-rotulo" htmlFor={`${id}-busca`}>{rotulo}</label>
      <input
        id={`${id}-busca`}
        ref={entrada}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-expanded={aberto}
        aria-controls={listaId}
        aria-autocomplete="list"
        aria-activedescendant={aberto && ativa >= 0 ? `${id}-opcao-${ativa}` : undefined}
        placeholder={placeholder}
        value={texto}
        onFocus={() => setAberto(true)}
        onChange={(e) => { setTexto(e.target.value); setAberto(true); }}
        onBlur={(e) => { if (!e.relatedTarget?.closest?.(`[id="${listaId}"]`)) setAberto(false); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAberto(true); setAtiva((a) => proximaOpcao(a, opcoes.length, e.key as 'ArrowDown' | 'ArrowUp')); }
          else if (e.key === 'Enter' && aberto && ativa >= 0 && opcoes[ativa]) { e.preventDefault(); escolher(opcoes[ativa]); }
          else if (e.key === 'Escape' && aberto) { e.preventDefault(); e.stopPropagation(); setAberto(false); }
        }}
      />
      {aberto && (
        <ul id={listaId} className="seletor-lista" role="listbox" aria-label={rotulo}>
          {erro && <li className="seletor-aviso" role="alert">{erro}</li>}
          {!erro && carregando && opcoes.length === 0 && <li className="seletor-aviso">{TEXTOS_CARTEIRA.carregando}</li>}
          {!erro && !carregando && opcoes.length === 0 && <li className="seletor-aviso">Nenhum vendedor encontrado.</li>}
          {opcoes.map((o, i) => (
            <li key={o.id} id={`${id}-opcao-${i}`} role="option" aria-selected={i === ativa} className={i === ativa ? 'seletor-opcao seletor-opcao-ativa' : 'seletor-opcao'} tabIndex={-1} onMouseDown={(e) => { e.preventDefault(); escolher(o); }}>
              {rotuloVendedor(o)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
