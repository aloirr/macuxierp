'use client';
/**
 * Janela do cadastro (T-0147, decisão de 30/11/2026): fronteira cliente fina sobre o `Dialogo` do `packages/ui` (tamanho, véu, X, Esc, foco preso,
 * tela cheia no celular são dele). Aqui só se liga à URL: fechar tira `?editar=`/`?novo=`/`?de=` e salvar fecha, atualiza a lista e avisa.
 * O formulário é o `FormularioGenerico`, que ao estar dentro desta janela põe os botões no rodapé dela (Salvar à esquerda, Cancelar).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Dialogo, ResultadoAcao, useResultado, type Resultado } from '@macuxierp/ui';
import { EVENTO_CADASTRO_SALVO } from '@/lib/descritor/janela';
import { resultadoSucesso } from '@/lib/resultado-acao';

/** O que o formulário usa da janela em que está: a URL da lista (o Cancelar é um link para ela, que funciona sem JS), fechar, pedirFechar (com guarda de descarte), marcarAlterado, avisar que salvou e o rodapé onde pôr os botões (nulo antes de montar e sem JavaScript). */
export interface JanelaAberta {
  urlDaLista: string;
  fechar: () => void;
  /** Solicita fechar a janela passando pela confirmação de descarte ("Descartar as alterações?") quando `alterado === true`. */
  pedirFechar: () => void;
  /** Sinaliza à janela que há alterações não salvas (conecta à prop `alterado` do `Dialogo`). */
  marcarAlterado: (alterado: boolean) => void;
  /** Acrescenta o nome depois que o registro é carregado. */
  nomeDoRegistro?: (nome: string) => void;
  /** Atualiza o título da janela sem desmontá-la (ex.: transição pós-criação de Tabela de preço). */
  definirTitulo: (titulo: string) => void;
  salvou: (aviso?: string) => void;
  naoEncontrado: () => void;
  rodape: HTMLElement | null;
}

const Contexto = createContext<JanelaAberta | null>(null);

/** A janela em que o formulário está, ou `null` (página do formulário). */
export const useJanela = (): JanelaAberta | null => useContext(Contexto);

interface Navegador { replace: (url: string, opcoes: { scroll: boolean }) => void; back: () => void; refresh: () => void }

export const TEXTO_NAO_ENCONTRADO = 'Registro não encontrado.';

/**
 * Monta a mensagem de status após salvar: quando a edição faz o registro deixar de atender ao filtro ativo da lista,
 * mantém o filtro e informa claramente que o registro foi salvo e não atende mais ao filtro atual.
 */
export function avisoSalvoComFiltro(avisoBase: string, atendeFiltro: boolean): string {
  return atendeFiltro ? avisoBase : `${avisoBase} O registro não atende mais ao filtro atual.`;
}

/**
 * Fechar e salvar da janela, sem React (testável). Fechar com a janela aberta a partir da lista volta uma entrada do histórico (`back`: o
 * Voltar do navegador e o Cancelar andam juntos, sem entrada repetida); aberta por URL direta não há lista antes, então troca a URL (`replace`).
 * Salvar sempre troca a URL, atualiza os dados da lista e emite o aviso; registro que não existe fecha e avisa.
 */
export function acoesDaJanela(o: { urlDaLista: string; veioDaLista: boolean; aviso: string; navegador: Navegador; emitir: (r: Resultado) => void }): { fechar: () => void; salvou: (aviso?: string) => void; naoEncontrado: () => void } {
  const trocar = () => o.navegador.replace(o.urlDaLista, { scroll: false });
  const fechar = () => (o.veioDaLista ? o.navegador.back() : trocar());
  return {
    fechar,
    salvou: (aviso) => {
      trocar();
      o.navegador.refresh();
      o.emitir(resultadoSucesso(aviso ?? o.aviso));
    },
    naoEncontrado: () => {
      trocar();
      o.emitir({ tom: 'aviso', texto: TEXTO_NAO_ENCONTRADO });
    },
  };
}

/** Ponto de partida do foco: o botão ou link que abriu a janela, sem o item do menu "Ações ▾" (que desmonta ao escolher; vale o gatilho dele). */
export function abridorDe(alvo: Pick<Element, 'closest'> | null): HTMLElement | null {
  if (!alvo || alvo.closest('[role="menu"], [role="dialog"]')) return null;
  return alvo.closest<HTMLElement>('button, a[href]');
}

/** A lista do cadastro está montada nesta página (a janela aberta por ela tem a lista na entrada anterior do histórico) e quem abriu a janela. */
const estado = { listaMontada: false, abridor: null as HTMLElement | null };

export const emitirAvisoJanela = (r: Resultado) => window.dispatchEvent(new CustomEvent<Resultado>(EVENTO_CADASTRO_SALVO, { detail: r }));

