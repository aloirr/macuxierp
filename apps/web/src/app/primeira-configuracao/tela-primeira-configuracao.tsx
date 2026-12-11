'use client';
import type { EstadoSetup, ProgressoOperacaoBanco, StatusSmtp } from '@macuxierp/platform-sdk';
import { Chip, IconeOlho } from '@macuxierp/ui';
import { AssinaturaErp } from '@macuxierp/ui/marca';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { TelaSmtp } from '@/components/plataforma/tela-smtp';
import {
  ativarBancoSetupAcao,
  autorizarSetupAcao,
  concluirSetupAcao,
  consultarOperacaoBancoSetupAcao,
  enviarTesteSmtpSetupAcao,
  marcarSmtpPendenteSetupAcao,
  prepararBancoSetupAcao,
  salvarSmtpSetupAcao,
  testarBancoSetupAcao,
  testarConexaoSmtpSetupAcao,
} from './acoes';
import {
  calcularEtapasBancoSetup,
  criarFormularioBancoSetupInicial,
  rotuloProgressoSetup,
  statusSmtpInicialDoSetup,
  validarDestinoBancoSetup,
  validarPrimeiroSuperadmin,
  type EstadoEtapaVisual,
  type FormularioBancoSetup,
  type FormularioSuperadminSetup,
} from './setup-logica';

export type PainelSetupAberto = 'nenhum' | 'banco' | 'smtp';

export interface AcoesPrimeiraConfiguracao {
  autorizar: typeof autorizarSetupAcao;
  testarBanco: typeof testarBancoSetupAcao;
  prepararBanco: typeof prepararBancoSetupAcao;
  consultarOperacaoBanco: typeof consultarOperacaoBancoSetupAcao;
  ativarBanco: typeof ativarBancoSetupAcao;
  testarConexaoSmtp: typeof testarConexaoSmtpSetupAcao;
  enviarTesteSmtp: typeof enviarTesteSmtpSetupAcao;
  salvarSmtp: typeof salvarSmtpSetupAcao;
  marcarSmtpPendente: typeof marcarSmtpPendenteSetupAcao;
  concluir: typeof concluirSetupAcao;
}

const ACOES_PADRAO: AcoesPrimeiraConfiguracao = {
  autorizar: autorizarSetupAcao,
  testarBanco: testarBancoSetupAcao,
  prepararBanco: prepararBancoSetupAcao,
  consultarOperacaoBanco: consultarOperacaoBancoSetupAcao,
  ativarBanco: ativarBancoSetupAcao,
  testarConexaoSmtp: testarConexaoSmtpSetupAcao,
  enviarTesteSmtp: enviarTesteSmtpSetupAcao,
  salvarSmtp: salvarSmtpSetupAcao,
  marcarSmtpPendente: marcarSmtpPendenteSetupAcao,
  concluir: concluirSetupAcao,
};

export interface PropsTelaPrimeiraConfiguracao {
  estadoInicial: EstadoSetup;
  acoes?: AcoesPrimeiraConfiguracao;
  painelAbertoInicial?: PainelSetupAberto;
}

function classeEtapa(st: EstadoEtapaVisual): string {
  if (st === 'feita') return 'bd-etapa setup-etapa--feita';
  if (st === 'ativa') return 'bd-etapa bd-etapa--ativa';
  if (st === 'erro') return 'bd-etapa bd-etapa--erro';
  return 'bd-etapa';
}

/** Aviso limpo quando o setup já foi concluído e o banco está em manutenção — nunca reabre o assistente. */
export function AvisoManutencaoBanco() {
  return (
    <div className="setup-pagina">
      <div className="setup-shell">
        <header className="setup-barra-marca">
          <div className="setup-marca-esq">
            <AssinaturaErp variante="A" altura={24} fundo="azul-noite" />
            <span className="setup-marca-sep" aria-hidden="true">·</span>
            <span className="setup-marca-titulo">Manutenção do banco</span>
          </div>
          <Chip tom="aviso">Manutenção de banco</Chip>
        </header>
        <main className="setup-corpo">
          <div className="bd-topo">
            <div>
              <h1>Banco de dados temporariamente indisponível</h1>
              <p className="bd-atualizado">
                Este servidor já concluiu a primeira configuração. O assistente inicial não é reaberto em quedas do PostgreSQL.
              </p>
            </div>
          </div>
          <div className="setup-diag setup-diag--aviso" role="status">
            <strong>Ação recomendada:</strong>
            <span>Restaure o serviço PostgreSQL na VM ou verifique a conectividade do banco configurado. Assim que o banco voltar, o acesso volta ao normal.</span>
          </div>
        </main>
        <div className="rodape-pagina setup-barra-botoes" role="region" aria-label="Ações de manutenção">
          <a className="mx-botao" href="/">
            Ir para o login
          </a>
        </div>
      </div>
    </div>
  );
}

