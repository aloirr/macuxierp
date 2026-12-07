/**
 * Contratos da Frente D — `/plataforma › Banco de Dados` (ADR 0028, RF-BD-01..14, RN-BD-01..16).
 * Fonte única compartilhada por `apps/api`, `apps/web` e testes. Sem Node: serve ao browser e ao servidor.
 *
 * Regras de segurança embutidas no contrato:
 * - RN-BD-01: acesso exclusivo do Master (`superadmin`);
 * - RN-BD-05: validação estrita de host (anti-SSRF), porta (1024..65535), identificador PG, volume (5..65536 GiB) e CA PEM (sem PRIVATE KEY);
 * - RN-BD-13: sanitização de textos contra vazamento de senhas, connection strings e chaves privadas;
 * - RN-BD-14: confirmação forte (senha atual do Master + código TOTP de 6 dígitos) em `copiar`, `ativar`, `reverter` e `preparar` completo.
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';

/** Caminhos relativos a `PREFIXO_PLATAFORMA` (`/v1/plataforma`). */
export const CAMINHOS_BANCO_DADOS_PLATAFORMA = Object.freeze({
  status: '/banco/status',
  testar: '/banco/testar',
  inspecionar: '/banco/inspecionar',
  preparar: '/banco/preparar',
  copiar: '/banco/copiar',
  operacao: '/banco/operacoes/:id',
  ativar: '/banco/ativar',
  reverter: '/banco/reverter',
} as const);

/** Lista fechada de ações de auditoria e permissão do módulo Banco de Dados (exclusivo Master). */
export const ACOES_BANCO_DADOS_PLATAFORMA = Object.freeze([
  'plataforma.banco.status',
  'plataforma.banco.testar',
  'plataforma.banco.inspecionar',
  'plataforma.banco.preparar',
  'plataforma.banco.copiar',
  'plataforma.banco.operacao',
  'plataforma.banco.ativar',
  'plataforma.banco.reverter',
] as const);

/** Limite de chamadas do `POST /v1/plataforma/banco/testar` por Master (RN-BD / ADR 0028). */
export const LIMITE_TESTAR_BANCO = Object.freeze({ maximo: 10, janela_s: 60 } as const);

/** Padrão de identificador PostgreSQL seguro (RN-BD-05). */
export const PADRAO_IDENTIFICADOR_PG = /^[a-z_][a-z0-9_]{0,62}$/;
/** Padrão de hostname/IPv4/IPv6 permitido para servidor PostgreSQL (RN-BD-05). */
export const PADRAO_HOST_BANCO = /^[A-Za-z0-9]([A-Za-z0-9.:-]{0,251}[A-Za-z0-9])?$/;
/** Tamanho máximo do certificado CA PEM (64 KiB, RN-BD-05). */
export const TAMANHO_MAXIMO_CA_PEM = 64 * 1024;

const InstanteIso = z.string().datetime();
const Uuid = z.string().regex(PADRAO_UUID, 'UUID inválido');

/**
 * Valida host de destino bloqueando loopback, link-local/metadata cloud e endereços locais proibidos (RN-BD-05).
 * Função pura (sem DNS/OS; o `macuxi-dbctl` complementa na VM com `ip -o route get`).
 */
export function validarHostDestinoBanco(hostBruto: string): { valido: true; host: string } | { valido: false; motivo: string } {
  const host = hostBruto.trim();
  if (!host || !PADRAO_HOST_BANCO.test(host) || host.includes('..')) {
    return { valido: false, motivo: 'Host ou IP inválido.' };
  }
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '::1' ||
    lower === '0:0:0:0:0:0:0:1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower.startsWith('fe80:') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return { valido: false, motivo: 'Host local ou de metadados de nuvem não é permitido.' };
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const octetos = ipv4.slice(1).map(Number);
    if (octetos.some((n) => n < 0 || n > 255)) {
      return { valido: false, motivo: 'Endereço IPv4 inválido.' };
    }
    const [a, b] = octetos as [number, number, number, number];
    if (a === 127 || a === 0) {
      return { valido: false, motivo: 'Endereço loopback (127.0.0.0/8) não é permitido.' };
    }
    if (a === 169 && b === 254) {
      return { valido: false, motivo: 'Endereço link-local / metadata (169.254.0.0/16) não é permitido.' };
    }
  }
  return { valido: true, host };
}