/** Janela sobre a lista com o formulário dentro. `urlDaLista` é a URL da lista sem a janela (filtros preservados); `salvo` é o aviso ("Cliente salvo."). */
export function JanelaCadastro({
  titulo,
  tamanho,
  urlDaLista,
  salvo,
  alterado = false,
  children,
}: {
  titulo: string;
  tamanho: 'media' | 'grande';
  urlDaLista: string;
  salvo: string;
  alterado?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [rodape, setRodape] = useState<HTMLElement | null>(null);
  const [alteradoInterno, setAlteradoInterno] = useState(false);
  const [nomeRegistro, setNomeRegistro] = useState('');
  const [tituloAtual, setTituloAtual] = useState(titulo);
  const [veioDaLista] = useState(() => estado.listaMontada);
  const [abridor] = useState(() => estado.abridor);
  const acoes = useMemo(() => acoesDaJanela({ urlDaLista, veioDaLista, aviso: salvo, navegador: router, emitir: emitirAvisoJanela }), [urlDaLista, veioDaLista, salvo, router]);
  const pedirFecharRef = useRef<() => void>(acoes.fechar);
  pedirFecharRef.current = acoes.fechar;

  useEffect(() => {
    setTituloAtual(titulo);
  }, [titulo]);

  const pedirFechar = useCallback(() => {
    pedirFecharRef.current();
  }, []);

  const valor = useMemo<JanelaAberta>(
    () => ({
      urlDaLista,
      ...acoes,
      pedirFechar,
      marcarAlterado: setAlteradoInterno,
      definirTitulo: setTituloAtual,
      nomeDoRegistro: setNomeRegistro,
      rodape,
    }),
    [urlDaLista, acoes, pedirFechar, rodape],
  );
  // O Dialogo devolve o foco a quem estava focado ao abrir; se a página perdeu o foco (Safari não foca botão ao clicar), vale quem abriu.
  useEffect(() => () => {
    queueMicrotask(() => {
      if ((document.activeElement === document.body || document.activeElement === null) && abridor?.isConnected) abridor.focus();
    });
  }, [abridor]);
  return (
    <Contexto.Provider value={valor}>
      <Dialogo
        titulo={nomeRegistro ? tituloAtual + ' · ' + nomeRegistro : tituloAtual}
        tamanho={tamanho}
        alterado={Boolean(alterado || alteradoInterno)}
        aoFechar={acoes.fechar}
        rodape={({ pedirFechar: pf }) => {
          pedirFecharRef.current = pf;
          return <div ref={setRodape} style={{ display: 'contents' }} />;
        }}
      >
        {children}
      </Dialogo>
    </Contexto.Provider>
  );
}

/** Registro que não existe (ou é de outro cadastro/empresa): a janela se fecha e a lista avisa, em vez de trocar a página inteira pelo 404. */
export function RegistroNaoEncontrado() {
  const janela = useJanela();
  const naoEncontrado = janela?.naoEncontrado;
  useEffect(() => naoEncontrado?.(), [naoEncontrado]);
  return <p className="erro" role="alert">{TEXTO_NAO_ENCONTRADO} {janela && <Link href={janela.urlDaLista} replace scroll={false}>Voltar à lista</Link>}</p>;
}

/** Quanto tempo o aviso "<Cadastro> salvo." fica na lista. */
const MS_DO_AVISO = 8000;

/** Aviso na lista ("<Cadastro> salvo."): nasce do evento da janela, porque a janela já fechou e a lista não desmonta. Também sabe quem abriu a janela. */
export function AvisoCadastroSalvo() {
  const [resultado, chave, mostrar, limpar] = useResultado();
  useEffect(() => {
    estado.listaMontada = true;
    const aoSalvar = (e: Event) => mostrar((e as CustomEvent<Resultado>).detail);
    const aoClicar = (e: MouseEvent) => {
      const a = e.target instanceof Element ? abridorDe(e.target) : null;
      if (a) estado.abridor = a;
    };
    // O item do menu "Ações ▾" desmonta ao ser escolhido, mas o menu devolve o foco ao gatilho antes: vale o último foco da lista.
    const aoFocar = (e: FocusEvent) => {
      const a = e.target instanceof Element ? abridorDe(e.target) : null;
      if (a) estado.abridor = a;
    };
    window.addEventListener(EVENTO_CADASTRO_SALVO, aoSalvar);
    document.addEventListener('click', aoClicar, true);
    document.addEventListener('focusin', aoFocar);
    return () => {
      estado.listaMontada = false;
      window.removeEventListener(EVENTO_CADASTRO_SALVO, aoSalvar);
      document.removeEventListener('click', aoClicar, true);
      document.removeEventListener('focusin', aoFocar);
    };
  }, [mostrar]);
  useEffect(() => {
    if (chave === 0) return;
    const t = setTimeout(limpar, MS_DO_AVISO);
    return () => clearTimeout(t);
  }, [chave, limpar]);
  return <ResultadoAcao resultado={resultado} chave={chave} />;
}