/**
 * Assistente de Primeira configuração (`/primeira-configuracao`) — paridade 1:1 com Macuxi FDV.
 * - Etapa 1: autorização por código temporário local gerado na VM (`sudo macuxi-setup codigo --produto erp`).
 * - Etapa 2: painel de 3 cartões horizontais (`Banco`, `E-mail SMTP`, `1º Superadmin`) configuráveis em qualquer ordem.
 * - MENOS É MAIS + Regra F12 (barra única de botões juntos no rodapé) + zero presets + zero vazamento de credenciais.
 */
export function TelaPrimeiraConfiguracao({
  estadoInicial,
  acoes = ACOES_PADRAO,
  painelAbertoInicial = 'nenhum',
}: PropsTelaPrimeiraConfiguracao) {
  const router = useRouter();
  const [estado, setEstado] = useState<EstadoSetup>(estadoInicial);
  const [painelAberto, setPainelAberto] = useState<PainelSetupAberto>(painelAbertoInicial);

  // Etapa 1: código temporário (sem caixa de aviso fixa; exibe apenas erro/retorno real)
  const [codigo, setCodigo] = useState('');
  const [diagAcesso, setDiagAcesso] = useState<{ tom: 'neutro' | 'ok' | 'aviso' | 'erro'; titulo: string; detalhe: string } | null>(null);

  // Etapa 2: banco em 4 etapas
  const [formBanco, setFormBanco] = useState<FormularioBancoSetup>(() => criarFormularioBancoSetupInicial(estadoInicial));
  const [errosBanco, setErrosBanco] = useState<Record<string, string>>({});
  const [senhaBancoVisivel, setSenhaBancoVisivel] = useState(false);
  const [operacaoBancoId, setOperacaoBancoId] = useState<string | null>(null);
  const [preparoBancoOk, setPreparoBancoOk] = useState(false);
  const [validacaoBancoOk, setValidacaoBancoOk] = useState(false);
  const [progressoBanco, setProgressoBanco] = useState<ProgressoOperacaoBanco | null>(null);
  const [executandoBanco, setExecutandoBanco] = useState<'testar' | 'preparar' | 'ativar' | null>(null);
  const [erroEtapaBanco, setErroEtapaBanco] = useState<'testar' | 'preparar' | 'ativar' | null>(null);
  const [diagBanco, setDiagBanco] = useState<{ tom: 'neutro' | 'ok' | 'aviso' | 'erro'; titulo: string; detalhe: string } | null>(null);

  // Etapa 2: primeiro Superadmin
  const [formAdmin, setFormAdmin] = useState<FormularioSuperadminSetup>({ nome: '', email: '', senha: '' });
  const [errosAdmin, setErrosAdmin] = useState<Record<string, string>>({});
  const [senhaAdminVisivel, setSenhaAdminVisivel] = useState(false);
  const [setupConcluidoLocal, setSetupConcluidoLocal] = useState(false);

  // Diagnóstico geral do painel (somente quando houver retorno de ação ou erro)
  const [diagPainel, setDiagPainel] = useState<{ tom: 'neutro' | 'ok' | 'aviso' | 'erro'; titulo: string; detalhe: string } | null>(null);

  const [pendente, iniciar] = useTransition();
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  if (estado.modo === 'manutencao_banco') {
    return <AvisoManutencaoBanco />;
  }

  const bancoAtivo = estado.etapas.banco === 'ativo';
  const smtpAtivo = estado.etapas.smtp === 'ativo';
  const etapasBanco = calcularEtapasBancoSetup({
    bancoAtivo,
    testeOk: operacaoBancoId !== null,
    preparoOk: preparoBancoOk,
    validacaoOk: validacaoBancoOk,
    executando: executandoBanco,
    erroEtapa: erroEtapaBanco,
  });

  const tratarSessaoOuEncerrado = (res: { sessaoExpirada?: boolean; setupEncerrado?: boolean; erro: string }) => {
    if (res.setupEncerrado) {
      router.push('/');
      router.refresh();
      return true;
    }
    if (res.sessaoExpirada) {
      setEstado((prev) => ({ ...prev, sessao_autenticada: false }));
      setPainelAberto('nenhum');
      setDiagAcesso({ tom: 'erro', titulo: 'Sessão expirada.', detalhe: res.erro });
      return true;
    }
    return false;
  };

  const validarCodigo = () => {
    if (!codigo.trim()) {
      setDiagAcesso({
        tom: 'erro',
        titulo: 'Código temporário obrigatório.',
        detalhe: 'Execute o comando na VM e cole o código informado.',
      });
      return;
    }
    iniciar(async () => {
      const res = await acoes.autorizar(codigo.trim());
      if (!res.ok) {
        if (res.setupEncerrado) {
          router.push('/');
          router.refresh();
          return;
        }
        setDiagAcesso({ tom: 'erro', titulo: 'Código recusado.', detalhe: res.erro });
        return;
      }
      setCodigo('');
      setEstado(res.valor);
      setFormBanco(criarFormularioBancoSetupInicial(res.valor));
      setDiagPainel({
        tom: 'ok',
        titulo: 'Sessão autorizada:',
        detalhe:
          res.valor.etapas.banco === 'ativo'
            ? 'Banco ativo. Crie o primeiro Superadmin para concluir.'
            : 'Configure Banco de Dados e E-mail (SMTP) em qualquer ordem.',
      });
    });
  };

  const atualizarCampoBanco = <K extends keyof FormularioBancoSetup>(campo: K, valor: FormularioBancoSetup[K]) => {
    setFormBanco((prev) => ({ ...prev, [campo]: valor }));
    if (campo !== 'ca_pem') {
      setOperacaoBancoId(null);
      setPreparoBancoOk(false);
      setValidacaoBancoOk(false);
      setProgressoBanco(null);
      setErroEtapaBanco(null);
    }
    setErrosBanco((prev) => {
      if (!prev[campo]) return prev;
      const prox = { ...prev };
      delete prox[campo];
      return prox;
    });
  };

  const pararPolling = () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  };

  const testarBanco = () => {
    const val = validarDestinoBancoSetup(formBanco);
    if (!val.ok) {
      setErrosBanco(val.campos);
      setErroEtapaBanco('testar');
      setDiagBanco({ tom: 'erro', titulo: 'Validação do destino PostgreSQL.', detalhe: val.erro });
      return;
    }
    setErrosBanco({});
    setErroEtapaBanco(null);
    setExecutandoBanco('testar');
    iniciar(async () => {
      try {
        const res = await acoes.testarBanco(val.dados);
        if (!res.ok) {
          if (tratarSessaoOuEncerrado(res)) return;
          setErrosBanco(res.campos ?? {});
          setErroEtapaBanco('testar');
          setDiagBanco({ tom: 'erro', titulo: 'Falha ao conectar no PostgreSQL.', detalhe: res.erro });
          return;
        }
        setOperacaoBancoId(res.valor.operacao_id);
        setPreparoBancoOk(false);
        setValidacaoBancoOk(false);
        const versao = res.valor.diagnostico?.versao_pg ? ` · PostgreSQL ${res.valor.diagnostico.versao_pg}` : '';
        setDiagBanco({
          tom: 'ok',
          titulo: `1. Conexão validada${versao}.`,
          detalhe: 'Avance para criar/preparar o banco (migrações, papéis, 13 tabelas e RLS).',
        });
      } finally {
        setExecutandoBanco(null);
      }
    });
  };

  const prepararBanco = () => {
    if (!operacaoBancoId) {
      setDiagBanco({ tom: 'erro', titulo: 'Teste a conexão primeiro.', detalhe: 'Execute a etapa 1 antes de preparar o banco.' });
      return;
    }
    const val = validarDestinoBancoSetup(formBanco);
    if (!val.ok) {
      setErrosBanco(val.campos);
      setErroEtapaBanco('preparar');
      setDiagBanco({ tom: 'erro', titulo: 'Validação do destino PostgreSQL.', detalhe: val.erro });
      return;
    }
    setErrosBanco({});
    setErroEtapaBanco(null);
    setExecutandoBanco('preparar');

    pararPolling();
    pollingRef.current = setInterval(() => {
      void acoes.consultarOperacaoBanco(operacaoBancoId).then((op) => {
        if (op.ok && op.valor.progresso) {
          setProgressoBanco(op.valor.progresso);
        }
      });
    }, 2_000);

    iniciar(async () => {
      try {
        const res = await acoes.prepararBanco(operacaoBancoId, val.dados);
        pararPolling();
        if (!res.ok) {
          if (tratarSessaoOuEncerrado(res)) return;
          setErroEtapaBanco('preparar');
          setDiagBanco({ tom: 'erro', titulo: 'Falha ao preparar o banco de dados.', detalhe: res.erro });
          return;
        }
        setPreparoBancoOk(true);
        setValidacaoBancoOk(res.valor.pronto_para_ativar !== false);
        setDiagBanco({
          tom: 'ok',
          titulo: '2 e 3. Banco preparado e 13 tabelas + RLS validados.',
          detalhe: 'Tudo pronto para ativar este banco no servidor.',
        });
      } finally {
        pararPolling();
        setExecutandoBanco(null);
      }
    });
  };

  const ativarBanco = () => {
    if (!operacaoBancoId || !validacaoBancoOk) {
      setDiagBanco({
        tom: 'erro',
        titulo: 'Prepare e valide o banco antes de ativar.',
        detalhe: 'Execute as etapas 1 e 2 antes de ativar o banco.',
      });
      return;
    }
    const val = validarDestinoBancoSetup(formBanco);
    if (!val.ok) {
      setErrosBanco(val.campos);
      setErroEtapaBanco('ativar');
      return;
    }
    setErroEtapaBanco(null);
    setExecutandoBanco('ativar');
    iniciar(async () => {
      try {
        const res = await acoes.ativarBanco(operacaoBancoId, val.dados);
        if (!res.ok) {
          if (tratarSessaoOuEncerrado(res)) return;
          setErroEtapaBanco('ativar');
          setDiagBanco({ tom: 'erro', titulo: 'Falha ao ativar o banco de dados.', detalhe: res.erro });
          return;
        }
        // Limpa senha admin do banco imediatamente após ativar
        setFormBanco((prev) => ({ ...prev, admin_senha: '' }));
        setSenhaBancoVisivel(false);
        setEstado(res.valor.estado);
        setPainelAberto('nenhum');
        setDiagPainel({
          tom: 'ok',
          titulo: 'Banco de dados ativo:',
          detalhe: 'Migrações aplicadas, 13 tabelas e RLS validados. A criação do 1º Superadmin está liberada.',
        });
      } finally {
        setExecutandoBanco(null);
      }
    });
  };

  const aoAtualizarSmtp = (novoStatus: StatusSmtp) => {
    setEstado((prev) => ({
      ...prev,
      etapas: { ...prev.etapas, smtp: novoStatus.status },
      smtp_resumo: novoStatus,
    }));
    setDiagPainel({
      tom: novoStatus.status === 'ativo' ? 'ok' : 'aviso',
      titulo: novoStatus.status === 'ativo' ? 'E-mail (SMTP) ativo:' : 'E-mail (SMTP) pendente:',
      detalhe:
        novoStatus.status === 'ativo'
          ? 'Envio transacional habilitado. Continue com Banco de Dados ou 1º Superadmin.'
          : 'Você pode ativar o SMTP mais tarde em Plataforma › E-mail (aba Servidor SMTP).',
    });
  };

  const concluirPrimeiroSuperadmin = () => {
    if (!bancoAtivo) {
      setDiagPainel({
        tom: 'erro',
        titulo: 'Banco pendente:',
        detalhe: 'Configure e ative o banco de dados antes de criar o primeiro Superadmin.',
      });
      return;
    }
    const val = validarPrimeiroSuperadmin(formAdmin);
    if (!val.ok) {
      setErrosAdmin(val.campos);
      setDiagPainel({ tom: 'erro', titulo: 'Validação do Superadmin:', detalhe: val.erro });
      return;
    }
    setErrosAdmin({});
    iniciar(async () => {
      const res = await acoes.concluir(val.dados);
      if (!res.ok) {
        if (tratarSessaoOuEncerrado(res)) return;
        setErrosAdmin(res.campos ?? {});
        setDiagPainel({ tom: 'erro', titulo: 'Não foi possível concluir a instalação:', detalhe: res.erro });
        return;
      }
      setFormAdmin({ nome: '', email: '', senha: '' });
      setSenhaAdminVisivel(false);
      setSetupConcluidoLocal(true);
      setEstado((prev) => ({
        ...prev,
        modo: 'operacao',
        etapas: { ...prev.etapas, superadmin: 'concluido' },
      }));
      setDiagPainel({
        tom: 'ok',
        titulo: '1º Superadmin criado e Primeira configuração encerrada definitivamente.',
        detalhe: 'Redirecionando para o login padrão; quedas futuras do banco nunca reabrem este assistente.',
      });
      router.push('/');
      router.refresh();
    });
  };

  return (
    <div className="setup-pagina" data-setup-etapa={estado.sessao_autenticada ? 'painel' : 'acesso'}>
      <div className="setup-shell">
        {/* Cabeçalho institucional Macuxi ERP (limpo, sem pílula duplicada) */}
        <header className="setup-barra-marca">
          <div className="setup-marca-esq">
            <AssinaturaErp variante="A" altura={24} fundo="azul-noite" />
            <span className="setup-marca-sep" aria-hidden="true">·</span>
            <span className="setup-marca-titulo">Primeira configuração</span>
          </div>
        </header>

        {/* ETAPA 1 — AUTORIZAÇÃO TEMPORÁRIA LOCAL */}
        {!estado.sessao_autenticada ? (
          <section aria-label="Autorização da instalação">
            <div className="setup-corpo">
              <div className="bd-topo">
                <div>
                  <h1>Autorização da instalação</h1>
                  <p className="bd-atualizado">Gere o código no terminal da VM e informe abaixo para abrir o painel.</p>
                </div>
                <Chip tom={bancoAtivo && smtpAtivo ? 'sucesso' : 'aviso'}>
                  {bancoAtivo ? 'PostgreSQL ativo' : 'PostgreSQL pendente'} · {smtpAtivo ? 'SMTP ativo' : 'SMTP pendente'}
                </Chip>
              </div>

              <div className="bd-grade-12">
                <div className="bd-col-6">
                  <div className="bd-cartao setup-cartao-suave">
                    <span className="bd-kpi-rotulo">1. Gerar código na VM</span>
                    <div className="setup-cmd" data-comando-vm>
                      sudo macuxi-setup codigo --produto erp
                    </div>
                    <span className="bd-kpi-sub">Válido por 30 min (uso único).</span>
                  </div>
                </div>

                <div className="bd-col-6">
                  <div className="bd-cartao">
                    <div className="campo">
                      <label htmlFor="setup-codigo">2. Código temporário</label>
                      <input
                        id="setup-codigo"
                        name="codigo"
                        type="text"
                        className="bd-codigo"
                        value={codigo}
                        placeholder="Ex.: MXI-7K9P-4R2Q-8M1V"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        disabled={pendente}
                        onChange={(e) => setCodigo(e.target.value)}
                      />
                      <small className="bd-cartao-meta">Cole exatamente como exibido no terminal.</small>
                    </div>
                  </div>
                </div>
              </div>

              {diagAcesso ? (
                <div className={`setup-diag setup-diag--${diagAcesso.tom}`} role={diagAcesso.tom === 'erro' ? 'alert' : 'status'}>
                  <strong>{diagAcesso.titulo}</strong>
                  <span>{diagAcesso.detalhe}</span>
                </div>
              ) : null}
            </div>

            <div className="rodape-pagina setup-barra-botoes" role="region" aria-label="Ações de autorização">
              <button type="button" className="mx-botao" disabled={pendente} onClick={validarCodigo}>
                {pendente ? 'Validando…' : 'Validar código e continuar'}
              </button>
            </div>
          </section>
        ) : (
          /* ETAPA 2 — PAINEL PRIMEIRA CONFIGURAÇÃO (QUALQUER ORDEM) */
          <section aria-label="Concluir instalação">
            <div className="setup-corpo">
              <div className="bd-topo">
                <div>
                  <h1>{bancoAtivo ? 'Concluir instalação' : 'Primeira configuração do servidor'}</h1>
                  <p className="bd-atualizado">
                    {bancoAtivo
                      ? 'Banco pronto. Crie o 1º Superadmin para entrar em operação.'
                      : 'Configure Banco de Dados e E-mail (SMTP) em qualquer ordem.'}
                  </p>
                </div>
                <Chip tom={bancoAtivo ? 'sucesso' : 'aviso'}>{rotuloProgressoSetup(estado)}</Chip>
              </div>

              {/* 3 cartões horizontais lado a lado (MENOS É MAIS) */}
              <div className="bd-grade-12" aria-label="Etapas da primeira configuração">
                <div className="bd-col-4">
                  <article className={`bd-kpi${bancoAtivo ? ' setup-kpi--ok' : ''}`} data-cartao-etapa="banco">
                    <div className="setup-kpi-linha">
                      <span className="bd-kpi-rotulo">1. Banco de Dados</span>
                      <Chip tom={bancoAtivo ? 'sucesso' : 'aviso'}>{bancoAtivo ? 'Ativo' : 'Obrigatório'}</Chip>
                    </div>
                    <span className="bd-kpi-sub">
                      {bancoAtivo && estado.banco_resumo
                        ? `${estado.banco_resumo.banco} · TLS ${estado.banco_resumo.tls_modo ?? 'ativo'} (${estado.banco_resumo.host}:${estado.banco_resumo.porta})`
                        : bancoAtivo
                          ? 'PostgreSQL ativo · tabelas e RLS validados.'
                          : 'PostgreSQL pendente. Conecte e ative o banco.'}
                    </span>
                  </article>
                </div>

                <div className="bd-col-4">
                  <article className={`bd-kpi${smtpAtivo ? ' setup-kpi--ok' : ''}`} data-cartao-etapa="smtp">
                    <div className="setup-kpi-linha">
                      <span className="bd-kpi-rotulo">2. E-mail (SMTP)</span>
                      <Chip tom={smtpAtivo ? 'sucesso' : 'aviso'}>{smtpAtivo ? 'Ativo' : 'Opcional agora'}</Chip>
                    </div>
                    <span className="bd-kpi-sub">
                      {smtpAtivo && estado.smtp_resumo?.host
                        ? `${estado.smtp_resumo.host}:${estado.smtp_resumo.porta ?? ''} · envio ativo.`
                        : 'Envio desativado. Pode ser configurado agora ou depois.'}
                    </span>
                  </article>
                </div>

                <div className="bd-col-4">
                  <article className={`bd-kpi${bancoAtivo ? ' setup-kpi--destaque' : ''}`} data-cartao-etapa="superadmin">
                    <div className="setup-kpi-linha">
                      <span className="bd-kpi-rotulo">3. 1º Superadmin</span>
                      <Chip tom={estado.etapas.superadmin === 'concluido' ? 'sucesso' : bancoAtivo ? 'aviso' : 'neutro'}>
                        {estado.etapas.superadmin === 'concluido'
                          ? 'Concluído'
                          : bancoAtivo
                            ? 'Falta criar'
                            : 'Aguardando banco'}
                      </Chip>
                    </div>
                    <span className="bd-kpi-sub">
                      {bancoAtivo ? 'Encerra a primeira configuração.' : 'Libera após ativar o banco de dados.'}
                    </span>
                  </article>
                </div>
              </div>

              {/* Seção de configuração do Banco de Dados (4 etapas exibidas SOMENTE quando aberta) */}
              {painelAberto === 'banco' ? (
                <section className="bd-cartao" aria-label="Configuração do Banco de Dados PostgreSQL">
                  <div className="bd-cartao-topo">
                    <h2>Banco de Dados (PostgreSQL)</h2>
                    {progressoBanco ? (
                      <span className="bd-cartao-meta">Status: {progressoBanco.status}</span>
                    ) : null}
                  </div>

                  <div className="bd-etapas" style={{ marginBottom: 12 }}>
                    <div className={classeEtapa(etapasBanco.conectar)}>
                      <span className="bd-etapa-num">1</span>
                      <span className="bd-etapa-texto">
                        <strong>1. Conectar e testar</strong>
                      </span>
                    </div>
                    <div className={classeEtapa(etapasBanco.preparar)}>
                      <span className="bd-etapa-num">2</span>
                      <span className="bd-etapa-texto">
                        <strong>2. Criar/preparar banco</strong>
                      </span>
                    </div>
                    <div className={classeEtapa(etapasBanco.validar)}>
                      <span className="bd-etapa-num">3</span>
                      <span className="bd-etapa-texto">
                        <strong>3. Validar tabelas + RLS</strong>
                      </span>
                    </div>
                    <div className={classeEtapa(etapasBanco.ativar)}>
                      <span className="bd-etapa-num">4</span>
                      <span className="bd-etapa-texto">
                        <strong>4. Ativar</strong>
                      </span>
                    </div>
                  </div>

                  <div className="bd-grade-12">
                    <div className="bd-col-5">
                      <div className="campo">
                        <label htmlFor="setup-pg-host">Host ou IP privado</label>
                        <input
                          id="setup-pg-host"
                          name="host"
                          type="text"
                          value={formBanco.host}
                          placeholder="Ex.: 10.42.0.18 ou pg.interno"
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          disabled={pendente}
                          onChange={(e) => atualizarCampoBanco('host', e.target.value)}
                        />
                        {errosBanco.host ? <small className="erro-campo" role="alert">{errosBanco.host}</small> : null}
                      </div>
                    </div>

                    <div className="bd-col-2">
                      <div className="campo">
                        <label htmlFor="setup-pg-porta">Porta</label>
                        <input
                          id="setup-pg-porta"
                          name="porta"
                          type="text"
                          inputMode="numeric"
                          value={formBanco.porta}
                          placeholder="5432"
                          autoComplete="off"
                          disabled={pendente}
                          onChange={(e) => atualizarCampoBanco('porta', e.target.value)}
                        />
                        {errosBanco.porta ? <small className="erro-campo" role="alert">{errosBanco.porta}</small> : null}
                      </div>
                    </div>

                    <div className="bd-col-3">
                      <div className="campo">
                        <label htmlFor="setup-pg-banco">Nome do banco</label>
                        <input
                          id="setup-pg-banco"
                          name="banco"
                          type="text"
                          value={formBanco.banco}
                          placeholder="Ex.: macuxierp"
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          disabled={pendente}
                          onChange={(e) => atualizarCampoBanco('banco', e.target.value)}
                        />
                        {errosBanco.banco ? <small className="erro-campo" role="alert">{errosBanco.banco}</small> : null}
                      </div>
                    </div>

                    <div className="bd-col-2">
                      <div className="campo">
                        <label htmlFor="setup-pg-volume">Volume (GiB)</label>
                        <input
                          id="setup-pg-volume"
                          name="volume_gib"
                          type="text"
                          inputMode="numeric"
                          value={formBanco.volume_gib}
                          placeholder="20"
                          autoComplete="off"
                          disabled={pendente}
                          onChange={(e) => atualizarCampoBanco('volume_gib', e.target.value)}
                        />
                        {errosBanco.volume_gib ? <small className="erro-campo" role="alert">{errosBanco.volume_gib}</small> : null}
                      </div>
                    </div>

                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="setup-pg-usuario">Usuário admin PostgreSQL</label>
                        <input
                          id="setup-pg-usuario"
                          name="admin_usuario"
                          type="text"
                          value={formBanco.admin_usuario}
                          placeholder="Ex.: postgres"
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          disabled={pendente}
                          onChange={(e) => atualizarCampoBanco('admin_usuario', e.target.value)}
                        />
                        {errosBanco.admin_usuario ? <small className="erro-campo" role="alert">{errosBanco.admin_usuario}</small> : null}
                      </div>
                    </div>

                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="setup-pg-senha">Senha admin PostgreSQL</label>
                        <div className="setup-campo-senha">
                          <input
                            id="setup-pg-senha"
                            name="admin_senha"
                            type={senhaBancoVisivel ? 'text' : 'password'}
                            value={formBanco.admin_senha}
                            placeholder="Senha do usuário admin"
                            autoComplete="new-password"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            disabled={pendente}
                            onChange={(e) => atualizarCampoBanco('admin_senha', e.target.value)}
                          />
                          <button
                            type="button"
                            className="mx-olho setup-olho"
                            onClick={() => setSenhaBancoVisivel((v) => !v)}
                            onMouseDown={(e) => e.preventDefault()}
                            aria-label={senhaBancoVisivel ? 'Ocultar senha admin' : 'Mostrar senha admin'}
                            disabled={pendente}
                          >
                            <IconeOlho riscado={senhaBancoVisivel} />
                          </button>
                        </div>
                        {errosBanco.admin_senha ? <small className="erro-campo" role="alert">{errosBanco.admin_senha}</small> : null}
                      </div>
                    </div>

                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="setup-pg-ca">Certificado CA PEM (opcional)</label>
                        <textarea
                          id="setup-pg-ca"
                          name="ca_pem"
                          rows={3}
                          className="bd-input-ca"
                          value={formBanco.ca_pem}
                          placeholder="-----BEGIN CERTIFICATE----- (opcional)"
                          autoComplete="off"
                          spellCheck={false}
                          disabled={pendente}
                          onChange={(e) => atualizarCampoBanco('ca_pem', e.target.value)}
                        />
                        {errosBanco.ca_pem ? <small className="erro-campo" role="alert">{errosBanco.ca_pem}</small> : null}
                      </div>
                    </div>
                  </div>

                  {diagBanco ? (
                    <div
                      className={`setup-diag setup-diag--${diagBanco.tom}`}
                      role={diagBanco.tom === 'erro' ? 'alert' : 'status'}
                      style={{ marginTop: 12 }}
                    >
                      <strong>{diagBanco.titulo}</strong>
                      <span>{diagBanco.detalhe}</span>
                    </div>
                  ) : null}

                  <div className="setup-barra-botoes setup-barra-interna" role="region" aria-label="Ações do banco de dados">
                    <button type="button" className="mx-botao" disabled={pendente} onClick={testarBanco}>
                      {executandoBanco === 'testar' ? 'Testando…' : '1. Testar conexão'}
                    </button>
                    <button
                      type="button"
                      className="mx-botao-secundario"
                      disabled={pendente || !operacaoBancoId}
                      onClick={prepararBanco}
                    >
                      {executandoBanco === 'preparar' ? 'Preparando…' : '2. Preparar banco'}
                    </button>
                    <button
                      type="button"
                      className="mx-botao-secundario"
                      disabled={pendente || !operacaoBancoId || !validacaoBancoOk}
                      onClick={ativarBanco}
                    >
                      {executandoBanco === 'ativar' ? 'Ativando…' : '3. Ativar banco'}
                    </button>
                    <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => setPainelAberto('nenhum')}>
                      Voltar ao painel
                    </button>
                  </div>
                </section>
              ) : null}

              {/* Seção de configuração de E-mail (SMTP) — reutiliza <TelaSmtp modo="setup" /> */}
              {painelAberto === 'smtp' ? (
                <section className="bd-cartao" aria-label="Configuração de E-mail (SMTP) na Primeira configuração">
                  <TelaSmtp
                    modo="setup"
                    statusInicial={statusSmtpInicialDoSetup(estado)}
                    acoes={{
                      testarConexao: acoes.testarConexaoSmtp,
                      enviarTeste: acoes.enviarTesteSmtp,
                      salvar: acoes.salvarSmtp,
                      deixarPendente: acoes.marcarSmtpPendente,
                    }}
                    aoAtualizarStatus={aoAtualizarSmtp}
                    aoVoltar={() => setPainelAberto('nenhum')}
                  />
                </section>
              ) : null}

              {/* Bloco Primeiro Superadmin */}
              <section className="bd-cartao" aria-label="Cadastro do Primeiro Superadmin">
                <div className="bd-cartao-topo">
                  <h2>Primeiro Superadmin</h2>
                  <span className="bd-cartao-meta">
                    {bancoAtivo ? 'Liberado para criação' : 'Disponível após ativar o Banco de Dados'}
                  </span>
                </div>
                <div className="bd-grade-12">
                  <div className="bd-col-4">
                    <div className="campo">
                      <label htmlFor="setup-admin-nome">Nome completo</label>
                      <input
                        id="setup-admin-nome"
                        name="nome"
                        type="text"
                        value={formAdmin.nome}
                        placeholder="Nome do administrador"
                        autoComplete="name"
                        disabled={!bancoAtivo || pendente || setupConcluidoLocal}
                        aria-invalid={errosAdmin.nome ? true : undefined}
                        onChange={(e) => setFormAdmin((prev) => ({ ...prev, nome: e.target.value }))}
                      />
                      {errosAdmin.nome ? <small className="erro-campo" role="alert">{errosAdmin.nome}</small> : null}
                    </div>
                  </div>

                  <div className="bd-col-4">
                    <div className="campo">
                      <label htmlFor="setup-admin-email">E-mail de acesso</label>
                      <input
                        id="setup-admin-email"
                        name="email"
                        type="email"
                        value={formAdmin.email}
                        placeholder="admin@seudominio.com.br"
                        autoComplete="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        disabled={!bancoAtivo || pendente || setupConcluidoLocal}
                        aria-invalid={errosAdmin.email ? true : undefined}
                        onChange={(e) => setFormAdmin((prev) => ({ ...prev, email: e.target.value }))}
                      />
                      {errosAdmin.email ? <small className="erro-campo" role="alert">{errosAdmin.email}</small> : null}
                    </div>
                  </div>

                  <div className="bd-col-4">
                    <div className="campo">
                      <label htmlFor="setup-admin-senha">Senha inicial</label>
                      <div className="setup-campo-senha">
                        <input
                          id="setup-admin-senha"
                          name="senha"
                          type={senhaAdminVisivel ? 'text' : 'password'}
                          value={formAdmin.senha}
                          placeholder="Mínimo 8 caracteres, letras e especial"
                          autoComplete="new-password"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          disabled={!bancoAtivo || pendente || setupConcluidoLocal}
                          aria-invalid={errosAdmin.senha ? true : undefined}
                          onChange={(e) => setFormAdmin((prev) => ({ ...prev, senha: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="mx-olho setup-olho"
                          onClick={() => setSenhaAdminVisivel((v) => !v)}
                          onMouseDown={(e) => e.preventDefault()}
                          aria-label={senhaAdminVisivel ? 'Ocultar senha inicial' : 'Mostrar senha inicial'}
                          disabled={!bancoAtivo || pendente || setupConcluidoLocal}
                        >
                          <IconeOlho riscado={senhaAdminVisivel} />
                        </button>
                      </div>
                      {errosAdmin.senha ? <small className="erro-campo" role="alert">{errosAdmin.senha}</small> : null}
                    </div>
                  </div>
                </div>
              </section>

              {diagPainel ? (
                <div className={`setup-diag setup-diag--${diagPainel.tom}`} role={diagPainel.tom === 'erro' ? 'alert' : 'status'}>
                  <strong>{diagPainel.titulo}</strong>
                  <span>{diagPainel.detalhe}</span>
                </div>
              ) : null}
            </div>

            {/* Regra F12: barra única no rodapé, botões JUNTOS, principal à esquerda */}
            <div className="rodape-pagina setup-barra-botoes" role="region" aria-label="Ações da primeira configuração">
              {bancoAtivo ? (
                <>
                  <button
                    type="button"
                    className="mx-botao"
                    disabled={pendente || setupConcluidoLocal}
                    onClick={concluirPrimeiroSuperadmin}
                  >
                    Criar Superadmin e encerrar
                  </button>
                  <button
                    type="button"
                    className="mx-botao-secundario"
                    disabled={pendente || setupConcluidoLocal}
                    onClick={() => setPainelAberto((p) => (p === 'banco' ? 'nenhum' : 'banco'))}
                  >
                    Banco de Dados
                  </button>
                  <button
                    type="button"
                    className="mx-botao-secundario"
                    disabled={pendente || setupConcluidoLocal}
                    onClick={() => setPainelAberto((p) => (p === 'smtp' ? 'nenhum' : 'smtp'))}
                  >
                    E-mail (SMTP)
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="mx-botao"
                    disabled={pendente || setupConcluidoLocal}
                    onClick={() => setPainelAberto((p) => (p === 'banco' ? 'nenhum' : 'banco'))}
                  >
                    Configurar Banco de Dados
                  </button>
                  <button
                    type="button"
                    className="mx-botao-secundario"
                    disabled={pendente || setupConcluidoLocal}
                    onClick={() => setPainelAberto((p) => (p === 'smtp' ? 'nenhum' : 'smtp'))}
                  >
                    Configurar E-mail (SMTP)
                  </button>
                  <button
                    type="button"
                    className="mx-botao-secundario"
                    disabled={!bancoAtivo || pendente || setupConcluidoLocal}
                    onClick={concluirPrimeiroSuperadmin}
                  >
                    Criar Superadmin e encerrar
                  </button>
                </>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
