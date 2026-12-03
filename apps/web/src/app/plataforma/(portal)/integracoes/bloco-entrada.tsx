'use client';
import type { EntidadesEntradaPlataforma, PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { DialogoMotivo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useReducer, useState, useTransition } from 'react';
import { salvarJson } from '@/lib/baixar-csv';
import { estadoDaChave, reduzirChave } from '@/lib/config/entrada';
import * as T from '@/lib/config/entrada-textos';
import { MOTIVO_CHAVE_SEM_USO, linhasEntidadesEntrada, modeloJson, nomeArquivoModelo, testeFalhou, testeFuncionou, ultimoUsoEmEntrada, type LinhaEntidade } from '@/lib/config/integracao-tela';
import { LIGACAO_ENTRADA, NOME_PADRAO_ENTRADA, fichaEntrada, fichaEntradaPorConector } from '@/lib/config/ligacoes';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { gerarChaveEntradaAcao, lerEntradaAcao, renomearEntradaAcao, revogarChaveEntradaAcao } from '@/lib/acoes-cliente';
import { CartaoLigacao, FichaDaLigacao } from '../empresas/[id]/ligacao';
import { DialogoChave } from '../empresas/[id]/ligacao-entrada';
import { EditarIntegracao } from './editar-integracao';
import { JanelaEntidades } from './janela-entidades';
import { LogEntradaEntidade } from './log-entrada-entidade';
import { RevogarIntegracao } from './revogar-integracao';

const TITULO_JANELA = 'Entidades · Sistema do cliente → ERP';

/**
 * Bloco "Sistema do cliente → ERP" da tela única (T-0166, fase 1 / v0.3.46 I1): um bloco por credencial ativa de entrada.
 * Ficha (Nome, Código, Último contato e chave mascarada, IN1) e UMA barra no rodapé: Entidades (principal), Editar (nome),
 * Testar conexão e Trocar chave à esquerda; Revogar à direita.
 */
export function BlocoEntrada({
  empresaId,
  entrada,
  conectorId,
  entidades,
  fuso,
  operar,
  podeRevogar,
}: {
  empresaId: string;
  entrada: PortalEntradaLeitura | null;
  conectorId?: string;
  /** Leitura agregada da janela Entidades; nulo = indisponível (as linhas ficam sem carga). */
  entidades: EntidadesEntradaPlataforma | null;
  fuso: string;
  operar: boolean;
  podeRevogar: boolean;
}) {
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
  useEffect(() => { setLido(null); }, [entrada]);
  const dados = lido ?? entrada;
  const ficha = conectorId ? fichaEntradaPorConector(dados, conectorId, fuso) : fichaEntrada(dados, fuso);
  if (!ficha) return null;

  const linhas = linhasEntidadesEntrada(entidades, fuso);
  const nomeSalvo = dados?.credenciais.find((c) => c.conector_id === ficha.codigo && c.revogada_em === null)?.nome ?? '';
  const nomeExibido = nomeSalvo.trim() || ficha.nome || NOME_PADRAO_ENTRADA;
  const editar = async (novoNome: string) => {
    if (novoNome === '' || novoNome === nomeExibido) return { ok: true };
    const r = await renomearEntradaAcao(empresaId, ficha.codigo, novoNome);
    if (!r.ok) return { ok: false, erro: r.campos.nome || r.erro };
    setLido(null);
    router.refresh();
    return { ok: true };
  };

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
        setLido(null);
        despachar({ tipo: 'gerada', chave: r.valor.chave });
        router.refresh();
      } else mostrarBloco(resultadoErro(r.erro));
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
      <FichaDaLigacao ficha={{ ...ficha, nome: nomeExibido }} rotulo={T.TITULO_CHAVE} />
      <div className="barra-acoes barra-bloco">
        <button type="button" className="mx-botao" onClick={() => setJanela(true)}>Entidades</button>
        {operar && <button type="button" className="mx-botao-secundario" onClick={() => setEditando(true)}>Editar</button>}
        <button type="button" className="mx-botao-secundario" disabled={pendente || testando} onClick={testar}>{testando ? 'Testando…' : 'Testar conexão'}</button>
        {operar && <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => setPedirTroca(true)}>Trocar chave</button>}
        {podeRevogar && <button type="button" className="mx-botao-secundario botao-perigo-contorno botao-direita" disabled={pendente || testando} onClick={() => setPedirRevogar(true)}>{T.ROTULOS_ENTRADA.revogar}</button>}
      </div>
      {editando && <EditarIntegracao codigo={ficha.codigo} nome={nomeExibido} salvar={(n) => editar(n)} aoFechar={() => setEditando(false)} />}
      <ResultadoAcao resultado={rTeste} chave={kTeste} />
      <ResultadoAcao resultado={rBloco} chave={kBloco} />
      {janela && !log && <JanelaEntidades titulo={TITULO_JANELA} linhas={linhas} fuso={fuso} operar={false} podeZerar={false} aoAcionar={acionar} aoFechar={() => setJanela(false)} />}
      {log && <LogEntradaEntidade empresaId={empresaId} conectorId={ficha.codigo} entidade={log.id} rotulo={log.rotulo} fuso={fuso} aoFechar={() => setLog(null)} />}
      {chave.chave && <DialogoChave estado={chave} aoAcionar={despachar} />}
      {pedirTroca && <DialogoMotivo titulo={T.TITULO_TROCAR} aviso={T.AVISO_TROCAR} semTexto destrutivo rotuloConfirmar={T.ROTULOS_ENTRADA.trocar} aoConfirmar={trocar} aoCancelar={() => setPedirTroca(false)} />}
      {pedirRevogar && (
        <RevogarIntegracao
          titulo={T.TITULO_REVOGAR}
          texto={T.AVISO_REVOGAR}
          idEnvio={`revogar-entrada:${ficha.codigo}`}
          revogar={() => revogarChaveEntradaAcao(empresaId, ficha.codigo)}
          aoSucesso={() => { setPedirRevogar(false); setLido(null); mostrarBloco(resultadoSucesso(T.RETORNO_REVOGADA)); router.refresh(); }}
          aoFechar={() => setPedirRevogar(false)}
        />
      )}
    </CartaoLigacao>
  );
}
