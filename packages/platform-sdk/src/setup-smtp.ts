/**
 * Contratos compartilhados de Primeira Configuração (`/v1/setup/*`) e Painel E-mail SMTP
 * (`/v1/plataforma/smtp/*` e `/v1/setup/smtp/*`).
 *
 * Paridade 1:1 com o Macuxi FDV. Sem Node: serve ao browser e ao servidor.
 * - Nenhuma resposta de status SMTP inclui a senha (Regra 9).
 * - Na edição/teste, `senha` é opcional para preservar a senha cifrada já salva no cofre.
 */
import { z } from 'zod';

/** Nome do cookie HttpOnly da sessão temporária do assistente de primeira configuração. */
export const COOKIE_SETUP_SESSAO = 'mx_setup_sessao';

/** Caminhos absolutos da API de primeira configuração. */
export const CAMINHOS_SETUP = Object.freeze({
  estado: '/v1/setup/estado',
  autorizar: '/v1/setup/autorizar',
  bancoTestar: '/v1/setup/banco/testar',
  bancoPreparar: '/v1/setup/banco/preparar',
  bancoAtivar: '/v1/setup/banco/ativar',
  bancoOperacao: '/v1/setup/banco/operacao/:id',
  smtp: '/v1/setup/smtp',
  smtpTestarConexao: '/v1/setup/smtp/testar-conexao',
  smtpEnviarTeste: '/v1/setup/smtp/enviar-teste',
  smtpSalvar: '/v1/setup/smtp/salvar',
  smtpPendente: '/v1/setup/smtp/pendente',
  concluir: '/v1/setup/concluir',
} as const);

/** Caminhos relativos a `PREFIXO_PLATAFORMA` (`/v1/plataforma`) do Painel E-mail SMTP pós-setup. */
export const CAMINHOS_SMTP_PLATAFORMA = Object.freeze({
  status: '/smtp',
  testarConexao: '/smtp/testar-conexao',
  enviarTeste: '/smtp/enviar-teste',
  salvar: '/smtp/salvar',
  pendente: '/smtp/pendente',
} as const);

/** Ações de plataforma do Painel SMTP (exclusivo Master / `superadmin`). */
export const ACOES_SMTP_PLATAFORMA = Object.freeze([
  'plataforma.smtp.ver',
  'plataforma.smtp.testar',
  'plataforma.smtp.salvar',
] as const);

/** Padrão seguro de host SMTP (hostname/IPv4/IPv6 sem espaços nem quebras de linha). */
export const PADRAO_HOST_SMTP = /^[A-Za-z0-9]([A-Za-z0-9.:-]{0,251}[A-Za-z0-9])?$/;

const semQuebraLinha = (v: string) => !/[\r\n\0]/.test(v);

/** Modos operacionais do servidor. */
export const ModoServidorSchema = z.enum(['primeira_configuracao', 'operacao', 'manutencao_banco']);
export type ModoServidor = z.infer<typeof ModoServidorSchema>;

export const TlsSmtpSchema = z.enum(['starttls', 'tls']);
export type TlsSmtp = z.infer<typeof TlsSmtpSchema>;

export const EscopoSmtpSchema = z.enum(['produto', 'ambos']);
export type EscopoSmtp = z.infer<typeof EscopoSmtpSchema>;

export const UltimoTesteSmtpSchema = z
  .object({
    tipo: z.enum(['conexao', 'envio']),
    ok: z.boolean(),
    categoria: z.string().min(1).max(64),
    mensagem: z.string().min(1).max(500),
    em: z.string().min(1).max(64),
  })
  .strict();
export type UltimoTesteSmtp = z.infer<typeof UltimoTesteSmtpSchema>;

