'use client';
import type {
  DiagnosticoTesteBanco,
  ItemConferenciaPosCopia,
  MaiorTabelaBanco,
  PapelBancoStatus,
  ProgressoOperacaoBanco,
  StatusBancoResposta,
} from '@macuxierp/platform-sdk';
import {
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
import { ROTA_AUTENTICADOR } from '@/lib/config/menu-config';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  ativarBancoAcao,
  atualizarStatusBancoAcao,
  consultarOperacaoBancoAcao,
  copiarBancoAcao,
  prepararBancoAcao,
  reverterBancoAcao,
  testarBancoAcao,
} from './acoes';
import {
  assinaturaDestino,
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
  formatarMigracaoCurta,
  ORIGEM_BANCO_LIMPO,
  resolverAdminUsuarioAtual,
  rotuloBotaoCopia,
  rotuloCertificadoAtual,
  rotuloPrivilegioPapel,
  versaoPgCurta,
  type FormularioDestinoBanco,
  type ModoCopiaServidor,
} from './formatar';
import {
  executarAcaoModalCopia,
  executarSubmissaoVirada,
  iniciarPollingOperacaoVm,
  iniciarPollingVirada,
  mensagemViradaEmAndamento,
  type ViradaEmAndamento,
} from './virada';

export type PopupBancoAberto = 'alterar' | 'reverter' | null;

