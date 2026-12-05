'use client';
import { useRef, useState } from 'react';
import { ResultadoAcao, type Resultado } from '@macuxierp/ui';
import { salvarParametros as salvarPadrao } from '@/lib/acoes-cliente';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import type { ResultadoEscrita } from '@/lib/descritor/escrita';
import {
  camposAlterados,
  erroDoCampo,
  larguraDoCampoParametro,
  larguraDoPainel,
  lerFiliaisTela,
  lerListaTela,
  type BlocoParametros,
  type CampoParametro,
  type LinhaFilialTela,
  type OpcaoCampo,
  type ValoresTela,
} from '@/lib/parametros-descritor';
import { TEXTO_BLOQUEIO, TEXTO_ERRO_LEITURA, TEXTO_SEM_ROTA } from '@/lib/parametros-textos';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

type Salvar = (p: { secao: string; modulo: string; corpo: unknown; idempotencia: string }) => Promise<ResultadoEscrita>;

const gerar = (): string => crypto.randomUUID();
const rotuloAlteracoes = (n: number): string => (n === 1 ? '1 alteração não salva' : `${n} alterações não salvas`);

function TabelaPorFilial({
  id,
  campo,
  valor,
  nomesFiliais,
  aoMudar,
}: {
  id: string;
  campo: CampoParametro;
  valor: string;
  nomesFiliais?: Readonly<Record<string, string>>;
  aoMudar: (v: string) => void;
}) {
  const linhas = lerFiliaisTela(valor);
  const colunas = campo.colunasFilial ?? [];
  const atualizarCelula = (filialId: string, col: CampoParametro, novoValor: unknown) => {
    const proximas: LinhaFilialTela[] = linhas.map((l) => (l.filial_id === filialId ? { ...l, [col.chave]: novoValor } : l));
    aoMudar(JSON.stringify(proximas));
  };
  if (linhas.length === 0) {
    return <p className="apoio">Nenhuma filial cadastrada.</p>;
  }
  return (
    <div className="cartao-tabela">
      <div className="tabela-rolavel">
        <table id={id}>
          <caption className="pular">{campo.rotulo}</caption>
          <thead>
            <tr>
              <th scope="col">Filial</th>
              {colunas.map((col) => (
                <th key={col.chave} scope="col">{col.rotulo}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => {
              const nomeFilial = nomesFiliais?.[l.filial_id] ?? l.filial_id.slice(0, 8);
              return (
                <tr key={l.filial_id}>
                  <th scope="row">{nomeFilial}</th>
                  {colunas.map((col) => {
                    const cel = l[col.chave];
                    const aria = `${col.rotulo} — ${nomeFilial}`;
                    if (col.tipo === 'booleano') {
                      return (
                        <td key={col.chave}>
                          <input
                            type="checkbox"
                            className="mx-checkbox"
                            aria-label={aria}
                            checked={cel === true}
                            onChange={(e) => atualizarCelula(l.filial_id, col, e.target.checked)}
                          />
                        </td>
                      );
                    }
                    if (col.tipo === 'selecao') {
                      return (
                        <td key={col.chave}>
                          <select
                            aria-label={aria}
                            value={typeof cel === 'string' ? cel : ''}
                            onChange={(e) => atualizarCelula(l.filial_id, col, e.target.value === '' ? null : e.target.value)}
                          >
                            <option value="">—</option>
                            {(col.opcoes ?? []).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
                          </select>
                        </td>
                      );
                    }
                    return (
                      <td key={col.chave}>
                        <input
                          type="text"
                          inputMode={col.tipo === 'numero' ? 'numeric' : undefined}
                          aria-label={aria}
                          value={cel === null || cel === undefined ? '' : String(cel)}
                          onChange={(e) => {
                            const txt = e.target.value.trim();
                            if (col.tipo === 'numero') {
                              atualizarCelula(l.filial_id, col, txt === '' ? null : /^-?\d+$/.test(txt) ? Number(txt) : txt);
                            } else {
                              atualizarCelula(l.filial_id, col, e.target.value);
                            }
                          }}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Campo do painel: rótulo, entrada e erro, na grade de 12 colunas do painel. A largura vem de `larguraDoCampoParametro`. */
function Campo({
  id,
  campo,
  valor,
  erro,
  opcoesDinamicas,
  nomesFiliais,
  aoMudar,
}: {
  id: string;
  campo: CampoParametro;
  valor: string;
  erro?: string | undefined;
  opcoesDinamicas?: readonly OpcaoCampo[];
  nomesFiliais?: Readonly<Record<string, string>>;
  aoMudar: (v: string) => void;
}) {
  const classe = `campo campo-col-${larguraDoCampoParametro(campo)}`;
  const descricao = [erro ? `${id}-erro` : '', campo.ajuda ? `${id}-ajuda` : ''].filter(Boolean).join(' ') || undefined;
  const comum = { id, 'aria-invalid': erro ? true : undefined, 'aria-describedby': descricao } as const;
  const extras = (
    <>
      {campo.ajuda && <small id={`${id}-ajuda`} className="apoio">{campo.ajuda}</small>}
      {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
    </>
  );
  if (campo.tipo === 'booleano') {
    return (
      <label className={`${classe} campo-caixa`} htmlFor={id}>
        <input {...comum} type="checkbox" className="mx-checkbox" checked={valor === 'true'} onChange={(e) => aoMudar(e.target.checked ? 'true' : 'false')} />
        <span>{campo.rotulo}</span>
        {extras}
      </label>
    );
  }
  if (campo.tipo === 'multiselecao-caixas') {
    const marcadas = new Set(lerListaTela(valor));
    const alternar = (chaveOpcao: string, ligar: boolean) => {
      const prox = new Set(marcadas);
      if (ligar) prox.add(chaveOpcao);
      else prox.delete(chaveOpcao);
      aoMudar(JSON.stringify([...prox].sort()));
    };
    return (
      <fieldset className={`${classe} grupo-campos`} aria-describedby={descricao}>
        <legend>{campo.rotulo}</legend>
        <div className="lista-marcaveis">
          {(campo.opcoes ?? []).map((o) => (
            <label key={o.valor}>
              <input
                type="checkbox"
                className="mx-checkbox"
                checked={marcadas.has(o.valor)}
                onChange={(e) => alternar(o.valor, e.target.checked)}
              />
              <span>{o.rotulo}</span>
            </label>
          ))}
        </div>
        {extras}
      </fieldset>
    );
  }
  if (campo.tipo === 'tabela-por-filial') {
    return (
      <div className={classe}>
        <TabelaPorFilial id={id} campo={campo} valor={valor} nomesFiliais={nomesFiliais} aoMudar={aoMudar} />
        {extras}
      </div>
    );
  }
  const opcoes = campo.opcoesDe ? (opcoesDinamicas ?? []) : (campo.opcoes ?? []);
  const ehSelecao = campo.tipo === 'selecao' || (campo.tipo === 'fuso' && opcoes.length > 0);
  return (
    <label className={classe} htmlFor={id}>
      <span>{campo.rotulo}</span>
      {ehSelecao ? (
        <select {...comum} value={valor} onChange={(e) => aoMudar(e.target.value)}>
          {campo.opcoesDe && <option value="">Nenhum</option>}
          {valor !== '' && !opcoes.some((o) => o.valor === valor) && <option value={valor}>{valor}</option>}
          {opcoes.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      ) : (
        <input {...comum} type="text" inputMode={campo.tipo === 'numero' ? 'numeric' : undefined} value={valor} onChange={(e) => aoMudar(e.target.value)} />
      )}
      {extras}
    </label>
  );
}

/**
 * Parâmetros de uma seção (T-0152, ADR 0026; Onda 1): painéis lado a lado na grade de 12 colunas e [Salvar] [Descartar]
 * na barra do rodapé da página (regra 12). O Salvar manda, a cada módulo dono, só os campos alterados (PUT parcial).
 */
export function FormularioParametros({ blocos, salvar = salvarPadrao }: { blocos: readonly BlocoParametros[]; salvar?: Salvar }) {
  const editaveis = blocos.filter((b) => b.situacao === 'ok');
  const [inicial, setInicial] = useState<Record<string, ValoresTela>>(() => Object.fromEntries(editaveis.map((b) => [b.modulo, b.valores ?? {}])));
  const [atual, setAtual] = useState<Record<string, ValoresTela>>(inicial);
  const [errosApi, setErrosApi] = useState<Record<string, string>>({});
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [envios, setEnvios] = useState(0);
  const [salvando, setSalvando] = useState(false);
  const chaves = useRef(new Map<string, EstadoChave>());

  const camposDe = (b: BlocoParametros): CampoParametro[] => b.paineis.flatMap((p) => p.campos);
  const alterados = Object.fromEntries(editaveis.map((b) => [b.modulo, camposAlterados(camposDe(b), inicial[b.modulo] ?? {}, atual[b.modulo] ?? {})]));
  const total = Object.values(alterados).reduce((n, c) => n + Object.keys(c).length, 0);
  const erroLocal = (b: BlocoParametros, c: CampoParametro): string | undefined =>
    c.chave in (alterados[b.modulo] ?? {}) ? erroDoCampo(c, atual[b.modulo]?.[c.chave] ?? '') : undefined;
  const temErroLocal = editaveis.some((b) => camposDe(b).some((c) => erroLocal(b, c)));

  const mudar = (b: BlocoParametros, c: CampoParametro, v: string) => {
    setAtual((a) => ({ ...a, [b.modulo]: { ...(a[b.modulo] ?? {}), [c.chave]: v } }));
    setErrosApi((e) => {
      const { [`${b.modulo}.${c.chave}`]: _, ...resto } = e;
      return resto;
    });
    setResultado(null);
  };
  const descartar = () => {
    setAtual(inicial);
    setErrosApi({});
    setResultado(null);
  };

  const enviar = async () => {
    if (total === 0 || temErroLocal || salvando) return;
    setSalvando(true);
    setErrosApi({});
    let falhou: ResultadoEscrita | null = null;
    const gravados: Record<string, ValoresTela> = {};
    for (const b of editaveis) {
      const corpo = alterados[b.modulo] ?? {};
      if (Object.keys(corpo).length === 0) continue;
      const chave = chaveParaEnvio(chaves.current.get(b.modulo) ?? novoEstado(gerar), corpo, gerar);
      const r = await salvar({ secao: b.secao, modulo: b.modulo, corpo, idempotencia: chave.chave });
      chaves.current.set(b.modulo, aposResposta(chave, r.ok ? false : r.definitivo === true));
      if (!r.ok) {
        falhou = r;
        for (const [k, m] of Object.entries(r.campos ?? {})) setErrosApi((e) => ({ ...e, [`${b.modulo}.${k}`]: m }));
        break;
      }
      gravados[b.modulo] = atual[b.modulo] ?? {};
      chaves.current.delete(b.modulo);
    }
    setInicial((i) => ({ ...i, ...gravados }));
    setEnvios((n) => n + 1);
    setResultado(falhou ? resultadoErro(falhou.mensagem) : resultadoSucesso('Parâmetros salvos.'));
    setSalvando(false);
  };

  const visiveis = blocos.filter((b) => b.situacao !== 'bloqueado');
  const paineis = visiveis.flatMap((b) => b.paineis.map((p) => ({ b, p })));
  return (
    <form className="parametros" noValidate onSubmit={(e) => { e.preventDefault(); void enviar(); }} onReset={(e) => { e.preventDefault(); descartar(); }}>
      {blocos.filter((b) => b.situacao === 'bloqueado').map((b) => <p key={b.modulo} className="faixa-aviso" role="status">{TEXTO_BLOQUEIO(b.nome)}</p>)}
      {blocos.filter((b) => b.situacao === 'erro').map((b) => <p key={b.modulo} className="erro" role="alert">{b.mensagem ?? TEXTO_ERRO_LEITURA}</p>)}
      <div className="paineis-parametros">
        {paineis.filter(({ b }) => b.situacao !== 'erro').map(({ b, p }) => (
          <section key={`${b.modulo}-${p.id}`} className={`painel-parametros painel-col-${larguraDoPainel(p, paineis.length)}`} aria-labelledby={`painel-${b.modulo}-${p.id}`}>
            <header>
              <h2 id={`painel-${b.modulo}-${p.id}`}>{p.titulo}</h2>
            </header>
            {b.situacao === 'ok' ? (
              <div className="formulario">
                {p.campos.map((c) => (
                  <Campo
                    key={c.chave}
                    id={`par-${b.modulo}-${c.chave}`}
                    campo={c}
                    valor={atual[b.modulo]?.[c.chave] ?? ''}
                    erro={erroLocal(b, c) ?? errosApi[`${b.modulo}.${c.chave}`]}
                    opcoesDinamicas={b.opcoesDinamicas?.[c.chave]}
                    nomesFiliais={b.nomesFiliais}
                    aoMudar={(v) => mudar(b, c, v)}
                  />
                ))}
              </div>
            ) : (
              <p className="apoio">{TEXTO_SEM_ROTA}</p>
            )}
          </section>
        ))}
      </div>
      {editaveis.length > 0 && (
        <div className="rodape-pagina rodape-acoes-fim">
          <button className="mx-botao" type="submit" disabled={total === 0 || temErroLocal || salvando} aria-busy={salvando}>Salvar</button>
          <button className="mx-botao-secundario" type="reset" disabled={total === 0 || salvando}>Descartar</button>
          <span className="rodape-estado apoio" aria-live="polite">{total > 0 ? rotuloAlteracoes(total) : ''}</span>
          <ResultadoAcao resultado={resultado} chave={envios} />
        </div>
      )}
    </form>
  );
}
