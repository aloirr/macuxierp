'use client';
import {
  converterIsoParaDataBr,
  SENHA_INICIAL_CONTA_MAIL,
  type CaixaCompartilhadaMail,
  type ContaMail,
  type EventoEntregaMail,
  type PainelEmailPlataformaResposta,
  type StatusSmtp,
  type SubdominioEmpresaMail,
  type UsuarioElegivelEmail,
} from '@macuxierp/platform-sdk';
import {
  Abas,
  AsteriscoObrigatorio,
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
import { TelaSmtp } from '@/components/plataforma/tela-smtp';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  enviarTesteSmtpPlataformaAcao,
  marcarSmtpPendentePlataformaAcao,
  salvarSmtpPlataformaAcao,
  testarConexaoSmtpPlataformaAcao,
} from '../smtp/acoes';
import {
  ativarContaEmailComHashAcao,
  atualizarCaixaEmailAcao,
  atualizarContaEmailAcao,
  criarCaixaEmailAcao,
  criarContaEmailAcao,
  definirMembrosCaixaEmailAcao,
  listarEntregasEmailAcao,
  listarUsuariosElegiveisEmailAcao,
  provisionarSubdominioEmailAcao,
  recarregarPainelEmailAcao,
  redefinirSenhaContaEmailAcao,
  revalidarSubdominioEmailAcao,
  revogarChavesResendEmailAcao,
  salvarAssinaturaPadraoEmailAcao,
  salvarConfigDnsEmailAcao,
  salvarConfigResendEmailAcao,
  testarConexaoResendEmailAcao,
} from './acoes';
import {
  CampoAssinaturaEmail,
  extrairImagemAssinaturaHtml,
  montarAssinaturaHtml,
} from './campo-assinatura';

const STATUS_SMTP_PADRAO: StatusSmtp = {
  status: 'pendente',
  escopo: 'produto',
  tem_senha: false,
};

function normalizarAbaInicial(aba?: string): 'contas' | 'resend' | 'smtp' | 'entregas' {
  if (aba === 'dominio') return 'resend';
  if (aba === 'smtp' || aba === 'resend' || aba === 'entregas') return aba;
  return 'contas';
}

export interface PropsTelaEmailPlataforma {
  painelInicial: PainelEmailPlataformaResposta;
  usuariosElegiveisInicial?: UsuarioElegivelEmail[];
  statusSmtpInicial?: StatusSmtp;
  abaInicial?: string | undefined;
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

function rotuloOrigemUsuario(u: UsuarioElegivelEmail): string {
  if (u.origem === 'equipe') return 'Equipe Plataforma';
  const sist = u.origem === 'erp_fdv' ? 'ERP + FDV' : u.origem === 'erp' ? 'ERP' : 'FDV';
  return `${u.empresa_nome} · ${sist}`;
}

/**
 * Plataforma › E-mail (Frente E, ADR 0029 + T-0238 + T-0242):
 * - 4 abas unificadas (`Contas e caixas`, `Domínio e DNS`, `Servidor SMTP`, `Entregas`) com sublinhado Azul Noite (`@macuxierp/ui`).
 * - Lista consolidada de todos os usuários ERP + FDV com ativação pré-preenchida e senha Argon2id aproveitada.
 * - Provisionamento automático de subdomínios DNS por empresa e servidor SMTP transacional num único menu.
 */
export function TelaEmailPlataforma({
  painelInicial,
  usuariosElegiveisInicial = [],
  statusSmtpInicial = STATUS_SMTP_PADRAO,
  abaInicial,
}: PropsTelaEmailPlataforma) {
  const [painel, setPainel] = useState<PainelEmailPlataformaResposta>(painelInicial);
  const [usuariosElegiveis, setUsuariosElegiveis] = useState<UsuarioElegivelEmail[]>(usuariosElegiveisInicial);
  const [buscaElegivel, setBuscaElegivel] = useState('');
  const [filtroEmpresaElegivel, setFiltroEmpresaElegivel] = useState('');
  const [filtroCaixaElegivel, setFiltroCaixaElegivel] = useState<'' | 'ativas' | 'inativas'>('');
  const [aba, setAba] = useState<string>(() => normalizarAbaInicial(abaInicial));
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  // Estado do formulário Domínio e DNS
  const [dominio, setDominio] = useState(painelInicial.config.dominio || 'macuxifdv.com.br');
  const [apiKey, setApiKey] = useState('');
  const [apiKeyVisivel, setApiKeyVisivel] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookVisivel, setWebhookVisivel] = useState(false);
  const [dnsApiToken, setDnsApiToken] = useState('');
  const [dnsTokenVisivel, setDnsTokenVisivel] = useState(false);
  const [dnsZoneId, setDnsZoneId] = useState(painelInicial.config.dns_zone_id ?? '');
  const [avisoEmail, setAvisoEmail] = useState(painelInicial.config.aviso_externo_email ?? '');

