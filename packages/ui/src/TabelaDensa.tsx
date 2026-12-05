'use client';

import { useState, type ReactNode } from 'react';
import { AnuncioLeitor } from './AnuncioLeitor.js';
import { botaoSecundario, numerico, tabela, texto } from './estilos.js';

export type DirecaoOrdem = 'asc' | 'desc';
export type TipoColuna = 'texto' | 'numero' | 'dinheiro' | 'data' | 'status';

export interface ColunaTabela<T> {
  /** Identificador estável da coluna (também a chave de ordenação). */
  id: string;
  titulo: string;
  /** `numero` e `dinheiro` alinham à direita com algarismos tabulares; `data` fica à esquerda, também tabular. */
  tipo?: TipoColuna;
  /** O chamador formata (ex.: centavos em R$). Sem `celula`, usa `String(linha[id])`. */
  celula?: (linha: T) => ReactNode;
  /** Valor usado na ordenação; sem ele a coluna não ordena. Centavos entram como número. */
  valorOrdem?: (linha: T) => string | number;
  largura?: number | string;
}

export interface OrdemTabela {
  colunaId: string;
  direcao: DirecaoOrdem;
}

export interface TabelaDensaProps<T> {
  colunas: ColunaTabela<T>[];
  linhas: T[];
  /** Chave única da linha. */
  chaveLinha: (linha: T) => string;
  /** Linha clicável (também por Enter/Espaço). */
  aoClicarLinha?: (linha: T) => void;
  /** Rótulo acessível da linha clicável (ex.: "Abrir pedido 123"). */
  rotuloLinha?: (linha: T) => string;
  /** Ordem controlada (ex.: vinda da URL). Sem ela, a tabela ordena sozinha. */
  ordem?: OrdemTabela | null;
  aoOrdenar?: (ordem: OrdemTabela) => void;
  /** Texto do estado vazio: o problema e a ação. */
  textoVazio?: string;
  legenda?: string;
  /** Há mais páginas no servidor. O botão só aparece junto de `aoCarregarMais`. */
  temMais?: boolean;
  carregandoMais?: boolean;
  /** O chamador busca a próxima página e acumula as linhas (ver `acumularPagina`). */
  aoCarregarMais?: () => void;
}

/** Ordena sem mutar; números por valor, textos em pt-BR. Estável. */
export function ordenarLinhas<T>(linhas: T[], coluna: ColunaTabela<T> | undefined, direcao: DirecaoOrdem): T[] {
  const f = coluna?.valorOrdem;
  if (!f) return [...linhas];
  const sinal = direcao === 'asc' ? 1 : -1;
  return linhas
    .map((l, i) => ({ l, i }))
    .sort((a, b) => {
      const x = f(a.l);
      const y = f(b.l);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR');
      return c !== 0 ? c * sinal : a.i - b.i;
    })
    .map((p) => p.l);
}

/** Próxima ordem ao clicar no cabeçalho: asc, depois desc, depois asc de novo. */
export function proximaOrdem(atual: OrdemTabela | null | undefined, colunaId: string): OrdemTabela {
  return atual?.colunaId === colunaId && atual.direcao === 'asc' ? { colunaId, direcao: 'desc' } : { colunaId, direcao: 'asc' };
}

const CONTROLES = 'button, a, input, select, textarea, [role="menu"], [role="menuitem"]';

/** Evento vindo de um controle dentro da linha (botão, link, campo, menu): não é clique da linha. */
export function cliqueEmControle(alvo: EventTarget | null): boolean {
  const el = alvo as Element | null;
  return !!el && typeof el.closest === 'function' && el.closest(CONTROLES) !== null;
}

export function manipuladoresLinha<T>(aoClicarLinha: (l: T) => void, linha: T) {
  return {
    onClick: (e: { target: EventTarget | null }) => {
      if (cliqueEmControle(e.target)) return;
      aoClicarLinha(linha);
    },
    onKeyDown: (e: { key: string; target: EventTarget | null; preventDefault: () => void }) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (cliqueEmControle(e.target)) return;
      e.preventDefault();
      aoClicarLinha(linha);
    },
  };
}

