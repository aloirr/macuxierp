'use client';
import type { EscopoSmtp, StatusSmtp, TlsSmtp } from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio, Dialogo, IconeOlho } from '@macuxierp/ui';
import { useState, useTransition } from 'react';
import {
  criarFormularioSmtpInicial,
  diagnosticoDeEnvioTeste,
  diagnosticoDeTesteConexao,
  formatarDataManausCurta,
  montarPayloadConfigSmtp,
  montarPayloadEnvioTesteSmtp,
  rotuloCategoriaSmtp,
  type AcoesTelaSmtp,
  type DiagnosticoSmtpVisual,
  type FormularioSmtpEstado,
} from './smtp-logica';

export interface PropsTelaSmtp {
  modo: 'plataforma' | 'setup';
  /** Quando true (embutido na aba Servidor SMTP de Plataforma › E-mail), omite o cabeçalho próprio duplicado. */
  embutido?: boolean;
  statusInicial: StatusSmtp;
  acoes: AcoesTelaSmtp;
  /** Callback opcional acionado após salvar ou marcar como pendente (ex.: atualiza o cartão na Primeira configuração). */
  aoAtualizarStatus?: (novo: StatusSmtp) => void;
  /** Callback opcional no modo `setup` para fechar a seção/voltar ao painel. */
  aoVoltar?: () => void;
  /** Estado inicial opcional de diagnóstico (para testes determinísticos SSR). */
  diagnosticoInicial?: DiagnosticoSmtpVisual | null;
}

/**
 * Painel reutilizável de Servidor SMTP — paridade 1:1 com Macuxi FDV (T-0242).
 * Usado na aba `Servidor SMTP` de `Plataforma › E-mail` (`modo="plataforma"`, `embutido`) e na `/primeira-configuracao` (`modo="setup"`).
 * - MENOS É MAIS: 2 KPIs de estado (100% horizontal, sem repetir campos editáveis) + cartão Parâmetros de envio em grade 12 colunas.
 * - Destaque oficial de campos obrigatórios (`#FFF8EB` / `#A47838` + `*` em `#A8261B`).
 * - Regra F12: barra única de botões no rodapé, juntos (ação principal à esquerda, destrutivo à direita, sem vão gigante).
 * - Zero presets não autorizados e zero exposição de senha salva.
 */
