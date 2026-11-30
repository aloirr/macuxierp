'use client';
import { useRef, useState } from 'react';
import { ResultadoAcao, type Resultado } from '@macuxierp/ui';
import { salvarParametros as salvarPadrao } from '@/lib/acoes-cliente';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import type { ResultadoEscrita } from '@/lib/descritor/escrita';
import { camposAlterados, erroDoCampo, larguraDoCampoParametro, larguraDoPainel, type BlocoParametros, type CampoParametro, type ValoresTela } from '@/lib/parametros-descritor';
import { TEXTO_BLOQUEIO, TEXTO_ERRO_LEITURA, TEXTO_SEM_ROTA } from '@/lib/parametros-textos';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { Selo } from '@/components/descritor/ui-cliente';

type Salvar = (p: { secao: string; modulo: string; corpo: unknown; idempotencia: string }) => Promise<ResultadoEscrita>;


const gerar = (): string => crypto.randomUUID();
const rotuloAlteracoes = (n: number): string => (n === 1 ? '1 alteração não salva' : `${n} alterações não salvas`);

/** Campo do painel: rótulo, entrada e erro, na grade de 12 colunas do painel. A largura vem de `larguraDoCampoParametro`. */
function Campo({ id, campo, valor, erro, aoMudar }: { id: string; campo: CampoParametro; valor: string; erro?: string | undefined; aoMudar: (v: string) => void }) {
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
        <input {...comum} type="checkbox" checked={valor === 'true'} onChange={(e) => aoMudar(e.target.checked ? 'true' : 'false')} />
        <span>{campo.rotulo}</span>
        {extras}
      </label>
    );
  }
  return (
    <label className={classe} htmlFor={id}>
      <span>{campo.rotulo}</span>
      {campo.tipo === 'selecao' ? (
        <select {...comum} value={valor} onChange={(e) => aoMudar(e.target.value)}>
          {(campo.opcoes ?? []).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      ) : (
        <input {...comum} type="text" inputMode={campo.tipo === 'numero' ? 'numeric' : undefined} value={valor} onChange={(e) => aoMudar(e.target.value)} />
      )}
      {extras}
    </label>
  );
}

/**
 * Parâmetros de uma seção (T-0152, ADR 0026): painéis lado a lado na grade de 12 colunas, um selo "a confirmar" no título do painel que traz parâmetro
 * novo, e Descartar · Salvar na barra do rodapé da página (regra 12). O Salvar manda, a cada módulo dono, só os campos alterados (PUT parcial). Módulo
 * sem licença vira uma faixa de bloqueio no lugar dos painéis dele (sem campo, sem botão). Sem módulo editável, não há barra.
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
  const erroLocal = (b: BlocoParametros, c: CampoParametro): string | undefined => (c.chave in (alterados[b.modulo] ?? {}) ? erroDoCampo(c, atual[b.modulo]?.[c.chave] ?? '') : undefined);
  const temErroLocal = editaveis.some((b) => camposDe(b).some((c) => erroLocal(b, c)));

  const mudar = (b: BlocoParametros, c: CampoParametro, v: string) => {
    setAtual((a) => ({ ...a, [b.modulo]: { ...(a[b.modulo] ?? {}), [c.chave]: v } }));
    setErrosApi((e) => { const { [`${b.modulo}.${c.chave}`]: _, ...resto } = e; return resto; });
    setResultado(null);
  };
  const descartar = () => { setAtual(inicial); setErrosApi({}); setResultado(null); };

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
      if (!r.ok) { falhou = r; for (const [k, m] of Object.entries(r.campos ?? {})) setErrosApi((e) => ({ ...e, [`${b.modulo}.${k}`]: m })); break; }
      gravados[b.modulo] = atual[b.modulo] ?? {};
      chaves.current.delete(b.modulo);
    }
    // Módulo gravado vira o novo ponto de partida (Descartar volta a ele); o que falhou continua alterado.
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
              {p.aConfirmar && <Selo selo={{ texto: 'a confirmar', tom: 'neutro', dica: 'Parâmetro novo, aguardando confirmação; entra com o valor padrão.' }} />}
            </header>
            {b.situacao === 'ok' ? (
              <div className="formulario">
                {p.campos.map((c) => (
                  <Campo key={c.chave} id={`par-${b.modulo}-${c.chave}`} campo={c} valor={atual[b.modulo]?.[c.chave] ?? ''} erro={erroLocal(b, c) ?? errosApi[`${b.modulo}.${c.chave}`]} aoMudar={(v) => mudar(b, c, v)} />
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
          <span className="rodape-estado apoio" aria-live="polite">{total > 0 ? rotuloAlteracoes(total) : ''}</span>
          <button className="mx-botao-secundario" type="reset" disabled={total === 0 || salvando}>Descartar</button>
          <button className="mx-botao" type="submit" disabled={total === 0 || temErroLocal || salvando} aria-busy={salvando}>Salvar</button>
          <ResultadoAcao resultado={resultado} chave={envios} />
        </div>
      )}
    </form>
  );
}
