'use client';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import type { CredencialSaidaFdv, EntidadeEnvioFdv, IntegracaoFdvPlataforma, MonitorConectorFdv, ResumoCadastrosFdv } from '@macuxierp/platform-sdk';
import { DialogoMotivo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { salvarJson } from '@/lib/baixar-csv';
import { textoZerado } from '@/lib/config/cargas';
import { textoPedidosZerados } from '@/lib/config/pedidos-zerar';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { LIMITE_INICIAL_FDV, avisoCarga, avisoLigar, cadastroDaEntidade, entidadesDaCarga, habilitadasApos, linhasCadastrosParaCredencial, nomeDoCadastroDaCarga, ROTULO_CONFIRMAR_REENVIO, tituloReenviarTudo } from '@/lib/config/integracao-fdv';
import {
  INTERVALO_TESTE_MS, MOTIVO_SEM_RESPOSTA, TENTATIVAS_TESTE, linhasEntidadesSaida, modeloJson, nomeArquivoModelo, sinalDepoisDoPedido, testeFalhou, testeFuncionou, type LinhaEntidade,
} from '@/lib/config/integracao-tela';
import { LIGACAO_SAIDA, NOME_PADRAO_SAIDA, contadoresDaSaida, fichaSaidaPorCredencial } from '@/lib/config/ligacoes';
import { RETORNOS_FDV, ROTULOS_FDV, maisRecente, textoDaFalha, textoReprocessarOk } from '@/lib/config/operacao-fdv';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { cargaCompletaFdvAcao, configurarFdvAcao, lerLigacoesFdvAcao, lerMonitorFdvAcao, renomearFdvAcao, reprocessarFdvAcao, retomarFdvAcao, revogarFdvAcao, salvarCredencialFdvAcao, testarConexaoFdvAcao } from '@/lib/acoes-cliente';
import { CartaoLigacao, FichaDaLigacao } from '../empresas/[id]/ligacao';
import { DialogoTrocarChaveFdv, LigacaoSaida } from '../empresas/[id]/ligacao-saida';
import { LogCadastro } from '../empresas/[id]/log-cadastro';
import { ZerarCadastro } from '../empresas/[id]/zerar-cadastro';
import { ZerarPedidos } from '../empresas/[id]/zerar-pedidos';
import { EditarIntegracao } from './editar-integracao';
import { JanelaEntidades } from './janela-entidades';
import { RevogarIntegracao } from './revogar-integracao';

type Pedido = { tipo: 'ligar' | 'desligar' | 'retomar' | 'reenviar'; linha: LinhaEntidade };
const TITULO_REVOGAR = 'Revogar a chave do Macuxi FDV';
const TEXTO_REVOGAR = 'A chave atual deixa de funcionar agora. Para voltar a enviar, salve uma chave nova.';
const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ROTULO_ENTIDADES = 'Entidades';
const TITULO_JANELA = 'Entidades · ERP → Macuxi FDV';

/**
 * Bloco "ERP → Macuxi FDV" da tela única (T-0166, fase 1): a ficha (Nome, Código, Ambiente, Ligado a, Último contato, Enviados, Aceitos e a
 * chave só mascarada, IN1) e UMA barra no rodapé do bloco: Entidades (principal), Editar (nome e Registros por lote), Testar conexão e
 * Trocar chave à esquerda; "Zerar pedidos…" e Revogar (vermelhos) à direita. O Zerar de cada cadastro e o Revogar abrem a janela limpa
 * de confirmação destrutiva. O Testar conexão é assíncrono (202): a tela reconsulta `ligacoes` até o sinal passar do `pedido_em` e mostra o resultado na
 * mensagem do bloco, atualizando Último contato e a Situação sem recarregar. Sem chave salva, o formulário de sempre (`LigacaoSaida`).
 */
export function BlocoSaida({
  empresaId,
  dados,
  credencial = null,
  fuso,
  monitor: monitorInicial = null,
  ligacoes: ligacoesInicial = null,
  cadastros = null,
  operar,
  podeZerar,
}: {
  empresaId: string;
  dados: IntegracaoFdvPlataforma;
  credencial?: CredencialSaidaFdv | null;
  fuso: string;
  monitor?: MonitorConectorFdv | null;
  ligacoes?: LigacoesResposta | null;
  cadastros?: ResumoCadastrosFdv | null;
  /** IN3: só o Administrador troca a chave e opera as entidades (a API revalida o perfil). */
  operar: boolean;
  podeZerar: boolean;
}) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [testando, setTestando] = useState(false);
  const [rTeste, kTeste, mostrarTeste, limparTeste] = useResultado();
  const [rBloco, kBloco, mostrarBloco, limparBloco] = useResultado();
  const [rLinha, kLinha, mostrarLinha] = useResultado();
  const [rZerarPedidos, kZerarPedidos, mostrarZerarPedidos] = useResultado();
  const [lidoLigacoes, setLidoLigacoes] = useState<LigacoesResposta | null>(null);
  const [lidoMonitor, setLidoMonitor] = useState<MonitorConectorFdv | null>(null);
  const [janela, setJanela] = useState(false);
  const [editando, setEditando] = useState(false);
  const [trocar, setTrocar] = useState(false);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [log, setLog] = useState<LinhaEntidade | null>(null);
  const [zerar, setZerar] = useState<LinhaEntidade | null>(null);
  const [zerarPedidos, setZerarPedidos] = useState(false);
  const [revogando, setRevogando] = useState(false);
  const chaves = useRef(new ChavesIdempotencia());
  useEffect(() => { setLidoLigacoes(null); setLidoMonitor(null); }, [dados, credencial, ligacoesInicial, monitorInicial]);
  const ligacoes = lidoLigacoes ?? ligacoesInicial;
  const monitor = maisRecente(monitorInicial, lidoMonitor);
  const ficha = fichaSaidaPorCredencial(dados, credencial, monitor, fuso, ligacoes?.saida ?? null);
  const bloqueado = pendente || testando || !dados.modulo_licenciado;

  if (!ficha && !operar) return <CartaoLigacao ligacao={LIGACAO_SAIDA} ficha={null}><p>Sem chave configurada.</p></CartaoLigacao>;
  if (!ficha) return <LigacaoSaida empresaId={empresaId} dados={dados} />;

  const idCred = credencial?.id ?? dados.credencial_id ?? '';
  const codigoCred = credencial?.conector_id ?? dados.conector_id ?? '';
  const ambienteCred = credencial?.ambiente ?? dados.ambiente ?? 'teste';
  const habilitadasCred = credencial?.entidades_habilitadas ?? dados.entidades_habilitadas;
  const limiteCred = credencial?.limite_registros_lote ?? dados.limite_registros_lote ?? LIMITE_INICIAL_FDV;
  const mesmoConector = !ligacoes?.saida?.contato.conector_id || ligacoes.saida.contato.conector_id === codigoCred;
  const linhas = linhasEntidadesSaida(linhasCadastrosParaCredencial(dados, credencial, fuso), cadastros, fuso);

  const testar = () => {
    limparTeste();
    setTestando(true);
    iniciar(async () => {
      try {
        const r = await testarConexaoFdvAcao(empresaId, chaves.current.de('testar'));
        chaves.current.aposResposta('testar', r);
        if (!r.ok) return mostrarTeste(resultadoErro(testeFalhou(textoDaFalha(r.erro, false)).texto));
        for (let i = 0; i < TENTATIVAS_TESTE; i += 1) {
          await esperar(INTERVALO_TESTE_MS);
          const l = await lerLigacoesFdvAcao(empresaId);
          const em = l.ok ? sinalDepoisDoPedido(l.valor, r.valor.pedido_em) : null;
          if (l.ok && em) {
            setLidoLigacoes(l.valor);
            const m = await lerMonitorFdvAcao(empresaId);
            if (m.ok) setLidoMonitor(m.valor);
            mostrarTeste(resultadoSucesso(testeFuncionou(em, fuso).texto));
            return router.refresh();
          }
        }
        mostrarTeste(resultadoErro(testeFalhou(MOTIVO_SEM_RESPOSTA).texto));
      } finally {
        setTestando(false);
      }
    });
  };

  const salvarChave = (f: HTMLFormElement) => {
    const d = new FormData(f);
    limparBloco();
    iniciar(async () => {
      const r = await salvarCredencialFdvAcao(empresaId, {
        conector_id: codigoCred,
        chave: String(d.get('chave') ?? ''),
        ambiente: String(d.get('ambiente') ?? ''),
        ...(idCred ? { anterior_id: idCred } : {}),
      });
      setCampos(r.ok ? {} : r.campos);
      if (r.ok) {
        f.reset();
        setTrocar(false);
        setLidoLigacoes(null);
        setLidoMonitor(null);
        mostrarBloco(resultadoSucesso(RETORNOS_FDV.chaveSalva));
        router.refresh();
      } else if (Object.keys(r.campos).length === 0) mostrarBloco(resultadoErro(textoDaFalha(r.erro, true)));
    });
  };

  const concluir = <T,>(id: string | null, r: { ok: boolean; chaveNova?: boolean; erro?: string }, textoOk: string, valor?: T) => {
    chaves.current.aposResposta(id, r);
    if (r.ok) {
      setLidoLigacoes(null);
      setLidoMonitor(null);
      mostrarLinha(resultadoSucesso(textoOk));
      router.refresh();
    } else mostrarLinha(resultadoErro(textoDaFalha(r.erro ?? '', false)));
    return valor;
  };
  const chaveDe = (id: string) => chaves.current.de(id);

  const reenviarTudo = async (l: LinhaEntidade) => {
    const cadastro = cadastroDaEntidade(l.id as EntidadeEnvioFdv);
    const entidades = entidadesDaCarga(cadastro);
    for (const e of entidades) {
      const id = `carga:${e}`;
      const r = await cargaCompletaFdvAcao(empresaId, e, chaveDe(id));
      chaves.current.aposResposta(id, r);
      if (!r.ok) return mostrarLinha(resultadoErro(r.erro || 'Não foi possível reenviar tudo ao FDV. Tente de novo.'));
    }
    mostrarLinha(resultadoSucesso(`Reenvio pedido: ${nomeDoCadastroDaCarga(cadastro)}.`));
    router.refresh();
  };

  const acionar = (chave: string, l: LinhaEntidade) => {
    if (chave === 'documentacao') {
      const j = modeloJson(l.entidades);
      return j ? salvarJson(j, nomeArquivoModelo(l.rotulo)) : mostrarLinha(resultadoErro('Esta entidade ainda não tem modelo.'));
    }
    if (chave === 'log') return setLog(l);
    if (chave === 'zerar') return setZerar(l);
    if (chave === 'reprocessar') {
      const id = `reproc:${l.id}`;
      return iniciar(async () => {
        const r = await reprocessarFdvAcao(empresaId, l.id, chaveDe(id));
        concluir(id, r, r.ok ? textoReprocessarOk(r.valor.falhas, r.valor.pendentes) : '');
      });
    }
    if (chave === 'ligar') return setPedido({ tipo: l.ligada ? 'desligar' : 'ligar', linha: l });
    if (chave === 'retomar') return setPedido({ tipo: 'retomar', linha: l });
    if (chave === 'reenviar-tudo') return setPedido({ tipo: 'reenviar', linha: l });
  };

  const confirmar = (p: Pedido) => {
    setPedido(null);
    const e = p.linha.id as EntidadeEnvioFdv;
    iniciar(async () => {
      if (p.tipo === 'reenviar') return reenviarTudo(p.linha);
      if (p.tipo === 'retomar') {
        const r = await retomarFdvAcao(empresaId, e, chaveDe(`retomar:${e}`));
        return concluir(`retomar:${e}`, r, r.ok && !r.valor.retomada ? RETORNOS_FDV.naoEstavaParado : RETORNOS_FDV.envioLiberado);
      }
      const ligar = p.tipo === 'ligar';
      const nova = habilitadasApos(habilitadasCred, e, ligar);
      const id = `cfg:${idCred}:${e}:${nova.join(',')}`;
      const r = await configurarFdvAcao(
        empresaId,
        { ...(idCred ? { credencial_id: idCred } : {}), entidades_habilitadas: nova, limite_registros_lote: limiteCred },
        chaveDe(id),
      );
      return concluir(id, r, ligar ? RETORNOS_FDV.ligado : RETORNOS_FDV.desligado);
    });
  };

  const nomeSalvo = (credencial ? credencial.nome : dados.nome) ?? '';
  const nomeExibido = nomeSalvo.trim() || ficha.nome || NOME_PADRAO_SAIDA;
  const fichaComNome = { ...ficha, nome: nomeExibido };
  /** Editar integração: renomeia pela rota do nome se alterado e, se mudou, salva "Registros por lote" (a `credencial_id` é a que a tela leu). */
  const editar = async (novoNome: string, limite?: number) => {
    let renomeou = false;
    if (novoNome !== '' && novoNome !== nomeExibido) {
      const r = await renomearFdvAcao(empresaId, idCred, novoNome);
      if (!r.ok) return { ok: false, erro: r.campos.nome || r.erro };
      renomeou = true;
    }
    if (limite !== undefined && limite !== limiteCred) {
      const id = `lim:${idCred}:${limite}`;
      const r = await configurarFdvAcao(
        empresaId,
        { ...(idCred ? { credencial_id: idCred } : {}), entidades_habilitadas: habilitadasCred, limite_registros_lote: limite },
        chaveDe(id),
      );
      chaves.current.aposResposta(id, r);
      if (!r.ok) {
        if (renomeou) {
          setLidoLigacoes(null);
          router.refresh();
        }
        return { ok: false, erro: r.campos.limite_registros_lote || r.erro };
      }
    }
    setLidoLigacoes(null);
    router.refresh();
    return { ok: true };
  };
  return (
    <CartaoLigacao ligacao={LIGACAO_SAIDA} ficha={ficha}>
      {!dados.modulo_licenciado && <p className="faixa-aviso" role="status">Módulo não licenciado.</p>}
      <FichaDaLigacao ficha={fichaComNome} rotulo="ERP → Macuxi FDV" extras={ligacoes && mesmoConector ? contadoresDaSaida(ligacoes.saida) : []} />
      <div className="barra-acoes barra-bloco">
        <button type="button" className="mx-botao" disabled={!dados.modulo_licenciado} onClick={() => setJanela(true)}>{ROTULO_ENTIDADES}</button>
        {operar && <button type="button" className="mx-botao-secundario" disabled={bloqueado} onClick={() => setEditando(true)}>Editar</button>}
        <button type="button" className="mx-botao-secundario" disabled={bloqueado} onClick={testar}>{testando ? 'Testando…' : 'Testar conexão'}</button>
        {operar && <button type="button" className="mx-botao-secundario" disabled={bloqueado} onClick={() => { setCampos({}); setTrocar(true); }}>{ROTULOS_FDV.trocarChave}</button>}
        {podeZerar && <button type="button" className="mx-botao-secundario botao-perigo-contorno botao-direita" disabled={bloqueado} onClick={() => setZerarPedidos(true)}>Zerar pedidos…</button>}
        {operar && <button type="button" className={`mx-botao-secundario botao-perigo-contorno${podeZerar ? '' : ' botao-direita'}`} disabled={pendente || testando} onClick={() => setRevogando(true)}>Revogar</button>}
      </div>
      {editando && <EditarIntegracao codigo={ficha.codigo} nome={nomeExibido} limite={limiteCred} salvar={editar} aoFechar={() => setEditando(false)} />}
      <ResultadoAcao resultado={rTeste} chave={kTeste} />
      <ResultadoAcao resultado={rBloco} chave={kBloco} />
      <ResultadoAcao resultado={rZerarPedidos} chave={kZerarPedidos} />
      {janela && !log && !pedido && !zerar && (
        <JanelaEntidades titulo={TITULO_JANELA} linhas={linhas} fuso={fuso} operar={operar} podeZerar={podeZerar} licenciado={dados.modulo_licenciado} bloqueado={pendente} aoAcionar={acionar} aoFechar={() => setJanela(false)} retorno={<ResultadoAcao resultado={rLinha} chave={kLinha} />} />
      )}
      {log && <LogCadastro empresaId={empresaId} entidade={log.id as EntidadeEnvioFdv} rotulo={log.rotulo} fuso={fuso} aoFechar={() => setLog(null)} />}
      {zerar && (
        <ZerarCadastro
          empresaId={empresaId}
          entidade={zerar.id as EntidadeEnvioFdv}
          rotulo={zerar.rotulo}
          aoFechar={() => setZerar(null)}
          aoZerar={(mantidos) => {
            setZerar(null);
            mostrarLinha(resultadoSucesso(textoZerado(zerar.rotulo, mantidos)));
            router.refresh();
          }}
        />
      )}
      {zerarPedidos && (
        <ZerarPedidos
          empresaId={empresaId}
          aoFechar={() => setZerarPedidos(false)}
          aoZerar={(r) => {
            setZerarPedidos(false);
            mostrarZerarPedidos(resultadoSucesso(textoPedidosZerados(r)));
            router.refresh();
          }}
        />
      )}
      {revogando && (
        <RevogarIntegracao
          titulo={TITULO_REVOGAR}
          texto={TEXTO_REVOGAR}
          idEnvio={`revogar-fdv:${idCred}`}
          revogar={() => revogarFdvAcao(empresaId, idCred)}
          aoSucesso={() => { setRevogando(false); setLidoLigacoes(null); setLidoMonitor(null); mostrarBloco(resultadoSucesso('Chave revogada.')); router.refresh(); }}
          aoFechar={() => setRevogando(false)}
        />
      )}
      {trocar && <DialogoTrocarChaveFdv campos={campos} ambiente={ambienteCred} pendente={pendente} aoConfirmar={salvarChave} aoCancelar={() => setTrocar(false)} />}
      {pedido && (
        <DialogoMotivo
          titulo={pedido.tipo === 'reenviar' ? tituloReenviarTudo(cadastroDaEntidade(pedido.linha.id as EntidadeEnvioFdv)) : pedido.tipo === 'ligar' ? `Ligar ${pedido.linha.rotulo}?` : pedido.tipo === 'desligar' ? `Desligar ${pedido.linha.rotulo}?` : `${ROTULOS_FDV.tentarDeNovo} o envio de ${pedido.linha.rotulo}?`}
          aviso={pedido.tipo === 'retomar' ? undefined : pedido.tipo === 'reenviar' ? avisoCarga : avisoLigar(pedido.tipo === 'ligar')}
          semTexto
          rotuloConfirmar={pedido.tipo === 'reenviar' ? ROTULO_CONFIRMAR_REENVIO : pedido.tipo === 'ligar' ? 'Ligar' : pedido.tipo === 'desligar' ? 'Desligar' : ROTULOS_FDV.tentarDeNovo}
          destrutivo={pedido.tipo === 'desligar'}
          aoConfirmar={() => confirmar(pedido)}
          aoCancelar={() => setPedido(null)}
        />
      )}
    </CartaoLigacao>
  );
}