export function TelaSmtp({
  modo,
  embutido = false,
  statusInicial,
  acoes,
  aoAtualizarStatus,
  aoVoltar,
  diagnosticoInicial = null,
}: PropsTelaSmtp) {
  const [status, setStatus] = useState<StatusSmtp>(statusInicial);
  const [form, setForm] = useState<FormularioSmtpEstado>(() => criarFormularioSmtpInicial(statusInicial));
  const [senhaVisivel, setSenhaVisivel] = useState(false);
  const [errosCampos, setErrosCampos] = useState<Record<string, string>>({});
  const [diagnostico, setDiagnostico] = useState<DiagnosticoSmtpVisual | null>(diagnosticoInicial);
  const [modalPendente, setModalPendente] = useState(false);
  const [acaoAtiva, setAcaoAtiva] = useState<'salvar' | 'testar' | 'enviar' | 'pendente' | null>(null);
  const [pendente, iniciar] = useTransition();

  const ativo = status.status === 'ativo';
  const idPrefix = modo === 'setup' ? 'setup-smtp' : 'plat-smtp';

  const atualizarCampo = <K extends keyof FormularioSmtpEstado>(campo: K, valor: FormularioSmtpEstado[K]) => {
    setForm((prev) => ({ ...prev, [campo]: valor }));
    setErrosCampos((prev) => {
      if (!prev[campo]) return prev;
      const prox = { ...prev };
      delete prox[campo];
      return prox;
    });
  };

  const executarTestarConexao = () => {
    const validacao = montarPayloadConfigSmtp(form, status.tem_senha);
    if (!validacao.ok) {
      setErrosCampos(validacao.campos);
      setDiagnostico({
        tom: 'erro',
        titulo: 'Validação',
        detalhe: validacao.erro,
        categoria: 'validacao',
      });
      return;
    }
    setErrosCampos({});
    setAcaoAtiva('testar');
    iniciar(async () => {
      try {
        const res = await acoes.testarConexao(validacao.dados);
        if (!res.ok) {
          setErrosCampos(res.campos ?? {});
          setDiagnostico({ tom: 'erro', titulo: 'Falha ao testar conexão SMTP.', detalhe: res.erro });
          return;
        }
        setDiagnostico(diagnosticoDeTesteConexao(res.valor));
        setStatus((prev) => ({
          ...prev,
          ultimo_teste: {
            tipo: 'conexao',
            ok: res.valor.ok,
            categoria: res.valor.categoria,
            mensagem: res.valor.mensagem,
            em: new Date().toISOString(),
          },
        }));
      } finally {
        setAcaoAtiva(null);
      }
    });
  };

  const executarEnviarTeste = () => {
    const validacao = montarPayloadEnvioTesteSmtp(form, status.tem_senha);
    if (!validacao.ok) {
      setErrosCampos(validacao.campos);
      setDiagnostico({
        tom: 'erro',
        titulo: validacao.erro,
        detalhe: validacao.campos.destinatario ?? 'Revise os dados antes de enviar o e-mail de teste.',
        categoria: 'validacao',
      });
      return;
    }
    setErrosCampos({});
    setAcaoAtiva('enviar');
    iniciar(async () => {
      try {
        const res = await acoes.enviarTeste(validacao.dados);
        if (!res.ok) {
          setErrosCampos(res.campos ?? {});
          setDiagnostico({ tom: 'erro', titulo: 'Falha ao enviar e-mail de teste.', detalhe: res.erro });
          return;
        }
        setDiagnostico(diagnosticoDeEnvioTeste(res.valor, validacao.dados.destinatario));
        setStatus((prev) => ({
          ...prev,
          ultimo_teste: {
            tipo: 'envio',
            ok: res.valor.ok,
            categoria: res.valor.categoria,
            mensagem: res.valor.mensagem,
            em: new Date().toISOString(),
          },
        }));
      } finally {
        setAcaoAtiva(null);
      }
    });
  };

  const executarSalvar = () => {
    const validacao = montarPayloadConfigSmtp(form, status.tem_senha);
    if (!validacao.ok) {
      setErrosCampos(validacao.campos);
      setDiagnostico({
        tom: 'erro',
        titulo: 'Validação',
        detalhe: validacao.erro,
        categoria: 'validacao',
      });
      return;
    }
    setErrosCampos({});
    setAcaoAtiva('salvar');
    iniciar(async () => {
      try {
        const res = await acoes.salvar(validacao.dados);
        if (!res.ok) {
          setErrosCampos(res.campos ?? {});
          setDiagnostico({ tom: 'erro', titulo: 'Não foi possível salvar a configuração SMTP.', detalhe: res.erro });
          return;
        }
        setStatus(res.valor);
        // Zero vazamento: limpa senha da memória do input imediatamente após salvar
        setForm((prev) => ({
          ...prev,
          host: res.valor.host ?? prev.host,
          porta: res.valor.porta !== undefined ? String(res.valor.porta) : prev.porta,
          tls: res.valor.tls ?? prev.tls,
          usuario: res.valor.usuario ?? prev.usuario,
          senha: '',
          remetente: res.valor.remetente ?? prev.remetente,
          escopo: res.valor.escopo,
        }));
        setSenhaVisivel(false);
        setDiagnostico({
          tom: 'ok',
          titulo: 'Configuração SMTP salva e ativada.',
          detalhe: 'Envio transacional ativo.',
          categoria: 'ok',
        });
        aoAtualizarStatus?.(res.valor);
      } finally {
        setAcaoAtiva(null);
      }
    });
  };

  const confirmarDeixarPendente = () => {
    setModalPendente(false);
    setErrosCampos({});
    setAcaoAtiva('pendente');
    iniciar(async () => {
      try {
        const res = await acoes.deixarPendente();
        if (!res.ok) {
          setDiagnostico({ tom: 'erro', titulo: 'Não foi possível marcar SMTP como pendente.', detalhe: res.erro });
          return;
        }
        setStatus(res.valor);
        setForm((prev) => ({ ...prev, senha: '' }));
        setSenhaVisivel(false);
        setDiagnostico({
          tom: 'aviso',
          titulo: 'E-mail marcado como pendente.',
          detalhe: 'O sistema opera normalmente; ações que dependem de e-mail exibem aviso até o SMTP ser ativado.',
        });
        aoAtualizarStatus?.(res.valor);
      } finally {
        setAcaoAtiva(null);
      }
    });
  };

  const subtextoUltimoTeste = status.ultimo_teste
    ? status.ultimo_teste.ok && status.ultimo_teste.categoria === 'ok'
      ? 'Sucesso'
      : `${rotuloCategoriaSmtp(status.ultimo_teste.categoria)} · ${status.ultimo_teste.ok ? 'sucesso' : 'falha'}`
    : null;

  return (
    <div className="bd-pagina" data-tela-smtp={modo}>
      {!embutido ? (
        <div className="bd-topo">
          <div>
            {modo === 'plataforma' ? <h1>Servidor SMTP</h1> : <h2>Servidor SMTP</h2>}
          </div>
        </div>
      ) : null}

      {/* 2 KPIs de estado ocupando 100% da largura horizontal (MENOS É MAIS — zero repetição dos campos abaixo) */}
      <section className="bd-grade-kpi-2" aria-label="Estado do servidor SMTP">
        <div className="bd-kpi">
          <span className="bd-kpi-rotulo">Status do envio</span>
          <span className="bd-kpi-valor">{ativo ? 'Ativo' : 'Pendente'}</span>
        </div>

        <div className="bd-kpi">
          <span className="bd-kpi-rotulo">Último teste</span>
          <span className="bd-kpi-valor">{formatarDataManausCurta(status.ultimo_teste?.em)}</span>
          {subtextoUltimoTeste ? <span className="bd-kpi-sub">{subtextoUltimoTeste}</span> : null}
        </div>
      </section>

      {/* Formulário em grade de 12 colunas (100% horizontal) */}
      <section className="bd-cartao" aria-label="Parâmetros de envio">
        <div className="bd-cartao-topo">
          <h2>Parâmetros de envio</h2>
        </div>
        <div className="bd-grade-12">
          <div className="bd-col-5">
            <div className="campo">
              <label htmlFor={`${idPrefix}-host`}>
                Servidor<AsteriscoObrigatorio />
              </label>
              <input
                id={`${idPrefix}-host`}
                name="host"
                type="text"
                required
                aria-required="true"
                value={form.host}
                placeholder="Ex.: smtp.provedor.com"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={pendente}
                aria-invalid={errosCampos.host ? true : undefined}
                onChange={(e) => atualizarCampo('host', e.target.value)}
              />
              {errosCampos.host ? (
                <small className="erro-campo" role="alert">{errosCampos.host}</small>
              ) : null}
            </div>
          </div>

          <div className="bd-col-2">
            <div className="campo">
              <label htmlFor={`${idPrefix}-porta`}>
                Porta<AsteriscoObrigatorio />
              </label>
              <input
                id={`${idPrefix}-porta`}
                name="porta"
                type="text"
                inputMode="numeric"
                required
                aria-required="true"
                value={form.porta}
                placeholder="587 ou 465"
                autoComplete="off"
                disabled={pendente}
                aria-invalid={errosCampos.porta ? true : undefined}
                onChange={(e) => atualizarCampo('porta', e.target.value)}
              />
              {errosCampos.porta ? (
                <small className="erro-campo" role="alert">{errosCampos.porta}</small>
              ) : null}
            </div>
          </div>

          <div className="bd-col-2">
            <div className="campo">
              <label htmlFor={`${idPrefix}-tls`}>
                Segurança<AsteriscoObrigatorio />
              </label>
              <select
                id={`${idPrefix}-tls`}
                name="tls"
                required
                aria-required="true"
                value={form.tls}
                disabled={pendente}
                onChange={(e) => atualizarCampo('tls', e.target.value as TlsSmtp)}
              >
                <option value="starttls">STARTTLS</option>
                <option value="tls">TLS implícito</option>
              </select>
            </div>
          </div>

          <div className="bd-col-3">
            <div className="campo">
              <label htmlFor={`${idPrefix}-escopo`}>
                Escopo<AsteriscoObrigatorio />
              </label>
              <select
                id={`${idPrefix}-escopo`}
                name="escopo"
                required
                aria-required="true"
                value={form.escopo}
                disabled={pendente}
                onChange={(e) => atualizarCampo('escopo', e.target.value as EscopoSmtp)}
              >
                <option value="produto">Somente este produto</option>
                <option value="ambos">ERP e FDV</option>
              </select>
            </div>
          </div>

          <div className="bd-col-4">
            <div className="campo">
              <label htmlFor={`${idPrefix}-usuario`}>Usuário</label>
              <input
                id={`${idPrefix}-usuario`}
                name="usuario"
                type="text"
                value={form.usuario}
                placeholder="Usuário ou chave SMTP"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={pendente}
                aria-invalid={errosCampos.usuario ? true : undefined}
                onChange={(e) => atualizarCampo('usuario', e.target.value)}
              />
              {errosCampos.usuario ? (
                <small className="erro-campo" role="alert">{errosCampos.usuario}</small>
              ) : null}
            </div>
          </div>

          <div className="bd-col-4">
            <div className="campo">
              <label htmlFor={`${idPrefix}-senha`}>Senha</label>
              <div className="setup-campo-senha">
                <input
                  id={`${idPrefix}-senha`}
                  name="senha"
                  type={senhaVisivel ? 'text' : 'password'}
                  value={form.senha}
                  placeholder={status.tem_senha ? 'Deixe vazio para manter a senha atual' : 'Senha ou chave SMTP'}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={pendente}
                  aria-invalid={errosCampos.senha ? true : undefined}
                  onChange={(e) => atualizarCampo('senha', e.target.value)}
                />
                <button
                  type="button"
                  className="mx-olho setup-olho"
                  onClick={() => setSenhaVisivel((v) => !v)}
                  onMouseDown={(e) => e.preventDefault()}
                  aria-label={senhaVisivel ? 'Ocultar senha SMTP' : 'Mostrar senha SMTP'}
                  disabled={pendente}
                >
                  <IconeOlho riscado={senhaVisivel} />
                </button>
              </div>
              {errosCampos.senha ? (
                <small className="erro-campo" role="alert">{errosCampos.senha}</small>
              ) : null}
            </div>
          </div>

          <div className="bd-col-4">
            <div className="campo">
              <label htmlFor={`${idPrefix}-remetente`}>
                Remetente<AsteriscoObrigatorio />
              </label>
              <input
                id={`${idPrefix}-remetente`}
                name="remetente"
                type="text"
                required
                aria-required="true"
                value={form.remetente}
                placeholder="Macuxi <nao-responda@seudominio.com.br>"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={pendente}
                aria-invalid={errosCampos.remetente ? true : undefined}
                onChange={(e) => atualizarCampo('remetente', e.target.value)}
              />
              {errosCampos.remetente ? (
                <small className="erro-campo" role="alert">{errosCampos.remetente}</small>
              ) : null}
            </div>
          </div>

          <div className="bd-col-12">
            <div className="campo">
              <label htmlFor={`${idPrefix}-destinatario`}>Destinatário para e-mail de teste</label>
              <input
                id={`${idPrefix}-destinatario`}
                name="destinatario"
                type="email"
                value={form.destinatario}
                placeholder="destino-teste@seudominio.com.br"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={pendente}
                aria-invalid={errosCampos.destinatario ? true : undefined}
                onChange={(e) => atualizarCampo('destinatario', e.target.value)}
              />
              {errosCampos.destinatario ? (
                <small className="erro-campo" role="alert">{errosCampos.destinatario}</small>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Diagnóstico claro (exibido somente quando há retorno real de validação, teste ou salvamento) */}
      {diagnostico ? (
        <div
          className={`setup-diag setup-diag--${diagnostico.tom}`}
          role={diagnostico.tom === 'erro' ? 'alert' : 'status'}
          data-diag-smtp={diagnostico.categoria ?? diagnostico.tom}
        >
          <strong>{diagnostico.titulo}</strong>
          <span>{diagnostico.detalhe}</span>
        </div>
      ) : null}

      {/* Regra F12: barra única no rodapé, botões JUNTOS sem vão gigante, ação principal à esquerda e destrutivo à direita */}
      <div className="rodape-pagina setup-barra-botoes" role="region" aria-label="Ações do Servidor SMTP">
        <button type="button" className="mx-botao" disabled={pendente} onClick={executarSalvar}>
          {acaoAtiva === 'salvar' ? 'Salvando…' : 'Salvar'}
        </button>
        <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={executarTestarConexao}>
          {acaoAtiva === 'testar' ? 'Testando…' : 'Testar conexão'}
        </button>
        <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={executarEnviarTeste}>
          {acaoAtiva === 'enviar' ? 'Enviando…' : 'Enviar teste'}
        </button>
        {aoVoltar ? (
          <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={aoVoltar}>
            Voltar ao painel
          </button>
        ) : null}
        <button
          type="button"
          className="mx-botao-destrutivo"
          disabled={pendente}
          onClick={() => setModalPendente(true)}
        >
          {acaoAtiva === 'pendente' ? 'Marcando…' : 'Deixar pendente'}
        </button>
      </div>

      {modalPendente ? (
        <Dialogo
          titulo="Deixar servidor SMTP pendente?"
          aoFechar={() => setModalPendente(false)}
          rodape={
            <div className="setup-barra-botoes">
              <button type="button" className="mx-botao-destrutivo" disabled={pendente} onClick={confirmarDeixarPendente}>
                Confirmar e deixar pendente
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setModalPendente(false)}>
                Cancelar
              </button>
            </div>
          }
        >
          <p>
            O envio transacional ficará desativado até que um servidor SMTP seja salvo novamente. O acesso ao sistema continua liberado.
          </p>
        </Dialogo>
      ) : null}
    </div>
  );
}
