'use client';
import type { PortalEntradaLeitura, SituacaoCargasPlataforma } from '@macuxierp/platform-sdk';
import { DialogoMotivo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useReducer, useState, useTransition } from 'react';
import { salvarJson } from '@/lib/baixar-csv';
import { linhasCargas } from '@/lib/config/cargas';
import { estadoDaChave, reduzirChave } from '@/lib/config/entrada';
import * as T from '@/lib/config/entrada-textos';
import { MOTIVO_CHAVE_SEM_USO, linhasEntidadesEntrada, modeloJson, nomeArquivoModelo, testeFalhou, testeFuncionou, ultimoUsoEmEntrada, type LinhaEntidade } from '@/lib/config/integracao-tela';
import { LIGACAO_ENTRADA, fichaEntrada, lotesDoCadastro } from '@/lib/config/ligacoes';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { gerarChaveEntradaAcao, lerEntradaAcao, revogarChaveEntradaAcao } from '@/lib/acoes-cliente';
import { CartaoLigacao, FichaDaLigacao } from '../empresas/[id]/ligacao';
import { DialogoChave } from '../empresas/[id]/ligacao-entrada';
import { LogEntrada } from '../empresas/[id]/log-cadastro';
import { EditarIntegracao } from './editar-integracao';
import { JanelaEntidades } from './janela-entidades';

const TITULO_JANELA = 'Entidades · Sistema do cliente → ERP';

/**
 * Bloco "Sistema do cliente → ERP" da tela única (T-0166, fase 1): só existe quando a empresa tem chave de entrada. Ficha (Código,
 * Último contato e a chave só mascarada: a chave inteira aparece uma vez, ao gerar ou trocar, IN1) e UMA barra no rodapé: Entidades
 * (principal), Testar conexão e Trocar chave à esquerda; Revogar à direita. O Testar conexão relê a entrada e mostra o último uso da
 * chave (IN2); Enviados, Aceitos e Nome só aparecem quando a API os manda.
 */
export function BlocoEntrada({ empresaId, entrada, cargas, fuso, operar, nome, editar }: { empresaId: string; entrada: PortalEntradaLeitura | null; cargas: SituacaoCargasPlataforma | null; fuso: string; operar: boolean; nome?: string; /** Salva o nome editável; sem ele (API ainda sem o campo) o botão Editar não aparece. */ editar?: (nome: string) => Promise<{ ok: boolean; erro?: string }> }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [chave, despachar] = useReducer(reduzirChave, undefined, estadoDaChave);
  const [rTeste, kTeste, mostrarTeste, limparTeste] = useResultado();
  const [rBloco, kBloco, mostrarBloco, limparBloco] = useResultado();
  const [lido, setLido] = useState<PortalEntradaLeitura | null>(null);
  const [testando, setTestando] = useState(false);
  const [janela, setJanela] = useState(false);
  const [editando, setEditando] = useState(false);
  const [log, setLog] = useState<LinhaEntidade | null>(null);
  const [pedirTroca, setPedirTroca] = useState(false);
  const [pedirRevogar, setPedirRevogar] = useState(false);
  const dados = lido ?? entrada;
  const ficha = fichaEntrada(dados, fuso);
  if (!ficha) return null;

  const linhas = linhasEntidadesEntrada(linhasCargas(cargas, fuso), dados, fuso);

  const testar = () => {
    limparTeste();
    setTestando(true);
    iniciar(async () => {
      try {
        const r = await lerEntradaAcao(empresaId);
        if (!r.ok) return mostrarTeste(resultadoErro(testeFalhou(r.erro || 'não foi possível ler a conexão agora').texto));
        setLido(r.valor);
        const uso = ultimoUsoEmEntrada(r.valor, ficha.codigo);
        mostrarTeste(uso ? resultadoSucesso(testeFuncionou(uso, fuso, 'uso').texto) : resultadoErro(testeFalhou(MOTIVO_CHAVE_SEM_USO).texto));
      } finally {
        setTestando(false);
      }
    });
  };
  const trocar = () => {
    setPedirTroca(false);
    limparBloco();
    iniciar(async () => {
      const r = await gerarChaveEntradaAcao(empresaId, ficha.codigo);
      if (r.ok) {
        despachar({ tipo: 'gerada', chave: r.valor.chave });
        router.refresh();
      } else mostrarBloco(resultadoErro(r.erro));
    });
  };
  const revogar = () => {
    setPedirRevogar(false);
    limparBloco();
    iniciar(async () => {
      const r = await revogarChaveEntradaAcao(empresaId, ficha.codigo);
      mostrarBloco(r.ok ? resultadoSucesso(T.RETORNO_REVOGADA) : resultadoErro(r.erro));
      if (r.ok) router.refresh();
    });
  };
  const acionar = (acao: string, l: LinhaEntidade) => {
    if (acao === 'log') return setLog(l);
    if (acao === 'documentacao') {
      const j = modeloJson(l.entidades);
      return j ? salvarJson(j, nomeArquivoModelo(l.rotulo)) : mostrarBloco(resultadoErro('Esta entidade ainda não tem modelo.'));
    }
  };

  return (
    <CartaoLigacao ligacao={LIGACAO_ENTRADA} ficha={ficha}>
      <FichaDaLigacao ficha={nome ? { ...ficha, nome } : ficha} rotulo={T.TITULO_CHAVE} />
      <div className="barra-acoes barra-bloco">
        <button type="button" className="mx-botao" onClick={() => setJanela(true)}>Entidades</button>
        {operar && editar && nome !== undefined && <button type="button" className="mx-botao-secundario" onClick={() => setEditando(true)}>Editar</button>}
        <button type="button" className="mx-botao-secundario" disabled={pendente || testando} onClick={testar}>{testando ? 'Testando…' : 'Testar conexão'}</button>
        {operar && <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => setPedirTroca(true)}>Trocar chave</button>}
        {operar && <button type="button" className="mx-botao-secundario botao-perigo-contorno botao-direita" disabled={pendente} onClick={() => setPedirRevogar(true)}>{T.ROTULOS_ENTRADA.revogar}</button>}
      </div>
      {editando && editar && nome !== undefined && <EditarIntegracao codigo={ficha.codigo} nome={nome} salvar={editar} aoFechar={() => setEditando(false)} />}
      <ResultadoAcao resultado={rTeste} chave={kTeste} />
      <ResultadoAcao resultado={rBloco} chave={kBloco} />
      {janela && !log && <JanelaEntidades titulo={TITULO_JANELA} linhas={linhas} fuso={fuso} operar={false} aoAcionar={acionar} aoFechar={() => setJanela(false)} />}
      {log && <LogEntrada empresaId={empresaId} lotes={lotesDoCadastro(dados?.lotes ?? [], log.id as Parameters<typeof lotesDoCadastro>[1])} rotulo={log.rotulo} fuso={fuso} aoFechar={() => setLog(null)} />}
      {chave.chave && <DialogoChave estado={chave} aoAcionar={despachar} />}
      {pedirTroca && <DialogoMotivo titulo={T.TITULO_TROCAR} aviso={T.AVISO_TROCAR} semTexto destrutivo rotuloConfirmar={T.ROTULOS_ENTRADA.trocar} aoConfirmar={trocar} aoCancelar={() => setPedirTroca(false)} />}
      {pedirRevogar && <DialogoMotivo titulo={T.TITULO_REVOGAR} aviso={T.AVISO_REVOGAR} semTexto destrutivo rotuloConfirmar={T.ROTULOS_ENTRADA.revogar} aoConfirmar={revogar} aoCancelar={() => setPedirRevogar(false)} />}
    </CartaoLigacao>
  );
}
