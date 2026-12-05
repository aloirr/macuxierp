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
  Abas,
  CampoSenha,
  Chip,
  Dialogo,
  ResultadoAcao,
  TabelaDensa,
  useResultado,
  type ColunaTabela,
} from '@macuxierp/ui';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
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
  formatarBackupCurto,
  formatarBytes,
  formatarDataManaus,
  formatarDuracao,
  formatarInteiro,
  rotuloPrivilegioPapel,
  type FormularioDestinoBanco,
} from './formatar';

type AcaoModal = 'copiar' | 'ativar' | 'reverter' | null;

function novaChaveIdempotencia(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export interface PropsTelaBancoDados {
  statusInicial: StatusBancoResposta;
}

/**
 * Plataforma › Banco de Dados (Frente D, ADR 0028, simulações 01..04 aprovadas em 05/12/2026):
 * - Aba Monitoramento: 4 KPIs largura total (`MENOS É MAIS`), Tabela Modelo 1 de Maiores tabelas/schemas,
 *   Tabela Modelo 1 de Papéis do PostgreSQL e barra única no rodapé com `Atualizar`.
 * - Aba Configurar e trocar servidor: aviso curto de prevalência sobre Secrets do GitHub, formulário em grade 12 colunas
 *   (sem presets), progresso assíncrono em 4 etapas do `Copiar banco atual → novo banco` + mini-tabela `Conferência pós-cópia`,
 *   modal de confirmação forte (Senha + 2FA/TOTP + sobrescrita explícita) e barra única no rodapé com os 5 botões juntos.
 * - ZERO badge verde (selo só na exceção), ZERO cor literal, ZERO presets.
 */
export function TelaBancoDados({ statusInicial }: PropsTelaBancoDados) {
  const [status, setStatus] = useState<StatusBancoResposta>(statusInicial);
  const [abaAtiva, setAbaAtiva] = useState<string>('monitoramento');
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  const [form, setForm] = useState<FormularioDestinoBanco>(() => ({
    host: '',
    porta: '5432',
    banco: statusInicial.servidor.banco || 'macuxierp',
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
  const [progressoCopia, setProgressoCopia] = useState<ProgressoOperacaoBanco | null>(null);

  // Modal de confirmação forte (Senha + 2FA/TOTP + sobrescrita explícita)
  const [modalAcao, setModalAcao] = useState<AcaoModal>(null);
  const [senhaAdminVisivel, setSenhaAdminVisivel] = useState(false);
  const [senhaMaster, setSenhaMaster] = useState('');
  const [senhaMasterVisivel, setSenhaMasterVisivel] = useState(false);
  const [codigoTotp, setCodigoTotp] = useState('');
  const [confirmarSobrescrita, setConfirmarSobrescrita] = useState(false);
  const [forcarAvisoSobrescrita, setForcarAvisoSobrescrita] = useState(false);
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
  // Trava: Ativar só habilita após Testar conexão ou Copiar bem-sucedido para os parâmetros atuais (e sem cópia falhada/em andamento)
  const podeAtivar = testeValidoAtual && !copiaEmAndamento && (progressoCopia === null || copiaConcluidaAtual);
  const destinoTemDados = forcarAvisoSobrescrita || Boolean(testeValidoAtual && operacaoValidada.diagnostico.destino_tem_dados);

  const atualizarCampo = (campo: keyof FormularioDestinoBanco, valor: string) => {
    setForm((prev) => ({ ...prev, [campo]: valor }));
    setErrosCampos((prev) => {
      if (!prev[campo] && !prev[`destino.${campo}`]) return prev;
      const prox = { ...prev };
      delete prox[campo];
      delete prox[`destino.${campo}`];
      return prox;
    });
  };

  const montarPayloadDestino = () => ({
    host: form.host.trim(),
    porta: Number(form.porta || 5432),
    banco: form.banco.trim(),
    volume_gib: Number(form.volume_gib || 20),
    admin_usuario: form.admin_usuario.trim(),
    admin_senha: form.admin_senha,
    ...(form.ca_pem.trim() ? { ca_pem: form.ca_pem.trim() } : {}),
  });

  // Polling assíncrono das 4 etapas do `Copiar banco atual → novo banco`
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
            mostrar(resultadoSucesso('Cópia concluída e conferida. Pronto para ativar o novo banco.'));
          } else if (r.valor.status === 'falhou') {
            mostrar(resultadoErro(r.valor.erro_mensagem || 'A cópia falhou. O banco atual permanece intacto.'));
          }
        }
      });
    }, 2000);
    return () => {
      ativo = false;
      clearInterval(timer);
    };
  }, [copiaEmAndamento, progressoCopia, mostrar]);

  const atualizarLeitura = useCallback(() => {
    limpar();
    iniciar(async () => {
      const r = await atualizarStatusBancoAcao();
      if (r.ok) {
        setStatus(r.valor);
        mostrar(resultadoSucesso('Leitura atualizada.'));
      } else {
        mostrar(resultadoErro(r.erro));
      }
    });
  }, [limpar, mostrar]);

  const executarTestar = () => {
    limpar();
    setErrosCampos({});
    setForcarAvisoSobrescrita(false);
    iniciar(async () => {
      const r = await testarBancoAcao({ destino: montarPayloadDestino(), modo_preparo: 'completo' });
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

  const executarPreparar = () => {
    if (!testeValidoAtual) return;
    limpar();
    chaveIdemRef.current = novaChaveIdempotencia();
    iniciar(async () => {
      const r = await prepararBancoAcao(
        {
          operacao_id: operacaoValidada.operacaoId,
          destino: montarPayloadDestino(),
          modo_preparo: 'superadmin',
        },
        chaveIdemRef.current,
      );
      if (!r.ok) {
        setErrosCampos(r.campos);
        mostrar(resultadoErro(r.erro));
        return;
      }
      mostrar(resultadoSucesso('Novo banco preparado com migrações, papéis e conta Superadmin.'));
    });
  };

  const abrirModal = (acao: Exclude<AcaoModal, null>) => {
    setModalAcao(acao);
    setSenhaMaster('');
    setSenhaMasterVisivel(false);
    setCodigoTotp('');
    setConfirmarSobrescrita(false);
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

  const confirmarModal = () => {
    if (!modalAcao) return;
    setErroModal(null);
    const totpLimpo = codigoTotp.replace(/\s+/g, '');
    if (!senhaMaster || !/^\d{6}$/.test(totpLimpo)) {
      setErroModal('Informe sua senha atual e o código 2FA (6 dígitos).');
      return;
    }
    if (modalAcao === 'copiar' && destinoTemDados && !confirmarSobrescrita) {
      setErroModal('Marque a confirmação de sobrescrita para continuar.');
      return;
    }

    iniciar(async () => {
      if (modalAcao === 'copiar' && testeValidoAtual) {
        const r = await copiarBancoAcao(
          {
            operacao_id: operacaoValidada.operacaoId,
            destino: montarPayloadDestino(),
            confirmar_sobrescrita: confirmarSobrescrita,
            senha_master: senhaMaster,
            codigo_totp: totpLimpo,
          },
          chaveIdemRef.current,
        );
        if (!r.ok) {
          if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          if ('exigeSobrescrita' in r && r.exigeSobrescrita) setForcarAvisoSobrescrita(true);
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
        const r = await ativarBancoAcao(
          {
            operacao_id: operacaoValidada.operacaoId,
            destino: montarPayloadDestino(),
            senha_master: senhaMaster,
            codigo_totp: totpLimpo,
          },
          chaveIdemRef.current,
        );
        if (!r.ok) {
          if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          setErroModal(r.erro);
          return;
        }
        setModalAcao(null);
        setSenhaMaster('');
        setCodigoTotp('');
        // Nunca manter senha admin em memória após ativação
        setForm((prev) => ({ ...prev, admin_senha: '' }));
        setOperacaoValidada(null);
        const st = await atualizarStatusBancoAcao();
        if (st.ok) setStatus(st.valor);
        setAbaAtiva('monitoramento');
        mostrar(resultadoSucesso(`Novo banco ativado (${r.valor.host}:${r.valor.porta} · ${r.valor.banco}).`));
        return;
      }

      if (modalAcao === 'reverter') {
        const r = await reverterBancoAcao(
          { senha_master: senhaMaster, codigo_totp: totpLimpo },
          chaveIdemRef.current,
        );
        if (!r.ok) {
          if (r.chaveNova) chaveIdemRef.current = novaChaveIdempotencia();
          setErroModal(r.erro);
          return;
        }
        setModalAcao(null);
        setSenhaMaster('');
        setCodigoTotp('');
        const st = await atualizarStatusBancoAcao();
        if (st.ok) setStatus(st.valor);
        setAbaAtiva('monitoramento');
        mostrar(resultadoSucesso(`Banco anterior restaurado (${r.valor.host}:${r.valor.porta} · ${r.valor.banco}).`));
      }
    });
  };

  // Colunas da Tabela Modelo 1: Maiores tabelas / schemas
  const colunasTabelas = useMemo<ColunaTabela<MaiorTabelaBanco>[]>(
    () => [
      { id: 'schema', titulo: 'Schema', celula: (l) => <span className="bd-codigo">{l.schema}</span> },
      { id: 'tabela', titulo: 'Tabela', celula: (l) => <span className="bd-codigo">{l.tabela}</span> },
      { id: 'tamanho', titulo: 'Tamanho', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarBytes(l.tamanho_bytes)}</span> },
      { id: 'linhas', titulo: 'Linhas estimadas', tipo: 'numero', celula: (l) => <span className="bd-num">{formatarInteiro(l.linhas_estimadas)}</span> },
    ],
    [],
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
        <button type="button" className="mx-botao-primario" disabled={pendente} onClick={atualizarLeitura}>
          {pendente ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
    </>
  );

  const abaTrocar = (
    <>
      <div className="bd-aviso-prevalencia" role="note">
        A configuração salva na VM prevalece sobre os Secrets do GitHub em deploys futuros.
      </div>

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
          <div className="campo bd-col-5">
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

          <div className="campo bd-col-3">
            <label htmlFor="bd-banco">Nome do banco</label>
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

          <div className="campo bd-col-6">
            <label htmlFor="bd-usuario">Usuário admin</label>
            <input
              id="bd-usuario"
              type="text"
              value={form.admin_usuario}
              onChange={(e) => atualizarCampo('admin_usuario', e.target.value)}
              autoComplete="off"
            />
            {erroDe('admin_usuario') && <span className="erro-campo">{erroDe('admin_usuario')}</span>}
          </div>

          <div className="campo bd-col-6">
            <CampoSenha
              id="bd-senha"
              rotulo="Senha admin"
              valor={form.admin_senha}
              aoMudar={(v) => atualizarCampo('admin_senha', v)}
              visivel={senhaAdminVisivel}
              aoAlternar={() => setSenhaAdminVisivel((v) => !v)}
              finalidade="criacao"
              erro={erroDe('admin_senha')}
            />
          </div>

          <div className="campo bd-col-12">
            <label htmlFor="bd-ca">Certificado CA PEM (opcional)</label>
            <textarea
              id="bd-ca"
              rows={3}
              className="bd-textarea-ca"
              value={form.ca_pem}
              onChange={(e) => atualizarCampo('ca_pem', e.target.value)}
              placeholder="-----BEGIN CERTIFICATE-----"
            />
            {erroDe('ca_pem') && <span className="erro-campo">{erroDe('ca_pem')}</span>}
          </div>
        </div>
      </section>

      {progressoCopia && (
        <section className="bd-cartao" aria-live="polite">
          <div className="bd-cartao-topo">
            <h2>Copiar banco atual → novo banco</h2>
            <span className="bd-cartao-meta">
              {progressoCopia.status === 'concluida'
                ? `Concluída em ${formatarDuracao(progressoCopia.duracao_ms)} · pronto para ativar`
                : progressoCopia.status === 'em_andamento'
                  ? `Em andamento · etapa ${progressoCopia.etapa_atual}/4`
                  : <Chip tom="erro">Falhou</Chip>}
            </span>
          </div>

          <div className="bd-etapas">
            {progressoCopia.etapas.map((etapa) => (
              <div
                key={etapa.numero}
                className={`bd-etapa ${etapa.status === 'falhou' ? 'bd-etapa--erro' : ''}`}
              >
                <span className="bd-etapa-num" aria-hidden="true">
                  {etapa.numero}
                </span>
                <div className="bd-etapa-texto">
                  <strong>{etapa.titulo}</strong>
                  <span>{etapa.detalhe ?? (etapa.status === 'pendente' ? 'Aguardando' : etapa.status)}</span>
                </div>
              </div>
            ))}
          </div>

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
          disabled={pendente || copiaEmAndamento || !form.host.trim() || !form.admin_usuario.trim() || !form.admin_senha}
          onClick={executarTestar}
        >
          Testar conexão
        </button>

        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente || copiaEmAndamento || !testeValidoAtual}
          onClick={executarPreparar}
        >
          Preparar novo banco
        </button>

        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente || copiaEmAndamento || !testeValidoAtual}
          onClick={() => abrirModal('copiar')}
        >
          Copiar banco atual → novo banco
        </button>

        <button
          type="button"
          className="mx-botao-primario"
          disabled={pendente || !podeAtivar}
          onClick={() => abrirModal('ativar')}
        >
          Ativar novo banco
        </button>

        {status.reversao_disponivel && (
          <button
            type="button"
            className="mx-botao-secundario botao-perigo-contorno rodape-destrutivo"
            disabled={pendente || copiaEmAndamento}
            onClick={() => abrirModal('reverter')}
          >
            Reverter para banco anterior
          </button>
        )}
      </div>
    </>
  );

  const tituloModal =
    modalAcao === 'copiar'
      ? 'Copiar banco atual → novo banco'
      : modalAcao === 'ativar'
        ? 'Ativar novo banco'
        : 'Reverter para banco anterior';

  const rotuloConfirmarModal =
    modalAcao === 'copiar'
      ? 'Confirmar e copiar'
      : modalAcao === 'ativar'
        ? 'Confirmar e ativar'
        : 'Confirmar e reverter';

  return (
    <div className="bd-pagina">
      <nav className="bd-trilha" aria-label="Caminho">
        <Link href="/plataforma">Plataforma</Link>
        <span aria-hidden="true">›</span>
        <span>Banco de Dados</span>
      </nav>

      <div className="bd-topo">
        <h1>Banco de Dados</h1>
        <span className="bd-atualizado">Atualizado em {formatarDataManaus(status.atualizado_em_utc)}</span>
      </div>

      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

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
                disabled={
                  pendente ||
                  !senhaMaster ||
                  !/^\d{6}$/.test(codigoTotp.replace(/\s+/g, '')) ||
                  (modalAcao === 'copiar' && destinoTemDados && !confirmarSobrescrita)
                }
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
            <div className="bd-modal-resumo">
              <div>
                <strong>Origem:</strong>{' '}
                <span className="bd-num">
                  {status.servidor.host}:{status.servidor.porta} · {status.servidor.banco} (
                  {formatarBytes(status.uso.tamanho_bytes, 1)})
                </span>
              </div>
              <div>
                <strong>Destino:</strong>{' '}
                <span className="bd-num">
                  {modalAcao === 'reverter' && status.banco_anterior
                    ? `${status.banco_anterior.host}:${status.banco_anterior.porta} · ${status.banco_anterior.banco}`
                    : `${form.host.trim()}:${form.porta.trim() || '5432'} · ${form.banco.trim()} (${form.volume_gib || '20'} GiB)`}
                </span>
              </div>
              {modalAcao === 'ativar' && (
                <div>Rollback automático em até 30 s caso a saúde da API falhe após a virada.</div>
              )}
            </div>

            {modalAcao === 'copiar' && destinoTemDados && (
              <>
                <div className="bd-aviso-prevalencia" role="alert">
                  <strong>O banco de destino já contém dados — confirme a sobrescrita</strong>
                  <div>Os dados existentes no destino serão substituídos. O banco atual permanece intacto.</div>
                </div>
                <label className="bd-checkbox-sobrescrita">
                  <input
                    type="checkbox"
                    checked={confirmarSobrescrita}
                    onChange={(e) => setConfirmarSobrescrita(e.target.checked)}
                  />
                  <span>Confirmo que desejo sobrescrever os dados existentes no banco de destino.</span>
                </label>
              </>
            )}

            <div className="bd-modal-auth">
              <div className="campo">
                <CampoSenha
                  id="bd-modal-senha"
                  rotulo="Senha atual"
                  valor={senhaMaster}
                  aoMudar={setSenhaMaster}
                  visivel={senhaMasterVisivel}
                  aoAlternar={() => setSenhaMasterVisivel((v) => !v)}
                  finalidade="entrada"
                />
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