/** Status público do SMTP transacional — NUNCA devolve a senha em texto puro (`.strict()`). */
export const StatusSmtpSchema = z
  .object({
    status: z.enum(['ativo', 'pendente']),
    host: z.string().min(1).max(253).optional(),
    porta: z.number().int().min(1).max(65_535).optional(),
    tls: TlsSmtpSchema.optional(),
    usuario: z.string().min(1).max(254).optional(),
    tem_senha: z.boolean(),
    remetente: z.string().min(1).max(320).optional(),
    escopo: EscopoSmtpSchema,
    atualizado_em: z.string().min(1).max(64).optional(),
    ultimo_teste: UltimoTesteSmtpSchema.optional(),
  })
  .strict();
export type StatusSmtp = z.infer<typeof StatusSmtpSchema>;

export const BancoResumoSetupSchema = z
  .object({
    host: z.string().min(1).max(253),
    porta: z.number().int().min(1).max(65_535),
    banco: z.string().min(1).max(63),
    tls_modo: z.enum(['verify-full', 'require']).optional(),
  })
  .strict();
export type BancoResumoSetup = z.infer<typeof BancoResumoSetupSchema>;

/** Estado consolidado retornado em `GET /v1/setup/estado`. */
export const EstadoSetupSchema = z
  .object({
    modo: ModoServidorSchema,
    sessao_autenticada: z.boolean(),
    produto: z.literal('erp'),
    etapas: z
      .object({
        banco: z.enum(['pendente', 'ativo']),
        smtp: z.enum(['pendente', 'ativo']),
        superadmin: z.enum(['pendente', 'concluido']),
      })
      .strict(),
    banco_resumo: BancoResumoSetupSchema.optional(),
    smtp_resumo: StatusSmtpSchema.optional(),
  })
  .strict();
export type EstadoSetup = z.infer<typeof EstadoSetupSchema>;

/** Entrada do `POST /v1/setup/autorizar` (código temporário de uso único gerado na VM). */
export const AutorizarSetupEntradaSchema = z
  .object({
    codigo: z
      .string()
      .trim()
      .min(6, 'Informe o código temporário de configuração.')
      .max(128, 'Código muito longo.')
      .refine(semQuebraLinha, 'Código inválido.'),
  })
  .strict();
export type AutorizarSetupEntrada = z.infer<typeof AutorizarSetupEntradaSchema>;

/** Entrada do `POST /v1/setup/concluir` (criação do 1º Superadmin e encerramento definitivo do setup). */
export const ConcluirSetupEntradaSchema = z
  .object({
    nome: z
      .string()
      .trim()
      .min(2, 'Informe o nome completo (mínimo 2 caracteres).')
      .max(120, 'Nome muito longo.')
      .refine(semQuebraLinha, 'Nome inválido.'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Informe um e-mail válido.')
      .max(254, 'E-mail muito longo.')
      .refine(semQuebraLinha, 'E-mail inválido.'),
    senha: z
      .string()
      .min(8, 'A senha do Superadmin deve ter pelo menos 8 caracteres, com letras e caractere especial.')
      .max(256, 'Senha muito longa.')
      .refine(semQuebraLinha, 'Senha inválida.')
      .refine(
        (s) => /\p{L}/u.test(s) && /[^\p{L}0-9\s]/u.test(s),
        'A senha do Superadmin deve ter pelo menos 8 caracteres, com letras e caractere especial.',
      ),
  })
  .strict();
export type ConcluirSetupEntrada = z.infer<typeof ConcluirSetupEntradaSchema>;

/** Validação leve de remetente: aceita `email@dominio` ou `Nome <email@dominio>`. */
function remetenteValido(v: string): boolean {
  if (!semQuebraLinha(v)) return false;
  const limpo = v.trim();
  const m = /^[^<>]+<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/.exec(limpo);
  if (m) return Boolean(m[1]);
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(limpo);
}

const camposConfigSmtp = {
  host: z
    .string()
    .trim()
    .min(1, 'Informe o servidor SMTP (host).')
    .max(253, 'Host SMTP muito longo.')
    .refine((v) => PADRAO_HOST_SMTP.test(v) && !v.includes('..'), 'Host SMTP fora do formato permitido.'),
  porta: z.coerce
    .number()
    .int('Porta SMTP deve ser um número inteiro.')
    .min(1, 'Porta SMTP deve estar entre 1 e 65535.')
    .max(65_535, 'Porta SMTP deve estar entre 1 e 65535.'),
  tls: TlsSmtpSchema,
  usuario: z
    .string()
    .trim()
    .min(1, 'Informe o usuário SMTP.')
    .max(254, 'Usuário SMTP muito longo.')
    .refine(semQuebraLinha, 'Usuário SMTP inválido.'),
  /** Opcional na edição para preservar a senha cifrada já salva no cofre. */
  senha: z
    .string()
    .max(512, 'Senha SMTP muito longa.')
    .refine(semQuebraLinha, 'Senha SMTP não pode conter quebra de linha.')
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : v)),
  remetente: z
    .string()
    .trim()
    .min(3, 'Informe o e-mail remetente (From).')
    .max(320, 'Remetente muito longo.')
    .refine(remetenteValido, 'Informe um remetente válido (ex.: nao-responder@dominio.com ou Nome <email@dominio.com>).'),
  escopo: EscopoSmtpSchema.default('produto'),
};