function novaChaveIdempotencia(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export interface PropsTelaBancoDados {
  statusInicial: StatusBancoResposta;
  /** Indica se o Master já possui autenticador 2FA ativo (`eu.totp_ativo`), para destacar o atalho ERP-04 quando falso. */
  totpAtivo?: boolean;
  /** Props opcionais de estado inicial para testes determinísticos SSR. */
  popupInicial?: PopupBancoAberto;
  formInicial?: Partial<FormularioDestinoBanco>;
  modoCopiaInicial?: ModoCopiaServidor;
  diagnosticoInicial?: { operacaoId: string; diagnostico: DiagnosticoTesteBanco } | null;
  progressoInicial?: ProgressoOperacaoBanco | null;
  agoraInicialMs?: number;
  destinoTemDadosInicial?: boolean;
  viradaInicial?: ViradaEmAndamento | null;
}

/**
 * Plataforma › Banco de Dados (Frente D, ADR 0028, Tela Única aprovada 07/12/2026):
 * - Tela única de Monitoramento (sem abas): 4 KPIs largura total (`MENOS É MAIS`),
 *   tabelas `Maiores tabelas / schemas` e `Papéis do PostgreSQL`, e barra fixa única no rodapé (`Alterar servidor` · `Atualizar` | `Reverter`).
 * - Popup único `Alterar servidor PostgreSQL` (`780 px`, cabeçalho Azul Noite + `✕`, sem 2º popup e sem listagem de bancos/tabelas do destino):
 *   Bloco 1 `SERVIDOR ATUAL` (readonly espelho 1:1), Bloco 2 `NOVO SERVIDOR POSTGRESQL` (12 colunas com Modo da cópia + Senha Master + 2FA integrados + atalho ERP-04),
 *   Bloco 3 `ANDAMENTO DA CÓPIA` (spinner, barra animada e 4 etapas) e barra única no rodapé (`Testar conexão` · `Copiar banco`/`Criar banco limpo` · `Ativar banco` | `Cancelar`).
 */
export function TelaBancoDados({
  statusInicial,
  totpAtivo,
  popupInicial = null,
  formInicial,
  modoCopiaInicial = 'completo',
  diagnosticoInicial = null,
  progressoInicial = null,
  agoraInicialMs,
  destinoTemDadosInicial = false,
  viradaInicial = null,
}: PropsTelaBancoDados) {
  const [status, setStatus] = useState<StatusBancoResposta>(statusInicial);
  const [popupAberto, setPopupAberto] = useState<PopupBancoAberto>(popupInicial);
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [viradaEmAndamento, setViradaEmAndamento] = useState<ViradaEmAndamento | null>(viradaInicial);
  const [viradaExpirou, setViradaExpirou] = useState(false);

  const [form, setForm] = useState<FormularioDestinoBanco>(() => ({
    host: formInicial?.host ?? '',
    porta: formInicial?.porta ?? '5432',
    banco: formInicial?.banco ?? (statusInicial.servidor.banco || 'macuxierp'),
    volume_gib: formInicial?.volume_gib ?? '20',
    admin_usuario: formInicial?.admin_usuario ?? '',
    admin_senha: formInicial?.admin_senha ?? '',
    ca_pem: formInicial?.ca_pem ?? '',
  }));
  const [errosCampos, setErrosCampos] = useState<Record<string, string>>({});
  const [modoCopia, setModoCopia] = useState<ModoCopiaServidor>(modoCopiaInicial);

  const [operacaoValidada, setOperacaoValidada] = useState<{
    operacaoId: string;
    assinatura: string;
    diagnostico: DiagnosticoTesteBanco;
  } | null>(() =>
    diagnosticoInicial
      ? {
          operacaoId: diagnosticoInicial.operacaoId,
          assinatura: assinaturaDestino({
            host: formInicial?.host ?? '',
            porta: formInicial?.porta ?? '5432',
            banco: formInicial?.banco ?? (statusInicial.servidor.banco || 'macuxierp'),
            volume_gib: formInicial?.volume_gib ?? '20',
            admin_usuario: formInicial?.admin_usuario ?? '',
            admin_senha: formInicial?.admin_senha ?? '',
            ca_pem: formInicial?.ca_pem ?? '',
          }),
          diagnostico: diagnosticoInicial.diagnostico,
        }
      : null,
  );
  const [progressoCopia, setProgressoCopia] = useState<ProgressoOperacaoBanco | null>(progressoInicial);
  const [agoraCopiaMs, setAgoraCopiaMs] = useState<number>(() => agoraInicialMs ?? Date.now());

  const [senhaAdminVisivel, setSenhaAdminVisivel] = useState(false);
  const [senhaMaster, setSenhaMaster] = useState('');
  const [senhaMasterVisivel, setSenhaMasterVisivel] = useState(false);
  const [codigoTotp, setCodigoTotp] = useState('');
  const [confirmarSobrescrita, setConfirmarSobrescrita] = useState(false);
  const [forcarAvisoSobrescrita, setForcarAvisoSobrescrita] = useState(destinoTemDadosInicial);
  const [erroPopup, setErroPopup] = useState<string | null>(null);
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

  // Ativar banco só habilita após validação (ou cópia/preparo concluído) para os parâmetros atuais e sem virada ativa
  const podeAtivar =
    testeValidoAtual &&
    !copiaEmAndamento &&
    !bloqueioVirada &&
    (progressoCopia === null || copiaConcluidaAtual);

  const destinoTemDados =
    forcarAvisoSobrescrita ||
    Boolean(testeValidoAtual && operacaoValidada.diagnostico.destino_tem_dados);

  const inicioCopiaUtc = progressoCopia?.iniciada_em_utc ?? progressoCopia?.etapas[0]?.iniciado_em_utc ?? undefined;
  const percentualCopia = progressoCopia ? calcularPercentualCopia(progressoCopia) : 0;
  const cronometroCopia = formatarCronometro(calcularSegundosDecorridos(inicioCopiaUtc, agoraCopiaMs));

  const credenciaisDestinoPreenchidas = Boolean(
    form.host.trim() && form.banco.trim() && form.admin_usuario.trim() && form.admin_senha,
  );

  const atualizarCampo = (campo: keyof FormularioDestinoBanco, valor: string) => {
    setForm((prev) => ({ ...prev, [campo]: valor }));
    setErroPopup(null);
    if (campo === 'host' || campo === 'porta' || campo === 'banco') {
      setForcarAvisoSobrescrita(false);
      setConfirmarSobrescrita(false);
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
    () => ({
      host: form.host.trim(),
      porta: Number(form.porta || 5432),
      banco: form.banco.trim(),
      volume_gib: Number(form.volume_gib || 20),
      admin_usuario: form.admin_usuario.trim(),
      admin_senha: form.admin_senha,
      ...(form.ca_pem.trim() ? { ca_pem: form.ca_pem.trim() } : {}),
    }),
    [form],
  );

  // Cronômetro ao vivo (1 s) enquanto a cópia está em andamento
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
          } else if (r.valor.status === 'falhou') {
            const etapa1 = r.valor.etapas.find((e) => e.numero === 1 && e.status === 'falhou');
            if (erroExigeSobrescrita(r.valor.erro_mensagem) || erroExigeSobrescrita(etapa1?.detalhe)) {
              setForcarAvisoSobrescrita(true);
            }
            const falha = formatarFalhaCopia(r.valor);
            setErroPopup(falha.mensagemToast);
            mostrar(resultadoErro(falha.mensagemToast));
          }
        }
      });
    }, 2000);
    return () => {
      ativo = false;
      clearInterval(timer);
    };
  }, [copiaEmAndamento, progressoCopia, mostrar]);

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
          setProgressoCopia(null);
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

  // Polling quando a página carrega com operação de banco em andamento na VM (ex.: F5 no meio da virada)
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
      mostrar(resultadoSucesso('Leitura atualizada.'));
    } else {
      mostrar(resultadoErro(r.erro));
    }
  }, [limpar, mostrar]);

  const abrirPopupAlterar = () => {
    setErroPopup(null);
    setErrosCampos({});
    setSenhaMaster('');
    setSenhaMasterVisivel(false);
    setCodigoTotp('');
    setConfirmarSobrescrita(false);
    chaveIdemRef.current = novaChaveIdempotencia();
    setPopupAberto('alterar');
  };

  const abrirPopupReverter = () => {
    setErroPopup(null);
    setSenhaMaster('');
    setSenhaMasterVisivel(false);
    setCodigoTotp('');
    chaveIdemRef.current = novaChaveIdempotencia();
    setPopupAberto('reverter');
  };

  const fecharPopup = () => {
    if (pendente) return;
    setPopupAberto(null);
    setSenhaMaster('');
    setSenhaMasterVisivel(false);
    setCodigoTotp('');
    setErroPopup(null);
  };

  const executarTestar = () => {
    limpar();
    setErroPopup(null);
    setErrosCampos({});
    setForcarAvisoSobrescrita(false);
    setConfirmarSobrescrita(false);
    iniciar(async () => {
      const destino = montarPayloadDestino();
      const r = await testarBancoAcao({
        destino,
        modo_preparo: modoCopia === 'limpo' ? 'superadmin' : 'completo',
      });
      if (!r.ok) {
        setErrosCampos(r.campos);
        setErroPopup(r.erro);
        return;
      }
      setOperacaoValidada({
        operacaoId: r.valor.operacao_id,
        assinatura: assinaturaAtual,
        diagnostico: r.valor.diagnostico,
      });
      setProgressoCopia(null);
      chaveIdemRef.current = novaChaveIdempotencia();
      const avisoDados = r.valor.diagnostico.destino_tem_dados
        ? ` Destino contém ${r.valor.diagnostico.tabelas_existentes} tabela(s).`
        : '';
      mostrar(
        resultadoSucesso(
          `Conexão validada (PG ${versaoPgCurta(r.valor.diagnostico.versao_pg)} · TLS · ${r.valor.diagnostico.latencia_ms} ms).${avisoDados}`,
        ),
      );
    });
  };

  const executarCopiarOuCriarLimpo = () => {
    setErroPopup(null);
    if (!testeValidoAtual || !operacaoValidada) {
      setErroPopup('Execute Testar conexão antes de iniciar.');
      return;
    }
    const bancoAlvo = form.banco.trim();
    if (!bancoAlvo) {
      setErroPopup('Informe o nome do banco de destino.');
      return;
    }
    if (destinoTemDados && !confirmarSobrescrita) {
      setErroPopup('Marque a confirmação de sobrescrita para continuar.');
      return;
    }
    const totpLimpo = codigoTotp.replace(/\s+/g, '');
    if (modoCopia === 'completo' && (!senhaMaster || !/^\d{6}$/.test(totpLimpo))) {
      setErroPopup('Informe a Senha Master e o código 2FA (6 dígitos).');
      return;
    }

    iniciar(async () => {
      const destino = montarPayloadDestino();
      const exec = await executarAcaoModalCopia({
        origem: modoCopia === 'limpo' ? ORIGEM_BANCO_LIMPO : status.servidor.banco,
        operacaoId: operacaoValidada.operacaoId,
        destino,
        destinoTemDados,
        confirmarSobrescrita,
        senhaMaster,
        codigoTotp: totpLimpo,
        chaveIdempotencia: chaveIdemRef.current,
        preparar: prepararBancoAcao,
        copiar: copiarBancoAcao,
      });

      if (exec.modo === 'limpo') {
        const r = exec.resultado;
        if (!r.ok) {
          if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          if (erroExigeSobrescrita(r.erro)) setForcarAvisoSobrescrita(true);
          setErroPopup(r.erro);
          return;
        }
        chaveIdemRef.current = novaChaveIdempotencia();
        setOperacaoValidada({
          operacaoId: operacaoValidada.operacaoId,
          assinatura: assinaturaAtual,
          diagnostico: {
            ...operacaoValidada.diagnostico,
            banco_existe: true,
            destino_tem_dados: true,
          },
        });
        setProgressoCopia(null);
        mostrar(resultadoSucesso(`Banco ${bancoAlvo} criado (estrutura e Superadmin). Pronto para ativar.`));
        return;
      }

      const r = exec.resultado;
      if (!r.ok) {
        if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
        if (('exigeSobrescrita' in r && r.exigeSobrescrita) || erroExigeSobrescrita(r.erro)) {
          setForcarAvisoSobrescrita(true);
        }
        setErroPopup(r.erro);
        return;
      }
      chaveIdemRef.current = novaChaveIdempotencia();
      setProgressoCopia(r.valor);
      mostrar(resultadoSucesso('Cópia iniciada. Acompanhe o progresso das 4 etapas no painel abaixo.'));
    });
  };

  const executarAtivar = () => {
    setErroPopup(null);
    if (!testeValidoAtual || !operacaoValidada) {
      setErroPopup('Execute Testar conexão antes de ativar o banco.');
      return;
    }
    const totpLimpo = codigoTotp.replace(/\s+/g, '');
    if (!senhaMaster || !/^\d{6}$/.test(totpLimpo)) {
      setErroPopup('Informe a Senha Master e o código 2FA (6 dígitos).');
      return;
    }

    iniciar(async () => {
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
        setPopupAberto(null);
        setSenhaMaster('');
        setSenhaMasterVisivel(false);
        setCodigoTotp('');
        setErroPopup(null);
        setForm((prev) => ({ ...prev, admin_senha: '' }));
        setViradaExpirou(false);
        setViradaEmAndamento(sub.virada);
        return;
      }
      if (sub.modo === 'erro') {
        if (sub.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
        setErroPopup(sub.erro);
        return;
      }
      setPopupAberto(null);
      setSenhaMaster('');
      setSenhaMasterVisivel(false);
      setCodigoTotp('');
      setForm((prev) => ({ ...prev, admin_senha: '' }));
      setOperacaoValidada(null);
      setProgressoCopia(null);
      const st = await atualizarStatusBancoAcao();
      if (st.ok) setStatus(st.valor);
      mostrar(resultadoSucesso(`Banco ativado (${sub.valor.host}:${sub.valor.porta} · ${sub.valor.banco}).`));
    });
  };

  const confirmarReversao = () => {
    setErroPopup(null);
    const totpLimpo = codigoTotp.replace(/\s+/g, '');
    if (!senhaMaster || !/^\d{6}$/.test(totpLimpo)) {
      setErroPopup('Informe a Senha Master e o código 2FA (6 dígitos).');
      return;
    }

    iniciar(async () => {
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
        setPopupAberto(null);
        setSenhaMaster('');
        setSenhaMasterVisivel(false);
        setCodigoTotp('');
        setErroPopup(null);
        setViradaExpirou(false);
        setViradaEmAndamento(sub.virada);
        return;
      }
      if (sub.modo === 'erro') {
        if (sub.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
        setErroPopup(sub.erro);
        return;
      }
      setPopupAberto(null);
      setSenhaMaster('');
      setSenhaMasterVisivel(false);
      setCodigoTotp('');
      const st = await atualizarStatusBancoAcao();
      if (st.ok) setStatus(st.valor);
      mostrar(resultadoSucesso(`Banco anterior restaurado (${sub.valor.host}:${sub.valor.porta} · ${sub.valor.banco}).`));
    });
  };

  const colunasTabelas = useMemo<ColunaTabela<MaiorTabelaBanco>[]>(
    () => [
      { id: 'schema', titulo: 'Schema', celula: (l) => <span className="bd-codigo">{l.schema}</span> },
      { id: 'tabela', titulo: 'Tabela', celula: (l) => <span className="bd-codigo">{l.tabela}</span> },
      { id: 'tamanho', titulo: 'Tamanho', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarBytes(l.tamanho_bytes)}</span> },
      { id: 'linhas', titulo: 'Linhas estimadas', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarInteiro(l.linhas_estimadas)}</span> },
    ],
    [],
  );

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
  const versaoAtualCurta = versaoPgCurta(status.servidor.versao_pg);
  const migracaoCurta = formatarMigracaoCurta(status.migracoes.ultima_migracao);
  const adminUsuarioAtual = resolverAdminUsuarioAtual(
    status.servidor as StatusBancoResposta['servidor'] & { admin_usuario?: string | null },
  );
  const certificadoAtual = rotuloCertificadoAtual(status.servidor);
  const semTotpCadastrado = totpAtivo === false;

  const atalhoAutenticador = (
    <a
      href={ROTA_AUTENTICADOR}
      className={semTotpCadastrado ? 'bd-atalho-2fa bd-atalho-2fa--destaque' : 'bd-atalho-2fa'}
    >
      {semTotpCadastrado ? '2FA não cadastrado · Cadastrar meu autenticador' : 'Cadastrar meu autenticador'}
    </a>
  );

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
          <div className="bd-kpi-valor bd-codigo bd-num">
            {status.servidor.host}:{status.servidor.porta}
          </div>
          <span className="bd-kpi-sub">
            {status.servidor.banco} · PG {versaoAtualCurta} ·{' '}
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
            {status.uso.conexoes_ativas} / {status.uso.conexoes_maximas} conexões
          </span>
        </article>

        <article className="bd-kpi">
          <span className="bd-kpi-rotulo">Migrações e backup</span>
          <div
            className="bd-kpi-valor bd-kpi-migracao bd-codigo"
            title={status.migracoes.ultima_migracao ?? undefined}
          >
            {migracaoCurta}
          </div>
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
        <button
          type="button"
          className="mx-botao"
          disabled={pendente || bloqueioVirada}
          onClick={abrirPopupAlterar}
        >
          Alterar servidor
        </button>

        <BotaoAtualizar
          className="mx-botao-secundario"
          desabilitado={pendente}
          aoAtualizar={atualizarLeitura}
        />

        {status.reversao_disponivel && (
          <button
            type="button"
            className="mx-botao-secundario botao-perigo-contorno rodape-destrutivo"
            disabled={pendente || bloqueioVirada}
            onClick={abrirPopupReverter}
          >
            Reverter
          </button>
        )}
      </div>

      {popupAberto === 'alterar' && (
        <div className="bd-popup-servidor-wrap">
          <Dialogo
            titulo="Alterar servidor PostgreSQL"
            tamanho="grande"
            aoFechar={fecharPopup}
            rodape={
              <div className="bd-modal-rodape">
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
                  onClick={executarCopiarOuCriarLimpo}
                >
                  {rotuloBotaoCopia(modoCopia)}
                </button>

                <button
                  type="button"
                  className="mx-botao"
                  disabled={pendente || !podeAtivar}
                  onClick={executarAtivar}
                >
                  Ativar banco
                </button>

                <button
                  type="button"
                  className="mx-botao-secundario bd-rodape-direita"
                  disabled={pendente}
                  onClick={fecharPopup}
                >
                  Cancelar
                </button>
              </div>
            }
          >
            <div className="bd-modal-corpo">
              {!status.controlador_disponivel && (
                <div className="bd-aviso-prevalencia" role="alert">
                  <Chip tom="aviso">Controlador indisponível</Chip>{' '}
                  <span>O serviço macuxi-dbctl não respondeu nesta instalação.</span>
                </div>
              )}

              <section className="bd-bloco-servidor bd-bloco-servidor--atual" aria-label="Servidor atual">
                <div className="bd-bloco-cab">
                  <h3 className="bd-bloco-titulo">SERVIDOR ATUAL</h3>
                  {status.conexao.conectado ? (
                    <span className="bd-pilula-ok">
                      {`Conectado · PG ${versaoAtualCurta} · ${status.servidor.tls_ativo ? 'TLS ativo' : 'Sem TLS'} · ${formatarBytes(status.uso.tamanho_bytes, 1)} usados`}
                    </span>
                  ) : (
                    <Chip tom="erro">Sem conexão</Chip>
                  )}
                </div>

                <div className="bd-grade-12">
                  <div className="campo bd-col-4">
                    <label htmlFor="bd-atual-host">Host / IP privado</label>
                    <input id="bd-atual-host" type="text" value={status.servidor.host} disabled readOnly />
                  </div>

                  <div className="campo bd-col-2">
                    <label htmlFor="bd-atual-porta">Porta</label>
                    <input id="bd-atual-porta" type="text" value={String(status.servidor.porta)} disabled readOnly />
                  </div>

                  <div className="campo bd-col-4">
                    <label htmlFor="bd-atual-banco">Banco</label>
                    <input id="bd-atual-banco" type="text" value={status.servidor.banco} disabled readOnly />
                  </div>

                  <div className="campo bd-col-2">
                    <label htmlFor="bd-atual-volume">Volume (GiB)</label>
                    <input id="bd-atual-volume" type="text" value={String(status.uso.volume_gib)} disabled readOnly />
                  </div>

                  <div className="campo bd-col-3">
                    <label htmlFor="bd-atual-usuario">Usuário admin do PostgreSQL</label>
                    <input id="bd-atual-usuario" type="text" value={adminUsuarioAtual} disabled readOnly />
                  </div>

                  <div className="campo bd-col-4">
                    <label htmlFor="bd-atual-senha">Senha admin do PostgreSQL</label>
                    <input id="bd-atual-senha" type="text" value="••••••••••••" disabled readOnly />
                  </div>

                  <div className="campo bd-col-5">
                    <label htmlFor="bd-atual-ca">Certificado CA PEM (opcional)</label>
                    <input id="bd-atual-ca" type="text" value={certificadoAtual} disabled readOnly />
                  </div>
                </div>
              </section>

              <section className="bd-bloco-servidor" aria-label="Novo servidor PostgreSQL">
                <div className="bd-bloco-cab">
                  <h3 className="bd-bloco-titulo">NOVO SERVIDOR POSTGRESQL</h3>
                  {testeValidoAtual ? (
                    <span className="bd-pilula-ok">
                      {`Conexão validada · PG ${versaoPgCurta(operacaoValidada.diagnostico.versao_pg)} · ${operacaoValidada.diagnostico.tls ? 'TLS ativo' : 'Sem TLS'} · ${operacaoValidada.diagnostico.latencia_ms} ms`}
                    </span>
                  ) : (
                    <span className="bd-bloco-status-neutro">Preencha os dados e clique em Testar conexão</span>
                  )}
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

                  <div className="campo bd-col-3">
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

                  <div className="campo bd-col-5">
                    <label htmlFor="bd-ca">Certificado CA PEM (opcional)</label>
                    <input
                      id="bd-ca"
                      type="text"
                      className="bd-input-ca"
                      value={form.ca_pem}
                      onChange={(e) => atualizarCampo('ca_pem', e.target.value)}
                      placeholder="-----BEGIN CERTIFICATE-----"
                      spellCheck={false}
                      autoComplete="off"
                    />
                    {erroDe('ca_pem') && <span className="erro-campo">{erroDe('ca_pem')}</span>}
                  </div>

                  <div className="campo bd-col-5">
                    <label htmlFor="bd-modo-copia">Modo da cópia</label>
                    <select
                      id="bd-modo-copia"
                      value={modoCopia}
                      onChange={(e) => {
                        setModoCopia(e.target.value as ModoCopiaServidor);
                        setErroPopup(null);
                      }}
                    >
                      <option value="completo">Copiar banco completo (dados, estrutura e papéis)</option>
                      <option value="limpo">Criar banco limpo (apenas estrutura e Superadmin)</option>
                    </select>
                  </div>

                  <div className="campo bd-col-4">
                    <CampoSenha
                      id="bd-senha-master"
                      rotulo="Senha Master"
                      valor={senhaMaster}
                      aoMudar={setSenhaMaster}
                      visivel={senhaMasterVisivel}
                      aoAlternar={() => setSenhaMasterVisivel((v) => !v)}
                      finalidade="entrada"
                    />
                  </div>

                  <div className="campo bd-col-3">
                    <label htmlFor="bd-codigo-totp">Código 2FA (6 dígitos)</label>
                    <input
                      id="bd-codigo-totp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={codigoTotp}
                      onChange={(e) => setCodigoTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      autoComplete="one-time-code"
                    />
                    {atalhoAutenticador}
                  </div>
                </div>

                {destinoTemDados && (
                  <div className="bd-bloco-sobrescrita">
                    <div className="bd-aviso-prevalencia" role="alert">
                      O banco de destino já contém dados e será sobrescrito.
                    </div>
                    <label className="bd-checkbox-sobrescrita">
                      <input
                        type="checkbox"
                        className="mx-checkbox"
                        checked={confirmarSobrescrita}
                        onChange={(e) => setConfirmarSobrescrita(e.target.checked)}
                      />
                      <span>Confirmo sobrescrever o destino.</span>
                    </label>
                  </div>
                )}

                {erroPopup && (
                  <p className="erro" role="alert">
                    {erroPopup}
                  </p>
                )}
              </section>

              {progressoCopia && (
                <section className="bd-bloco-servidor" aria-live="polite" aria-label="Andamento da cópia">
                  <div className="bd-bloco-cab">
                    <h3 className="bd-bloco-titulo">ANDAMENTO DA CÓPIA</h3>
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
                      <h4>Conferência pós-cópia (Origem × Destino)</h4>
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
            </div>
          </Dialogo>
        </div>
      )}

      {popupAberto === 'reverter' && (
        <Dialogo
          titulo="Reverter banco"
          tamanho="media"
          aoFechar={fecharPopup}
          rodape={
            <div className="bd-modal-rodape">
              <button
                type="button"
                className="mx-botao"
                disabled={pendente || !senhaMaster || !/^\d{6}$/.test(codigoTotp.replace(/\s+/g, ''))}
                onClick={confirmarReversao}
              >
                {pendente ? 'Revertendo…' : 'Confirmar reversão'}
              </button>
              <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={fecharPopup}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="bd-modal-resumo">
              <div>
                <strong>Atual:</strong>{' '}
                <span className="bd-codigo bd-num">
                  {status.servidor.host}:{status.servidor.porta} · {status.servidor.banco}
                </span>
              </div>
              {status.banco_anterior && (
                <div>
                  <strong>Anterior:</strong>{' '}
                  <span className="bd-codigo bd-num">
                    {status.banco_anterior.host}:{status.banco_anterior.porta} · {status.banco_anterior.banco}
                  </span>
                </div>
              )}
            </div>

            <div className="bd-modal-auth">
              <div className="campo">
                <CampoSenha
                  id="bd-rev-senha"
                  rotulo="Senha Master"
                  valor={senhaMaster}
                  aoMudar={setSenhaMaster}
                  visivel={senhaMasterVisivel}
                  aoAlternar={() => setSenhaMasterVisivel((v) => !v)}
                  finalidade="entrada"
                />
              </div>
              <div className="campo">
                <label htmlFor="bd-rev-totp">Código 2FA (6 dígitos)</label>
                <input
                  id="bd-rev-totp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={codigoTotp}
                  onChange={(e) => setCodigoTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  autoComplete="one-time-code"
                />
                {atalhoAutenticador}
              </div>
            </div>

            {erroPopup && (
              <p className="erro" role="alert">
                {erroPopup}
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </div>
  );
}