  // Popup Ativar e-mail pré-preenchido (senha Argon2id aproveitada)
  const [usuarioAtivando, setUsuarioAtivando] = useState<UsuarioElegivelEmail | null>(null);
  const [ativarNome, setAtivarNome] = useState('');
  const [ativarCargo, setAtivarCargo] = useState('');
  const [ativarEmailSecundario, setAtivarEmailSecundario] = useState('');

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
    {
      id: 'nome',
      titulo: 'Nome',
      celula: (c) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <strong>{c.nome}</strong>
          {c.permanente ? <span style={{ fontSize: 12 }}><Chip tom="neutro">Permanente</Chip></span> : null}
        </span>
      ),
    },
    { id: 'email', titulo: 'E-mail', celula: (c) => <span className="bd-codigo">{c.email}</span> },
    {
      id: 'data_nascimento',
      titulo: 'Data de nascimento',
      celula: (c) => <span className="bd-num">{converterIsoParaDataBr(c.data_nascimento) || '—'}</span>,
    },
    {
      id: 'email_recuperacao',
      titulo: 'E-mail de recuperação',
      celula: (c) => {
        const rec = c.email_recuperacao ?? c.email_secundario;
        return rec ? <span className="bd-codigo">{rec}</span> : '—';
      },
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
                setEditContaEmailSecundario(c.email_recuperacao ?? c.email_secundario ?? '');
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
                    emailSecundario: c.email_recuperacao ?? c.email_secundario ?? null,
                    senha: r.valor.senha_temporaria,
                  });
                  mostrar(resultadoSucesso('Senha temporária gerada.'));
                  await recarregar();
                });
              },
            },
            ...(c.permanente
              ? []
              : [
                  {
                    chave: 'situacao',
                    rotulo: c.ativa ? 'Inativar extensão' : 'Reativar extensão',
                    perigo: c.ativa,
                    aoAcionar: () => {
                      iniciar(async () => {
                        const r = await atualizarContaEmailAcao(c.id, { ativa: !c.ativa });
                        if (!r.ok) {
                          mostrar(resultadoErro(r.erro));
                          return;
                        }
                        mostrar(resultadoSucesso(c.ativa ? 'Extensão inativada.' : 'Extensão reativada.'));
                        await recarregar();
                      });
                    },
                  },
                ]),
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

  const empresasElegiveis = useMemo(() => {
    const s = new Set<string>();
    for (const u of usuariosElegiveis) if (u.empresa_nome) s.add(u.empresa_nome);
    return [...s].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [usuariosElegiveis]);

  const usuariosElegiveisFiltrados = useMemo(() => {
    const q = buscaElegivel.trim().toLowerCase();
    return usuariosElegiveis.filter((u) => {
      if (q && !u.nome.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q) && !u.empresa_nome.toLowerCase().includes(q)) {
        return false;
      }
      if (filtroEmpresaElegivel && u.empresa_nome !== filtroEmpresaElegivel) return false;
      if (filtroCaixaElegivel === 'ativas' && !u.caixa_ativa) return false;
      if (filtroCaixaElegivel === 'inativas' && u.caixa_ativa) return false;
      return true;
    });
  }, [usuariosElegiveis, buscaElegivel, filtroEmpresaElegivel, filtroCaixaElegivel]);

  const abrirAtivarUsuario = (u: UsuarioElegivelEmail) => {
    limpar();
    setUsuarioAtivando(u);
    setAtivarNome(u.nome);
    setAtivarCargo(u.cargo ?? '');
    setAtivarEmailSecundario(u.email_secundario ?? '');
  };

  const confirmarAtivacaoUsuario = () => {
    if (!usuarioAtivando) return;
    iniciar(async () => {
      const r = await ativarContaEmailComHashAcao({
        email: usuarioAtivando.email,
        nome_exibicao: ativarNome.trim(),
        cargo_assinatura: ativarCargo.trim(),
        email_secundario: ativarEmailSecundario.trim() || null,
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      setUsuarioAtivando(null);
      mostrar(resultadoSucesso('Extensão Mail ativada.'));
      await recarregar();
      const el = await listarUsuariosElegiveisEmailAcao();
      if (el.ok) setUsuariosElegiveis(el.valor.usuarios);
    });
  };

  const alternarCaixaElegivel = (u: UsuarioElegivelEmail) => {
    if (u.permanente) return;
    if (!u.caixa_ativa) {
      abrirAtivarUsuario(u);
      return;
    }
    if (!u.mail_conta_id) return;
    iniciar(async () => {
      const r = await atualizarContaEmailAcao(u.mail_conta_id!, { ativa: false });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      mostrar(resultadoSucesso('Extensão Mail inativada.'));
      await recarregar();
      const el = await listarUsuariosElegiveisEmailAcao();
      if (el.ok) setUsuariosElegiveis(el.valor.usuarios);
    });
  };

  const colunasElegiveis: ColunaTabela<UsuarioElegivelEmail>[] = [
    {
      id: 'nome',
      titulo: 'Nome',
      celula: (u) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <strong>{u.nome}</strong>
          {u.permanente ? <span style={{ fontSize: 12 }}><Chip tom="neutro">Permanente</Chip></span> : null}
        </span>
      ),
    },
    { id: 'email', titulo: 'Endereço', celula: (u) => <span className="bd-codigo">{u.email}</span> },
    { id: 'origem', titulo: 'Origem', celula: (u) => rotuloOrigemUsuario(u) },
    {
      id: 'data_nascimento',
      titulo: 'Data de nascimento',
      celula: (u) => <span className="bd-num">{converterIsoParaDataBr(u.data_nascimento) || '—'}</span>,
    },
    {
      id: 'email_recuperacao',
      titulo: 'E-mail de recuperação',
      celula: (u) => {
        const rec = u.email_recuperacao ?? u.email_secundario;
        return rec ? <span className="bd-codigo">{rec}</span> : '—';
      },
    },
    {
      id: 'totp',
      titulo: '2FA',
      celula: (u) => {
        if (u.totp_status === 'pendente') return <Chip tom="aviso">• Pendente</Chip>;
        return u.totp_status === 'ativo' ? 'Ativo' : 'Desligado';
      },
    },
    {
      id: 'caixa',
      titulo: 'Extensão Mail',
      celula: (u) => (u.caixa_ativa ? 'Ativa' : <Chip tom="neutro">• Inativa</Chip>),
    },
    {
      id: 'acao',
      titulo: '',
      celula: (u) =>
        u.permanente ? (
          '—'
        ) : (
          <button
            type="button"
            className={u.caixa_ativa ? 'mx-botao-secundario' : 'mx-botao mx-botao-primario'}
            disabled={pendente}
            onClick={() => alternarCaixaElegivel(u)}
            data-testid={`email.elegivel-acao.${u.email}`}
          >
            {u.caixa_ativa ? 'Inativar extensão' : 'Ativar extensão'}
          </button>
        ),
    },
  ];

  const acionarSubdominio = (sub: SubdominioEmpresaMail, modo: 'provisionar' | 'revalidar') => {
    const slug = sub.slug_subdominio ?? sub.dominio.split('.')[0] ?? '';
    if (!slug) return;
    iniciar(async () => {
      const r =
        modo === 'provisionar'
          ? await provisionarSubdominioEmailAcao(slug)
          : await revalidarSubdominioEmailAcao(slug);
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      mostrar(
        resultadoSucesso(
          r.valor.mensagem ??
            (modo === 'provisionar' ? 'Subdomínio DNS provisionado.' : 'Subdomínio DNS revalidado.'),
        ),
      );
      await recarregar();
    });
  };

  const colunasSubdominios: ColunaTabela<SubdominioEmpresaMail>[] = [
    { id: 'dominio', titulo: 'Domínio', celula: (s) => <span className="bd-codigo">{s.dominio}</span> },
    { id: 'escopo', titulo: 'Escopo', celula: (s) => s.escopo_nome },
    {
      id: 'registros',
      titulo: 'Registros DNS',
      celula: (s) => {
        const n = s.registros_dns?.length ?? 0;
        return n > 0 ? `${n} ${n === 1 ? 'registro' : 'registros'}` : 'Aguardando';
      },
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (s) => {
        if (s.situacao === 'verificado') return 'Verificado';
        if (s.situacao === 'erro') return <Chip tom="erro">• Erro</Chip>;
        return <Chip tom="aviso">• Pendente</Chip>;
      },
    },
    {
      id: 'acao',
      titulo: '',
      celula: (s) => {
        const temId = Boolean(s.provedor_domain_id);
        return (
          <button
            type="button"
            className="mx-botao-secundario"
            disabled={pendente || !s.slug_subdominio}
            onClick={() => acionarSubdominio(s, temId ? 'revalidar' : 'provisionar')}
            data-testid={`email.subdominio-acao.${s.slug_subdominio ?? s.dominio}`}
          >
            {temId ? 'Revalidar' : 'Provisionar DNS'}
          </button>
        );
      },
    },
  ];

  const salvarResend = () => {
    iniciar(async () => {
      const r = await salvarConfigResendEmailAcao({
        dominio: dominio.trim().toLowerCase(),
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}),
        ...(dnsApiToken.trim() ? { dns_api_token: dnsApiToken.trim() } : {}),
        ...(dnsZoneId.trim() ? { dns_zone_id: dnsZoneId.trim() } : {}),
        aviso_externo_email: avisoEmail.trim() || null,
        limite_diario: painel.config.limite_diario,
        limite_mensal: painel.config.limite_mensal,
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      let painelAtual = r.valor;
      if (dnsApiToken.trim() || dnsZoneId.trim() !== (painel.config.dns_zone_id ?? '')) {
        const rDns = await salvarConfigDnsEmailAcao({
          ...(dnsApiToken.trim() ? { dns_api_token: dnsApiToken.trim() } : {}),
          dns_zone_id: dnsZoneId.trim() || null,
        });
        if (rDns.ok) painelAtual = rDns.valor;
      }
      setPainel(painelAtual);
      setApiKey('');
      setWebhookSecret('');
      setDnsApiToken('');
      mostrar(resultadoSucesso('Credenciais de e-mail e DNS salvas no cofre cifrado.'));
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
      setDnsApiToken('');
      mostrar(resultadoSucesso('Chaves de e-mail revogadas.'));
      await recarregar();
    });
  };

  const atualizarPainel = async () => {
    limpar();
    const [r, el] = await Promise.all([recarregarPainelEmailAcao(), listarUsuariosElegiveisEmailAcao()]);
    if (!r.ok) {
      mostrar(resultadoErro(r.erro));
      return;
    }
    setPainel(r.valor);
    if (el.ok) setUsuariosElegiveis(el.valor.usuarios);
    setEntregas(r.valor.ultimos_eventos);
    setDominio(r.valor.config.dominio || 'macuxifdv.com.br');
    setDnsZoneId(r.valor.config.dns_zone_id ?? '');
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

  const subdominiosLista = painel.subdominios ?? [];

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
                    <h2>Usuários elegíveis (ERP e FDV)</h2>
                    <span className="bd-cartao-meta bd-num">
                      {usuariosElegiveisFiltrados.length}{' '}
                      {usuariosElegiveisFiltrados.length === 1 ? 'usuário' : 'usuários'}
                    </span>
                  </div>
                  <div className="bd-grade-12" style={{ marginBottom: 12 }}>
                    <div className="bd-col-5">
                      <div className="campo">
                        <label htmlFor="email-elegiveis-busca">Buscar</label>
                        <input
                          id="email-elegiveis-busca"
                          type="search"
                          value={buscaElegivel}
                          onChange={(e) => setBuscaElegivel(e.target.value)}
                          placeholder="Nome, endereço ou empresa"
                          data-testid="email.elegiveis-busca"
                        />
                      </div>
                    </div>
                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="email-elegiveis-empresa">Empresa</label>
                        <select
                          id="email-elegiveis-empresa"
                          value={filtroEmpresaElegivel}
                          onChange={(e) => setFiltroEmpresaElegivel(e.target.value)}
                          data-testid="email.elegiveis-empresa"
                        >
                          <option value="">Todas</option>
                          {empresasElegiveis.map((emp) => (
                            <option key={emp} value={emp}>
                              {emp}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="bd-col-3">
                      <div className="campo">
                        <label htmlFor="email-elegiveis-caixa">Extensão Mail</label>
                        <select
                          id="email-elegiveis-caixa"
                          value={filtroCaixaElegivel}
                          onChange={(e) => setFiltroCaixaElegivel(e.target.value as '' | 'ativas' | 'inativas')}
                          data-testid="email.elegiveis-caixa"
                        >
                          <option value="">Todas</option>
                          <option value="ativas">Ativas</option>
                          <option value="inativas">Inativas</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <TabelaDensa
                    colunas={colunasElegiveis}
                    linhas={usuariosElegiveisFiltrados}
                    chaveLinha={(u) => u.email}
                    textoVazio="Nenhum usuário encontrado com os filtros aplicados."
                  />
                </section>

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
            rotulo: 'Domínio e DNS',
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
                        rotulo="Chave da API de e-mail"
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
                        id="dns-api-token"
                        rotulo="Token de API DNS"
                        valor={dnsApiToken}
                        aoMudar={setDnsApiToken}
                        visivel={dnsTokenVisivel}
                        aoAlternar={() => setDnsTokenVisivel((v) => !v)}
                        obrigatorio={false}
                        finalidade="entrada"
                      />
                      {painel.config.dns_api_token_configurado && !dnsApiToken ? (
                        <small className="bd-cartao-meta bd-codigo">{painel.config.dns_api_token_mascara}</small>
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

                    <div className="bd-col-6">
                      <div className="campo">
                        <label htmlFor="dns-zone-id">ID da zona DNS</label>
                        <input
                          id="dns-zone-id"
                          type="text"
                          value={dnsZoneId}
                          onChange={(e) => setDnsZoneId(e.target.value)}
                          placeholder="Detectado automaticamente pelo domínio raiz"
                        />
                      </div>
                    </div>

                    <div className="bd-col-6">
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
                    <h2>Subdomínios por empresa</h2>
                    <span className="bd-cartao-meta bd-num">
                      {subdominiosLista.length} {subdominiosLista.length === 1 ? 'domínio' : 'domínios'}
                    </span>
                  </div>
                  <TabelaDensa
                    colunas={colunasSubdominios}
                    linhas={subdominiosLista}
                    chaveLinha={(s) => s.dominio}
                    textoVazio="Nenhum subdomínio de empresa cadastrado."
                  />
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
            id: 'smtp',
            rotulo: 'Servidor SMTP',
            conteudo: (
              <TelaSmtp
                modo="plataforma"
                embutido
                statusInicial={statusSmtpInicial}
                acoes={{
                  testarConexao: testarConexaoSmtpPlataformaAcao,
                  enviarTeste: enviarTesteSmtpPlataformaAcao,
                  salvar: salvarSmtpPlataformaAcao,
                  deixarPendente: marcarSmtpPendentePlataformaAcao,
                }}
              />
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
          tamanho="media"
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
              <label htmlFor="nova-conta-nome">
                Nome completo<AsteriscoObrigatorio />
              </label>
              <input id="nova-conta-nome" required aria-required="true" value={novaContaNome} onChange={(e) => setNovaContaNome(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="nova-conta-email">
                E-mail (@{painel.config.dominio})<AsteriscoObrigatorio />
              </label>
              <input
                id="nova-conta-email"
                required
                aria-required="true"
                value={novaContaLocal}
                onChange={(e) => setNovaContaLocal(e.target.value)}
                placeholder={`nome@${painel.config.dominio}`}
              />
            </div>
            <div className="campo">
              <label htmlFor="nova-conta-email-secundario">E-mail de recuperação</label>
              <input
                id="nova-conta-email-secundario"
                type="email"
                value={novaContaEmailSecundario}
                onChange={(e) => setNovaContaEmailSecundario(e.target.value)}
                placeholder="nome@exemplo.com.br"
              />
            </div>
            <p className="mail-nota-senha-inicial">
              Primeira senha padrão: <code className="bd-codigo">{SENHA_INICIAL_CONTA_MAIL}</code> (troca obrigatória no 1º acesso).
            </p>
            <CampoAssinaturaEmail
              id="nova-conta-ass"
              rotulo="Assinatura pessoal"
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
          tamanho="media"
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
              <label htmlFor="edit-conta-nome">
                Nome<AsteriscoObrigatorio />
              </label>
              <input id="edit-conta-nome" required aria-required="true" value={editContaNome} onChange={(e) => setEditContaNome(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="edit-conta-email-secundario">E-mail de recuperação</label>
              <input
                id="edit-conta-email-secundario"
                type="email"
                value={editContaEmailSecundario}
                onChange={(e) => setEditContaEmailSecundario(e.target.value)}
                placeholder="nome@exemplo.com.br"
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
                  E-mail de recuperação: <code className="bd-codigo">{senhaGeradaModal.emailSecundario}</code>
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
          tamanho="media"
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
              <label htmlFor="nova-caixa-nome">
                Nome da caixa<AsteriscoObrigatorio />
              </label>
              <input id="nova-caixa-nome" required aria-required="true" value={novaCaixaNome} onChange={(e) => setNovaCaixaNome(e.target.value)} placeholder="Suporte Macuxi" />
            </div>
            <div className="campo">
              <label htmlFor="nova-caixa-email">
                Endereço (@{painel.config.dominio})<AsteriscoObrigatorio />
              </label>
              <input id="nova-caixa-email" required aria-required="true" value={novaCaixaLocal} onChange={(e) => setNovaCaixaLocal(e.target.value)} placeholder={`suporte@${painel.config.dominio}`} />
            </div>
            <div className="campo">
              <label htmlFor="nova-caixa-ass">Nome na assinatura</label>
              <input id="nova-caixa-ass" value={novaCaixaAssinaturaNome} onChange={(e) => setNovaCaixaAssinaturaNome(e.target.value)} />
            </div>
            <CampoAssinaturaEmail
              id="nova-caixa-assinatura-texto"
              rotulo="Assinatura da caixa"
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
          tamanho="media"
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
              <label htmlFor="edit-caixa-nome">
                Nome<AsteriscoObrigatorio />
              </label>
              <input id="edit-caixa-nome" required aria-required="true" value={editCaixaNome} onChange={(e) => setEditCaixaNome(e.target.value)} />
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
          tamanho="media"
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

      {usuarioAtivando ? (
        <Dialogo
          titulo={`Ativar extensão — ${usuarioAtivando.nome}`}
          aoFechar={() => setUsuarioAtivando(null)}
          rodape={
            <div className="bd-modal-rodape">
              <button
                type="button"
                className="mx-botao mx-botao-primario"
                disabled={pendente || ativarNome.trim().length < 2}
                onClick={confirmarAtivacaoUsuario}
                data-testid="email.ativar-confirmar"
              >
                {pendente ? 'Ativando…' : 'Ativar extensão'}
              </button>
              <button
                type="button"
                className="mx-botao-secundario"
                onClick={() => setUsuarioAtivando(null)}
                data-testid="email.ativar-cancelar"
              >
                Cancelar
              </button>
            </div>
          }
        >
          <div className="bd-modal-corpo">
            <div className="bd-resumo-estatico" data-testid="email.ativar-resumo">
              <strong>{usuarioAtivando.empresa_nome}</strong> — <span className="bd-codigo">{usuarioAtivando.email}</span>
            </div>
            <div className="campo">
              <label htmlFor="ativar-mail-nome">
                Nome de exibição<AsteriscoObrigatorio />
              </label>
              <input
                id="ativar-mail-nome"
                type="text"
                required
                aria-required="true"
                value={ativarNome}
                onChange={(e) => setAtivarNome(e.target.value)}
                data-testid="email.ativar-nome"
              />
            </div>
            <div className="campo">
              <label htmlFor="ativar-mail-cargo">Cargo na assinatura</label>
              <input
                id="ativar-mail-cargo"
                type="text"
                value={ativarCargo}
                onChange={(e) => setAtivarCargo(e.target.value)}
                placeholder="Ex.: Consultor comercial"
                data-testid="email.ativar-cargo"
              />
            </div>
            <div className="campo">
              <label htmlFor="ativar-mail-secundario">E-mail de recuperação</label>
              <input
                id="ativar-mail-secundario"
                type="email"
                placeholder="nome@exemplo.com.br"
                value={ativarEmailSecundario}
                onChange={(e) => setAtivarEmailSecundario(e.target.value)}
                data-testid="email.ativar-secundario"
              />
            </div>
          </div>
        </Dialogo>
      ) : null}

      {modalRevogar ? (
        <Dialogo
          titulo="Revogar chaves de e-mail"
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
            Esta ação apaga a Chave da API de e-mail e o Segredo do webhook armazenados no cofre. O envio e o recebimento
            de e-mails corporativos ficarão suspensos até salvar novas chaves.
          </p>
        </Dialogo>
      ) : null}
    </div>
  );
}
