'use client';
/**
 * Seletor com busca e sugestões (T-0150) para entidade grande (produto e cliente): o campo mostra "código · descrição" do valor escolhido,
 * escrever 2 ou mais caracteres busca no servidor (no máximo 20 sugestões, 300 ms depois da última tecla) e a escolha vira o valor. Padrão ARIA
 * "combobox com lista" (1.2): setas, Enter, Esc, Tab; a contagem de sugestões vai a uma região `aria-live`. Nunca mostra UUID: o rótulo vem de quem usa.
 * As sugestões abrem em `position: fixed` (a grade de preços rola na horizontal e cortaria uma lista absoluta). `nome` leva o valor num campo oculto
 * para os filtros que enviam por GET.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { BUSCA, textoDaBusca } from '@/lib/descritor/busca';
import type { Opcao } from '@/lib/descritor/fontes';
import { posicaoDaLista, type PosicaoDaLista } from '@/lib/descritor/posicao-lista';
import { buscarOpcoes } from '@/lib/acoes-cliente';
import { BUSCA_FALHOU } from '@/lib/textos';
import './seletor-busca.css';

type Buscar = (fonte: string, texto: string) => Promise<{ ok: true; opcoes: readonly Opcao[] } | { ok: false; mensagem: string }>;

interface SeletorBuscaProps {
  fonte: string;
  /** Valor gravado (id) e o rótulo dele já resolvido por quem usa. */
  valor: string;
  rotuloDoValor: string;
  aoEscolher: (valor: string, rotulo: string, opcao?: Opcao) => void;
  /** Texto que o campo mostra depois de escolher (padrão: o rótulo da opção). Na grade de preços, só o nome: o código tem coluna própria (T-0157). */
  textoEscolhido?: (o: Opcao) => string;
  /** Nome acessível do campo (a coluna e a linha, ou o rótulo do formulário). */
  rotulo: string;
  id?: string;
  nome?: string;
  desabilitado?: boolean;
  obrigatorio?: boolean;
  invalido?: boolean;
  descritoPor?: string;
  placeholder?: string;
  /** Troca a busca (testes). Padrão: a Server Action do shell. */
  buscar?: Buscar;
}

const MENSAGEM_DIGITE = `Digite ${BUSCA.minimo} ou mais caracteres para buscar.`;

