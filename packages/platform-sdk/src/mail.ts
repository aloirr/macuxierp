/**
 * Contratos Zod e constantes do Macuxi Mail (Frente E, ADR 0029):
 * - Gestão no Superadmin (`/v1/plataforma/email/*`, exclusivo do perfil Master);
 * - Webmail corporativo isolado (`https://mail.macuxifdv.com.br`, `/api/mail/*` e `/webhook/resend`);
 * - Sem Node: pode ser importado pela `apps/web`, `apps/api` e `apps/mail`.
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';
import { MODELO_HTML_SENHA_TEMPORARIA } from './email-senha-temporaria-html';
import { DataNascimentoEntrada, escaparHtmlEmail, formatarEmailHtml, type EmailSenhaTemporaria } from './esqueci-senha';

const Uuid = z.string().regex(PADRAO_UUID, 'UUID inválido');

/** Cookie exclusivo do webmail (isolado de `macuxierp_config` e `macuxierp_refresh`). */
export const COOKIE_MAIL = 'mx_mail';
/** AAD fixo da cifra AES-256-GCM das credenciais de e-mail no cofre do Macuxi Mail. */
export const AAD_MAIL_RESEND = 'macuxi-mail/config-resend@v1';
/** AAD dedicado da cifra AES-256-GCM do Token de API DNS (T-0238). */
export const AAD_MAIL_DNS = 'macuxi-mail/config-dns@v1';
/** Limite por anexo: 15 MB. */
export const TAMANHO_MAXIMO_ANEXO_MAIL = 15 * 1024 * 1024;
/** Limite total por e-mail (soma dos anexos): 25 MB. */
export const TAMANHO_MAXIMO_EMAIL_MAIL = 25 * 1024 * 1024;
/** Domínio padrão do Macuxi Mail. */
export const DOMINIO_MAIL_PADRAO = 'macuxifdv.com.br';
/** Primeira senha padrão para novas contas corporativas do Macuxi Mail (troca obrigatória no 1º acesso). */
export const SENHA_INICIAL_CONTA_MAIL = 'macuxi@email';
/** Endereço público do Webmail Macuxi Mail. */
export const URL_MACUXI_MAIL = 'https://mail.macuxifdv.com.br';
/** Limite de tamanho do HTML de assinatura (permite imagem inline até ~350 KB em base64). */
export const TAMANHO_MAXIMO_ASSINATURA_HTML_MAIL = 500_000;

/** Extensões bloqueadas em anexos (executáveis, scripts e SVG executável). */
export const EXTENSOES_PROIBIDAS_MAIL = Object.freeze([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.pif',
  '.js',
  '.mjs',
  '.cjs',
  '.vbs',
  '.ps1',
  '.sh',
  '.jar',
  '.dll',
  '.hta',
  '.svg',
] as const);

/** Pastas do webmail (na ordem lateral do layout aprovado). */
export const PASTAS_MAIL = ['entrada', 'enviados', 'rascunhos', 'arquivados', 'lixeira'] as const;
export const PastaMail = z.enum(PASTAS_MAIL);
export type PastaMail = z.infer<typeof PastaMail>;

/** Situação do 2FA exibida na aba Contas e caixas. */
export const StatusTotpMail = z.enum(['ativo', 'pendente', 'desligado']);
export type StatusTotpMail = z.infer<typeof StatusTotpMail>;

/** Papel de membro em caixa compartilhada. */
export const PapelMembroCaixaMail = z.enum(['leitura', 'envio']);
export type PapelMembroCaixaMail = z.infer<typeof PapelMembroCaixaMail>;

/** Tipos de evento de telemetria Resend. */
export const TipoEventoEntregaMail = z.enum(['sent', 'delivered', 'bounced', 'complained', 'received', 'failed']);
export type TipoEventoEntregaMail = z.infer<typeof TipoEventoEntregaMail>;

