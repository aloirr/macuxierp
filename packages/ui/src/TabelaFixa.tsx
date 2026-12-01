'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { manipuladoresLinha } from './TabelaDensa.js';
import { cor, numerico, tabela, tabular, texto } from './estilos.js';

export type TipoColunaFixa = 'texto' | 'numero' | 'dinheiro' | 'data' | 'status' | 'acoes';

export interface ColunaTabelaFixa<T> {
  id: string;
  /** Linha 1 do cabeçalho. */
  titulo: string;
  /** Linha 2 do cabeçalho: "%" ou "R$" (opcional). */
  unidade?: string;
  /** `numero` e `dinheiro` alinham à direita com algarismos tabulares; `acoes` se ajusta ao conteúdo (sem vão). */
  tipo?: TipoColunaFixa;
  celula?: (linha: T) => ReactNode;
  /** Largura em px. Obrigatória nas colunas fixas (o deslocamento de cada uma soma as larguras das anteriores). */
  largura?: number;
}

/** Quais colunas ficam fixas à esquerda, por largura da janela. */
export interface ColunasFixas {
  /** Ids fixos em janela larga (ex.: Filial, Número, Cliente). */
  largas: string[];
  /** Ids fixos abaixo de `pontoCorte` (ex.: Filial, Número). Sem ele, vale `largas`. */
  estreitas?: string[];
  /** Largura da janela em px abaixo da qual valem as `estreitas`. Padrão 768. */
  pontoCorte?: number;
}

export interface TabelaFixaProps<T> {
  colunas: ColunaTabelaFixa<T>[];
  linhas: T[];
  chaveLinha: (linha: T) => string;
  fixas: ColunasFixas;
  aoClicarLinha?: (linha: T) => void;
  rotuloLinha?: (linha: T) => string;
  textoVazio?: string;
  legenda?: string;
}

const PONTO_CORTE = 768;

/** Ids fixos para a largura atual (função pura, testável). */
export function idsFixos(fixas: ColunasFixas, larguraJanela: number): string[] {
  const corte = fixas.pontoCorte ?? PONTO_CORTE;
  return larguraJanela < corte && fixas.estreitas ? fixas.estreitas : fixas.largas;
}

/** Deslocamento `left` de cada coluna fixa: a soma das larguras das fixas anteriores. */
export function deslocamentos<T>(colunas: ColunaTabelaFixa<T>[], ids: string[]): Map<string, number> {
  const m = new Map<string, number>();
  let soma = 0;
  for (const c of colunas) {
    if (!ids.includes(c.id)) continue;
    m.set(c.id, soma);
    soma += c.largura ?? 0;
  }
  return m;
}

/** Sinal das sombras a partir da rolagem: há conteúdo à esquerda e/ou à direita. */
export function sinaisRolagem(rolado: number, visivel: number, total: number): { esquerda: boolean; direita: boolean } {
  return { esquerda: rolado > 0, direita: rolado + visivel < total - 1 };
}

const alinhaDireita = (c: { tipo?: TipoColunaFixa }) => c.tipo === 'numero' || c.tipo === 'dinheiro' || c.tipo === 'acoes';

const SINAL = 'var(--mx-cor-sinal-rolagem)';
const sombra = (lado: 'esquerda' | 'direita', esquerdaPx: number): CSSProperties => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: 8,
  pointerEvents: 'none',
  zIndex: 4,
  ...(lado === 'direita'
    ? { right: 0, background: `linear-gradient(to left, ${SINAL}, transparent)` }
    : { left: esquerdaPx, background: `linear-gradient(to right, ${SINAL}, transparent)` }),
});

/**
 * Tabela com colunas fixas à esquerda e rolagem horizontal dentro do cartão (T-0158, "S2 aprovado com rolagem").
 * Cabeçalho em 2 linhas (título e unidade), números tabulares no tamanho pequeno, sombra nas bordas que avisa a rolagem.
 */