/**
 * Valida certificado CA PEM público opcional (RN-BD-05): exige bloco CERTIFICATE, limite 64 KiB e recusa chaves privadas.
 */
export function validarCaPemBanco(caBruto: string): { valido: true; ca_pem: string } | { valido: false; motivo: string } {
  const ca = caBruto.trim();
  if (ca.length === 0) return { valido: true, ca_pem: '' };
  if (ca.length > TAMANHO_MAXIMO_CA_PEM) {
    return { valido: false, motivo: 'Certificado CA excede o limite de 64 KiB.' };
  }
  if (/BEGIN[ \t]+[A-Z0-9 ]*PRIVATE KEY/i.test(ca)) {
    return { valido: false, motivo: 'Chave privada não é permitida no campo de certificado CA.' };
  }
  if (!/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(ca)) {
    return { valido: false, motivo: 'Informe um certificado PEM válido (BEGIN CERTIFICATE).' };
  }
  return { valido: true, ca_pem: ca };
}

/**
 * Sanitiza mensagens de erro ou logs removendo senhas conhecidas, URLs PostgreSQL, variáveis PGPASSWORD e blocos PRIVATE KEY
 * (Regra 9 / RN-BD-13).
 */
export function sanitizarTextoSemSegredos(texto: string, segredos: readonly (string | null | undefined)[] = []): string {
  let limpo = texto
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, 'postgresql://[oculto]')
    .replace(/PGPASSWORD=[^\s'"`]+/gi, 'PGPASSWORD=[oculto]')
    .replace(/MACUXI[A-Z0-9_]*(?:SENHA|SEGREDO|CHAVE|TOKEN|PEPPER)=[^\s'"`]+/gi, '[segredo-oculto]')
    .replace(/-----BEGIN[ \t]+[A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END[ \t]+[A-Z0-9 ]*PRIVATE KEY-----/gi, '[chave-privada-oculta]');
  for (const s of segredos) {
    if (typeof s === 'string' && s.length >= 3) {
      limpo = limpo.split(s).join('[oculto]');
    }
  }
  return limpo;
}

/** Parâmetros de destino do servidor PostgreSQL (RN-BD-05). */
export const DestinoBancoEntrada = z
  .object({
    host: z
      .string()
      .trim()
      .min(1, 'Informe o host ou IP privado.')
      .max(253, 'Host muito longo.')
      .superRefine((val, ctx) => {
        const r = validarHostDestinoBanco(val);
        if (!r.valido) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.motivo });
      }),
    porta: z.coerce.number().int().min(1024, 'Porta deve estar entre 1024 e 65535.').max(65535, 'Porta deve estar entre 1024 e 65535.').default(5432),
    banco: z.string().trim().regex(PADRAO_IDENTIFICADOR_PG, 'Use apenas letras minúsculas, números e _ (iniciando por letra ou _).'),
    volume_gib: z.coerce.number().int().min(5, 'Volume mínimo: 5 GiB.').max(65536, 'Volume máximo: 65536 GiB.').default(20),
    admin_usuario: z.string().trim().regex(PADRAO_IDENTIFICADOR_PG, 'Identificador PostgreSQL inválido para usuário admin.'),
    admin_senha: z.string().min(1, 'Informe a senha do usuário admin.').max(256, 'Senha admin muito longa.'),
    ca_pem: z
      .string()
      .optional()
      .transform((v) => (v === undefined ? undefined : v.trim() || undefined))
      .superRefine((val, ctx) => {
        if (val === undefined) return;
        const r = validarCaPemBanco(val);
        if (!r.valido) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.motivo });
      }),
  })
  .strict();
export type DestinoBancoEntrada = z.infer<typeof DestinoBancoEntrada>;

/** Confirmação forte obrigatória no ERP (RN-BD-14): senha atual do Master + código TOTP de 6 dígitos. */
export const ConfirmacaoForteBanco = z
  .object({
    senha_master: z.string().min(1, 'Informe sua senha atual.').max(256),
    codigo_totp: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => /^\d{6}$/.test(v), 'Informe o código 2FA (TOTP) de 6 dígitos.'),
  })
  .strict();
export type ConfirmacaoForteBanco = z.infer<typeof ConfirmacaoForteBanco>;

