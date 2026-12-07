'use client';
import type { AcaoEscopoRest, EscopoApiRest } from '@macuxierp/platform-sdk/api-v1';
import { montarEscopoRest } from '@macuxierp/platform-sdk/api-v1';
import { Fragment } from 'react';
import {
  RECURSOS_MATRIZ_CADASTROS,
  RECURSOS_MATRIZ_OPERACIONAIS,
  ROTULO_ACAO_ESCOPO,
  TODOS_ESCOPOS_MATRIZ,
  alternarEscopoMatriz,
  alternarLinhaMatriz,
  alternarTodosEscoposMatriz,
  escoposDoRecursoMatriz,
  estadoSelecaoEscopos,
  type ItemMatrizRecurso,
} from '@/lib/config/api-rest';

interface SecaoMatriz {
  readonly titulo: string;
  readonly itens: readonly ItemMatrizRecurso[];
}

const COLUNAS_ACAO: readonly { key: AcaoEscopoRest; campoPermitido: keyof Pick<ItemMatrizRecurso, 'podeLer' | 'podeEscrever' | 'podeLote' | 'podeWebhook'> }[] = [
  { key: 'ler', campoPermitido: 'podeLer' },
  { key: 'escrever', campoPermitido: 'podeEscrever' },
  { key: 'lote', campoPermitido: 'podeLote' },
  { key: 'webhook', campoPermitido: 'podeWebhook' },
];