export function SeletorBusca({ fonte, valor, rotuloDoValor, aoEscolher, textoEscolhido, rotulo, id, nome, desabilitado, obrigatorio, invalido, descritoPor, placeholder = 'Buscar por código ou descrição', buscar = buscarOpcoes }: SeletorBuscaProps) {
  const auto = useId();
  const idCampo = id ?? `busca-${auto}`;
  const idLista = `${idCampo}-lista`;
  const [texto, setTexto] = useState(rotuloDoValor);
  const [aberto, setAberto] = useState(false);
  const [sugestoes, setSugestoes] = useState<readonly Opcao[]>([]);
  const [ativo, setAtivo] = useState(-1);
  const [estado, setEstado] = useState<'ocioso' | 'carregando' | 'pronto' | 'erro'>('ocioso');
  const [mensagemErro, setMensagemErro] = useState('');
  const [posicao, setPosicao] = useState<PosicaoDaLista | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const pedido = useRef(0);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);

  // O valor mudou por fora (linha recarregada, formulário limpo): o texto acompanha.
  useEffect(() => { setTexto(rotuloDoValor); }, [valor, rotuloDoValor]);
  useEffect(() => () => { if (espera.current) clearTimeout(espera.current); }, []);

  const medir = useCallback(() => {
    const r = campo.current?.getBoundingClientRect();
    if (r) setPosicao(posicaoDaLista(r, { largura: document.documentElement.clientWidth, altura: window.innerHeight }));
  }, []);
  useLayoutEffect(() => {
    if (!aberto) return;
    medir();
    window.addEventListener('scroll', medir, true);
    window.addEventListener('resize', medir);
    return () => { window.removeEventListener('scroll', medir, true); window.removeEventListener('resize', medir); };
  }, [aberto, medir]);

  const fechar = () => { setAberto(false); setAtivo(-1); };
  const escolher = (o: Opcao) => {
    pedido.current += 1; // descarta a resposta em voo
    if (espera.current) clearTimeout(espera.current);
    aoEscolher(o.valor, o.rotulo, o);
    setTexto(textoEscolhido ? textoEscolhido(o) : o.rotulo);
    setEstado('ocioso');
    fechar();
  };

  async function consultar(t: string) {
    const n = ++pedido.current;
    setEstado('carregando');
    const r = await buscar(fonte, t).catch(() => ({ ok: false as const, mensagem: BUSCA_FALHOU }));
    if (n !== pedido.current) return; // chegou depois de uma busca mais nova
    if (r.ok) { setSugestoes(r.opcoes.slice(0, BUSCA.limite)); setEstado('pronto'); setAtivo(r.opcoes.length > 0 ? 0 : -1); }
    else { setSugestoes([]); setMensagemErro(r.mensagem); setEstado('erro'); setAtivo(-1); }
  }

  function aoDigitar(v: string) {
    setTexto(v);
    if (espera.current) clearTimeout(espera.current);
    if (v.trim() === '') { // campo apagado: limpa o valor
      pedido.current += 1;
      aoEscolher('', '');
      setEstado('ocioso'); setSugestoes([]); fechar();
      return;
    }
    setAberto(true);
    if (textoDaBusca(v) === null) { pedido.current += 1; setSugestoes([]); setEstado('ocioso'); setAtivo(-1); return; }
    setEstado('carregando');
    espera.current = setTimeout(() => { void consultar(v); }, BUSCA.atrasoMs);
  }

  function aoTeclar(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!aberto) { if (textoDaBusca(texto) !== null && sugestoes.length > 0) setAberto(true); return; }
      if (sugestoes.length === 0) return;
      const passo = e.key === 'ArrowDown' ? 1 : -1;
      setAtivo((a) => (a < 0 ? (passo === 1 ? 0 : sugestoes.length - 1) : (a + passo + sugestoes.length) % sugestoes.length));
    } else if (e.key === 'Enter' && aberto && ativo >= 0 && sugestoes[ativo]) {
      e.preventDefault(); // não envia o formulário: só escolhe
      escolher(sugestoes[ativo]);
    } else if (e.key === 'Escape' && aberto) {
      e.preventDefault(); e.stopPropagation();
      setTexto(rotuloDoValor); fechar();
    } else if (e.key === 'Home' && aberto && sugestoes.length > 0) { e.preventDefault(); setAtivo(0); }
    else if (e.key === 'End' && aberto && sugestoes.length > 0) { e.preventDefault(); setAtivo(sugestoes.length - 1); }
  }

  function aoSair() {
    // texto solto sem escolha não vale: volta ao rótulo do valor gravado
    if (espera.current) clearTimeout(espera.current);
    pedido.current += 1;
    setTexto(rotuloDoValor); setEstado('ocioso'); fechar();
  }

  const curto = textoDaBusca(texto) === null;
  const aviso = estado === 'erro' ? mensagemErro
    : estado === 'carregando' ? 'Buscando…'
    : curto ? MENSAGEM_DIGITE
    : estado === 'pronto' && sugestoes.length === 0 ? 'Nenhum resultado. Tente outro código ou outra parte da descrição.'
    : '';
  const contagem = estado === 'pronto' && sugestoes.length > 0 ? `${sugestoes.length} ${sugestoes.length === 1 ? 'sugestão' : 'sugestões'}. Use as setas e Enter.` : aviso;

  return (
    <span className="seletor-busca">
      {nome && <input type="hidden" name={nome} value={valor} />}
      <input
        ref={campo} id={idCampo} type="text" role="combobox" autoComplete="off" spellCheck={false} maxLength={BUSCA.maximo}
        required={obrigatorio || undefined} aria-required={obrigatorio || undefined}
        aria-label={rotulo} aria-autocomplete="list" aria-expanded={aberto} aria-controls={idLista} aria-haspopup="listbox"
        aria-activedescendant={aberto && ativo >= 0 ? `${idCampo}-op-${ativo}` : undefined}
        aria-invalid={invalido ? true : undefined} aria-describedby={descritoPor}
        placeholder={placeholder} value={texto} disabled={desabilitado}
        onChange={(e) => aoDigitar(e.target.value)} onKeyDown={aoTeclar} onBlur={aoSair}
        onFocus={(e) => e.currentTarget.select()}
      />
      <span className="so-leitor" role="status" aria-live="polite">{aberto ? contagem : ''}</span>
      {aberto && (
        <ul id={idLista} role="listbox" aria-label={`Sugestões: ${rotulo}`} className="seletor-busca-lista" style={posicao ?? undefined} onMouseDown={(e) => e.preventDefault()}>
          {sugestoes.map((o, i) => (
            <li key={o.valor} id={`${idCampo}-op-${i}`} role="option" aria-selected={i === ativo} className={i === ativo ? 'ativa' : undefined} onMouseEnter={() => setAtivo(i)} onClick={() => escolher(o)}>{o.rotulo}</li>
          ))}
          {sugestoes.length === 0 && aviso !== '' && <li role="presentation" className="aviso">{aviso}</li>}
        </ul>
      )}
    </span>
  );
}