export const ModoPreparoBanco = z.enum(['superadmin', 'completo']);
export type ModoPreparoBanco = z.infer<typeof ModoPreparoBanco>;

export const TestarBancoEntrada = z
  .object({
    destino: DestinoBancoEntrada,
    modo_preparo: ModoPreparoBanco.default('completo'),
  })
  .strict();
export type TestarBancoEntrada = z.infer<typeof TestarBancoEntrada>;

export const InspecionarBancoEntrada = z
  .object({
    destino: DestinoBancoEntrada,
    banco_alvo: z
      .string()
      .trim()
      .regex(PADRAO_IDENTIFICADOR_PG, 'Identificador PostgreSQL inválido para banco selecionado.')
      .optional(),
  })
  .strict();
export type InspecionarBancoEntrada = z.infer<typeof InspecionarBancoEntrada>;

export const PrepararBancoEntrada = z
  .object({
    operacao_id: Uuid,
    destino: DestinoBancoEntrada,
    modo_preparo: ModoPreparoBanco.default('superadmin'),
    confirmar_sobrescrita: z.boolean().optional(),
    senha_master: z.string().min(1).max(256).optional(),
    codigo_totp: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => /^\d{6}$/.test(v), 'Informe o código 2FA (TOTP) de 6 dígitos.')
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.modo_preparo === 'completo') {
      if (!v.senha_master) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['senha_master'], message: 'Informe sua senha atual.' });
      if (!v.codigo_totp) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['codigo_totp'], message: 'Informe o código 2FA (TOTP) de 6 dígitos.' });
    }
  });
export type PrepararBancoEntrada = z.infer<typeof PrepararBancoEntrada>;

export const CopiarBancoEntrada = z
  .object({
    operacao_id: Uuid,
    destino: DestinoBancoEntrada,
    banco_origem: z
      .string()
      .trim()
      .regex(PADRAO_IDENTIFICADOR_PG, 'Identificador PostgreSQL inválido para banco de origem.')
      .optional(),
    confirmar_sobrescrita: z.boolean().default(false),
    senha_master: z.string().min(1, 'Informe sua senha atual.').max(256),
    codigo_totp: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => /^\d{6}$/.test(v), 'Informe o código 2FA (TOTP) de 6 dígitos.'),
  })
  .strict();
export type CopiarBancoEntrada = z.infer<typeof CopiarBancoEntrada>;

export const AtivarBancoEntrada = z
  .object({
    operacao_id: Uuid,
    destino: DestinoBancoEntrada,
    senha_master: z.string().min(1, 'Informe sua senha atual.').max(256),
    codigo_totp: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => /^\d{6}$/.test(v), 'Informe o código 2FA (TOTP) de 6 dígitos.'),
  })
  .strict();
export type AtivarBancoEntrada = z.infer<typeof AtivarBancoEntrada>;

export const ReverterBancoEntrada = z
  .object({
    senha_master: z.string().min(1, 'Informe sua senha atual.').max(256),
    codigo_totp: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => /^\d{6}$/.test(v), 'Informe o código 2FA (TOTP) de 6 dígitos.'),
    motivo: z.string().trim().max(200).optional(),
  })
  .strict();
export type ReverterBancoEntrada = z.infer<typeof ReverterBancoEntrada>;

// ---- Respostas (ZERO segredos, ZERO senha, ZERO connection string) ----

export const MaiorTabelaBanco = z.object({
  schema: z.string(),
  tabela: z.string(),
  tamanho_bytes: z.number().int().min(0),
  linhas_estimadas: z.number().int().min(0),
});
export type MaiorTabelaBanco = z.infer<typeof MaiorTabelaBanco>;

export const PapelBancoStatus = z.object({
  papel: z.string(),
  existe: z.boolean(),
  login: z.boolean(),
  superuser: z.boolean(),
  bypassrls: z.boolean(),
  createdb: z.boolean(),
  createrole: z.boolean(),
  membro_cruzado: z.boolean(),
  integro: z.boolean(),
});
export type PapelBancoStatus = z.infer<typeof PapelBancoStatus>;