function TabelaMatrizColuna({
  prefixo,
  secoes,
  selecionados,
  desabilitado,
  aoAlternar,
  aoAlternarLinha,
}: {
  prefixo: string;
  secoes: readonly SecaoMatriz[];
  selecionados: ReadonlySet<EscopoApiRest>;
  desabilitado: boolean;
  aoAlternar: (recurso: ItemMatrizRecurso['recurso'], acao: AcaoEscopoRest, marcado: boolean) => void;
  aoAlternarLinha: (recurso: ItemMatrizRecurso['recurso'], marcado: boolean) => void;
}) {
  return (
    <div className="tabela-permissoes-wrap">
      <table className="tabela-permissoes">
        <thead>
          <tr>
            <th>Recurso</th>
            <th>Ler</th>
            <th>Escrever</th>
            <th>Lote</th>
            <th>Webhook</th>
          </tr>
        </thead>
        <tbody>
          {secoes.map((sec) => (
            <Fragment key={sec.titulo}>
              <tr className="linha-grupo">
                <td colSpan={5}>{sec.titulo}</td>
              </tr>
              {sec.itens.map((item) => {
                const estadoLinha = estadoSelecaoEscopos(selecionados, escoposDoRecursoMatriz(item.recurso));
                return (
                  <tr
                    key={item.recurso}
                    className={`linha-recurso${item.imutavelFiscal ? ' linha-fiscal' : ''}`}
                    data-recurso={item.recurso}
                  >
                    <td>
                      <label className="recurso-linha-check">
                        <input
                          id={`${prefixo}-${item.recurso}-todos`}
                          type="checkbox"
                          className="mx-checkbox"
                          checked={estadoLinha.todos}
                          ref={(el) => {
                            if (el) el.indeterminate = estadoLinha.parcial;
                          }}
                          disabled={desabilitado}
                          aria-label={`Selecionar todos em ${item.rota}`}
                          data-testid={`integracao.matriz-linha-todos.${item.recurso}`}
                          onChange={(ev) => aoAlternarLinha(item.recurso, ev.target.checked)}
                        />
                        <span className="recurso-info">
                          <span className="recurso-rota">{item.rota}</span>
                          <span className="recurso-nome">{item.nome}</span>
                          {item.imutavelFiscal && <span className="recurso-nota-fiscal">Imutável (RN-INF-19)</span>}
                        </span>
                      </label>
                    </td>
                    {COLUNAS_ACAO.map((col) => {
                      const rotulo = ROTULO_ACAO_ESCOPO[col.key];
                      const permitido = item[col.campoPermitido];
                      if (!permitido) {
                        const motivo = item.imutavelFiscal
                          ? 'Bloqueado por regra fiscal: nota autorizada é imutável (RN-INF-19)'
                          : 'Operação não aplicável a este recurso';
                        return (
                          <td key={col.key} className="col-check" title={motivo}>
                            <span className="check-label-mobile">{rotulo}</span>
                            <span className="nao-aplicavel" aria-label={`${rotulo} não aplicável`}>
                              —
                            </span>
                          </td>
                        );
                      }
                      const escopo = montarEscopoRest(item.recurso, col.key);
                      const marcado = escopo !== null && selecionados.has(escopo);
                      const idInput = `${prefixo}-${item.recurso}-${col.key}`;
                      return (
                        <td key={col.key} className="col-check">
                          <span className="check-label-mobile">{rotulo}</span>
                          <input
                            id={idInput}
                            type="checkbox"
                            className="mx-checkbox"
                            checked={marcado}
                            disabled={desabilitado}
                            aria-label={`${rotulo} em ${item.rota}`}
                            onChange={(ev) => aoAlternar(item.recurso, col.key, ev.target.checked)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Matriz canônica dos 12 recursos REST × 4 permissões (Ler, Escrever, Lote, Webhook; ADR 0035).
 *
 * - `layout="equilibrado"` (Nova integração): 6 recursos à esquerda + 6 à direita.
 * - `layout="dividido"` (Recursos e permissões + Webhook): 8 Cadastros à esquerda + 4 Operacionais (com slot à direita para Webhook).
 */
export function MatrizEscoposRest({
  titulo = 'Recursos e permissões (12 recursos)',
  prefixo,
  escopos,
  aoAlterar,
  desabilitado = false,
  layout = 'equilibrado',
  erro,
  complementoDireita,
}: {
  titulo?: string;
  prefixo: string;
  escopos: readonly EscopoApiRest[];
  aoAlterar: (novos: EscopoApiRest[]) => void;
  desabilitado?: boolean;
  layout?: 'equilibrado' | 'dividido';
  erro?: string;
  complementoDireita?: React.ReactNode;
}) {
  const selecionados = new Set<EscopoApiRest>(escopos);
  const estadoTodos = estadoSelecaoEscopos(selecionados, TODOS_ESCOPOS_MATRIZ);
  const cadastrosVisiveis = RECURSOS_MATRIZ_CADASTROS.filter((item) => (item.recurso as string) !== 'catalogo');

  const secoesEsquerda: SecaoMatriz[] =
    layout === 'equilibrado'
      ? [{ titulo: 'Cadastros (1 a 6)', itens: cadastrosVisiveis.slice(0, 6) }]
      : [{ titulo: 'Cadastros (8 recursos)', itens: cadastrosVisiveis }];

  const secoesDireita: SecaoMatriz[] =
    layout === 'equilibrado'
      ? [
          { titulo: 'Cadastros (7 a 8)', itens: cadastrosVisiveis.slice(6, 8) },
          { titulo: 'Operacionais (4 recursos)', itens: RECURSOS_MATRIZ_OPERACIONAIS },
        ]
      : [{ titulo: 'Operacionais (4 recursos)', itens: RECURSOS_MATRIZ_OPERACIONAIS }];

  const alternar = (recurso: ItemMatrizRecurso['recurso'], acao: AcaoEscopoRest, marcado: boolean) => {
    if (desabilitado) return;
    aoAlterar(alternarEscopoMatriz(escopos, recurso, acao, marcado));
  };

  const alternarLinha = (recurso: ItemMatrizRecurso['recurso'], marcado: boolean) => {
    if (desabilitado) return;
    aoAlterar(alternarLinhaMatriz(escopos, recurso, marcado));
  };

  const alternarTodos = (marcado: boolean) => {
    if (desabilitado) return;
    aoAlterar(alternarTodosEscoposMatriz(marcado));
  };

  return (
    <div>
      <div className="matriz-cab">
        <h3 className="matriz-titulo">{titulo}</h3>
        <label className="matriz-selecionar-todos">
          <input
            id={`${prefixo}-selecionar-todos`}
            type="checkbox"
            className="mx-checkbox"
            checked={estadoTodos.todos}
            ref={(el) => {
              if (el) el.indeterminate = estadoTodos.parcial;
            }}
            disabled={desabilitado}
            data-testid="integracao.matriz-selecionar-todos"
            onChange={(ev) => alternarTodos(ev.target.checked)}
          />
          <span>Selecionar todos os endpoints</span>
        </label>
      </div>

      <div
        className={`grade-modal-horizontal${layout === 'dividido' ? ' grade-modal-horizontal-endpoints' : ''}`}
      >
        <div className="coluna-modal-rest">
          <TabelaMatrizColuna
            prefixo={prefixo}
            secoes={secoesEsquerda}
            selecionados={selecionados}
            desabilitado={desabilitado}
            aoAlternar={alternar}
            aoAlternarLinha={alternarLinha}
          />
        </div>
        <div className="coluna-modal-rest">
          <TabelaMatrizColuna
            prefixo={prefixo}
            secoes={secoesDireita}
            selecionados={selecionados}
            desabilitado={desabilitado}
            aoAlternar={alternar}
            aoAlternarLinha={alternarLinha}
          />
          {complementoDireita}
        </div>
      </div>

      {erro && (
        <p className="erro-campo" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}