/** Caminhos relativos a `/v1/plataforma` para gestão no Superadmin. */
export const CAMINHOS_EMAIL_PLATAFORMA = Object.freeze({
  painel: '/email/painel',
  contas: '/email/contas',
  conta: (id: string) => `/email/contas/${id}`,
  contaRedefinirSenha: (id: string) => `/email/contas/${id}/redefinir-senha`,
  contaAtivar: '/email/contas/ativar',
  usuariosElegiveis: '/email/usuarios-elegiveis',
  caixas: '/email/caixas',
  caixa: (id: string) => `/email/caixas/${id}`,
  caixaMembros: (id: string) => `/email/caixas/${id}/membros`,
  assinaturaPadrao: '/email/assinatura-padrao',
  config: '/email/config',
  configTestar: '/email/config/testar',
  configRevogar: '/email/config/revogar',
  dnsConfig: '/email/dns/config',
  subdominioProvisionar: (slug: string) => `/email/subdominios/${encodeURIComponent(slug)}/provisionar`,
  subdominioRevalidar: (slug: string) => `/email/subdominios/${encodeURIComponent(slug)}/revalidar`,
  entregas: '/email/entregas',
} as const);

const EmailCorporativo = z
  .string()
  .trim()
  .toLowerCase()
  .email('Informe um e-mail válido.')
  .max(180);

const DominioMail = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Informe um domínio válido (ex.: macuxifdv.com.br).')
  .max(120);