export const ResumoBancoAnterior = z.object({
  host: z.string(),
  porta: z.number().int(),
  banco: z.string(),
  salvo_em_utc: InstanteIso.nullable().optional(),
});
export type ResumoBancoAnterior = z.infer<typeof ResumoBancoAnterior>;

export const UltimaViradaBanco = z.object({
  tipo: z.enum(['ativar', 'reverter']),
  resultado: z.enum(['ok', 'rollback_executado', 'falhou']),
  host: z.string(),
  porta: z.number().int(),
  banco: z.string(),
  motivo: z.string().nullable(),
  concluida_em_utc: InstanteIso,
});
export type UltimaViradaBanco = z.infer<typeof UltimaViradaBanco>;

export const StatusBancoResposta = z.object({
  conexao: z.object({
    conectado: z.boolean(),
    latencia_ms: z.number().int().min(0),
    pool_app: z.number().int().min(1),
    pool_worker: z.number().int().min(1),
  }),
  servidor: z.object({
    origem: z.enum(['superadmin', 'secrets_github']),
    host: z.string(),
    porta: z.number().int(),
    banco: z.string(),
    admin_usuario: z.string().min(1).optional(),
    versao_pg: z.string(),
    tls_ativo: z.boolean(),
    tls_modo: z.enum(['verify-full', 'require', 'no-verify']),
    tls_versao: z.string().nullable(),
  }),
  uso: z.object({
    tamanho_bytes: z.number().int().min(0),
    volume_gib: z.number().int().min(1),
    percentual_uso: z.number().min(0).max(100),
    conexoes_ativas: z.number().int().min(0),
    conexoes_totais: z.number().int().min(0),
    conexoes_maximas: z.number().int().min(1),
  }),
  migracoes: z.object({
    ultima_migracao: z.string().nullable(),
    aplicada_em_utc: InstanteIso.nullable(),
  }),
  backup: z.object({
    ultimo_em_utc: InstanteIso.nullable(),
    situacao: z.enum(['ok', 'atrasado', 'indisponivel']),
  }),
  maiores_tabelas: z.array(MaiorTabelaBanco),
  papeis: z.array(PapelBancoStatus),
  pg_auth_members_ok: z.boolean(),
  controlador_disponivel: z.boolean(),
  reversao_disponivel: z.boolean(),
  banco_anterior: ResumoBancoAnterior.nullable(),
  operacao_vm_em_andamento: z.boolean().optional(),
  ultima_virada: UltimaViradaBanco.nullable().optional(),
  atualizado_em_utc: InstanteIso,
});
export type StatusBancoResposta = z.infer<typeof StatusBancoResposta>;

export const DiagnosticoTesteBanco = z.object({
  versao_pg: z.string(),
  tls: z.boolean(),
  tls_verificado: z.boolean(),
  latencia_ms: z.number().int().min(0),
  createdb: z.boolean(),
  createrole: z.boolean(),
  rota_dev: z.string(),
  banco_existe: z.boolean(),
  destino_tem_dados: z.boolean(),
  tabelas_existentes: z.number().int().min(0),
  espaco_livre_bytes: z.number().int().min(0).nullable(),
  tamanho_origem_bytes: z.number().int().min(0),
  espaco_suficiente: z.boolean(),
});
export type DiagnosticoTesteBanco = z.infer<typeof DiagnosticoTesteBanco>;

export const SituacaoBancoInspecionado = z.enum([
  'vazio',
  'incompleto',
  'preparado',
  'com_dados',
  'outro_sistema',
  'historico_ilegivel',
  'rls_pendente',
  'inacessivel',
  'pronto',
  'com_tabelas',
]);
export type SituacaoBancoInspecionado = z.infer<typeof SituacaoBancoInspecionado>;

export const BancoInspecionado = z.object({
  nome: z.string(),
  tamanho_bytes: z.number().int().min(0),
  tabelas_qtd: z.number().int().min(0),
  ultima_migracao: z.string().nullable(),
  rls_violacoes: z.number().int().min(0),
  situacao: SituacaoBancoInspecionado,
});
export type BancoInspecionado = z.infer<typeof BancoInspecionado>;

