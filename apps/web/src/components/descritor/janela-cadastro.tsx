'use client';
/**
 * Janela do cadastro (T-0147, decisão de 30/11/2026): fronteira cliente fina sobre o `Dialogo` do `packages/ui` (tamanho, véu, X, Esc, foco preso e
 * devolvido, tela cheia no celular são dele). Aqui só se liga à URL: fechar tira `?editar=`/`?novo=`/`?de=` e salvar fecha, atualiza a lista e avisa.
 * O formulário é o `FormularioGenerico`, que ao estar dentro desta janela põe os botões no rodapé dela (Salvar à esquerda, Cancelar).
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { EVENTO_CADASTRO_SALVO } from '@/lib/descritor/janela';
import { resultadoSucesso } from '@/lib/resultado-acao';

/** O que o formulário usa da janela em que está: fechar, avisar que salvou e o rodapé onde pôr os botões (nulo antes de montar e sem JavaScript). */
export interface JanelaAberta {
  fechar: () => void;
  salvou: () => void;
  rodape: HTMLElement | null;
}

const Contexto = createContext<JanelaAberta | null>(null);

/** A janela em que o formulário está, ou `null` (página do formulário). */
export const useJanela = (): JanelaAberta | null => useContext(Contexto);

interface Navegador { replace: (url: string, opcoes: { scroll: boolean }) => void; refresh: () => void }

/**
 * Fechar e salvar da janela, sem React (testável): fechar troca a URL pela da lista (`replace`, para o Voltar do navegador não reabrir a janela);
 * salvar faz o mesmo, atualiza os dados da lista e emite o aviso.
 */
export function acoesDaJanela(o: { urlDaLista: string; aviso: string; navegador: Navegador; emitir: (aviso: string) => void }): { fechar: () => void; salvou: () => void } {
  const fechar = () => o.navegador.replace(o.urlDaLista, { scroll: false });
  return {
    fechar,
    salvou: () => {
      fechar();
      o.navegador.refresh();
      o.emitir(o.aviso);
    },
  };
}

const emitirAviso = (aviso: string) => window.dispatchEvent(new CustomEvent<string>(EVENTO_CADASTRO_SALVO, { detail: aviso }));

/** Janela sobre a lista com o formulário dentro. `urlDaLista` é a URL da lista sem a janela (filtros preservados); `salvo` é o aviso ("Cliente salvo."). */
export function JanelaCadastro({ titulo, tamanho, urlDaLista, salvo, children }: { titulo: string; tamanho: 'media' | 'grande'; urlDaLista: string; salvo: string; children: ReactNode }) {
  const router = useRouter();
  const [rodape, setRodape] = useState<HTMLElement | null>(null);
  const { fechar, salvou } = useMemo(() => acoesDaJanela({ urlDaLista, aviso: salvo, navegador: router, emitir: emitirAviso }), [urlDaLista, salvo, router]);
  const valor = useMemo<JanelaAberta>(() => ({ fechar, salvou, rodape }), [fechar, salvou, rodape]);
  return (
    <Contexto.Provider value={valor}>
      <Dialogo titulo={titulo} tamanho={tamanho} aoFechar={fechar} rodape={<div ref={setRodape} style={{ display: 'contents' }} />}>
        {children}
      </Dialogo>
    </Contexto.Provider>
  );
}

/** Quanto tempo o aviso "<Cadastro> salvo." fica na lista. */
const MS_DO_AVISO = 8000;

/** Aviso "<Cadastro> salvo." na lista: nasce do evento da janela ao salvar, porque a janela já fechou e a lista não desmonta. */
export function AvisoCadastroSalvo() {
  const [resultado, chave, mostrar, limpar] = useResultado();
  useEffect(() => {
    const aoSalvar = (e: Event) => mostrar(resultadoSucesso(String((e as CustomEvent<string>).detail)));
    window.addEventListener(EVENTO_CADASTRO_SALVO, aoSalvar);
    return () => window.removeEventListener(EVENTO_CADASTRO_SALVO, aoSalvar);
  }, [mostrar]);
  useEffect(() => {
    if (chave === 0) return;
    const t = setTimeout(limpar, MS_DO_AVISO);
    return () => clearTimeout(t);
  }, [chave, limpar]);
  return <ResultadoAcao resultado={resultado} chave={chave} />;
}
