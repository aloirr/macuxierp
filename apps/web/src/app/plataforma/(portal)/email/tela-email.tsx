'use client';
import {
  SENHA_INICIAL_CONTA_MAIL,
  type CaixaCompartilhadaMail,
  type ContaMail,
  type EventoEntregaMail,
  type PainelEmailPlataformaResposta,
} from '@macuxierp/platform-sdk';
import {
  Abas,
  CampoSenha,
  Chip,
  Dialogo,
  MenuAcoes,
  ResultadoAcao,
  TabelaDensa,
  useResultado,
  type ColunaTabela,
} from '@macuxierp/ui';
import { useMemo, useState, useTransition } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  atualizarCaixaEmailAcao,
  atualizarContaEmailAcao,
  criarCaixaEmailAcao,
  criarContaEmailAcao,
  definirMembrosCaixaEmailAcao,
  listarEntregasEmailAcao,
  recarregarPainelEmailAcao,
  redefinirSenhaContaEmailAcao,
  revogarChavesResendEmailAcao,
  salvarAssinaturaPadraoEmailAcao,
  salvarConfigResendEmailAcao,
  testarConexaoResendEmailAcao,
} from './acoes';
import {
  CampoAssinaturaEmail,
  extrairImagemAssinaturaHtml,
  montarAssinaturaHtml,
} from './campo-assinatura';

export interface PropsTelaEmailPlataforma {
  painelInicial: PainelEmailPlataformaResposta;
}

function formatarDataManaus(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(d)
    .replace(',', '');
}

function formatarInteiro(n: number): string {
  return new Intl.NumberFormat('pt-BR').format(n);
}

function textoCurtoRemetente(email: string): string {
  const idx = email.indexOf('@');
  return idx > 0 ? `${email.slice(0, idx + 1)}` : email;
}

/**
 * Plataforma › E-mail (Frente E, ADR 0029 — fiel às simulações 01 e 02 aprovadas em 05/12/2026):
 * - 3 abas (`Contas e caixas`, `Domínio e Resend`, `Entregas`) com sublinhado Azul Noite (`@macuxierp/ui`).
 * - Tabelas Modelo 1 (`<TabelaDensa>` + `<MenuAcoes>`), selo apenas na exceção (zero badge verde decorativo).
 * - Barra única de botões no rodapé (ação principal à esquerda, destrutivo à direita) usando classes `mx-botao*`.
 * - Zero cor literal fora de tokens `--mx-*`.
 */
