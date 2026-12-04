'use client';
import type { AcaoEscopoRest, EscopoApiRest } from '@macuxierp/platform-sdk/api-v1';
import { montarEscopoRest } from '@macuxierp/platform-sdk/api-v1';
import { Fragment } from 'react';
import {
  OPCOES_PRESET_MATRIZ,
  RECURSOS_MATRIZ_CADASTROS,
  RECURSOS_MATRIZ_OPERACIONAIS,
  ROTULO_ACAO_ESCOPO,
  alternarEscopoMatriz,
  aplicarPresetEscopos,
  type ItemMatrizRecurso,
  type PresetMatrizId,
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
}: {
  prefixo: string;
  secoes: readonly SecaoMatriz[];
  selecionados: ReadonlySet<EscopoApiRest>;
  desabilitado: boolean;
  aoAlternar: (recurso: ItemMatrizRecurso['recurso'], acao: AcaoEscopoRest, marcado: boolean) => void;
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
              {sec.itens.map((item) => (
                <tr
                  key={item.recurso}
                  className={`linha-recurso${item.imutavelFiscal ? ' linha-fiscal' : ''}`}
                  data-recurso={item.recurso}
                >
                  <td>
                    <div className="recurso-info">
                      <span className="recurso-rota">{item.rota}</span>
                      <span className="recurso-nome">{item.nome}</span>
                      {item.imutavelFiscal && <span className="recurso-nota-fiscal">Imutável (RN-INF-19)</span>}
                    </div>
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
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Matriz canônica dos 14 recursos REST × 4 permissões (Ler, Escrever, Lote, Webhook).
 *
 * - `layout="equilibrado"` (Nova integração / Edição): 7 recursos à esquerda + 7 à direita.
 * - `layout="dividido"` (Recursos e permissões + Webhook): 10 Cadastros à esquerda + 4 Operacionais (com slot à direita para Webhook).
 */
export function MatrizEscoposRest({
  titulo = 'Recursos e permissões (14 recursos)',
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

  const secoesEsquerda: SecaoMatriz[] =
    layout === 'equilibrado'
      ? [{ titulo: 'Cadastros (1 a 7)', itens: RECURSOS_MATRIZ_CADASTROS.slice(0, 7) }]
      : [{ titulo: 'Cadastros (10 recursos)', itens: RECURSOS_MATRIZ_CADASTROS }];

  const secoesDireita: SecaoMatriz[] =
    layout === 'equilibrado'
      ? [
          { titulo: 'Cadastros (8 a 10)', itens: RECURSOS_MATRIZ_CADASTROS.slice(7, 10) },
          { titulo: 'Operacionais (4 recursos)', itens: RECURSOS_MATRIZ_OPERACIONAIS },
        ]
      : [{ titulo: 'Operacionais (4 recursos)', itens: RECURSOS_MATRIZ_OPERACIONAIS }];

  const aplicar = (preset: PresetMatrizId) => {
    if (desabilitado) return;
    aoAlterar(aplicarPresetEscopos(preset));
  };

  const alternar = (recurso: ItemMatrizRecurso['recurso'], acao: AcaoEscopoRest, marcado: boolean) => {
    if (desabilitado) return;
    aoAlterar(alternarEscopoMatriz(escopos, recurso, acao, marcado));
  };

  return (
    <div>
      <div className="matriz-cab">
        <h3 className="matriz-titulo">{titulo}</h3>
        {!desabilitado && (
          <div className="atalhos-selecao">
            {OPCOES_PRESET_MATRIZ.map((op) => (
              <button
                key={op.id}
                type="button"
                className="link-atalho"
                onClick={() => aplicar(op.id)}
              >
                {op.rotulo}
              </button>
            ))}
          </div>
        )}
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
          />
        </div>
        <div className="coluna-modal-rest">
          <TabelaMatrizColuna
            prefixo={prefixo}
            secoes={secoesDireita}
            selecionados={selecionados}
            desabilitado={desabilitado}
            aoAlternar={alternar}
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
