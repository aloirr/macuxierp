'use client';
import type {
  BancoInspecionado,
  DiagnosticoTesteBanco,
  InspecionarBancoResposta,
  ItemConferenciaPosCopia,
  MaiorTabelaBanco,
  PapelBancoStatus,
  ProgressoOperacaoBanco,
  StatusBancoResposta,
} from '@macuxierp/platform-sdk';
import {
  Abas,
  CampoSenha,
  Chip,
  Dialogo,
  ResultadoAcao,
  TabelaDensa,
  useResultado,
  type ColunaTabela,
} from '@macuxierp/ui';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  ativarBancoAcao,
  atualizarStatusBancoAcao,
  consultarOperacaoBancoAcao,
  copiarBancoAcao,
  inspecionarBancoAcao,
  prepararBancoAcao,
  reverterBancoAcao,
  testarBancoAcao,
} from './acoes';
import {
  assinaturaDestino,
  bancoTemDadosInspecionado,
  calcularPercentualCopia,
  calcularSegundosDecorridos,
  erroExigeSobrescrita,
  formatarBackupCurto,
  formatarBytes,
  formatarCronometro,
  formatarDataManaus,
  formatarDuracao,
  formatarFalhaCopia,
  formatarInteiro,
  opcoesBancosUnicos,
  rotuloPrivilegioPapel,
  rotuloSituacaoBanco,
  tomSituacaoExcecaoBanco,
  type FormularioDestinoBanco,
} from './formatar';
import {
  executarSubmissaoVirada,
  iniciarPollingOperacaoVm,
  iniciarPollingVirada,
  mensagemViradaEmAndamento,
  type ViradaEmAndamento,
} from './virada';

export type AcaoModalBanco = 'preparar' | 'copiar' | 'ativar' | 'reverter' | null;