export function TabelaDensa<T>(props: TabelaDensaProps<T>) {
  const { colunas, linhas, chaveLinha, aoClicarLinha, rotuloLinha, aoOrdenar, temMais, carregandoMais, aoCarregarMais, textoVazio = 'Nenhum registro. Ajuste os filtros ou crie o primeiro.', legenda } = props;
  const [ordemInterna, setOrdemInterna] = useState<OrdemTabela | null>(null);
  const ordem = props.ordem !== undefined ? props.ordem : ordemInterna;
  const visiveis = ordenarLinhas(linhas, colunas.find((c) => c.id === ordem?.colunaId), ordem?.direcao ?? 'asc');
  const direita = (c: ColunaTabela<T>) => c.tipo === 'numero' || c.tipo === 'dinheiro' || c.tipo === 'data';
  const compacta = (c: ColunaTabela<T>) => direita(c) || c.tipo === 'status' || c.id === 'acoes' || c.id === '__acoes';
  const estiloCelula = (c: ColunaTabela<T>) =>
    direita(c)
      ? tabela.celulaNumerica
      : c.tipo === 'status' || c.id === 'acoes' || c.id === '__acoes'
        ? tabela.celulaSemQuebra
        : {};

  const ordenar = (c: ColunaTabela<T>) => {
    const nova = proximaOrdem(ordem, c.id);
    if (props.ordem === undefined) setOrdemInterna(nova);
    aoOrdenar?.(nova);
  };

  return (
    <>
    <div style={{ width: '100%', overflowX: 'auto' }}>
    <table className="mx-tabela" style={tabela.raiz}>
      {legenda ? <caption style={tabela.legenda}>{legenda}</caption> : null}
      <thead>
        <tr>
          {colunas.map((c) => {
            const ativa = ordem?.colunaId === c.id;
            const ordenavel = !!c.valorOrdem;
            return (
              <th
                key={c.id}
                scope="col"
                aria-sort={ativa ? (ordem?.direcao === 'asc' ? 'ascending' : 'descending') : ordenavel ? 'none' : undefined}
                style={{ ...tabela.cabecalho, ...(direita(c) ? numerico : {}), width: c.largura ?? (compacta(c) ? '1%' : undefined) }}
              >
                {ordenavel ? (
                  <button
                    type="button"
                    onClick={() => ordenar(c)}
                    style={{ ...texto('rotulo-dado', 'cabecalho-tabela'), fontSize: 'inherit', letterSpacing: 'inherit', textTransform: 'inherit', color: 'var(--mx-cor-branco)', textAlign: 'inherit', background: 'none', border: 0, padding: 0, margin: 0, cursor: 'pointer' }}
                  >
                    {c.titulo}
                    {ativa ? (ordem?.direcao === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                ) : (
                  c.titulo
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {visiveis.length === 0 ? (
          <tr>
            <td colSpan={colunas.length} style={tabela.vazio}>
              {textoVazio}
            </td>
          </tr>
        ) : (
          visiveis.map((l) => (
            <tr
              key={chaveLinha(l)}
              tabIndex={aoClicarLinha ? 0 : undefined}
              aria-label={aoClicarLinha ? rotuloLinha?.(l) : undefined}
              {...(aoClicarLinha ? manipuladoresLinha(aoClicarLinha, l) : {})}
              style={aoClicarLinha ? { cursor: 'pointer' } : undefined}
            >
              {colunas.map((c) => (
                <td key={c.id} style={{ ...tabela.celula, ...estiloCelula(c) }}>
                  {c.celula ? c.celula(l) : String((l as Record<string, unknown>)[c.id] ?? '')}
                </td>
              ))}
            </tr>
          ))
        )}
      </tbody>
    </table>
    </div>
    {aoCarregarMais ? <AnuncioLeitor texto={linhas.length > 0 ? `${linhas.length} ${linhas.length === 1 ? 'registro carregado' : 'registros carregados'}.` : ''} /> : null}
    {temMais && aoCarregarMais ? (
      <button type="button" onClick={aoCarregarMais} disabled={carregandoMais} style={botaoSecundario(carregandoMais)}>
        {carregandoMais ? 'Carregando…' : 'Carregar mais'}
      </button>
    ) : null}
    </>
  );
}