export const InspecionarBancoResposta = z.object({
  ok: z.literal(true),
  host: z.string(),
  porta: z.number().int(),
  banco_selecionado: z.string(),
  versao_pg: z.string(),
  tls: z.boolean(),
  tls_verificado: z.boolean(),
  latencia_ms: z.number().int().min(0),
  bancos_destino: z.array(BancoInspecionado),
  bancos_origem: z.array(z.string()),
  maiores_tabelas: z.array(MaiorTabelaBanco),
  atualizado_em_utc: InstanteIso,
});
export type InspecionarBancoResposta = z.infer<typeof InspecionarBancoResposta>;

export const TestarBancoResposta = z.object({
  ok: z.literal(true),
  operacao_id: Uuid,
  expira_em_utc: InstanteIso,
  diagnostico: DiagnosticoTesteBanco,
  bancos_destino: z.array(BancoInspecionado).optional(),
  bancos_origem: z.array(z.string()).optional(),
  maiores_tabelas: z.array(MaiorTabelaBanco).optional(),
});
export type TestarBancoResposta = z.infer<typeof TestarBancoResposta>;

export const PrepararBancoResposta = z.object({
  ok: z.literal(true),
  operacao_id: Uuid,
  preparo_ok: z.literal(true),
  pronto_para_ativar: z.literal(true),
  resumo: z.object({
    banco_criado: z.boolean(),
    ultima_migracao: z.string().nullable(),
    papeis_ok: z.boolean(),
    modo_preparo: ModoPreparoBanco,
    duracao_ms: z.number().int().min(0),
  }),
});
export type PrepararBancoResposta = z.infer<typeof PrepararBancoResposta>;

export const EtapaOperacaoBanco = z.object({
  numero: z.number().int().min(1).max(4),
  titulo: z.string(),
  status: z.enum(['pendente', 'em_andamento', 'concluida', 'falhou']),
  detalhe: z.string().nullable().optional(),
  iniciado_em_utc: InstanteIso.nullable().optional(),
  concluido_em_utc: InstanteIso.nullable().optional(),
});
export type EtapaOperacaoBanco = z.infer<typeof EtapaOperacaoBanco>;

export const ItemConferenciaPosCopia = z.object({
  item: z.string(),
  origem: z.string(),
  destino: z.string(),
  conferido: z.boolean(),
});
export type ItemConferenciaPosCopia = z.infer<typeof ItemConferenciaPosCopia>;

export const ProgressoOperacaoBanco = z.object({
  operacao_id: Uuid,
  tipo: z.enum(['copiar', 'preparar', 'ativar', 'reverter']),
  status: z.enum(['pendente', 'em_andamento', 'concluida', 'falhou', 'revertida']),
  etapa_atual: z.number().int().min(1).max(4),
  total_etapas: z.literal(4),
  progresso_pct: z.number().int().min(0).max(100).optional(),
  iniciada_em_utc: InstanteIso.optional(),
  etapas: z.array(EtapaOperacaoBanco).length(4),
  conferencia: z.array(ItemConferenciaPosCopia).optional(),
  pronto_para_ativar: z.boolean(),
  worker_retomado: z.boolean().optional(),
  duracao_ms: z.number().int().min(0).optional(),
  erro_codigo: z.string().nullable().optional(),
  erro_mensagem: z.string().nullable().optional(),
  erro_worker: z.string().nullable().optional(),
  atualizado_em_utc: InstanteIso,
});
export type ProgressoOperacaoBanco = z.infer<typeof ProgressoOperacaoBanco>;

export const CopiarBancoResposta = ProgressoOperacaoBanco;
export type CopiarBancoResposta = ProgressoOperacaoBanco;

export const AtivarBancoResposta = z.object({
  ok: z.literal(true),
  ativado_em_utc: InstanteIso,
  rollback_executado: z.literal(false),
  versao_saude: z.string(),
  host: z.string(),
  porta: z.number().int(),
  banco: z.string(),
  tls_modo: z.enum(['verify-full', 'require']),
  reversao_disponivel: z.boolean(),
});
export type AtivarBancoResposta = z.infer<typeof AtivarBancoResposta>;

export const ReverterBancoResposta = z.object({
  ok: z.literal(true),
  revertido_em_utc: InstanteIso,
  versao_saude: z.string(),
  host: z.string(),
  porta: z.number().int(),
  banco: z.string(),
  tls_modo: z.enum(['verify-full', 'require']),
});
export type ReverterBancoResposta = z.infer<typeof ReverterBancoResposta>;