export function TelaEmailPlataforma({ painelInicial }: PropsTelaEmailPlataforma) {
  const [painel, setPainel] = useState<PainelEmailPlataformaResposta>(painelInicial);
  const [aba, setAba] = useState<string>('contas');
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  // Estado do formulário Domínio e Resend
  const [dominio, setDominio] = useState(painelInicial.config.dominio || 'macuxifdv.com.br');
  const [apiKey, setApiKey] = useState('');
  const [apiKeyVisivel, setApiKeyVisivel] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookVisivel, setWebhookVisivel] = useState(false);
  const [avisoEmail, setAvisoEmail] = useState(painelInicial.config.aviso_externo_email ?? '');

  // Estado da aba Entregas
  const [entregas, setEntregas] = useState<EventoEntregaMail[]>(painelInicial.ultimos_eventos);
  const [filtroTipo, setFiltroTipo] = useState<string>('');
  const [filtroBusca, setFiltroBusca] = useState<string>('');

  // Modais de contas
  const [modalNovaConta, setModalNovaConta] = useState(false);
  const [novaContaNome, setNovaContaNome] = useState('');
  const [novaContaLocal, setNovaContaLocal] = useState('');
  const [novaContaEmailSecundario, setNovaContaEmailSecundario] = useState('');
  const [novaContaAssinatura, setNovaContaAssinatura] = useState('');
  const [novaContaImagem, setNovaContaImagem] = useState<string | null>(null);

  const [contaEditando, setContaEditando] = useState<ContaMail | null>(null);
  const [editContaNome, setEditContaNome] = useState('');
  const [editContaEmailSecundario, setEditContaEmailSecundario] = useState('');
  const [editContaAssinatura, setEditContaAssinatura] = useState('');
  const [editContaImagem, setEditContaImagem] = useState<string | null>(null);

  const [senhaGeradaModal, setSenhaGeradaModal] = useState<{
    origem: 'criacao' | 'redefinicao';
    email: string;
    emailSecundario?: string | null;
    senha: string;
  } | null>(null);
  const [senhaCopiada, setSenhaCopiada] = useState(false);

  // Modais de caixas compartilhadas
  const [modalNovaCaixa, setModalNovaCaixa] = useState(false);
  const [novaCaixaNome, setNovaCaixaNome] = useState('');
  const [novaCaixaLocal, setNovaCaixaLocal] = useState('');
  const [novaCaixaAssinaturaNome, setNovaCaixaAssinaturaNome] = useState('');
  const [novaCaixaAssinatura, setNovaCaixaAssinatura] = useState('');
  const [novaCaixaImagem, setNovaCaixaImagem] = useState<string | null>(null);
  const [novaCaixaMembros, setNovaCaixaMembros] = useState<string[]>([]);

  const [caixaEditando, setCaixaEditando] = useState<CaixaCompartilhadaMail | null>(null);
  const [editCaixaNome, setEditCaixaNome] = useState('');
  const [editCaixaAssinaturaNome, setEditCaixaAssinaturaNome] = useState('');
  const [editCaixaAssinatura, setEditCaixaAssinatura] = useState('');
  const [editCaixaImagem, setEditCaixaImagem] = useState<string | null>(null);

  const [caixaMembrosModal, setCaixaMembrosModal] = useState<CaixaCompartilhadaMail | null>(null);
  const [membrosSelecionados, setMembrosSelecionados] = useState<Record<string, 'envio' | 'leitura'>>({});

  // Modal de assinatura padrão institucional
  const [modalAssinatura, setModalAssinatura] = useState(false);
  const [assinaturaPadrao, setAssinaturaPadrao] = useState(painelInicial.config.assinatura_padrao_texto);
  const [assinaturaPadraoImagem, setAssinaturaPadraoImagem] = useState<string | null>(
    extrairImagemAssinaturaHtml(painelInicial.config.assinatura_padrao_html),
  );

  const [modalRevogar, setModalRevogar] = useState(false);

  const recarregar = async () => {
    const r = await recarregarPainelEmailAcao();
    if (r.ok) {
      setPainel(r.valor);
      setEntregas(r.valor.ultimos_eventos);
      setDominio(r.valor.config.dominio || 'macuxifdv.com.br');
      setAvisoEmail(r.valor.config.aviso_externo_email ?? '');
      setAssinaturaPadrao(r.valor.config.assinatura_padrao_texto);
      setAssinaturaPadraoImagem(extrairImagemAssinaturaHtml(r.valor.config.assinatura_padrao_html));
    }
  };

  const abrirModalAssinaturaPadrao = () => {
    setAssinaturaPadrao(painel.config.assinatura_padrao_texto);
    setAssinaturaPadraoImagem(extrairImagemAssinaturaHtml(painel.config.assinatura_padrao_html));
    setModalAssinatura(true);
  };

  const copiarSenhaModal = async () => {
    if (!senhaGeradaModal) return;
    try {
      await navigator.clipboard.writeText(senhaGeradaModal.senha);
      setSenhaCopiada(true);
    } catch {
      setSenhaCopiada(false);
    }
  };

  const contasAtivas = useMemo(() => painel.contas.filter((c) => c.ativa).length, [painel.contas]);
  const pctHoje = Math.min(100, Math.round((painel.metricas.envios_hoje / Math.max(1, painel.config.limite_diario)) * 100));
  const pctMes = Math.min(100, Math.round((painel.metricas.envios_mes / Math.max(1, painel.config.limite_mensal)) * 100));
  const taxaEntrega = useMemo(() => {
    const total = painel.metricas.entregues_30d + painel.metricas.bounces_30d;
    if (total === 0) return '100,0%';
    return `${((painel.metricas.entregues_30d / total) * 100).toFixed(1).replace('.', ',')}%`;
  }, [painel.metricas]);

  const colunasContas: ColunaTabela<ContaMail>[] = [
    { id: 'nome', titulo: 'Nome', celula: (c) => <strong>{c.nome}</strong> },
    { id: 'email', titulo: 'E-mail', celula: (c) => <span className="bd-codigo">{c.email}</span> },
    {
      id: 'email_secundario',
      titulo: 'E-mail secundário',
      celula: (c) => (c.email_secundario ? <span className="bd-codigo">{c.email_secundario}</span> : '—'),
    },
    {
      id: 'totp',
      titulo: '2FA',
      celula: (c) => {
        if (c.totp_status === 'pendente') return <Chip tom="aviso">• Pendente</Chip>;
        return c.totp_status === 'ativo' ? 'Ativo' : 'Desligado';
      },
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (c) => (c.ativa ? 'Ativa' : <Chip tom="neutro">• Inativa</Chip>),
    },
    {
      id: 'acoes',
      titulo: '',
      celula: (c) => (
        <MenuAcoes
          rotuloLinha={c.nome}
          acoes={[
            {
              chave: 'editar',
              rotulo: 'Editar',
              aoAcionar: () => {
                setContaEditando(c);
                setEditContaNome(c.nome);
                setEditContaEmailSecundario(c.email_secundario ?? '');
                setEditContaAssinatura(c.assinatura_texto);
                setEditContaImagem(extrairImagemAssinaturaHtml(c.assinatura_html));
              },
            },
            {
              chave: 'redefinir-senha',
              rotulo: 'Redefinir senha',
              aoAcionar: () => {
                iniciar(async () => {
                  const r = await redefinirSenhaContaEmailAcao(c.id, {});
                  if (!r.ok) {
                    mostrar(resultadoErro(r.erro));
                    return;
                  }
                  setSenhaCopiada(false);
                  setSenhaGeradaModal({
                    origem: 'redefinicao',
                    email: c.email,
                    emailSecundario: c.email_secundario ?? null,
                    senha: r.valor.senha_temporaria,
                  });
                  mostrar(resultadoSucesso('Senha temporária gerada.'));
                  await recarregar();
                });
              },
            },
            {
              chave: 'situacao',
              rotulo: c.ativa ? 'Inativar' : 'Reativar',
              perigo: c.ativa,
              aoAcionar: () => {
                iniciar(async () => {
                  const r = await atualizarContaEmailAcao(c.id, { ativa: !c.ativa });
                  if (!r.ok) {
                    mostrar(resultadoErro(r.erro));
                    return;
                  }
                  mostrar(resultadoSucesso(c.ativa ? 'Conta inativada.' : 'Conta reativada.'));
                  await recarregar();
                });
              },
            },
          ]}
        />
      ),
    },
  ];

  const colunasCaixas: ColunaTabela<CaixaCompartilhadaMail>[] = [
    { id: 'caixa', titulo: 'Caixa', celula: (cx) => <strong>{cx.email}</strong> },
    {
      id: 'membros',
      titulo: 'Membros',
      celula: (cx) => (cx.membros.length > 0 ? cx.membros.map((m) => m.nome).join(', ') : 'Sem membros'),
    },
    { id: 'assinatura', titulo: 'Assinatura', celula: (cx) => cx.assinatura_nome || cx.nome },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (cx) => (cx.ativa ? 'Ativa' : <Chip tom="neutro">• Inativa</Chip>),
    },
    {
      id: 'acoes',
      titulo: '',
      celula: (cx) => (
        <MenuAcoes
          rotuloLinha={cx.email}
          acoes={[
            {
              chave: 'editar',
              rotulo: 'Editar',
              aoAcionar: () => {
                setCaixaEditando(cx);
                setEditCaixaNome(cx.nome);
                setEditCaixaAssinaturaNome(cx.assinatura_nome || cx.nome);
                setEditCaixaAssinatura(cx.assinatura_texto);
                setEditCaixaImagem(extrairImagemAssinaturaHtml(cx.assinatura_html));
              },
            },
            {
              chave: 'membros',
              rotulo: 'Membros',
              aoAcionar: () => {
                setCaixaMembrosModal(cx);
                const mapa: Record<string, 'envio' | 'leitura'> = {};
                for (const m of cx.membros) mapa[m.conta_id] = m.papel;
                setMembrosSelecionados(mapa);
              },
            },
            {
              chave: 'situacao',
              rotulo: cx.ativa ? 'Inativar' : 'Reativar',
              perigo: cx.ativa,
              aoAcionar: () => {
                iniciar(async () => {
                  const r = await atualizarCaixaEmailAcao(cx.id, { ativa: !cx.ativa });
                  if (!r.ok) {
                    mostrar(resultadoErro(r.erro));
                    return;
                  }
                  mostrar(resultadoSucesso(cx.ativa ? 'Caixa inativada.' : 'Caixa reativada.'));
                  await recarregar();
                });
              },
            },
          ]}
        />
      ),
    },
  ];

  const colunasEventos: ColunaTabela<EventoEntregaMail>[] = [
    { id: 'data', titulo: 'Data e hora', celula: (e) => <span className="bd-num">{formatarDataManaus(e.ocorrido_em)}</span> },
    { id: 'remetente', titulo: 'Remetente', celula: (e) => <span className="bd-codigo">{textoCurtoRemetente(e.remetente_email)}</span> },
    { id: 'destinatario', titulo: 'Destinatário', celula: (e) => <span className="bd-codigo">{e.destinatario_email}</span> },
    { id: 'assunto', titulo: 'Assunto', celula: (e) => e.assunto || '(sem assunto)' },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (e) => {
        if (e.tipo_evento === 'delivered') return 'Entregue';
        if (e.tipo_evento === 'sent') return 'Enviado';
        if (e.tipo_evento === 'received') return 'Recebido';
        const rotulo = e.tipo_evento === 'bounced' ? 'Bounce' : e.tipo_evento === 'complained' ? 'Reclamação' : 'Falha';
        const detalhe = e.motivo ? ` · ${e.motivo}` : '';
        return <Chip tom="erro">• {rotulo}{detalhe}</Chip>;
      },
    },
  ];

  const criarConta = () => {
    const emailCompleto = novaContaLocal.includes('@')
      ? novaContaLocal.trim().toLowerCase()
      : `${novaContaLocal.trim().toLowerCase()}@${painel.config.dominio}`;
    const emailSec = novaContaEmailSecundario.trim().toLowerCase();
    iniciar(async () => {
      const r = await criarContaEmailAcao({
        nome: novaContaNome.trim(),
        email: emailCompleto,
        ...(emailSec ? { email_secundario: emailSec } : {}),
        assinatura_texto: novaContaAssinatura,
        assinatura_html: montarAssinaturaHtml(novaContaAssinatura, novaContaImagem),
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setModalNovaConta(false);
      setNovaContaNome('');
      setNovaContaLocal('');
      setNovaContaEmailSecundario('');
      setNovaContaAssinatura('');
      setNovaContaImagem(null);
      setSenhaCopiada(false);
      setSenhaGeradaModal({
        origem: 'criacao',
        email: r.valor.email,
        emailSecundario: emailSec || null,
        senha: r.valor.senha_temporaria,
      });
      mostrar(resultadoSucesso('Conta corporativa criada.'));
      await recarregar();
    });
  };

  const salvarEdicaoConta = () => {
    if (!contaEditando) return;
    iniciar(async () => {
      const r = await atualizarContaEmailAcao(contaEditando.id, {
        nome: editContaNome.trim(),
        email_secundario: editContaEmailSecundario.trim().toLowerCase(),
        assinatura_texto: editContaAssinatura,
        assinatura_html: montarAssinaturaHtml(editContaAssinatura, editContaImagem),
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setContaEditando(null);
      mostrar(resultadoSucesso('Conta atualizada.'));
      await recarregar();
    });
  };

  const criarCaixa = () => {
    const emailCompleto = novaCaixaLocal.includes('@')
      ? novaCaixaLocal.trim().toLowerCase()
      : `${novaCaixaLocal.trim().toLowerCase()}@${painel.config.dominio}`;
    iniciar(async () => {
      const r = await criarCaixaEmailAcao({
        nome: novaCaixaNome.trim(),
        email: emailCompleto,
        assinatura_nome: novaCaixaAssinaturaNome.trim() || novaCaixaNome.trim(),
        assinatura_texto: novaCaixaAssinatura,
        assinatura_html: montarAssinaturaHtml(novaCaixaAssinatura, novaCaixaImagem),
        membros: novaCaixaMembros.map((conta_id) => ({ conta_id, papel: 'envio' })),
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setModalNovaCaixa(false);
      setNovaCaixaNome('');
      setNovaCaixaLocal('');
      setNovaCaixaAssinaturaNome('');
      setNovaCaixaAssinatura('');
      setNovaCaixaImagem(null);
      setNovaCaixaMembros([]);
      mostrar(resultadoSucesso('Caixa compartilhada criada.'));
      await recarregar();
    });
  };

  const salvarEdicaoCaixa = () => {
    if (!caixaEditando) return;
    iniciar(async () => {
      const r = await atualizarCaixaEmailAcao(caixaEditando.id, {
        nome: editCaixaNome.trim(),
        assinatura_nome: editCaixaAssinaturaNome.trim(),
        assinatura_texto: editCaixaAssinatura,
        assinatura_html: montarAssinaturaHtml(editCaixaAssinatura, editCaixaImagem),
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setCaixaEditando(null);
      mostrar(resultadoSucesso('Caixa compartilhada atualizada.'));
      await recarregar();
    });
  };

  const salvarMembrosCaixa = () => {
    if (!caixaMembrosModal) return;
    const membros = Object.entries(membrosSelecionados).map(([conta_id, papel]) => ({ conta_id, papel }));
    iniciar(async () => {
      const r = await definirMembrosCaixaEmailAcao(caixaMembrosModal.id, { membros });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setCaixaMembrosModal(null);
      mostrar(resultadoSucesso('Membros da caixa atualizados.'));
      await recarregar();
    });
  };

  const salvarAssinatura = () => {
    iniciar(async () => {
      const r = await salvarAssinaturaPadraoEmailAcao({
        texto: assinaturaPadrao,
        html: montarAssinaturaHtml(assinaturaPadrao, assinaturaPadraoImagem),
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setModalAssinatura(false);
      mostrar(resultadoSucesso('Assinatura padrão salva.'));
      await recarregar();
    });
  };

  const salvarResend = () => {
    iniciar(async () => {
      const r = await salvarConfigResendEmailAcao({
        dominio: dominio.trim().toLowerCase(),
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}),
        aviso_externo_email: avisoEmail.trim() || null,
        limite_diario: painel.config.limite_diario,
        limite_mensal: painel.config.limite_mensal,
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setPainel(r.valor);
      setApiKey('');
      setWebhookSecret('');
      mostrar(resultadoSucesso('Credenciais e alertas salvos no cofre cifrado.'));
    });
  };

  const testarResend = () => {
    iniciar(async () => {
      const r = await testarConexaoResendEmailAcao();
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      if (r.valor.ok) {
        mostrar(resultadoSucesso(r.valor.mensagem));
      } else {
        mostrar(resultadoErro(r.valor.mensagem));
      }
      await recarregar();
    });
  };

  const revogarResend = () => {
    iniciar(async () => {
      const r = await revogarChavesResendEmailAcao();
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setModalRevogar(false);
      setApiKey('');
      setWebhookSecret('');
      mostrar(resultadoSucesso('Chaves do Resend revogadas.'));
      await recarregar();
    });
  };

  const atualizarPainel = async () => {
    limpar();
    const r = await recarregarPainelEmailAcao();
    if (!r.ok) {
      mostrar(resultadoErro(r.erro));
      return;
    }
    setPainel(r.valor);
    setEntregas(r.valor.ultimos_eventos);
    setDominio(r.valor.config.dominio || 'macuxifdv.com.br');
    setAvisoEmail(r.valor.config.aviso_externo_email ?? '');
    setAssinaturaPadrao(r.valor.config.assinatura_padrao_texto);
    setAssinaturaPadraoImagem(extrairImagemAssinaturaHtml(r.valor.config.assinatura_padrao_html));
    mostrar(resultadoSucesso('Painel de e-mail atualizado.'));
  };

  const atualizarEntregas = async () => {
    limpar();
    const r = await listarEntregasEmailAcao({
      ...(filtroTipo ? { tipo: filtroTipo } : {}),
      ...(filtroBusca.trim() ? { busca: filtroBusca.trim() } : {}),
      limite: 100,
    });
    if (!r.ok) {
      mostrar(resultadoErro(r.erro));
      return;
    }
    setEntregas(r.valor.eventos);
  };

  return (
    <div className="bd-pagina">
      <div className="bd-topo">
        <h1>E-mail</h1>
      </div>

      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

      <Abas
        rotulo="Seções de E-mail"
        ativa={aba}
        aoMudar={(nova) => {
          limpar();
          setAba(nova);
        }}
        abas={[
          {
            id: 'contas',
            rotulo: 'Contas e caixas',
            conteudo: (
              <>
                <section className="bd-cartao">
                  <div className="bd-cartao-topo">
                    <h2>Contas pessoais (@{painel.config.dominio})</h2>
                    <span className="bd-cartao-meta bd-num">
                      {painel.contas.length} {painel.contas.length === 1 ? 'conta' : 'contas'} · {contasAtivas}{' '}
                      {contasAtivas === 1 ? 'ativa' : 'ativas'}
                    </span>
                  </div>
                  <TabelaDensa
                    colunas={colunasContas}
                    linhas={painel.contas}
                    chaveLinha={(c) => c.id}
                    textoVazio="Nenhuma conta corporativa cadastrada."
                  />
                </section>

                <section className="bd-cartao">
                  <div className="bd-cartao-topo">
                    <h2>Caixas compartilhadas</h2>
                    <span className="bd-cartao-meta bd-num">
                      {painel.caixas_compartilhadas.length}{' '}
                      {painel.caixas_compartilhadas.length === 1 ? 'caixa' : 'caixas'}
                    </span>
                  </div>
                  <TabelaDensa
                    colunas={colunasCaixas}
                    linhas={painel.caixas_compartilhadas}
                    chaveLinha={(cx) => cx.id}
                    textoVazio="Nenhuma caixa compartilhada cadastrada."
                  />
                </section>

                <div className="rodape-pagina bd-rodape" role="region" aria-label="Ações da página">
                  <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={() => setModalNovaConta(true)}>
                    + Nova conta
                  </button>
                  <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={() => setModalNovaCaixa(true)}>
                    + Nova caixa compartilhada
                  </button>
                  <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={abrirModalAssinaturaPadrao}>
                    Assinatura padrão
                  </button>
                  <BotaoAtualizar className="mx-botao-secundario" desabilitado={pendente} aoAtualizar={atualizarPainel} />
                </div>
              </>
            ),
          },
          {
            id: 'resend',
            rotulo: 'Domínio e Resend',
            conteudo: (
              <>
                <div className="bd-grade-kpi">
                  <div className="bd-kpi">
                    <span className="bd-kpi-rotulo">Domínio</span>
                    <span className="bd-kpi-valor">{painel.config.dominio}</span>
                    <span className="bd-kpi-sub">
                      {painel.config.dominio_verificado && painel.config.mx_ativo
                        ? 'Envio e MX ativos'
                        : painel.config.dominio_verificado
                          ? 'Envio ativo · MX pendente'
                          : 'Aguardando verificação'}
                    </span>
                  </div>

                  <div className="bd-kpi">
                    <span className="bd-kpi-rotulo">Envios hoje</span>
                    <span className="bd-kpi-valor bd-num">
                      {formatarInteiro(painel.metricas.envios_hoje)} / {formatarInteiro(painel.config.limite_diario)}
                    </span>
                    <div className="bd-barra" aria-hidden="true">
                      <div className="bd-barra-fill" style={{ width: `${pctHoje}%` }} />
                    </div>
                  </div>

                  <div className="bd-kpi">
                    <span className="bd-kpi-rotulo">Envios no mês</span>
                    <span className="bd-kpi-valor bd-num">
                      {formatarInteiro(painel.metricas.envios_mes)} / {formatarInteiro(painel.config.limite_mensal)}
                    </span>
                    <div className="bd-barra" aria-hidden="true">
                      <div className="bd-barra-fill" style={{ width: `${pctMes}%` }} />
                    </div>
                  </div>

                  <div className="bd-kpi">
                    <span className="bd-kpi-rotulo">Entregas</span>
                    <span className="bd-kpi-valor bd-num">{taxaEntrega}</span>
                    <span className="bd-kpi-sub bd-num">
                      {painel.metricas.bounces_30d} {painel.metricas.bounces_30d === 1 ? 'bounce' : 'bounces'}
                    </span>
                  </div>
                </div>

                <section className="bd-cartao">
                  <div className="bd-cartao-topo">
                    <h2>Credenciais e alertas</h2>
                    <span className="bd-cartao-meta">
                      {painel.config.api_key_configurada ? `Chave salva: ${painel.config.api_key_mascara}` : 'Chave não configurada'}
                    </span>
                  </div>
                  <div className="bd-grade-12">
                    <div className="bd-col-4">
                      <CampoSenha
                        id="resend-api-key"
                        rotulo="Chave API Resend"
                        valor={apiKey}
                        aoMudar={setApiKey}
                        visivel={apiKeyVisivel}
                        aoAlternar={() => setApiKeyVisivel((v) => !v)}
                        obrigatorio={false}
                        finalidade="entrada"
                      />
                      {painel.config.api_key_configurada && !apiKey ? (
                        <small className="bd-cartao-meta bd-codigo">{painel.config.api_key_mascara}</small>
                      ) : null}
                    </div>

                    <div className="bd-col-4">
                      <CampoSenha
                        id="resend-webhook-secret"
                        rotulo="Segredo do webhook"
                        valor={webhookSecret}
                        aoMudar={setWebhookSecret}
                        visivel={webhookVisivel}
                        aoAlternar={() => setWebhookVisivel((v) => !v)}
                        obrigatorio={false}
                        finalidade="entrada"
                      />
                      {painel.config.webhook_secret_configurado && !webhookSecret ? (
                        <small className="bd-cartao-meta bd-codigo">{painel.config.webhook_secret_mascara}</small>
                      ) : null}
                    </div>

                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="resend-aviso-externo">Aviso externo opcional</label>
                        <input
                          id="resend-aviso-externo"
                          type="email"
                          value={avisoEmail}
                          onChange={(e) => setAvisoEmail(e.target.value)}
                          placeholder={`alertas@${painel.config.dominio}`}
                        />
                      </div>
                    </div>
                  </div>
                </section>

                <section className="bd-cartao">
                  <div className="bd-cartao-topo">
                    <h2>Últimos eventos e bounces</h2>
                    <span className="bd-cartao-meta">Últimas 24 horas</span>
                  </div>
                  <TabelaDensa
                    colunas={colunasEventos}
                    linhas={painel.ultimos_eventos}
                    chaveLinha={(e) => e.id}
                    textoVazio="Nenhum evento de entrega registrado ainda."
                  />
                </section>

                <div className="rodape-pagina bd-rodape" role="region" aria-label="Ações da página">
                  <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={salvarResend}>
                    Salvar
                  </button>
                  <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={testarResend}>
                    Testar conexão
                  </button>
                  <BotaoAtualizar className="mx-botao-secundario" desabilitado={pendente} aoAtualizar={atualizarPainel} />
                  <button
                    type="button"
                    className="mx-botao-destrutivo botao-destrutivo rodape-destrutivo"
                    disabled={pendente}
                    onClick={() => setModalRevogar(true)}
                  >
                    Revogar chaves
                  </button>
                </div>
              </>
            ),
          },
          {
            id: 'entregas',
            rotulo: 'Entregas',
            conteudo: (
              <>
                <section className="bd-cartao">
                  <div className="bd-cartao-topo">
                    <h2>Histórico de entregas</h2>
                    <span className="bd-cartao-meta bd-num">{entregas.length} registros</span>
                  </div>
                  <div className="bd-grade-12" style={{ marginBottom: 12 }}>
                    <div className="bd-col-6">
                      <div className="campo">
                        <label htmlFor="entregas-busca">Buscar por remetente, destinatário ou assunto</label>
                        <input
                          id="entregas-busca"
                          type="search"
                          value={filtroBusca}
                          onChange={(e) => setFiltroBusca(e.target.value)}
                          placeholder="Ex.: suporte@, cliente@..."
                        />
                      </div>
                    </div>
                    <div className="bd-col-6">
                      <div className="campo">
                        <label htmlFor="entregas-tipo">Situação</label>
                        <select id="entregas-tipo" value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value)}>
                          <option value="">Todos</option>
                          <option value="delivered">Entregues</option>
                          <option value="bounced">Bounces</option>
                          <option value="complained">Reclamações</option>
                          <option value="sent">Enviados</option>
                          <option value="received">Recebidos</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <TabelaDensa
                    colunas={colunasEventos}
                    linhas={entregas}
                    chaveLinha={(e) => e.id}
                    textoVazio="Nenhum registro encontrado para o filtro selecionado."
                  />
                </section>

                <div className="rodape-pagina bd-rodape" role="region" aria-label="Ações da página">
                  <BotaoAtualizar className="mx-botao-secundario" desabilitado={pendente} aoAtualizar={atualizarEntregas} />
                </div>
              </>
            ),
          },
        ]}
      />

      {modalNovaConta ? (
        <Dialogo
          titulo="Nova conta corporativa"
          aoFechar={() => setModalNovaConta(false)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={criarConta}>
                Criar conta
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setModalNovaConta(false)}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="campo">
              <label htmlFor="nova-conta-nome">Nome completo</label>
              <input id="nova-conta-nome" value={novaContaNome} onChange={(e) => setNovaContaNome(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="nova-conta-email">E-mail (@{painel.config.dominio})</label>
              <input
                id="nova-conta-email"
                value={novaContaLocal}
                onChange={(e) => setNovaContaLocal(e.target.value)}
                placeholder={`nome@${painel.config.dominio}`}
              />
            </div>
            <div className="campo">
              <label htmlFor="nova-conta-email-secundario">E-mail secundário (para &quot;Esqueci minha senha&quot;)</label>
              <input
                id="nova-conta-email-secundario"
                type="email"
                value={novaContaEmailSecundario}
                onChange={(e) => setNovaContaEmailSecundario(e.target.value)}
                placeholder="colaborador@exemplo.com"
              />
            </div>
            <p className="mail-nota-senha-inicial">
              Primeira senha padrão: <code className="bd-codigo">{SENHA_INICIAL_CONTA_MAIL}</code> (troca obrigatória no 1º acesso).
            </p>
            <CampoAssinaturaEmail
              id="nova-conta-ass"
              rotulo="Assinatura pessoal (opcional)"
              rows={3}
              texto={novaContaAssinatura}
              aoMudarTexto={setNovaContaAssinatura}
              imagemDataUrl={novaContaImagem}
              aoMudarImagem={setNovaContaImagem}
              desabilitado={pendente}
            />
          </div>
        </Dialogo>
      ) : null}

      {contaEditando ? (
        <Dialogo
          titulo={`Editar ${contaEditando.email}`}
          aoFechar={() => setContaEditando(null)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={salvarEdicaoConta}>
                Salvar
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setContaEditando(null)}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="campo">
              <label htmlFor="edit-conta-nome">Nome</label>
              <input id="edit-conta-nome" value={editContaNome} onChange={(e) => setEditContaNome(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="edit-conta-email-secundario">E-mail secundário (para &quot;Esqueci minha senha&quot;)</label>
              <input
                id="edit-conta-email-secundario"
                type="email"
                value={editContaEmailSecundario}
                onChange={(e) => setEditContaEmailSecundario(e.target.value)}
                placeholder="colaborador@exemplo.com"
              />
            </div>
            <CampoAssinaturaEmail
              id="edit-conta-ass"
              rotulo="Assinatura pessoal"
              rows={3}
              texto={editContaAssinatura}
              aoMudarTexto={setEditContaAssinatura}
              imagemDataUrl={editContaImagem}
              aoMudarImagem={setEditContaImagem}
              desabilitado={pendente}
            />
          </div>
        </Dialogo>
      ) : null}

      {senhaGeradaModal ? (
        <Dialogo
          titulo={senhaGeradaModal.origem === 'criacao' ? 'Conta criada' : 'Senha temporária gerada'}
          aoFechar={() => setSenhaGeradaModal(null)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" onClick={() => setSenhaGeradaModal(null)}>
                Fechar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="bd-modal-resumo">
              <strong>{senhaGeradaModal.email}</strong>
              {senhaGeradaModal.emailSecundario ? (
                <span>
                  E-mail secundário: <code className="bd-codigo">{senhaGeradaModal.emailSecundario}</code>
                </span>
              ) : null}
              <span>
                {senhaGeradaModal.origem === 'criacao'
                  ? 'Entregue esta primeira senha ao colaborador. A troca será obrigatória no primeiro acesso ao Macuxi Mail.'
                  : 'Entregue esta senha temporária ao colaborador. A troca será obrigatória no próximo acesso ao Macuxi Mail.'}
              </span>
              <div className="mail-senha-copia-linha">
                <code className="bd-codigo">{senhaGeradaModal.senha}</code>
                <button type="button" className="mx-botao-secundario" onClick={copiarSenhaModal}>
                  {senhaCopiada ? 'Copiada' : 'Copiar senha'}
                </button>
              </div>
            </div>
          </div>
        </Dialogo>
      ) : null}

      {modalNovaCaixa ? (
        <Dialogo
          titulo="Nova caixa compartilhada"
          aoFechar={() => setModalNovaCaixa(false)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={criarCaixa}>
                Criar caixa
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setModalNovaCaixa(false)}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="campo">
              <label htmlFor="nova-caixa-nome">Nome da caixa</label>
              <input id="nova-caixa-nome" value={novaCaixaNome} onChange={(e) => setNovaCaixaNome(e.target.value)} placeholder="Suporte Macuxi" />
            </div>
            <div className="campo">
              <label htmlFor="nova-caixa-email">Endereço (@{painel.config.dominio})</label>
              <input id="nova-caixa-email" value={novaCaixaLocal} onChange={(e) => setNovaCaixaLocal(e.target.value)} placeholder={`suporte@${painel.config.dominio}`} />
            </div>
            <div className="campo">
              <label htmlFor="nova-caixa-ass">Nome na assinatura</label>
              <input id="nova-caixa-ass" value={novaCaixaAssinaturaNome} onChange={(e) => setNovaCaixaAssinaturaNome(e.target.value)} />
            </div>
            <CampoAssinaturaEmail
              id="nova-caixa-assinatura-texto"
              rotulo="Assinatura da caixa (opcional)"
              rows={3}
              texto={novaCaixaAssinatura}
              aoMudarTexto={setNovaCaixaAssinatura}
              imagemDataUrl={novaCaixaImagem}
              aoMudarImagem={setNovaCaixaImagem}
              desabilitado={pendente}
            />
            <div className="campo">
              <label>Membros iniciais</label>
              {painel.contas.map((c) => (
                <label key={c.id} className="bd-checkbox-sobrescrita">
                  <input
                    type="checkbox"
                    checked={novaCaixaMembros.includes(c.id)}
                    onChange={(e) =>
                      setNovaCaixaMembros((prev) =>
                        e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id),
                      )
                    }
                  />
                  <span>{c.nome} ({c.email})</span>
                </label>
              ))}
            </div>
          </div>
        </Dialogo>
      ) : null}

      {caixaEditando ? (
        <Dialogo
          titulo={`Editar ${caixaEditando.email}`}
          aoFechar={() => setCaixaEditando(null)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={salvarEdicaoCaixa}>
                Salvar
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setCaixaEditando(null)}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="campo">
              <label htmlFor="edit-caixa-nome">Nome</label>
              <input id="edit-caixa-nome" value={editCaixaNome} onChange={(e) => setEditCaixaNome(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="edit-caixa-ass">Nome na assinatura</label>
              <input id="edit-caixa-ass" value={editCaixaAssinaturaNome} onChange={(e) => setEditCaixaAssinaturaNome(e.target.value)} />
            </div>
            <CampoAssinaturaEmail
              id="edit-caixa-assinatura-texto"
              rotulo="Assinatura da caixa"
              rows={3}
              texto={editCaixaAssinatura}
              aoMudarTexto={setEditCaixaAssinatura}
              imagemDataUrl={editCaixaImagem}
              aoMudarImagem={setEditCaixaImagem}
              desabilitado={pendente}
            />
          </div>
        </Dialogo>
      ) : null}

      {caixaMembrosModal ? (
        <Dialogo
          titulo={`Membros de ${caixaMembrosModal.email}`}
          aoFechar={() => setCaixaMembrosModal(null)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={salvarMembrosCaixa}>
                Salvar membros
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setCaixaMembrosModal(null)}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            {painel.contas.map((c) => {
              const ativo = c.id in membrosSelecionados;
              return (
                <label key={c.id} className="bd-checkbox-sobrescrita">
                  <input
                    type="checkbox"
                    checked={ativo}
                    onChange={(e) =>
                      setMembrosSelecionados((prev) => {
                        const prox = { ...prev };
                        if (e.target.checked) prox[c.id] = 'envio';
                        else delete prox[c.id];
                        return prox;
                      })
                    }
                  />
                  <span>{c.nome} ({c.email})</span>
                </label>
              );
            })}
          </div>
        </Dialogo>
      ) : null}

      {modalAssinatura ? (
        <Dialogo
          titulo="Assinatura padrão institucional"
          aoFechar={() => setModalAssinatura(false)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao mx-botao-primario" disabled={pendente} onClick={salvarAssinatura}>
                Salvar assinatura
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setModalAssinatura(false)}>
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <CampoAssinaturaEmail
              id="ass-padrao-texto"
              rotulo="Texto padrão para contas sem assinatura própria"
              rows={4}
              texto={assinaturaPadrao}
              aoMudarTexto={setAssinaturaPadrao}
              imagemDataUrl={assinaturaPadraoImagem}
              aoMudarImagem={setAssinaturaPadraoImagem}
              desabilitado={pendente}
            />
          </div>
        </Dialogo>
      ) : null}

      {modalRevogar ? (
        <Dialogo
          titulo="Revogar chaves do Resend"
          aoFechar={() => setModalRevogar(false)}
          rodape={
            <div className="bd-modal-rodape">
              <button type="button" className="mx-botao-destrutivo botao-destrutivo" disabled={pendente} onClick={revogarResend}>
                Confirmar revogação
              </button>
              <button type="button" className="mx-botao-secundario" onClick={() => setModalRevogar(false)}>
                Cancelar
              </button>
            </div>
          }
        >
          <p>
            Esta ação apaga a Chave API Resend e o Segredo do webhook armazenados no cofre. O envio e o recebimento do
            Macuxi Mail ficarão suspensos até salvar novas chaves.
          </p>
        </Dialogo>
      ) : null}
    </div>
  );
}
