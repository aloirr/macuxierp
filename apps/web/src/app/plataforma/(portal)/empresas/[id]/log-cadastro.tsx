'use client';
import { ROTULO_ORIGEM_ENVIO_FDV, ROTULO_SITUACAO_ENVIO_FDV, plural, type EntidadeEnvioFdv, type LoteEntradaResumo, type ErroLoteFdv, type ErrosLoteFdvPlataforma, type LogCadastroFdvPlataforma } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import type { ErroLoteEntrada, ErrosLoteEntradaPlataforma } from '@macuxierp/cadastros/contracts';
import { Dialogo, MenuAcoes, TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import { SeloTom } from '@/components/selo-tom';
import { useEffect, useState } from 'react';
import { TEXTO_MOTIVO_FDV } from '@/lib/integracao-fdv-textos';
import { CAMINHO_BKO_INTEGRACAO_FDV, csvErrosLog, errosNaoListados, nomeCsvErrosFdv, rotuloDoCampoErro, rotuloDoCodigoErro, tomDoMotivoDoLog } from '@/lib/config/operacao-fdv';
import { ROTULO_VISUALIZAR_LOG } from '@/lib/config/integracao-fdv';
import { salvarCsv } from '@/lib/baixar-csv';
import type { Resultado } from '@/lib/config/executar';
import { lerErrosLoteEntradaAcao, lerErrosLoteFdvAcao, lerLogFdvAcao } from '@/lib/acoes-cliente';

type Envio = LogCadastroFdvPlataforma['envios'][number];
type Erro = LogCadastroFdvPlataforma['erros'][number];

export const TEXTO_FALHA_LOG = 'Não foi possível carregar o Log. Tente de novo.';
export const TEXTO_FALHA_ERROS_LOTE = 'Não foi possível carregar os erros do lote. Tente de novo.';
const nulo = (n: number | null | undefined) => (n == null ? '—' : n);
/** Coluna "Com erro" dos dois logs: o número em destaque quando há erro. */
const celulaComErro = (n: number) => (n ? <strong className="erro-numero">{n}</strong> : n);

/** Só o lote com erro por linha e com o código do lote (o portal dá o `id`) tem o "Ver erros". */
export const temVerErros = (e: Envio): boolean => e.com_erro > 0 && e.id !== undefined;

/**
 * Corpo do Visualizar log (puro sobre a resposta): os lotes do cadastro (Quando, Situação, Registros, Aceitos, Com erro) com o
 * "Ver erros" na linha com erro, o motivo do cadastro e os erros abertos por código e campo, só com contagens.
 */
export function CorpoLog({ log, fuso, entidade, aoVerErros }: { log: LogCadastroFdvPlataforma; fuso: string; entidade: EntidadeEnvioFdv; aoVerErros?: (envio: Envio) => void }) {
  const naoListados = errosNaoListados(log);
  const colEnvios: ColunaTabela<Envio>[] = [
    // a origem só aparece quando não é o ciclo normal (Reprocessar, Zerar), sob a data
    { id: 'em', titulo: 'Quando', tipo: 'data', celula: (e) => (e.origem === 'ciclo' ? formatarDataHora(e.em, fuso) : <span>{formatarDataHora(e.em, fuso)}<span className="apoio bloco-proxima">{ROTULO_ORIGEM_ENVIO_FDV[e.origem]}</span></span>) },
    { id: 'situacao', titulo: 'Situação', tipo: 'status', celula: (e) => <SeloTom tom={ROTULO_SITUACAO_ENVIO_FDV[e.situacao].tom}>{ROTULO_SITUACAO_ENVIO_FDV[e.situacao].texto}</SeloTom> },
    { id: 'registros', titulo: 'Registros', tipo: 'numero', celula: (e) => e.registros },
    { id: 'aceitos', titulo: 'Aceitos', tipo: 'numero', celula: (e) => nulo(e.aceitos) },
    { id: 'com_erro', titulo: 'Com erro', tipo: 'numero', celula: (e) => celulaComErro(e.com_erro) },
    { id: 'acoes', titulo: 'Ações', celula: (e) => (temVerErros(e) && aoVerErros ? <MenuAcoes rotuloLinha={`lote de ${formatarDataHora(e.em, fuso)}`} acoes={[{ chave: 'ver-erros', rotulo: 'Ver erros', aoAcionar: () => aoVerErros(e) }]} /> : null) },
  ];
  const colErros: ColunaTabela<Erro>[] = [
    // Rótulos em português; os códigos (cnpj_invalido, razao_social) ficam só no CSV de "Baixar erros".
    { id: 'codigo', titulo: 'Erro', celula: (e) => rotuloDoCodigoErro(e.codigo) },
    { id: 'campo', titulo: 'Campo', celula: (e) => rotuloDoCampoErro(e.campo) },
    { id: 'quantidade', titulo: 'Registros', tipo: 'numero', celula: (e) => e.quantidade },
  ];
  return (
    <div className="corpo-log" data-entidade={entidade}>
      {log.motivo && log.motivo !== 'erros_por_linha' && (tomDoMotivoDoLog(log.motivo) === 'erro'
        ? <p className="faixa-erro" role="alert">{TEXTO_MOTIVO_FDV[log.motivo]}</p>
        : <p className="faixa-aviso" role="status">{TEXTO_MOTIVO_FDV[log.motivo]}</p>)}
      <h3>Envios recentes</h3>
      {log.envios.length === 0 ? <p className="apoio">Nenhum envio ainda.</p> : <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor tabela-lotes-log cabeca-acoes-so-leitor"><TabelaDensa colunas={colEnvios} linhas={log.envios} chaveLinha={(e) => e.id ?? `${e.em}|${e.origem}`} legenda="Envios recentes" /></div>}
      <h3>Erros abertos: {log.total_erros}</h3>
      {log.erros.length === 0 ? (log.total_erros === 0 ? <p className="apoio">Nenhum erro aberto.</p> : null) : <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor"><TabelaDensa colunas={colErros} linhas={log.erros} chaveLinha={(e) => `${e.codigo}|${e.campo ?? ''}`} legenda="Erros por código e campo" /></div>}
      {naoListados > 0 && <p className="apoio">Mais {naoListados} {naoListados === 1 ? 'erro não aparece' : 'erros não aparecem'} aqui.</p>}
    </div>
  );
}

/**
 * "Ver erros" (T-0145a): o lote e a tabela Registro, Campo, Erro, na MESMA janela do log. O registro já vem mascarado da API (nunca nome
 * nem valor de campo); o motivo em português sai do catálogo pelo código e pelo campo. `r` é o resultado da leitura (nulo = carregando).
 */
export function CorpoErrosLote({ r, fuso, entidade }: { r: Resultado<ErrosLoteFdvPlataforma | ErrosLoteEntradaPlataforma> | null; fuso: string; entidade: string }) {
  if (!r) return <div className="corpo-log" data-entidade={entidade}><p className="apoio" role="status">Carregando…</p></div>;
  if (!r.ok) return <div className="corpo-log" data-entidade={entidade}><p className="erro" role="alert">{r.erro || TEXTO_FALHA_ERROS_LOTE}</p></div>;
  const l = r.valor;
  const naoListados = Math.max(0, l.total_erros - l.erros.length);
  const colunas: ColunaTabela<ErroLoteFdv | ErroLoteEntrada>[] = [
    { id: 'registro', titulo: 'Registro', celula: (e) => e.registro ?? '—' },
    { id: 'campo', titulo: 'Campo', celula: (e) => rotuloDoCampoErro(e.campo) },
    { id: 'erro', titulo: 'Erro', celula: (e) => rotuloDoCodigoErro(e.codigo) },
  ];
  return (
    <div className="corpo-log" data-entidade={entidade}>
      <p className="resumo-log" data-testid="resumo-lote">
        <span>Lote de {formatarDataHora(l.em, fuso)}</span>
        <span>{plural(l.registros, 'registro', 'registros')} · {l.com_erro} com erro</span>
      </p>
      {l.erros.length === 0
        ? <p className="apoio">Nenhum erro neste lote.</p>
        : <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor"><TabelaDensa colunas={colunas} linhas={l.erros} chaveLinha={(e) => `${e.registro ?? ''}|${e.codigo}|${e.campo ?? ''}`} legenda="Erros do lote" /></div>}
      {naoListados > 0 && <p className="apoio">Mais {naoListados} {naoListados === 1 ? 'erro não aparece' : 'erros não aparecem'} aqui.</p>}
    </div>
  );
}

/** Rodapé do log: "Baixar erros (.csv)" (só com erros listados) e "Abrir no BKO da empresa" (só o caminho da tela); uma barra só (regra 12). */
export function RodapeLog({ log, entidade, aoFechar }: { log: LogCadastroFdvPlataforma | null; entidade: EntidadeEnvioFdv; aoFechar: () => void }) {
  return (
    <div className="rodape-log">
      <a className="mx-botao-secundario" href={CAMINHO_BKO_INTEGRACAO_FDV}>Abrir no BKO da empresa</a>
      {log && log.erros.length > 0 && <button type="button" className="mx-botao-secundario" onClick={() => salvarCsv(csvErrosLog(log), nomeCsvErrosFdv(entidade))}>Baixar erros (.csv)</button>}
      <button type="button" className="mx-botao botao-direita" onClick={aoFechar}>Fechar</button>
    </div>
  );
}

/** Rodapé do "Ver erros": volta ao log (à esquerda) e fecha (à direita). */
export function RodapeErrosLote({ aoVoltar, aoFechar }: { aoVoltar: () => void; aoFechar: () => void }) {
  return (
    <div className="rodape-log">
      <button type="button" className="mx-botao-secundario botao-esquerda" onClick={aoVoltar}>← Voltar ao log</button>
      <button type="button" className="mx-botao botao-direita" onClick={aoFechar}>Fechar</button>
    </div>
  );
}

/** Janela "Visualizar log" (T-0145a): lê `GET .../entidades/:entidade/log` ao abrir; o "Ver erros" troca o conteúdo pela leitura do lote, sem abrir outra janela. */
export function LogCadastro({ empresaId, entidade, rotulo, fuso, aoFechar }: { empresaId: string; entidade: EntidadeEnvioFdv; rotulo: string; fuso: string; aoFechar: () => void }) {
  const [r, setR] = useState<Resultado<LogCadastroFdvPlataforma> | null>(null);
  const [lote, setLote] = useState<Envio | null>(null);
  const [erros, setErros] = useState<Resultado<ErrosLoteFdvPlataforma> | null>(null);
  useEffect(() => {
    let vivo = true;
    void lerLogFdvAcao(empresaId, entidade).then((x) => vivo && setR(x));
    return () => { vivo = false; };
  }, [empresaId, entidade]);
  const loteId = lote?.id;
  useEffect(() => {
    if (!loteId) return;
    let vivo = true;
    setErros(null);
    void lerErrosLoteFdvAcao(empresaId, loteId).then((x) => vivo && setErros(x));
    return () => { vivo = false; };
  }, [empresaId, loteId]);
  const log = r?.ok ? r.valor : null;
  if (lote) {
    return (
      <Dialogo titulo={`Erros do lote: ${rotulo}`} aoFechar={aoFechar} rodape={<RodapeErrosLote aoVoltar={() => setLote(null)} aoFechar={aoFechar} />}>
        <CorpoErrosLote r={erros} fuso={fuso} entidade={entidade} />
      </Dialogo>
    );
  }
  return (
    <Dialogo titulo={`${ROTULO_VISUALIZAR_LOG}: ${rotulo}`} aoFechar={aoFechar} rodape={<RodapeLog log={log} entidade={entidade} aoFechar={aoFechar} />}>
      {!r && <p className="apoio" role="status">Carregando…</p>}
      {r && !r.ok && <p className="erro" role="alert">{r.erro || TEXTO_FALHA_LOG}</p>}
      {log && <CorpoLog log={log} fuso={fuso} entidade={entidade} aoVerErros={setLote} />}
    </Dialogo>
  );
}

/**
 * T-0161: "Visualizar log" de um cadastro recebido do sistema do cliente, na mesma janela da T-0145a (título, tabela e rodapé), com os
 * lotes que a leitura da entrada já traz (só contagens, nunca o dado): Quando, Registros e Com erro, do mais novo para o mais antigo.
 * O "Ver erros" (só no lote com erro) troca o conteúdo pelos erros do lote na mesma janela, como no log do FDV.
 */
export function LogEntrada({ empresaId, lotes, rotulo, fuso, aoFechar }: { empresaId: string; lotes: LoteEntradaResumo[]; rotulo: string; fuso: string; aoFechar: () => void }) {
  const [lote, setLote] = useState<LoteEntradaResumo | null>(null);
  const [erros, setErros] = useState<Resultado<ErrosLoteEntradaPlataforma> | null>(null);
  const loteId = lote?.lote_id;
  useEffect(() => {
    if (!loteId) return;
    let vivo = true;
    setErros(null);
    void lerErrosLoteEntradaAcao(empresaId, loteId).then((x) => vivo && setErros(x));
    return () => { vivo = false; };
  }, [empresaId, loteId]);
  if (lote) {
    return (
      <Dialogo titulo={`Erros do lote: ${rotulo}`} aoFechar={aoFechar} rodape={<RodapeErrosLote aoVoltar={() => setLote(null)} aoFechar={aoFechar} />}>
        <CorpoErrosLote r={erros} fuso={fuso} entidade={lote.entidade} />
      </Dialogo>
    );
  }
  return (
    <Dialogo titulo={`${ROTULO_VISUALIZAR_LOG}: ${rotulo}`} aoFechar={aoFechar} rodape={<div className="rodape-log"><button type="button" className="mx-botao botao-direita" onClick={aoFechar}>Fechar</button></div>}>
      <CorpoLogEntrada lotes={lotes} fuso={fuso} aoVerErros={setLote} />
    </Dialogo>
  );
}

/** Corpo do log da entrada (puro): a tabela vira um cartão por lote no celular, rotulado pelas colunas dela (`tabela-lotes-entrada`). */
export function CorpoLogEntrada({ lotes, fuso, aoVerErros }: { lotes: LoteEntradaResumo[]; fuso: string; aoVerErros?: (lote: LoteEntradaResumo) => void }) {
  const colunas: ColunaTabela<LoteEntradaResumo>[] = [
    { id: 'quando', titulo: 'Quando', tipo: 'data', celula: (l) => formatarDataHora(l.recebido_em, fuso) },
    { id: 'registros', titulo: 'Registros', tipo: 'numero', celula: (l) => l.recebidos },
    { id: 'com_erro', titulo: 'Com erro', tipo: 'numero', celula: (l) => celulaComErro(l.com_erro) },
    { id: 'acoes', titulo: 'Ações', celula: (l) => (l.com_erro > 0 && aoVerErros ? <MenuAcoes rotuloLinha={`lote de ${formatarDataHora(l.recebido_em, fuso)}`} acoes={[{ chave: 'ver-erros', rotulo: 'Ver erros', aoAcionar: () => aoVerErros(l) }]} /> : null) },
  ];
  return (
    <div className="corpo-log">
      <h3>Envios recentes</h3>
      {lotes.length === 0
        ? <p className="apoio">Nenhum envio ainda.</p>
        : <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor tabela-lotes-log tabela-lotes-entrada cabeca-acoes-so-leitor"><TabelaDensa colunas={colunas} linhas={lotes} chaveLinha={(l) => l.lote_id} legenda="Envios recentes" /></div>}
    </div>
  );
}
