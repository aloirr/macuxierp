'use client';
import { type EnvioLogEntrada, type LogEntradaPlataforma } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { Dialogo, MenuAcoes, TabelaDensa, type ColunaTabela } from '@macuxierp/ui';
import { useEffect, useState } from 'react';
import { SeloTom } from '@/components/selo-tom';
import type { Resultado } from '@/lib/config/executar';
import { ROTULO_VISUALIZAR_LOG } from '@/lib/config/integracao-fdv';
import { rotuloDoCodigoErro } from '@/lib/config/operacao-fdv';
import { lerErrosLoteEntradaAcao, lerLogEntradaAcao } from '@/lib/acoes-cliente';
import type { ErrosLoteEntradaPlataforma } from '@macuxierp/cadastros/contracts';
import { CorpoErrosLote, RodapeErrosLote, TEXTO_FALHA_LOG } from '../empresas/[id]/log-cadastro';

/** Situação do lote recebido, em palavras da tela (a cor nunca fala sozinha). */
export const SITUACAO_LOTE_ENTRADA: Readonly<Record<EnvioLogEntrada['estado'], { texto: string; tom: 'sucesso' | 'aviso' | 'erro' | 'neutro' }>> = {
  recebido: { texto: 'Recebido', tom: 'neutro' },
  processando: { texto: 'Processando', tom: 'neutro' },
  concluido: { texto: 'Concluído', tom: 'sucesso' },
  concluido_com_erros: { texto: 'Com erro', tom: 'erro' },
  falhou: { texto: 'Falhou', tom: 'erro' },
};

/** Corpo do log da entrada (puro): um lote por linha, só contagens e, se falhou, o código do erro do lote; "Ver erros" só no lote com erro por linha. */
export function CorpoLogEntradaEntidade({ envios, fuso, aoVerErros }: { envios: readonly EnvioLogEntrada[]; fuso: string; aoVerErros?: (e: EnvioLogEntrada) => void }) {
  const colunas: ColunaTabela<EnvioLogEntrada>[] = [
    {
      id: 'quando',
      titulo: 'Quando',
      tipo: 'data',
      celula: (e) => (e.erro_codigo ? <span>{formatarDataHora(e.em, fuso)}<span className="apoio bloco-proxima">{rotuloDoCodigoErro(e.erro_codigo)}</span></span> : formatarDataHora(e.em, fuso)),
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      tipo: 'status',
      celula: (e) => {
        const s = SITUACAO_LOTE_ENTRADA[e.estado];
        if (s.tom === 'sucesso') {
          return <span className="situacao-ativa-texto">{s.texto}</span>;
        }
        return <SeloTom tom={s.tom}>{s.texto}</SeloTom>;
      },
    },
    { id: 'registros', titulo: 'Registros', tipo: 'numero', celula: (e) => e.registros },
    { id: 'aceitos', titulo: 'Aceitos', tipo: 'numero', celula: (e) => (e.aceitos === null ? '—' : e.aceitos) },
    { id: 'com_erro', titulo: 'Com erro', tipo: 'numero', celula: (e) => (e.com_erro ? <strong className="erro-numero">{e.com_erro}</strong> : e.com_erro) },
    { id: 'acoes', titulo: 'Ações', celula: (e) => (e.com_erro > 0 && aoVerErros ? <MenuAcoes rotuloLinha={`lote de ${formatarDataHora(e.em, fuso)}`} acoes={[{ chave: 'ver-erros', rotulo: 'Ver erros', aoAcionar: () => aoVerErros(e) }]} /> : null) },
  ];
  return (
    <div className="corpo-log">
      <h3>Envios recentes</h3>
      {envios.length === 0
        ? <p className="apoio">Nenhum envio ainda.</p>
        : <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor tabela-lotes-log acoes-direita"><TabelaDensa colunas={colunas} linhas={[...envios]} chaveLinha={(e) => e.id} legenda="Envios recentes" /></div>}
    </div>
  );
}

/**
 * "Visualizar log" de uma entidade da entrada (T-0166): lê `GET .../entrada/entidades/:entidade/log` ao abrir (os 20 lotes mais novos) e o
 * "Ver erros" troca o conteúdo pelos erros do lote (`.../entrada/lotes/:lote/erros`), na mesma janela.
 */
export function LogEntradaEntidade({ empresaId, conectorId, entidade, rotulo, fuso, aoFechar }: { empresaId: string; conectorId: string; entidade: string; rotulo: string; fuso: string; aoFechar: () => void }) {
  const [r, setR] = useState<Resultado<LogEntradaPlataforma> | null>(null);
  const [lote, setLote] = useState<EnvioLogEntrada | null>(null);
  const [erros, setErros] = useState<Resultado<ErrosLoteEntradaPlataforma> | null>(null);
  useEffect(() => {
    let vivo = true;
    void lerLogEntradaAcao(empresaId, conectorId, entidade).then((x) => vivo && setR(x));
    return () => { vivo = false; };
  }, [empresaId, conectorId, entidade]);
  const loteId = lote?.id;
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
        <CorpoErrosLote r={erros} fuso={fuso} entidade={entidade} />
      </Dialogo>
    );
  }
  return (
    <Dialogo titulo={`${ROTULO_VISUALIZAR_LOG}: ${rotulo}`} aoFechar={aoFechar} rodape={<div className="rodape-log"><button type="button" className="mx-botao botao-direita" onClick={aoFechar}>Fechar</button></div>}>
      {!r && <p className="apoio" role="status">Carregando…</p>}
      {r && !r.ok && <p className="erro" role="alert">{r.erro || TEXTO_FALHA_LOG}</p>}
      {r?.ok && <CorpoLogEntradaEntidade envios={r.valor.envios} fuso={fuso} aoVerErros={setLote} />}
    </Dialogo>
  );
}