/** Entrada para salvar ou testar configuração SMTP (`/v1/plataforma/smtp/*` e `/v1/setup/smtp/*`). */
export const ConfigSmtpEntradaSchema = z.object(camposConfigSmtp).strict();
export type ConfigSmtpEntrada = z.infer<typeof ConfigSmtpEntradaSchema>;

export const CategoriaTesteConexaoSmtpSchema = z.enum([
  'ok',
  'dns',
  'rede_porta',
  'tls',
  'autenticacao',
  'validacao',
]);
export type CategoriaTesteConexaoSmtp = z.infer<typeof CategoriaTesteConexaoSmtpSchema>;

export const TestarConexaoSmtpEntradaSchema = ConfigSmtpEntradaSchema;
export type TestarConexaoSmtpEntrada = z.infer<typeof TestarConexaoSmtpEntradaSchema>;

export const TestarConexaoSmtpRespostaSchema = z
  .object({
    ok: z.boolean(),
    categoria: CategoriaTesteConexaoSmtpSchema,
    mensagem: z.string().min(1).max(500),
    latencia_ms: z.number().int().nonnegative(),
  })
  .strict();
export type TestarConexaoSmtpResposta = z.infer<typeof TestarConexaoSmtpRespostaSchema>;

export const CategoriaEnvioTesteSmtpSchema = z.enum([
  'ok',
  'dns',
  'rede_porta',
  'tls',
  'autenticacao',
  'remetente_rejeitado',
  'destinatario_rejeitado',
  'validacao',
]);
export type CategoriaEnvioTesteSmtp = z.infer<typeof CategoriaEnvioTesteSmtpSchema>;

export const EnviarTesteSmtpEntradaSchema = z
  .object({
    ...camposConfigSmtp,
    destinatario: z
      .string()
      .trim()
      .toLowerCase()
      .email('Informe um e-mail destinatário válido para o teste.')
      .max(254, 'Destinatário muito longo.')
      .refine(semQuebraLinha, 'Destinatário inválido.'),
  })
  .strict();
export type EnviarTesteSmtpEntrada = z.infer<typeof EnviarTesteSmtpEntradaSchema>;

export const EnviarTesteSmtpRespostaSchema = z
  .object({
    ok: z.boolean(),
    categoria: CategoriaEnvioTesteSmtpSchema,
    mensagem: z.string().min(1).max(500),
    aceita_pelo_servidor: z.boolean(),
    latencia_ms: z.number().int().nonnegative(),
  })
  .strict();
export type EnviarTesteSmtpResposta = z.infer<typeof EnviarTesteSmtpRespostaSchema>;

/** Mensagem padrão obrigatória quando o servidor SMTP aceita a mensagem de teste (sem prometer entrega na caixa). */
export const MENSAGEM_ENVIO_TESTE_ACEITO_SMTP =
  'Mensagem aceita pelo servidor SMTP. A entrega na caixa de entrada depende do provedor de destino.';