/** Mascara um segredo preservando prefixo conhecido e os 4 últimos caracteres (nunca expõe o meio). */
export function mascararSegredoMail(segredo: string): string {
  const limpo = segredo.trim();
  if (limpo.length <= 8) return '••••••••';
  const prefixo = limpo.startsWith('whsec_') ? 'whsec_' : limpo.startsWith('re_') ? 're_' : '';
  const cauda = limpo.slice(-4);
  return `${prefixo}••••••••••••••••••••${cauda}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Contratos Superadmin (`/v1/plataforma/email/*`)
// ---------------------------------------------------------------------------------------------------------------
export const ContaMail = z.object({
  id: Uuid,
  nome: z.string().min(2).max(120),
  email: EmailCorporativo,
  cargo: z.string().optional(),
  tenant_id: Uuid.nullable().optional(),
  empresa_nome: z.string().nullable().optional(),
  email_secundario: z.string().nullable().optional(),
  email_recuperacao: z.string().nullable().optional(),
  data_nascimento: z.string().nullable().optional(),
  permanente: z.boolean().optional(),
  totp_status: StatusTotpMail,
  ativa: z.boolean(),
  deve_trocar_senha: z.boolean(),
  assinatura_texto: z.string(),
  assinatura_html: z.string(),
  ultimo_acesso_em: z.string().nullable(),
  created_at: z.string(),
});
export type ContaMail = z.infer<typeof ContaMail>;

const EmailSecundarioOpcional = z.union([EmailCorporativo, z.literal('')]).nullable().optional();

export const CriarContaMailEntrada = z
  .object({
    nome: z.string().trim().min(2, 'Informe o nome completo.').max(120),
    email: EmailCorporativo,
    email_secundario: EmailSecundarioOpcional,
    senha_temporaria: z.string().min(8, 'A senha precisa ter ao menos 8 caracteres.').max(128).optional(),
    assinatura_texto: z.string().max(4000).optional().default(''),
    assinatura_html: z.string().max(TAMANHO_MAXIMO_ASSINATURA_HTML_MAIL).optional().default(''),
  })
  .strict()
  .refine(
    (d) => !d.email_secundario || d.email_secundario.trim().toLowerCase() !== d.email,
    {
      path: ['email_secundario'],
      message: 'O e-mail secundário não pode ser igual ao e-mail da conta.',
    },
  );
export type CriarContaMailEntrada = z.infer<typeof CriarContaMailEntrada>;

export const CriarContaMailResposta = z.object({
  id: Uuid,
  email: EmailCorporativo,
  senha_temporaria: z.string().min(8),
});
export type CriarContaMailResposta = z.infer<typeof CriarContaMailResposta>;

export const AtivarContaMailComHashEntrada = z
  .object({
    email: EmailCorporativo,
    nome_exibicao: z.string().trim().min(2, 'Informe o nome de exibição.').max(120),
    cargo_assinatura: z.string().trim().max(120).optional().default(''),
    email_secundario: EmailSecundarioOpcional,
  })
  .strict()
  .refine(
    (d) => !d.email_secundario || d.email_secundario.trim().toLowerCase() !== d.email,
    {
      path: ['email_secundario'],
      message: 'O e-mail secundário não pode ser igual ao e-mail da conta.',
    },
  );
export type AtivarContaMailComHashEntrada = z.infer<typeof AtivarContaMailComHashEntrada>;

export const UsuarioElegivelEmail = z.object({
  nome: z.string(),
  email: EmailCorporativo,
  empresa_nome: z.string(),
  slug_subdominio: z.string().nullable(),
  origem: z.enum(['erp', 'fdv', 'erp_fdv', 'equipe']),
  cargo: z.string().default(''),
  totp_status: StatusTotpMail.default('desligado'),
  caixa_ativa: z.boolean(),
  mail_conta_id: Uuid.nullable(),
  email_secundario: z.string().nullable().default(null),
  email_recuperacao: z.string().nullable().optional(),
  data_nascimento: z.string().nullable().optional(),
  permanente: z.boolean().optional(),
});
export type UsuarioElegivelEmail = z.infer<typeof UsuarioElegivelEmail>;

export const AtualizarContaMailEntrada = z
  .object({
    nome: z.string().trim().min(2).max(120).optional(),
    email_secundario: EmailSecundarioOpcional,
    assinatura_texto: z.string().max(4000).optional(),
    assinatura_html: z.string().max(TAMANHO_MAXIMO_ASSINATURA_HTML_MAIL).optional(),
    ativa: z.boolean().optional(),
  })
  .strict();
export type AtualizarContaMailEntrada = z.infer<typeof AtualizarContaMailEntrada>;

export const RedefinirSenhaMailEntrada = z
  .object({
    senha_temporaria: z.string().min(8, 'A senha precisa ter ao menos 8 caracteres.').max(128).optional(),
  })
  .strict();
export type RedefinirSenhaMailEntrada = z.infer<typeof RedefinirSenhaMailEntrada>;

export const RedefinirSenhaMailResposta = z.object({
  id: Uuid,
  senha_temporaria: z.string().min(8),
});
export type RedefinirSenhaMailResposta = z.infer<typeof RedefinirSenhaMailResposta>;

export const MembroCaixaMail = z.object({
  conta_id: Uuid,
  nome: z.string(),
  email: EmailCorporativo,
  papel: PapelMembroCaixaMail,
});
export type MembroCaixaMail = z.infer<typeof MembroCaixaMail>;

export const MembroCaixaEntrada = z
  .object({
    conta_id: Uuid,
    papel: PapelMembroCaixaMail.default('envio'),
  })
  .strict();

export const CaixaCompartilhadaMail = z.object({
  id: Uuid,
  nome: z.string().min(2).max(120),
  email: EmailCorporativo,
  assinatura_nome: z.string(),
  assinatura_texto: z.string(),
  assinatura_html: z.string(),
  ativa: z.boolean(),
  membros: z.array(MembroCaixaMail),
});
export type CaixaCompartilhadaMail = z.infer<typeof CaixaCompartilhadaMail>;

export const CriarCaixaMailEntrada = z
  .object({
    nome: z.string().trim().min(2, 'Informe o nome da caixa.').max(120),
    email: EmailCorporativo,
    assinatura_nome: z.string().trim().max(120).optional(),
    assinatura_texto: z.string().max(4000).optional().default(''),
    assinatura_html: z.string().max(TAMANHO_MAXIMO_ASSINATURA_HTML_MAIL).optional().default(''),
    membros: z.array(MembroCaixaEntrada).optional().default([]),
  })
  .strict();
export type CriarCaixaMailEntrada = z.infer<typeof CriarCaixaMailEntrada>;

export const AtualizarCaixaMailEntrada = z
  .object({
    nome: z.string().trim().min(2).max(120).optional(),
    assinatura_nome: z.string().trim().max(120).optional(),
    assinatura_texto: z.string().max(4000).optional(),
    assinatura_html: z.string().max(TAMANHO_MAXIMO_ASSINATURA_HTML_MAIL).optional(),
    ativa: z.boolean().optional(),
  })
  .strict();
export type AtualizarCaixaMailEntrada = z.infer<typeof AtualizarCaixaMailEntrada>;

export const DefinirMembrosCaixaMailEntrada = z
  .object({
    membros: z.array(MembroCaixaEntrada),
  })
  .strict();
export type DefinirMembrosCaixaMailEntrada = z.infer<typeof DefinirMembrosCaixaMailEntrada>;

export const AssinaturaPadraoMailEntrada = z
  .object({
    texto: z.string().max(4000),
    html: z.string().max(TAMANHO_MAXIMO_ASSINATURA_HTML_MAIL).optional().default(''),
  })
  .strict();
export type AssinaturaPadraoMailEntrada = z.infer<typeof AssinaturaPadraoMailEntrada>;

export const RegistroDnsMail = z.object({
  record: z.string().optional(),
  type: z.string(),
  name: z.string(),
  value: z.string(),
  priority: z.number().int().optional(),
  ttl: z.union([z.number().int(), z.string()]).optional(),
  status: z.string().optional(),
});
export type RegistroDnsMail = z.infer<typeof RegistroDnsMail>;

export const SubdominioEmpresaMail = z.object({
  id: Uuid.nullable().optional(),
  tenant_id: Uuid.nullable().optional(),
  slug_subdominio: z.string().nullable().optional(),
  dominio: z.string(),
  escopo_nome: z.string(),
  provedor_domain_id: z.string().nullable().optional(),
  regiao: z.string().default('sa-east-1'),
  envio_habilitado: z.boolean().default(true),
  recebimento_habilitado: z.boolean().default(true),
  registros_dns: z.array(RegistroDnsMail).default([]),
  situacao: z.enum(['pendente', 'verificado', 'erro']),
  ultimo_erro: z.string().nullable().optional(),
  ultima_verificacao_em: z.string().nullable().optional(),
});
export type SubdominioEmpresaMail = z.infer<typeof SubdominioEmpresaMail>;

export const SalvarConfigDnsMailEntrada = z
  .object({
    dns_api_token: z.string().trim().min(8).max(256).optional(),
    dns_zone_id: z.string().trim().max(120).nullable().optional(),
    limpar_token: z.boolean().optional().default(false),
  })
  .strict();
export type SalvarConfigDnsMailEntrada = z.infer<typeof SalvarConfigDnsMailEntrada>;

export const ConfigResendMail = z.object({
  dominio: z.string(),
  api_key_configurada: z.boolean(),
  api_key_mascara: z.string(),
  webhook_secret_configurado: z.boolean(),
  webhook_secret_mascara: z.string(),
  dns_api_token_configurado: z.boolean().optional(),
  dns_api_token_mascara: z.string().optional(),
  dns_zone_id: z.string().nullable().optional(),
  aviso_externo_email: z.string().nullable(),
  assinatura_padrao_texto: z.string(),
  assinatura_padrao_html: z.string(),
  limite_diario: z.number().int().positive(),
  limite_mensal: z.number().int().positive(),
  dominio_verificado: z.boolean(),
  mx_ativo: z.boolean(),
  ultimo_teste_em: z.string().nullable(),
  ultimo_teste_ok: z.boolean().nullable(),
  ultimo_teste_mensagem: z.string().nullable(),
});
export type ConfigResendMail = z.infer<typeof ConfigResendMail>;

export const SalvarConfigResendMailEntrada = z
  .object({
    dominio: DominioMail.default(DOMINIO_MAIL_PADRAO),
    api_key: z.string().trim().min(8).max(256).optional(),
    webhook_secret: z.string().trim().min(8).max(256).optional(),
    dns_api_token: z.string().trim().min(8).max(256).optional(),
    dns_zone_id: z.string().trim().max(120).nullable().optional(),
    aviso_externo_email: z.union([EmailCorporativo, z.literal('')]).nullable().optional(),
    limite_diario: z.number().int().min(1).max(1_000_000).optional().default(100),
    limite_mensal: z.number().int().min(1).max(10_000_000).optional().default(3000),
  })
  .strict();
export type SalvarConfigResendMailEntrada = z.infer<typeof SalvarConfigResendMailEntrada>;

export const TestarConexaoResendResposta = z.object({
  ok: z.boolean(),
  dominio: z.string(),
  dominio_verificado: z.boolean(),
  mx_ativo: z.boolean(),
  mensagem: z.string(),
});
export type TestarConexaoResendResposta = z.infer<typeof TestarConexaoResendResposta>;

export const EventoEntregaMail = z.object({
  id: Uuid,
  resend_email_id: z.string(),
  tipo_evento: TipoEventoEntregaMail,
  remetente_email: z.string(),
  destinatario_email: z.string(),
  assunto: z.string(),
  codigo_erro: z.string().nullable(),
  motivo: z.string().nullable(),
  ocorrido_em: z.string(),
});
export type EventoEntregaMail = z.infer<typeof EventoEntregaMail>;

export const MetricasMail = z.object({
  envios_hoje: z.number().int().nonnegative(),
  envios_mes: z.number().int().nonnegative(),
  entregues_30d: z.number().int().nonnegative(),
  bounces_30d: z.number().int().nonnegative(),
});
export type MetricasMail = z.infer<typeof MetricasMail>;

export const PainelEmailPlataformaResposta = z.object({
  contas: z.array(ContaMail),
  caixas_compartilhadas: z.array(CaixaCompartilhadaMail),
  config: ConfigResendMail,
  subdominios: z.array(SubdominioEmpresaMail).optional(),
  metricas: MetricasMail,
  ultimos_eventos: z.array(EventoEntregaMail),
});
export type PainelEmailPlataformaResposta = z.infer<typeof PainelEmailPlataformaResposta>;

export const ListarEntregasMailConsulta = z.object({
  tipo: TipoEventoEntregaMail.optional(),
  busca: z.string().trim().max(120).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional().default(50),
});
export type ListarEntregasMailConsulta = z.infer<typeof ListarEntregasMailConsulta>;

export const ListarEntregasMailResposta = z.object({
  eventos: z.array(EventoEntregaMail),
});
export type ListarEntregasMailResposta = z.infer<typeof ListarEntregasMailResposta>;

// ---------------------------------------------------------------------------------------------------------------
// Contratos Webmail (`https://mail.macuxifdv.com.br` · `/api/mail/*`)
// ---------------------------------------------------------------------------------------------------------------
export const EnderecoEmailMail = z.object({
  nome: z.string().max(120).optional().default(''),
  email: EmailCorporativo,
});
export type EnderecoEmailMail = z.infer<typeof EnderecoEmailMail>;

export const LoginWebmailEntrada = z
  .object({
    email: EmailCorporativo,
    senha: z.string().min(1, 'Informe a senha.').max(128),
  })
  .strict();
export type LoginWebmailEntrada = z.infer<typeof LoginWebmailEntrada>;

export const TrocarSenhaWebmailEntrada = z
  .object({
    senha_atual: z.string().min(1).max(128).optional(),
    senha_nova: z.string().min(8, 'A nova senha precisa ter ao menos 8 caracteres.').max(128),
  })
  .strict();
export type TrocarSenhaWebmailEntrada = z.infer<typeof TrocarSenhaWebmailEntrada>;

export const SegundoFatorWebmailEntrada = z
  .object({
    codigo: z.string().trim().regex(/^\d{6}$/, 'Informe o código de 6 dígitos.'),
  })
  .strict();
export type SegundoFatorWebmailEntrada = z.infer<typeof SegundoFatorWebmailEntrada>;

export const EnviarEmailEntrada = z
  .object({
    de_caixa_tipo: z.enum(['pessoal', 'compartilhada']).default('pessoal'),
    de_caixa_id: Uuid,
    para: z.array(EmailCorporativo).min(1, 'Informe ao menos um destinatário.').max(50),
    cc: z.array(EmailCorporativo).max(50).optional().default([]),
    cco: z.array(EmailCorporativo).max(50).optional().default([]),
    assunto: z.string().trim().min(1, 'Informe o assunto.').max(300),
    corpo_texto: z.string().max(200_000).optional().default(''),
    corpo_html: z.string().max(400_000).optional().default(''),
    thread_id: Uuid.optional(),
    in_reply_to: z.string().max(500).optional(),
    references: z.array(z.string().max(500)).max(30).optional().default([]),
    rascunho_id: Uuid.optional(),
    anexos_ids: z.array(Uuid).max(20).optional().default([]),
  })
  .strict();
export type EnviarEmailEntrada = z.infer<typeof EnviarEmailEntrada>;

export const SalvarRascunhoEntrada = z
  .object({
    rascunho_id: Uuid.optional(),
    de_caixa_tipo: z.enum(['pessoal', 'compartilhada']).default('pessoal'),
    de_caixa_id: Uuid,
    para: z.array(EmailCorporativo).max(50).optional().default([]),
    cc: z.array(EmailCorporativo).max(50).optional().default([]),
    cco: z.array(EmailCorporativo).max(50).optional().default([]),
    assunto: z.string().max(300).optional().default(''),
    corpo_texto: z.string().max(200_000).optional().default(''),
    corpo_html: z.string().max(400_000).optional().default(''),
    thread_id: Uuid.optional(),
  })
  .strict();
export type SalvarRascunhoEntrada = z.infer<typeof SalvarRascunhoEntrada>;

export const AtualizarThreadEntrada = z
  .object({
    pasta: PastaMail.optional(),
    lida: z.boolean().optional(),
  })
  .strict();
export type AtualizarThreadEntrada = z.infer<typeof AtualizarThreadEntrada>;

/** Consulta do fluxo inteligente de recuperação do Macuxi Mail. */
export const ConsultarEsqueciMailEntrada = z
  .object({
    email: EmailCorporativo,
  })
  .strict();
export type ConsultarEsqueciMailEntrada = z.infer<typeof ConsultarEsqueciMailEntrada>;

/** Pedido de senha temporária do Macuxi Mail ("Esqueci minha senha", paridade RN-CORE-13). */
export const PedirSenhaTemporariaMailEntrada = z
  .object({
    email: EmailCorporativo,
    email_recuperacao: EmailCorporativo.optional(),
    data_nascimento: DataNascimentoEntrada.optional(),
  })
  .strict();
export type PedirSenhaTemporariaMailEntrada = z.infer<typeof PedirSenhaTemporariaMailEntrada>;

export const RODAPE_EMAIL_MACUXI_MAIL = `Equipe Macuxi Mail · Boa Vista, RR · ${URL_MACUXI_MAIL.replace('https://', '')}`;

/**
 * Link do botão "Abrir o Macuxi Mail": tela de login com o e-mail preenchido no fragmento (`#email=…`).
 * LGPD-safe: o fragmento nunca vai ao servidor nem a logs, e a senha/token nunca entram na URL.
 */
export function urlEntrarMailPreenchida(email: string): string {
  return `${URL_MACUXI_MAIL}/#${new URLSearchParams({ email }).toString()}`;
}

/**
 * E-mail da senha temporária do Macuxi Mail (paridade 1:1 com `emailSenhaTemporaria` de `esqueci-senha.ts`):
 * enviado para o `email_secundario` da conta, sem link mágico nem token, informando o e-mail corporativo,
 * a senha temporária e o aviso de validade de 72 h com desbloqueio automático da conta. Função pura.
 */
export function emailSenhaTemporariaMail(e: {
  senha: string;
  validade_horas: number;
  email: string;
}): EmailSenhaTemporaria {
  if (e.senha.trim() === '' || /[\r\n]/.test(e.senha)) {
    throw new RangeError('emailSenhaTemporariaMail: senha vazia ou com quebra de linha');
  }
  if (!Number.isInteger(e.validade_horas) || e.validade_horas < 1) {
    throw new RangeError('emailSenhaTemporariaMail: validade_horas precisa ser inteiro ≥ 1');
  }
  if (e.email.trim() === '') {
    throw new RangeError('emailSenhaTemporariaMail: o e-mail é obrigatório');
  }

  const assunto = 'Sua senha temporária do Macuxi Mail';
  const email = e.email.trim();
  const campos = { email, senha_temporaria: e.senha, url_entrar: urlEntrarMailPreenchida(email) };
  const aviso = `Vale por ${e.validade_horas} horas e serve para entrar uma vez só. Ela também desbloqueia a conta.`;
  const texto = [
    'Sua senha temporária',
    '',
    'Recebemos um pedido de senha temporária para entrar no Macuxi Mail. Se não foi você, ignore este e-mail.',
    '',
    `E-mail: ${campos.email}`,
    `Senha temporária: ${campos.senha_temporaria}`,
    '',
    aviso,
    '',
    `Abrir o Macuxi Mail: ${campos.url_entrar}`,
    '',
    '--',
    RODAPE_EMAIL_MACUXI_MAIL,
  ].join('\n');

  const valores: Record<string, string> = { assunto, ...campos };
  const html = MODELO_HTML_SENHA_TEMPORARIA
    .replaceAll('entrar no Macuxi ERP', 'entrar no Macuxi Mail')
    .replaceAll('Abrir o Macuxi ERP', 'Abrir o Macuxi Mail')
    .replaceAll('Equipe Macuxi ERP · Boa Vista, RR · erp.macuxifdv.com.br', RODAPE_EMAIL_MACUXI_MAIL)
    .replace(/\{\{(assunto|email|senha_temporaria|url_entrar)\}\}/g, (_m, k: string) =>
      k === 'email' ? formatarEmailHtml(valores[k]!) : escaparHtmlEmail(valores[k]!),
    )
    .replace('Vale por 72 horas e serve para entrar uma vez só. Ela também desbloqueia a conta.', escaparHtmlEmail(aviso))
    .replace('Vale por 72 horas.', `Vale por ${e.validade_horas} horas.`);

  return { assunto, texto, html };
}