export function TabelaFixa<T>(props: TabelaFixaProps<T>) {
  const { colunas, linhas, chaveLinha, fixas, aoClicarLinha, rotuloLinha, legenda, textoVazio = 'Nenhum registro. Ajuste os filtros ou crie o primeiro.' } = props;
  const [largura, setLargura] = useState(Number.POSITIVE_INFINITY);
  const [sinais, setSinais] = useState({ esquerda: false, direita: false });
  const rolagem = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ler = () => setLargura(window.innerWidth);
    ler();
    window.addEventListener('resize', ler);
    return () => window.removeEventListener('resize', ler);
  }, []);

  const medir = () => {
    const el = rolagem.current;
    if (el) setSinais(sinaisRolagem(el.scrollLeft, el.clientWidth, el.scrollWidth));
  };
  useEffect(medir, [largura, linhas.length, colunas.length]);

  const ids = idsFixos(fixas, largura);
  const desloc = deslocamentos(colunas, ids);
  const ultimaFixa = [...colunas].reverse().find((c) => desloc.has(c.id))?.id;
  const larguraFixas = colunas.filter((c) => desloc.has(c.id)).reduce((s, c) => s + (c.largura ?? 0), 0);

  const estiloFixa = (c: ColunaTabelaFixa<T>, cabecalho: boolean, zebra: boolean): CSSProperties => {
    if (!desloc.has(c.id)) return {};
    return {
      position: 'sticky',
      left: desloc.get(c.id),
      zIndex: cabecalho ? 3 : 2,
      // Fundo opaco: a coluna fixa precisa cobrir o que rola por baixo.
      background: cabecalho ? cor('nevoa') : zebra ? cor('linhaAlternada') : cor('branco'),
      boxShadow: c.id === ultimaFixa ? `1px 0 0 ${cor('linhaSuave')}` : undefined,
    };
  };
  const estiloLargura = (c: ColunaTabelaFixa<T>): CSSProperties =>
    c.tipo === 'acoes'
      ? { width: '1%', whiteSpace: 'nowrap' }
      : c.largura
        ? { width: c.largura, minWidth: c.largura, maxWidth: desloc.has(c.id) ? c.largura : undefined }
        : {};

  return (
    <div style={{ position: 'relative', maxWidth: '100%' }}>
      <div ref={rolagem} onScroll={medir} style={{ overflowX: 'auto', overflowY: 'hidden', maxWidth: '100%' }}>
        <table style={{ ...tabela.raiz, ...tabular, ...texto('pequeno'), width: 'max-content', minWidth: '100%' }}>
          {legenda ? <caption style={tabela.legenda}>{legenda}</caption> : null}
          <thead>
            <tr>
              {colunas.map((c) => (
                <th
                  key={c.id}
                  scope="col"
                  style={{ ...tabela.cabecalho, ...texto('pequeno', 'cabecalho-tabela'), color: cor('rotuloDestaque'), height: 'auto', lineHeight: 1.25, padding: '6px', verticalAlign: 'bottom', ...(alinhaDireita(c) ? numerico : {}), ...estiloLargura(c), ...estiloFixa(c, true, false) }}
                >
                  <span style={{ display: 'block' }}>{c.titulo}</span>
                  <span data-unidade style={{ display: 'block', minHeight: '1.25em', textTransform: 'none', fontWeight: 'var(--mx-peso-normal)' }}>
                    {c.unidade ?? ''}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr>
                <td colSpan={colunas.length} style={tabela.vazio}>
                  {textoVazio}
                </td>
              </tr>
            ) : (
              linhas.map((l, i) => (
                <tr
                  key={chaveLinha(l)}
                  tabIndex={aoClicarLinha ? 0 : undefined}
                  aria-label={aoClicarLinha ? rotuloLinha?.(l) : undefined}
                  {...(aoClicarLinha ? manipuladoresLinha(aoClicarLinha, l) : {})}
                  style={{ cursor: aoClicarLinha ? 'pointer' : undefined }}
                >
                  {colunas.map((c) => (
                    <td
                      key={c.id}
                      style={{
                        ...tabela.celula,
                        ...texto('pequeno'),
                        height: 'auto',
                        minHeight: 'var(--mx-medida-altura-linha-tabela)',
                        lineHeight: 1.25,
                        padding: '6px',
                        ...(alinhaDireita(c) ? tabela.celulaNumerica : c.tipo === 'data' || c.tipo === 'status' ? tabela.celulaSemQuebra : {}),
                        ...(i % 2 === 1 ? tabela.linhaAlternada : {}),
                        ...estiloLargura(c),
                        ...estiloFixa(c, false, i % 2 === 1),
                      }}
                    >
                      {c.celula ? c.celula(l) : String((l as Record<string, unknown>)[c.id] ?? '')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {sinais.esquerda ? <span aria-hidden data-sombra="esquerda" style={sombra('esquerda', larguraFixas)} /> : null}
      {sinais.direita ? <span aria-hidden data-sombra="direita" style={sombra('direita', 0)} /> : null}
    </div>
  );
}