function novaChaveIdempotencia(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export interface PropsTelaBancoDados {
  statusInicial: StatusBancoResposta;
  /** Props opcionais de estado inicial para testes determinísticos SSR. */
  abaInicial?: 'monitoramento' | 'trocar';
  inspecaoInicial?: InspecionarBancoResposta | null;
  progressoInicial?: ProgressoOperacaoBanco | null;
  agoraInicialMs?: number;
  modalInicial?: AcaoModalBanco;
  destinoTemDadosInicial?: boolean;
  viradaInicial?: ViradaEmAndamento | null;
}

/**
 * Plataforma › Banco de Dados (Frente D, ADR 0028, paridade 1:1 com Macuxi FDV):
 * - Aba Monitoramento: 4 KPIs largura total (`MENOS É MAIS`), Tabelas Modelo 1 e rodapé único com `Atualizar`.
 * - Aba Configurar e trocar servidor: formulário enxuto em 12 colunas (2 linhas alinhadas em 34 px),
 *   Tabela 1 clicável `Bancos em <host>:<porta>`, Tabela 2 `Tabelas em <banco>`,
 *   progresso vivo da cópia em 4 etapas (spinner, barra 4 px, cronômetro), modais sem redundância e rodapé único com 6 botões curtos.
 * - ZERO badge verde (selo só na exceção), ZERO cor literal, ZERO texto repetido.
 */
export function TelaBancoDados({
  statusInicial,
  abaInicial = 'monitoramento',
  inspecaoInicial = null,
  progressoInicial = null,
  agoraInicialMs,
  modalInicial = null,
  destinoTemDadosInicial = false,
  viradaInicial = null,
}: PropsTelaBancoDados) {
  const [status, setStatus] = useState<StatusBancoResposta>(statusInicial);
  const [abaAtiva, setAbaAtiva] = useState<string>(abaInicial);
  const [pendente, iniciar] = useTransition();
  const [inspecionando, setInspecionando] = useState(false);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [viradaEmAndamento, setViradaEmAndamento] = useState<ViradaEmAndamento | null>(viradaInicial);
  const [viradaExpirou, setViradaExpirou] = useState(false);

  const [form, setForm] = useState<FormularioDestinoBanco>(() => ({
    host: inspecaoInicial?.host ?? '',
    porta: inspecaoInicial ? String(inspecaoInicial.porta) : '5432',
    banco: inspecaoInicial?.banco_selecionado || statusInicial.servidor.banco || 'macuxierp',
    volume_gib: String(statusInicial.uso.volume_gib || 40),
    admin_usuario: '',
    admin_senha: '',
    ca_pem: '',
  }));
  const [errosCampos, setErrosCampos] = useState<Record<string, string>>({});

  // Estado de validação/operação vinculado ao destino atual (RN-BD-08)
  const [operacaoValidada, setOperacaoValidada] = useState<{
    operacaoId: string;
    assinatura: string;
    diagnostico: DiagnosticoTesteBanco;
  } | null>(null);
  const [inspecao, setInspecao] = useState<InspecionarBancoResposta | null>(inspecaoInicial);
  const [progressoCopia, setProgressoCopia] = useState<ProgressoOperacaoBanco | null>(progressoInicial);
  const [agoraCopiaMs, setAgoraCopiaMs] = useState<number>(() => agoraInicialMs ?? Date.now());

  // Modais (Preparar, Copiar, Ativar, Reverter)
  const [modalAcao, setModalAcao] = useState<AcaoModalBanco>(modalInicial);
  const [senhaAdminVisivel, setSenhaAdminVisivel] = useState(false);
  const [senhaMaster, setSenhaMaster] = useState('');
  const [senhaMasterVisivel, setSenhaMasterVisivel] = useState(false);
  const [codigoTotp, setCodigoTotp] = useState('');
  const [confirmarSobrescrita, setConfirmarSobrescrita] = useState(false);
  const [forcarAvisoSobrescrita, setForcarAvisoSobrescrita] = useState(destinoTemDadosInicial);
  const [bancoPrepararModal, setBancoPrepararModal] = useState<string>(
    inspecaoInicial?.banco_selecionado || statusInicial.servidor.banco || 'macuxierp',
  );
  const [bancoOrigemModal, setBancoOrigemModal] = useState<string>(statusInicial.servidor.banco || 'macuxierp');
  const [bancoDestinoModal, setBancoDestinoModal] = useState<string>(
    inspecaoInicial?.banco_selecionado || statusInicial.servidor.banco || 'macuxierp',
  );
  const [erroModal, setErroModal] = useState<string | null>(null);
  const chaveIdemRef = useRef<string>(novaChaveIdempotencia());

  const assinaturaAtual = useMemo(() => assinaturaDestino(form), [form]);
  const testeValidoAtual = operacaoValidada !== null && operacaoValidada.assinatura === assinaturaAtual;
  const copiaConcluidaAtual =
    testeValidoAtual &&
    progressoCopia !== null &&
    progressoCopia.operacao_id === operacaoValidada.operacaoId &&
    progressoCopia.status === 'concluida' &&
    progressoCopia.pronto_para_ativar;
  const copiaEmAndamento = progressoCopia !== null && progressoCopia.status === 'em_andamento';
  const operacaoVmEmAndamento = Boolean(status.operacao_vm_em_andamento);
  const bloqueioVirada = viradaEmAndamento !== null || operacaoVmEmAndamento;
  const mensagemViradaAtiva = mensagemViradaEmAndamento(
    viradaEmAndamento,
    operacaoVmEmAndamento && !viradaExpirou,
  );
  // Trava: Ativar só habilita após Testar conexão ou Copiar bem-sucedido para os parâmetros atuais e sem virada ativa
  const podeAtivar =
    testeValidoAtual &&
    !copiaEmAndamento &&
    !bloqueioVirada &&
    (progressoCopia === null || copiaConcluidaAtual);

  const inicioCopiaUtc = progressoCopia?.iniciada_em_utc ?? progressoCopia?.etapas[0]?.iniciado_em_utc ?? undefined;
  const percentualCopia = progressoCopia ? calcularPercentualCopia(progressoCopia) : 0;
  const cronometroCopia = formatarCronometro(calcularSegundosDecorridos(inicioCopiaUtc, agoraCopiaMs));

  const opcoesDestino = useMemo(
    () =>
      opcoesBancosUnicos(
        form.banco.trim() || status.servidor.banco,
        inspecao?.bancos_destino.map((b) => b.nome) ?? [],
      ),
    [form.banco, status.servidor.banco, inspecao],
  );

  const opcoesOrigem = useMemo(
    () => opcoesBancosUnicos(status.servidor.banco, inspecao?.bancos_origem ?? []),
    [status.servidor.banco, inspecao],
  );

  const bancoDestinoInspecionado = useMemo(
    () => inspecao?.bancos_destino.find((b) => b.nome === bancoDestinoModal),
    [inspecao, bancoDestinoModal],
  );

  const destinoCopiaTemDados =
    forcarAvisoSobrescrita ||
    bancoTemDadosInspecionado(bancoDestinoInspecionado) ||
    Boolean(
      testeValidoAtual &&
        bancoDestinoModal === form.banco.trim() &&
        operacaoValidada.diagnostico.destino_tem_dados,
    );

  const bancoPrepararInspecionado = useMemo(
    () => inspecao?.bancos_destino.find((b) => b.nome === bancoPrepararModal),
    [inspecao, bancoPrepararModal],
  );

  const bancoPrepararTemDados =
    forcarAvisoSobrescrita ||
    bancoTemDadosInspecionado(bancoPrepararInspecionado) ||
    Boolean(
      testeValidoAtual &&
        bancoPrepararModal === form.banco.trim() &&
        operacaoValidada.diagnostico.destino_tem_dados,
    );

  const atualizarCampo = (campo: keyof FormularioDestinoBanco, valor: string) => {
    setForm((prev) => ({ ...prev, [campo]: valor }));
    if (campo === 'host' || campo === 'porta') {
      setInspecao(null);
      setForcarAvisoSobrescrita(false);
    }
    setErrosCampos((prev) => {
      if (!prev[campo] && !prev[`destino.${campo}`]) return prev;
      const prox = { ...prev };
      delete prox[campo];
      delete prox[`destino.${campo}`];
      return prox;
    });
  };

  const montarPayloadDestino = useCallback(
    (bancoSobrescrito?: string) => ({
      host: form.host.trim(),
      porta: Number(form.porta || 5432),
      banco: (bancoSobrescrito ?? form.banco).trim(),
      volume_gib: Number(form.volume_gib || 20),
      admin_usuario: form.admin_usuario.trim(),
      admin_senha: form.admin_senha,
      ...(form.ca_pem.trim() ? { ca_pem: form.ca_pem.trim() } : {}),
    }),
    [form],
  );

  const credenciaisDestinoPreenchidas = Boolean(
    form.host.trim() && form.admin_usuario.trim() && form.admin_senha,
  );

  const consultarBanco = useCallback(
    async (bancoAlvo: string) => {
      if (!credenciaisDestinoPreenchidas) return;
      setInspecionando(true);
      try {
        const r = await inspecionarBancoAcao({
          destino: montarPayloadDestino(),
          banco_alvo: bancoAlvo,
        });
        if (r.ok) {
          setInspecao(r.valor);
        } else {
          mostrar(resultadoErro(r.erro));
        }
      } finally {
        setInspecionando(false);
      }
    },
    [credenciaisDestinoPreenchidas, montarPayloadDestino, mostrar],
  );

  // Cronômetro ao vivo (1 s) contando a partir de iniciada_em_utc enquanto a cópia está em andamento
  useEffect(() => {
    if (!copiaEmAndamento) return;
    setAgoraCopiaMs(Date.now());
    const timer = setInterval(() => {
      setAgoraCopiaMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [copiaEmAndamento, inicioCopiaUtc]);

  // Polling assíncrono das 4 etapas da cópia
  useEffect(() => {
    if (!copiaEmAndamento || !progressoCopia) return;
    let ativo = true;
    const id = progressoCopia.operacao_id;
    const timer = setInterval(() => {
      void consultarOperacaoBancoAcao(id).then((r) => {
        if (!ativo) return;
        if (r.ok) {
          setProgressoCopia(r.valor);
          if (r.valor.status === 'concluida') {
            mostrar(resultadoSucesso('Cópia concluída e conferida. Pronto para ativar o banco.'));
            if (credenciaisDestinoPreenchidas) {
              void consultarBanco(bancoDestinoModal || form.banco.trim());
            }
          } else if (r.valor.status === 'falhou') {
            const etapa1 = r.valor.etapas.find((e) => e.numero === 1 && e.status === 'falhou');
            if (erroExigeSobrescrita(r.valor.erro_mensagem) || erroExigeSobrescrita(etapa1?.detalhe)) {
              setForcarAvisoSobrescrita(true);
            }
            mostrar(resultadoErro(formatarFalhaCopia(r.valor).mensagemToast));
          }
        }
      });
    }, 2000);
    return () => {
      ativo = false;
      clearInterval(timer);
    };
  }, [copiaEmAndamento, progressoCopia, mostrar, credenciaisDestinoPreenchidas, consultarBanco, bancoDestinoModal, form.banco]);

  // Polling resiliente após queda/reinício esperado da API durante Ativar ou Reverter
  useEffect(() => {
    if (!viradaEmAndamento) return;
    return iniciarPollingVirada({
      virada: viradaEmAndamento,
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: (st) => setStatus(st),
      aoConcluir: (desfecho) => {
        setViradaEmAndamento(null);
        if (desfecho.tipo === 'sucesso') {
          setViradaExpirou(false);
          setOperacaoValidada(null);
          setInspecao(null);
          setAbaAtiva('monitoramento');
          mostrar(resultadoSucesso(desfecho.mensagem));
          return;
        }
        if (desfecho.tipo === 'timeout') {
          setViradaExpirou(true);
          mostrar({ tom: 'aviso', texto: desfecho.mensagem });
          return;
        }
        setViradaExpirou(false);
        mostrar(resultadoErro(desfecho.mensagem));
      },
    });
  }, [viradaEmAndamento, mostrar]);

  // Polling quando a página já carrega com operação de banco em andamento na VM (ex.: F5 no meio da virada)
  useEffect(() => {
    if (viradaEmAndamento || !operacaoVmEmAndamento || viradaExpirou) return;
    return iniciarPollingOperacaoVm({
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: (st) => setStatus(st),
    });
  }, [viradaEmAndamento, operacaoVmEmAndamento, viradaExpirou]);

  const atualizarLeitura = useCallback(async () => {
    limpar();
    const r = await atualizarStatusBancoAcao();
    if (r.ok) {
      setViradaExpirou(false);
      setStatus(r.valor);
      if (abaAtiva === 'trocar' && inspecao && credenciaisDestinoPreenchidas) {
        await consultarBanco(inspecao.banco_selecionado);
      }
      mostrar(resultadoSucesso('Leitura atualizada.'));
    } else {
      mostrar(resultadoErro(r.erro));
    }
  }, [limpar, mostrar, abaAtiva, inspecao, credenciaisDestinoPreenchidas, consultarBanco]);

  const executarTestar = () => {
    limpar();
    setErrosCampos({});
    setForcarAvisoSobrescrita(false);
    iniciar(async () => {
      const destino = montarPayloadDestino();
      const r = await testarBancoAcao({ destino, modo_preparo: 'completo' });
      if (!r.ok) {
        setErrosCampos(r.campos);
        mostrar(resultadoErro(r.erro));
        return;
      }
      setOperacaoValidada({
        operacaoId: r.valor.operacao_id,
        assinatura: assinaturaAtual,
        diagnostico: r.valor.diagnostico,
      });
      setProgressoCopia(null);

      if (r.valor.bancos_destino) {
        setInspecao({
          ok: true,
          host: destino.host,
          porta: destino.porta,
          banco_selecionado: destino.banco,
          versao_pg: r.valor.diagnostico.versao_pg,
          tls: r.valor.diagnostico.tls,
          tls_verificado: r.valor.diagnostico.tls_verificado,
          latencia_ms: r.valor.diagnostico.latencia_ms,
          bancos_destino: r.valor.bancos_destino,
          bancos_origem: r.valor.bancos_origem ?? [status.servidor.banco],
          maiores_tabelas: r.valor.maiores_tabelas ?? [],
          atualizado_em_utc: new Date().toISOString(),
        });
      } else {
        const insp = await inspecionarBancoAcao({ destino, banco_alvo: destino.banco });
        if (insp.ok) setInspecao(insp.valor);
      }

      const avisoDados = r.valor.diagnostico.destino_tem_dados
        ? ` Destino contém ${r.valor.diagnostico.tabelas_existentes} tabela(s).`
        : '';
      mostrar(
        resultadoSucesso(
          `Conexão validada (PG ${r.valor.diagnostico.versao_pg} · TLS · ${r.valor.diagnostico.latencia_ms} ms).${avisoDados}`,
        ),
      );
    });
  };

  const abrirModal = (acao: Exclude<AcaoModalBanco, null>) => {
    const bancoPadrao = inspecao?.banco_selecionado || form.banco.trim() || status.servidor.banco;
    setModalAcao(acao);
    setSenhaMaster('');
    setSenhaMasterVisivel(false);
    setCodigoTotp('');
    setConfirmarSobrescrita(false);
    setBancoPrepararModal(bancoPadrao);
    setBancoOrigemModal(status.servidor.banco);
    setBancoDestinoModal(bancoPadrao);
    setErroModal(null);
    chaveIdemRef.current = novaChaveIdempotencia();
  };

  const fecharModal = () => {
    if (pendente) return;
    setModalAcao(null);
    setSenhaMaster('');
    setSenhaMasterVisivel(false);
    setCodigoTotp('');
    setConfirmarSobrescrita(false);
    setErroModal(null);
  };

  /** Garante `operacao_id` alinhado ao banco escolhido no modal (dbctl exige hash do destino igual ao testado). */
  const resolverOperacaoParaBanco = async (bancoAlvo: string) => {
    const destinoAlvo = montarPayloadDestino(bancoAlvo);
    const formAlvo: FormularioDestinoBanco = { ...form, banco: bancoAlvo };
    const assinaturaAlvo = assinaturaDestino(formAlvo);

    if (operacaoValidada && operacaoValidada.assinatura === assinaturaAlvo) {
      return { ok: true as const, operacaoId: operacaoValidada.operacaoId, destino: destinoAlvo, assinatura: assinaturaAlvo, diagnostico: operacaoValidada.diagnostico };
    }

    const rTeste = await testarBancoAcao({ destino: destinoAlvo, modo_preparo: 'completo' });
    if (!rTeste.ok) {
      return { ok: false as const, erro: rTeste.erro };
    }
    setForm(formAlvo);
    setOperacaoValidada({
      operacaoId: rTeste.valor.operacao_id,
      assinatura: assinaturaAlvo,
      diagnostico: rTeste.valor.diagnostico,
    });
    return { ok: true as const, operacaoId: rTeste.valor.operacao_id, destino: destinoAlvo, assinatura: assinaturaAlvo, diagnostico: rTeste.valor.diagnostico };
  };

  const confirmarModal = () => {
    if (!modalAcao) return;
    setErroModal(null);

    if (modalAcao === 'preparar') {
      const bancoAlvo = bancoPrepararModal.trim();
      if (!bancoAlvo) {
        setErroModal('Selecione o banco a preparar.');
        return;
      }
      if (bancoPrepararTemDados && !confirmarSobrescrita) {
        setErroModal('Marque a confirmação de sobrescrita para continuar.');
        return;
      }
      iniciar(async () => {
        const op = await resolverOperacaoParaBanco(bancoAlvo);
        if (!op.ok) {
          setErroModal(op.erro);
          return;
        }
        const r = await prepararBancoAcao(
          {
            operacao_id: op.operacaoId,
            destino: op.destino,
            modo_preparo: 'superadmin',
            ...(bancoPrepararTemDados ? { confirmar_sobrescrita: confirmarSobrescrita } : {}),
          },
          chaveIdemRef.current,
        );
        if (!r.ok) {
          if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          setErroModal(r.erro);
          return;
        }
        // Bug fix sobrescrita: após Preparar, o banco destino passa a conter tabelas/migrações
        setOperacaoValidada({
          operacaoId: op.operacaoId,
          assinatura: op.assinatura,
          diagnostico: {
            ...op.diagnostico,
            banco_existe: true,
            destino_tem_dados: true,
          },
        });
        setModalAcao(null);
        const insp = await inspecionarBancoAcao({ destino: op.destino, banco_alvo: bancoAlvo });
        if (insp.ok) setInspecao(insp.valor);
        mostrar(resultadoSucesso(`Banco ${bancoAlvo} preparado com migrações, papéis e Superadmin.`));
      });
      return;
    }

    const totpLimpo = codigoTotp.replace(/\s+/g, '');
    if (!senhaMaster || !/^\d{6}$/.test(totpLimpo)) {
      setErroModal('Informe a senha de login do Master e o código 2FA (6 dígitos).');
      return;
    }
    if (modalAcao === 'copiar' && destinoCopiaTemDados && !confirmarSobrescrita) {
      setErroModal('Marque a confirmação de sobrescrita para continuar.');
      return;
    }

    iniciar(async () => {
      if (modalAcao === 'copiar') {
        const bancoAlvo = bancoDestinoModal.trim();
        if (!bancoAlvo) {
          setErroModal('Selecione o banco de destino.');
          return;
        }
        const op = await resolverOperacaoParaBanco(bancoAlvo);
        if (!op.ok) {
          setErroModal(op.erro);
          return;
        }
        const r = await copiarBancoAcao(
          {
            operacao_id: op.operacaoId,
            destino: op.destino,
            ...(bancoOrigemModal.trim() ? { banco_origem: bancoOrigemModal.trim() } : {}),
            confirmar_sobrescrita: confirmarSobrescrita,
            senha_master: senhaMaster,
            codigo_totp: totpLimpo,
          },
          chaveIdemRef.current,
        );
        if (!r.ok) {
          if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          if (('exigeSobrescrita' in r && r.exigeSobrescrita) || erroExigeSobrescrita(r.erro)) {
            setForcarAvisoSobrescrita(true);
          }
          setErroModal(r.erro);
          return;
        }
        setProgressoCopia(r.valor);
        setModalAcao(null);
        setSenhaMaster('');
        setCodigoTotp('');
        mostrar(resultadoSucesso('Cópia iniciada. Acompanhe o progresso das 4 etapas abaixo.'));
        return;
      }

      if (modalAcao === 'ativar' && testeValidoAtual) {
        const destino = montarPayloadDestino();
        const sub = await executarSubmissaoVirada({
          tipo: 'ativar',
          alvo: { host: destino.host, porta: destino.porta, banco: destino.banco },
          executar: () =>
            ativarBancoAcao(
              {
                operacao_id: operacaoValidada.operacaoId,
                destino,
                senha_master: senhaMaster,
                codigo_totp: totpLimpo,
              },
              chaveIdemRef.current,
            ),
        });
        if (sub.modo === 'reconectar') {
          limpar();
          setModalAcao(null);
          setSenhaMaster('');
          setSenhaMasterVisivel(false);
          setCodigoTotp('');
          setErroModal(null);
          // Nunca manter senha admin em memória após iniciar ativação
          setForm((prev) => ({ ...prev, admin_senha: '' }));
          setViradaExpirou(false);
          setViradaEmAndamento(sub.virada);
          return;
        }
        if (sub.modo === 'erro') {
          if (sub.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          setErroModal(sub.erro);
          return;
        }
        setModalAcao(null);
        setSenhaMaster('');
        setSenhaMasterVisivel(false);
        setCodigoTotp('');
        // Nunca manter senha admin em memória após ativação
        setForm((prev) => ({ ...prev, admin_senha: '' }));
        setOperacaoValidada(null);
        setInspecao(null);
        const st = await atualizarStatusBancoAcao();
        if (st.ok) setStatus(st.valor);
        setAbaAtiva('monitoramento');
        mostrar(resultadoSucesso(`Banco ativado (${sub.valor.host}:${sub.valor.porta} · ${sub.valor.banco}).`));
        return;
      }

      if (modalAcao === 'reverter') {
        const alvoAnterior = status.banco_anterior
          ? {
              host: status.banco_anterior.host,
              porta: status.banco_anterior.porta,
              banco: status.banco_anterior.banco,
            }
          : null;
        const sub = await executarSubmissaoVirada({
          tipo: 'reverter',
          alvo: alvoAnterior,
          executar: () =>
            reverterBancoAcao(
              { senha_master: senhaMaster, codigo_totp: totpLimpo },
              chaveIdemRef.current,
            ),
        });
        if (sub.modo === 'reconectar') {
          limpar();
          setModalAcao(null);
          setSenhaMaster('');
          setSenhaMasterVisivel(false);
          setCodigoTotp('');
          setErroModal(null);
          setViradaExpirou(false);
          setViradaEmAndamento(sub.virada);
          return;
        }
        if (sub.modo === 'erro') {
          if (sub.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          setErroModal(sub.erro);
          return;
        }
        setModalAcao(null);
        setSenhaMaster('');
        setSenhaMasterVisivel(false);
        setCodigoTotp('');
        const st = await atualizarStatusBancoAcao();
        if (st.ok) setStatus(st.valor);
        setAbaAtiva('monitoramento');
        mostrar(resultadoSucesso(`Banco anterior restaurado (${sub.valor.host}:${sub.valor.porta} · ${sub.valor.banco}).`));
      }
    });
  };

  // Colunas da Tabela Modelo 1: Maiores tabelas / schemas (Monitoramento)
  const colunasTabelas = useMemo<ColunaTabela<MaiorTabelaBanco>[]>(
    () => [
      { id: 'schema', titulo: 'Schema', celula: (l) => <span className="bd-codigo">{l.schema}</span> },
      { id: 'tabela', titulo: 'Tabela', celula: (l) => <span className="bd-codigo">{l.tabela}</span> },
      { id: 'tamanho', titulo: 'Tamanho', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarBytes(l.tamanho_bytes)}</span> },
      { id: 'linhas', titulo: 'Linhas estimadas', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarInteiro(l.linhas_estimadas)}</span> },
    ],
    [],
  );

  // Colunas da Tabela 2 (Inspeção multibanco): Tabelas em <banco>
  const colunasTabelasInspecao = useMemo<ColunaTabela<MaiorTabelaBanco>[]>(
    () => [
      { id: 'schema', titulo: 'Schema', celula: (l) => <span className="bd-codigo">{l.schema}</span> },
      { id: 'tabela', titulo: 'Tabela', celula: (l) => <span className="bd-codigo">{l.tabela}</span> },
      { id: 'tamanho', titulo: 'Tamanho', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarBytes(l.tamanho_bytes)}</span> },
      { id: 'linhas', titulo: 'Linhas', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarInteiro(l.linhas_estimadas)}</span> },
    ],
    [],
  );

  // Colunas da Tabela 1 clicável (Inspeção multibanco): Bancos em <host>:<porta>
  const bancoSelecionadoNome = inspecao?.banco_selecionado ?? '';
  const colunasBancosDestino = useMemo<ColunaTabela<BancoInspecionado>[]>(
    () => [
      {
        id: 'banco',
        titulo: 'Banco',
        celula: (b) => (
          <span className="bd-banco-celula">
            <input
              type="radio"
              name="bd-banco-selecionado"
              className="mx-radio"
              checked={b.nome === bancoSelecionadoNome}
              onChange={() => void consultarBanco(b.nome)}
              aria-label={`Consultar banco ${b.nome}`}
            />
            <span className="bd-codigo">{b.nome}</span>
          </span>
        ),
      },
      { id: 'tamanho', titulo: 'Tamanho', tipo: 'numero', celula: (b) => <span className="bd-num">{formatarBytes(b.tamanho_bytes)}</span> },
      { id: 'tabelas', titulo: 'Tabelas', tipo: 'numero', celula: (b) => <span className="bd-num">{formatarInteiro(b.tabelas_qtd)}</span> },
      { id: 'migracao', titulo: 'Última migração', celula: (b) => <span className="bd-codigo">{b.ultima_migracao ?? '—'}</span> },
      {
        id: 'rls',
        titulo: 'RLS',
        celula: (b) =>
          b.rls_violacoes === 0 ? (
            <span>Ok</span>
          ) : (
            <Chip tom="erro">
              {b.rls_violacoes} {b.rls_violacoes === 1 ? 'violação' : 'violações'}
            </Chip>
          ),
      },
      {
        id: 'situacao',
        titulo: 'Situação',
        celula: (b) => {
          const tom = tomSituacaoExcecaoBanco(b.situacao);
          return tom ? (
            <Chip tom={tom}>{rotuloSituacaoBanco(b.situacao)}</Chip>
          ) : (
            <span>{rotuloSituacaoBanco(b.situacao)}</span>
          );
        },
      },
    ],
    [bancoSelecionadoNome, consultarBanco],
  );

  // Colunas da Tabela Modelo 1: Papéis do PostgreSQL (Selo só na exceção!)
  const colunasPapeis = useMemo<ColunaTabela<PapelBancoStatus>[]>(
    () => [
      { id: 'papel', titulo: 'Papel', celula: (l) => <span className="bd-codigo">{l.papel}</span> },
      { id: 'login', titulo: 'Login', celula: (l) => (l.login ? 'Sim' : <Chip tom="erro">Não</Chip>) },
      { id: 'privilegios', titulo: 'Privilégios', celula: (l) => rotuloPrivilegioPapel(l.papel) },
      {
        id: 'situacao',
        titulo: 'Situação',
        celula: (l) =>
          l.integro ? (
            <span>Ativo</span>
          ) : (
            <Chip tom="erro">{!l.existe ? 'Ausente' : l.membro_cruzado ? 'Filiação cruzada' : 'Desvio'}</Chip>
          ),
      },
    ],
    [],
  );

  // Colunas da mini-tabela Conferência pós-cópia (Origem × Destino)
  const colunasConferencia = useMemo<ColunaTabela<ItemConferenciaPosCopia>[]>(
    () => [
      { id: 'item', titulo: 'Item', celula: (l) => <span className="bd-codigo">{l.item}</span> },
      { id: 'origem', titulo: 'Origem', tipo: 'numero', celula: (l) => <span className="bd-num">{l.origem}</span> },
      { id: 'destino', titulo: 'Destino', tipo: 'numero', celula: (l) => <span className="bd-num">{l.destino}</span> },
      {
        id: 'situacao',
        titulo: 'Situação',
        celula: (l) => (l.conferido ? <span>Conferido</span> : <Chip tom="erro">Divergente</Chip>),
      },
    ],
    [],
  );

  const erroDe = (campo: string) => errosCampos[campo] ?? errosCampos[`destino.${campo}`];
  const pctUso = Math.min(100, Math.max(0, Math.round(status.uso.percentual_uso)));

  const abaMonitoramento = (
    <>
      <div className="bd-grade-kpi">
        <article className="bd-kpi">
          <span className="bd-kpi-rotulo">Conexão</span>
          <div className="bd-kpi-valor">
            {status.conexao.conectado ? (
              `Conectado · ${status.conexao.latencia_ms} ms`
            ) : (
              <Chip tom="erro">Sem conexão</Chip>
            )}
          </div>
          <span className="bd-kpi-sub">
            Pool app ({status.conexao.pool_app}) · worker ({status.conexao.pool_worker})
          </span>
        </article>

        <article className="bd-kpi">
          <span className="bd-kpi-rotulo">Servidor atual</span>
          <div className="bd-kpi-valor bd-num">
            {status.servidor.host}:{status.servidor.porta}
          </div>
          <span className="bd-kpi-sub">
            {status.servidor.banco} · PG {status.servidor.versao_pg} ·{' '}
            {status.servidor.tls_ativo ? 'TLS ativo' : <Chip tom="aviso">Sem TLS</Chip>}
          </span>
        </article>

        <article className="bd-kpi">
          <span className="bd-kpi-rotulo">Espaço e conexões</span>
          <div className="bd-kpi-valor bd-num">
            {formatarBytes(status.uso.tamanho_bytes, 1)} / {status.uso.volume_gib} GiB ({pctUso}%)
          </div>
          <div className="bd-barra" aria-hidden="true">
            <div className="bd-barra-fill" style={{ width: `${pctUso}%` }} />
          </div>
          <span className="bd-kpi-sub bd-num">
            {status.uso.conexoes_totais} / {status.uso.conexoes_maximas} conexões
          </span>
        </article>

        <article className="bd-kpi">
          <span className="bd-kpi-rotulo">Migrações e backup</span>
          <div className="bd-kpi-valor bd-codigo">{status.migracoes.ultima_migracao ?? '—'}</div>
          <span className="bd-kpi-sub">
            {status.backup.situacao === 'atrasado' ? (
              <Chip tom="aviso">{formatarBackupCurto(status.backup.ultimo_em_utc)}</Chip>
            ) : (
              formatarBackupCurto(status.backup.ultimo_em_utc)
            )}
          </span>
        </article>
      </div>

      <section className="bd-cartao">
        <div className="bd-cartao-topo">
          <h2>Maiores tabelas / schemas</h2>
        </div>
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
          <TabelaDensa
            colunas={colunasTabelas}
            linhas={status.maiores_tabelas}
            chaveLinha={(l) => `${l.schema}.${l.tabela}`}
            textoVazio="Nenhuma tabela encontrada."
            legenda="Maiores tabelas e schemas do banco atual"
          />
        </div>
      </section>

      <section className="bd-cartao">
        <div className="bd-cartao-topo">
          <h2>Papéis do PostgreSQL</h2>
          {status.pg_auth_members_ok ? (
            <span className="bd-cartao-meta">pg_auth_members sem filiação cruzada</span>
          ) : (
            <Chip tom="erro">Filiação cruzada detectada</Chip>
          )}
        </div>
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
          <TabelaDensa
            colunas={colunasPapeis}
            linhas={status.papeis}
            chaveLinha={(l) => l.papel}
            textoVazio="Nenhum papel encontrado."
            legenda="Integridade dos papéis PostgreSQL do ERP"
          />
        </div>
      </section>

      <div className="rodape-pagina bd-rodape">
        <BotaoAtualizar className="mx-botao-primario" desabilitado={pendente} aoAtualizar={atualizarLeitura} />
      </div>
    </>
  );

  const abaTrocar = (
    <>
      {!status.controlador_disponivel && (
        <div className="bd-aviso-prevalencia" role="alert">
          <Chip tom="aviso">Controlador indisponível</Chip>{' '}
          <span>O serviço macuxi-dbctl não respondeu nesta instalação.</span>
        </div>
      )}

      <section className="bd-cartao">
        <div className="bd-cartao-topo">
          <h2>Novo servidor PostgreSQL</h2>
        </div>

        <div className="bd-grade-12">
          <div className="campo bd-col-4">
            <label htmlFor="bd-host">Host / IP privado</label>
            <input
              id="bd-host"
              type="text"
              value={form.host}
              onChange={(e) => atualizarCampo('host', e.target.value)}
              placeholder="ex.: 10.42.0.45"
              autoComplete="off"
            />
            {erroDe('host') && <span className="erro-campo">{erroDe('host')}</span>}
          </div>

          <div className="campo bd-col-2">
            <label htmlFor="bd-porta">Porta</label>
            <input
              id="bd-porta"
              type="number"
              min={1024}
              max={65535}
              value={form.porta}
              onChange={(e) => atualizarCampo('porta', e.target.value)}
            />
            {erroDe('porta') && <span className="erro-campo">{erroDe('porta')}</span>}
          </div>

          <div className="campo bd-col-4">
            <label htmlFor="bd-banco">Banco</label>
            <input
              id="bd-banco"
              type="text"
              value={form.banco}
              onChange={(e) => atualizarCampo('banco', e.target.value)}
              autoComplete="off"
            />
            {erroDe('banco') && <span className="erro-campo">{erroDe('banco')}</span>}
          </div>

          <div className="campo bd-col-2">
            <label htmlFor="bd-volume">Volume (GiB)</label>
            <input
              id="bd-volume"
              type="number"
              min={5}
              max={65536}
              value={form.volume_gib}
              onChange={(e) => atualizarCampo('volume_gib', e.target.value)}
            />
            {erroDe('volume_gib') && <span className="erro-campo">{erroDe('volume_gib')}</span>}
          </div>

          <div className="campo bd-col-4">
            <label htmlFor="bd-usuario">Usuário admin do PostgreSQL</label>
            <input
              id="bd-usuario"
              type="text"
              value={form.admin_usuario}
              onChange={(e) => atualizarCampo('admin_usuario', e.target.value)}
              autoComplete="off"
            />
            {erroDe('admin_usuario') && <span className="erro-campo">{erroDe('admin_usuario')}</span>}
          </div>

          <div className="campo bd-col-4">
            <CampoSenha
              id="bd-senha"
              rotulo="Senha admin do PostgreSQL"
              valor={form.admin_senha}
              aoMudar={(v) => atualizarCampo('admin_senha', v)}
              visivel={senhaAdminVisivel}
              aoAlternar={() => setSenhaAdminVisivel((v) => !v)}
              finalidade="criacao"
              erro={erroDe('admin_senha')}
            />
          </div>

          <div className="campo bd-col-4">
            <label htmlFor="bd-ca">Certificado CA PEM (opcional)</label>
            <textarea
              id="bd-ca"
              rows={1}
              className="bd-textarea-ca"
              value={form.ca_pem}
              onChange={(e) => atualizarCampo('ca_pem', e.target.value)}
              placeholder="-----BEGIN CERTIFICATE-----"
              spellCheck={false}
            />
            {erroDe('ca_pem') && <span className="erro-campo">{erroDe('ca_pem')}</span>}
          </div>
        </div>
      </section>

      {inspecao && (
        <>
          <section className="bd-cartao">
            <div className="bd-cartao-topo">
              <h2>
                Bancos em {inspecao.host}:{inspecao.porta}
              </h2>
              <span className="bd-cartao-meta">Clique em um banco para consultar</span>
            </div>

            <div className="bd-faixa-diag">
              <span>
                <strong>PostgreSQL</strong> {inspecao.versao_pg}
              </span>
              <span>
                <strong>TLS</strong>{' '}
                {inspecao.tls ? (
                  inspecao.tls_verificado ? 'Verificado' : 'Ativo'
                ) : (
                  <Chip tom="aviso">Sem TLS</Chip>
                )}
              </span>
              <span className="bd-num">
                <strong>Latência</strong> {inspecao.latencia_ms} ms
              </span>
            </div>

            <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
              <TabelaDensa
                colunas={colunasBancosDestino}
                linhas={inspecao.bancos_destino}
                chaveLinha={(b) => b.nome}
                aoClicarLinha={(b) => void consultarBanco(b.nome)}
                rotuloLinha={(b) => `Consultar banco ${b.nome}`}
                textoVazio="Nenhum banco encontrado neste servidor."
                legenda={`Bancos em ${inspecao.host}:${inspecao.porta}`}
              />
            </div>
          </section>

          <section className="bd-cartao">
            <div className="bd-cartao-topo">
              <h2>Tabelas em {inspecao.banco_selecionado}</h2>
              {inspecionando && <span className="bd-cartao-meta">Consultando…</span>}
            </div>
            <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
              <TabelaDensa
                colunas={colunasTabelasInspecao}
                linhas={inspecao.maiores_tabelas}
                chaveLinha={(l) => `${l.schema}.${l.tabela}`}
                textoVazio="Nenhuma tabela de aplicação neste banco."
                legenda={`Tabelas em ${inspecao.banco_selecionado}`}
              />
            </div>
          </section>
        </>
      )}

      {progressoCopia && (
        <section className="bd-cartao" aria-live="polite">
          <div className="bd-cartao-topo">
            <h2>Copiar banco</h2>
            <span className="bd-cartao-meta">
              {progressoCopia.status === 'concluida' ? (
                `Concluída em ${formatarDuracao(progressoCopia.duracao_ms)} · pronto para ativar`
              ) : progressoCopia.status === 'em_andamento' ? (
                <span className="bd-status-vivo">
                  <span className="bd-spinner bd-spinner--sm" aria-hidden="true" />
                  <span>{`Em andamento · ${percentualCopia}% · ${cronometroCopia}`}</span>
                </span>
              ) : (
                <Chip tom="erro">Falhou</Chip>
              )}
            </span>
          </div>

          <div
            className="bd-barra-copia"
            role="progressbar"
            aria-label="Progresso da cópia do banco"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percentualCopia}
          >
            <div
              className={`bd-barra-copia-fill ${progressoCopia.status === 'falhou' ? 'bd-barra-copia-fill--erro' : ''}`}
              style={{ width: `${percentualCopia}%` }}
            />
          </div>

          <div className="bd-etapas">
            {progressoCopia.etapas.map((etapa) => (
              <div
                key={etapa.numero}
                className={`bd-etapa ${
                  etapa.status === 'falhou'
                    ? 'bd-etapa--erro'
                    : etapa.status === 'em_andamento'
                      ? 'bd-etapa--ativa'
                      : ''
                }`}
              >
                {etapa.status === 'em_andamento' ? (
                  <span className="bd-spinner bd-spinner--etapa" aria-hidden="true" />
                ) : (
                  <span className="bd-etapa-num" aria-hidden="true">
                    {etapa.numero}
                  </span>
                )}
                <div className="bd-etapa-texto">
                  <strong>{etapa.titulo}</strong>
                  <span>{etapa.detalhe ?? (etapa.status === 'pendente' ? 'Aguardando' : etapa.status)}</span>
                </div>
              </div>
            ))}
          </div>

          {progressoCopia.status === 'falhou' &&
            (() => {
              const falha = formatarFalhaCopia(progressoCopia);
              return (
                <div className="bd-falha-copia" role="alert">
                  <p>
                    <strong>Falha na cópia:</strong> {falha.erroPrincipal}
                  </p>
                  {falha.erroWorker && (
                    <p>
                      <Chip tom="erro">Worker não retomado</Chip>{' '}
                      <strong>Falha ao retomar worker:</strong> {falha.erroWorker}
                    </p>
                  )}
                </div>
              );
            })()}

          {progressoCopia.conferencia && progressoCopia.conferencia.length > 0 && (
            <div className="bd-conferencia">
              <h3>Conferência pós-cópia (Origem × Destino)</h3>
              <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
                <TabelaDensa
                  colunas={colunasConferencia}
                  linhas={progressoCopia.conferencia}
                  chaveLinha={(l) => l.item}
                  textoVazio="Sem itens conferidos."
                  legenda="Conferência pós-cópia entre origem e destino"
                />
              </div>
            </div>
          )}
        </section>
      )}

      <div className="rodape-pagina bd-rodape">
        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente || copiaEmAndamento || !credenciaisDestinoPreenchidas}
          onClick={executarTestar}
        >
          Testar conexão
        </button>

        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente || copiaEmAndamento || bloqueioVirada || !testeValidoAtual}
          onClick={() => abrirModal('preparar')}
        >
          Preparar banco
        </button>

        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente || copiaEmAndamento || bloqueioVirada || !testeValidoAtual}
          onClick={() => abrirModal('copiar')}
        >
          Copiar banco
        </button>

        <button
          type="button"
          className="mx-botao-primario"
          disabled={pendente || !podeAtivar}
          onClick={() => abrirModal('ativar')}
        >
          Ativar banco
        </button>

        <BotaoAtualizar
          className="mx-botao-secundario"
          desabilitado={pendente || copiaEmAndamento || inspecionando}
          aoAtualizar={atualizarLeitura}
        />

        {status.reversao_disponivel && (
          <button
            type="button"
            className="mx-botao-secundario botao-perigo-contorno rodape-destrutivo"
            disabled={pendente || copiaEmAndamento || bloqueioVirada}
            onClick={() => abrirModal('reverter')}
          >
            Reverter
          </button>
        )}
      </div>
    </>
  );

  const tituloModal =
    modalAcao === 'preparar'
      ? 'Confirmar preparo'
      : modalAcao === 'copiar'
        ? 'Confirmar cópia'
        : modalAcao === 'ativar'
          ? 'Ativar banco'
          : 'Reverter banco';

  const rotuloConfirmarModal =
    modalAcao === 'preparar'
      ? 'Confirmar preparo'
      : modalAcao === 'copiar'
        ? 'Confirmar cópia'
        : modalAcao === 'ativar'
          ? 'Confirmar ativação'
          : 'Confirmar reversão';

  const exigirConfirmacaoForte = modalAcao === 'copiar' || modalAcao === 'ativar' || modalAcao === 'reverter';
  const desabilitarConfirmar =
    pendente ||
    (modalAcao === 'preparar' && (!bancoPrepararModal.trim() || (bancoPrepararTemDados && !confirmarSobrescrita))) ||
    (exigirConfirmacaoForte && (!senhaMaster || !/^\d{6}$/.test(codigoTotp.replace(/\s+/g, '')))) ||
    (modalAcao === 'copiar' && (!bancoDestinoModal.trim() || (destinoCopiaTemDados && !confirmarSobrescrita)));

  return (
    <div className="bd-pagina">
      <div className="bd-topo">
        <h1>Banco de Dados</h1>
        <span className="bd-atualizado">Atualizado em {formatarDataManaus(status.atualizado_em_utc)}</span>
      </div>

      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

      {mensagemViradaAtiva && (
        <div className="bd-aviso-prevalencia" role="status" aria-live="polite">
          <span className="bd-status-vivo">
            <span className="bd-spinner bd-spinner--sm" aria-hidden="true" />
            <span>{mensagemViradaAtiva}</span>
          </span>
        </div>
      )}

      <Abas
        rotulo="Banco de Dados"
        ativa={abaAtiva}
        aoMudar={setAbaAtiva}
        abas={[
          { id: 'monitoramento', rotulo: 'Monitoramento', conteudo: abaMonitoramento },
          { id: 'trocar', rotulo: 'Configurar e trocar servidor', conteudo: abaTrocar },
        ]}
      />

      {modalAcao !== null && (
        <Dialogo
          titulo={tituloModal}
          tamanho="media"
          aoFechar={fecharModal}
          rodape={
            <div className="bd-modal-rodape">
              <button
                type="button"
                className="mx-botao-primario"
                disabled={desabilitarConfirmar}
                onClick={confirmarModal}
              >
                {pendente ? 'Confirmando…' : rotuloConfirmarModal}
              </button>
              <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={fecharModal}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            {modalAcao === 'preparar' && (
              <>
                <div className="campo">
                  <label htmlFor="bd-modal-banco-preparar">
                    {form.host.trim() ? `Banco a preparar · ${form.host.trim()}` : 'Banco a preparar'}
                  </label>
                  <select
                    id="bd-modal-banco-preparar"
                    value={bancoPrepararModal}
                    onChange={(e) => {
                      setBancoPrepararModal(e.target.value);
                      setConfirmarSobrescrita(false);
                      setForcarAvisoSobrescrita(false);
                    }}
                  >
                    {opcoesDestino.map((nome) => (
                      <option key={nome} value={nome}>
                        {nome}
                      </option>
                    ))}
                  </select>
                </div>

                {bancoPrepararTemDados && (
                  <>
                    <div className="bd-aviso-prevalencia" role="alert">
                      O banco selecionado já possui dados e será sobrescrito.
                    </div>
                    <label className="bd-checkbox-sobrescrita">
                      <input
                        type="checkbox"
                        checked={confirmarSobrescrita}
                        onChange={(e) => setConfirmarSobrescrita(e.target.checked)}
                      />
                      <span>Confirmo sobrescrever o banco.</span>
                    </label>
                  </>
                )}
              </>
            )}

            {modalAcao === 'copiar' && (
              <>
                <div className="bd-modal-seletores">
                  <div className="campo">
                    <label htmlFor="bd-modal-banco-origem">
                      {`Origem · ${status.servidor.host}`}
                    </label>
                    <select
                      id="bd-modal-banco-origem"
                      value={bancoOrigemModal}
                      onChange={(e) => setBancoOrigemModal(e.target.value)}
                    >
                      {opcoesOrigem.map((nome) => (
                        <option key={nome} value={nome}>
                          {nome === status.servidor.banco ? `${nome} (atual)` : nome}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="campo">
                    <label htmlFor="bd-modal-banco-destino">
                      {form.host.trim() ? `Destino · ${form.host.trim()}` : 'Destino'}
                    </label>
                    <select
                      id="bd-modal-banco-destino"
                      value={bancoDestinoModal}
                      onChange={(e) => {
                        setBancoDestinoModal(e.target.value);
                        setConfirmarSobrescrita(false);
                        setForcarAvisoSobrescrita(false);
                      }}
                    >
                      {opcoesDestino.map((nome) => (
                        <option key={nome} value={nome}>
                          {nome}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {destinoCopiaTemDados && (
                  <>
                    <div className="bd-aviso-prevalencia" role="alert">
                      O destino já possui dados e será sobrescrito.
                    </div>
                    <label className="bd-checkbox-sobrescrita">
                      <input
                        type="checkbox"
                        checked={confirmarSobrescrita}
                        onChange={(e) => setConfirmarSobrescrita(e.target.checked)}
                      />
                      <span>Confirmo sobrescrever o destino.</span>
                    </label>
                  </>
                )}
              </>
            )}

            {(modalAcao === 'ativar' || modalAcao === 'reverter') && (
              <div className="bd-modal-resumo">
                <div>
                  <strong>Origem:</strong>{' '}
                  <span className="bd-num">
                    {status.servidor.host}:{status.servidor.porta} · {status.servidor.banco}
                  </span>
                </div>
                <div>
                  <strong>Destino:</strong>{' '}
                  <span className="bd-num">
                    {modalAcao === 'reverter' && status.banco_anterior
                      ? `${status.banco_anterior.host}:${status.banco_anterior.porta} · ${status.banco_anterior.banco}`
                      : `${form.host.trim()}:${form.porta.trim() || '5432'} · ${form.banco.trim()}`}
                  </span>
                </div>
                {modalAcao === 'ativar' && (
                  <div>Rollback automático em até 30 s se a saúde da API falhar.</div>
                )}
              </div>
            )}

            {exigirConfirmacaoForte && (
              <div className="bd-modal-auth">
                <div className="campo">
                  <CampoSenha
                    id="bd-modal-senha"
                    rotulo="Senha de login do Master (Macuxi ERP)"
                    valor={senhaMaster}
                    aoMudar={setSenhaMaster}
                    visivel={senhaMasterVisivel}
                    aoAlternar={() => setSenhaMasterVisivel((v) => !v)}
                    finalidade="entrada"
                  />
                  <span className="bd-legenda-micro">Não é a senha do PostgreSQL.</span>
                </div>
                <div className="campo">
                  <label htmlFor="bd-modal-totp">Código 2FA (TOTP)</label>
                  <input
                    id="bd-modal-totp"
                    type="text"
                    inputMode="numeric"
                    maxLength={7}
                    value={codigoTotp}
                    onChange={(e) => setCodigoTotp(e.target.value)}
                    placeholder="000 000"
                    autoComplete="one-time-code"
                  />
                </div>
              </div>
            )}

            {erroModal && (
              <p className="erro" role="alert">
                {erroModal}
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </div>
  );
}
