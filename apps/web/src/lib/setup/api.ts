import {
  CAMINHOS_SETUP,
  COOKIE_SETUP_SESSAO,
  DiagnosticoTesteBanco,
  EnviarTesteSmtpRespostaSchema,
  EstadoSetupSchema,
  PADRAO_UUID,
  ProgressoOperacaoBanco,
  StatusSmtpSchema,
  TestarConexaoSmtpRespostaSchema,
  type ConcluirSetupEntrada,
  type ConfigSmtpEntrada,
  type DestinoBancoEntrada,
  type EnviarTesteSmtpEntrada,
  type EnviarTesteSmtpResposta,
  type EstadoSetup,
  type StatusSmtp,
  type TestarConexaoSmtpEntrada,
  type TestarConexaoSmtpResposta,
} from '@macuxierp/platform-sdk';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { buscarNaApi, usaApiFalsaAgora } from '../api';

/**
 * Cliente servidor-only das rotas `/v1/setup/*` (Assistente de Primeira Configuração do Macuxi ERP).
 * Encaminha o cookie `HttpOnly` `mx_setup_sessao` sem nunca expô-lo ao navegador nem gravar credenciais em log.
 */

const TRINTA_MINUTOS_S = 30 * 60;

export class ErroSetup extends Error {
  override readonly name = 'ErroSetup' as const;
  constructor(
    readonly status: number,
    readonly codigo: string,
    readonly mensagem: string,
    readonly campos: Record<string, string> = {},
  ) {
    super(`setup: HTTP ${status} ${codigo}`);
  }
}

export class SetupIndisponivel extends Error {
  override readonly name = 'SetupIndisponivel' as const;
}

const AutorizarRespostaSchema = z
  .object({
    ok: z.literal(true),
    expira_em: z.string().min(1),
  })
  .passthrough();

const BancoTestarSetupRespostaSchema = z
  .object({
    ok: z.literal(true),
    operacao_id: z.string().regex(PADRAO_UUID),
    expira_em_utc: z.string().optional(),
    diagnostico: DiagnosticoTesteBanco.optional(),
  })
  .passthrough();
export type BancoTestarSetupResposta = z.infer<typeof BancoTestarSetupRespostaSchema>;

const BancoPrepararSetupRespostaSchema = z
  .object({
    ok: z.literal(true),
    operacao_id: z.string().regex(PADRAO_UUID),
    preparo_ok: z.boolean().optional(),
    pronto_para_ativar: z.boolean().optional(),
    resumo: z.unknown().optional(),
  })
  .passthrough();
export type BancoPrepararSetupResposta = z.infer<typeof BancoPrepararSetupRespostaSchema>;

const BancoOperacaoSetupRespostaSchema = z
  .object({
    ok: z.literal(true),
    progresso: ProgressoOperacaoBanco.optional(),
  })
  .passthrough();
export type BancoOperacaoSetupResposta = z.infer<typeof BancoOperacaoSetupRespostaSchema>;

const BancoAtivarSetupRespostaSchema = z
  .object({
    ok: z.literal(true),
    ativado_em_utc: z.string().optional(),
    host: z.string().optional(),
    porta: z.number().int().optional(),
    banco: z.string().optional(),
    tls_modo: z.string().optional(),
  })
  .passthrough();
export type BancoAtivarSetupResposta = z.infer<typeof BancoAtivarSetupRespostaSchema>;

const ConcluirSetupRespostaSchema = z
  .object({
    ok: z.literal(true),
    modo: z.literal('operacao'),
    superadmin_id: z.string().min(1),
    concluido_em: z.string().min(1),
  })
  .passthrough();
export type ConcluirSetupResposta = z.infer<typeof ConcluirSetupRespostaSchema>;

export function opcoesCookieSetup(expiraEm?: string, agora: Date = new Date()) {
  const ate = expiraEm ? Math.floor((Date.parse(expiraEm) - agora.getTime()) / 1000) : TRINTA_MINUTOS_S;
  const maxAge = Number.isFinite(ate) ? Math.max(1, Math.min(TRINTA_MINUTOS_S, ate)) : TRINTA_MINUTOS_S;
  return {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge,
  } as const;
}

/** Lê o token `mx_setup_sessao` da requisição atual, se existir. */
export async function lerTokenSetup(): Promise<string | null> {
  const jar = await cookies();
  const valor = jar.get(COOKIE_SETUP_SESSAO)?.value?.trim();
  return valor && valor.length > 0 ? valor : null;
}

/** Extrai o valor do cookie `nome` do cabeçalho `Set-Cookie` devolvido pela API. */
export function extrairCookieDaResposta(r: Response, nome: string): string | null {
  const getSetCookie = (r.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const cabecalhos = typeof getSetCookie === 'function' ? getSetCookie.call(r.headers) : [r.headers.get('set-cookie') ?? ''];
  const prefixo = `${nome}=`;
  for (const linha of cabecalhos) {
    if (!linha) continue;
    const partes = linha.split(',');
    for (const trecho of partes) {
      const limpo = trecho.trim();
      if (limpo.startsWith(prefixo)) {
        const valor = limpo.slice(prefixo.length).split(';')[0]?.trim();
        if (valor) return valor;
      }
    }
  }
  return null;
}

async function chamarSetup(
  metodo: 'GET' | 'POST',
  caminho: string,
  opcoes: { token?: string | null; corpo?: unknown; timeoutMs?: number } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opcoes.token) headers.cookie = `${COOKIE_SETUP_SESSAO}=${opcoes.token}`;
  if (opcoes.corpo !== undefined) headers['content-type'] = 'application/json';
  try {
    return await buscarNaApi(
      caminho,
      {
        method: metodo,
        headers,
        body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
      },
      opcoes.timeoutMs,
    );
  } catch {
    throw new SetupIndisponivel('API não respondeu.');
  }
}

async function recusarSetup(r: Response): Promise<never> {
  let corpo: { codigo?: unknown; mensagem?: unknown; campos?: Record<string, unknown> } = {};
  try {
    corpo = (await r.json()) as typeof corpo;
  } catch {
    /* corpo fora do formato */
  }
  const codigo = typeof corpo.codigo === 'string' ? corpo.codigo : `HTTP_${r.status}`;
  const mensagemBruta = typeof corpo.mensagem === 'string' ? corpo.mensagem.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
  const campos = Object.fromEntries(
    Object.entries(corpo.campos ?? {}).filter(([, v]) => typeof v === 'string'),
  ) as Record<string, string>;

  if (r.status === 401) {
    throw new ErroSetup(401, codigo, mensagemBruta || 'Sessão de primeira configuração expirada. Informe um novo código temporário.', campos);
  }
  if (r.status === 403 && codigo === 'SETUP_ENCERRADO') {
    throw new ErroSetup(403, 'SETUP_ENCERRADO', mensagemBruta || 'A primeira configuração já foi concluída neste servidor.', campos);
  }
  if ((r.status >= 400 && r.status < 500) || (r.status === 503 && codigo)) {
    throw new ErroSetup(r.status, codigo, mensagemBruta || 'Não foi possível concluir a etapa da primeira configuração.', campos);
  }
  throw new SetupIndisponivel(`HTTP ${r.status}`);
}

async function validarSetup<S extends z.ZodTypeAny>(r: Response, schema: S): Promise<z.infer<S>> {
  if (!r.ok) return recusarSetup(r);
  const parsed = schema.safeParse(await r.json().catch(() => null));
  if (!parsed.success) throw new SetupIndisponivel('Resposta da API fora do contrato.');
  return parsed.data;
}

/** `GET /v1/setup/estado` — consulta modo atual e progresso do assistente. */
export async function consultarEstadoSetup(token?: string | null): Promise<EstadoSetup> {
  return validarSetup(await chamarSetup('GET', CAMINHOS_SETUP.estado, { token, timeoutMs: 8_000 }), EstadoSetupSchema);
}

/**
 * Consulta silenciosa de `GET /v1/setup/estado` para o redirecionamento automático na raiz `/`:
 * - Sem `MACUXIERP_API_URL` fora de produção (`usaApiFalsaAgora()`): retorna `null` sem fazer rede (não quebra testes unitários);
 * - Em qualquer falha de rede/timeout/contrato: retorna `null` para não derrubar o login padrão.
 */
export async function consultarEstadoSetupSilencioso(): Promise<EstadoSetup | null> {
  if (usaApiFalsaAgora()) return null;
  try {
    const r = await buscarNaApi(CAMINHOS_SETUP.estado, { method: 'GET' }, 3_000);
    if (!r.ok) return null;
    const parsed = EstadoSetupSchema.safeParse(await r.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** `POST /v1/setup/autorizar` — consome código temporário de uso único e retorna o token do cookie `mx_setup_sessao`. */
export async function autorizarSetup(codigo: string): Promise<{ expira_em: string; token: string }> {
  const r = await chamarSetup('POST', CAMINHOS_SETUP.autorizar, { corpo: { codigo }, timeoutMs: 12_000 });
  if (!r.ok) return recusarSetup(r);
  const token = extrairCookieDaResposta(r, COOKIE_SETUP_SESSAO);
  const corpo = AutorizarRespostaSchema.safeParse(await r.json().catch(() => null));
  if (!corpo.success || !token) {
    throw new SetupIndisponivel('Sessão temporária de configuração não recebida da API.');
  }
  return { expira_em: corpo.data.expira_em, token };
}

/** `POST /v1/setup/banco/testar` */
export async function testarBancoSetup(token: string, destino: DestinoBancoEntrada): Promise<BancoTestarSetupResposta> {
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.bancoTestar, { token, corpo: { destino }, timeoutMs: 35_000 }),
    BancoTestarSetupRespostaSchema,
  );
}

/** `POST /v1/setup/banco/preparar` (modo primeira_instalacao) */
export async function prepararBancoSetup(
  token: string,
  operacaoId: string,
  destino: DestinoBancoEntrada,
): Promise<BancoPrepararSetupResposta> {
  if (!PADRAO_UUID.test(operacaoId)) throw new ErroSetup(400, 'VALIDACAO', 'Identificador da operação inválido.');
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.bancoPreparar, {
      token,
      corpo: { operacao_id: operacaoId, destino },
      timeoutMs: 300_000,
    }),
    BancoPrepararSetupRespostaSchema,
  );
}

/** `GET /v1/setup/banco/operacao/:id` */
export async function consultarOperacaoBancoSetup(token: string, operacaoId: string): Promise<BancoOperacaoSetupResposta> {
  if (!PADRAO_UUID.test(operacaoId)) throw new ErroSetup(400, 'VALIDACAO', 'Identificador da operação inválido.');
  const caminho = CAMINHOS_SETUP.bancoOperacao.replace(':id', operacaoId);
  return validarSetup(
    await chamarSetup('GET', caminho, { token, timeoutMs: 15_000 }),
    BancoOperacaoSetupRespostaSchema,
  );
}

/** `POST /v1/setup/banco/ativar` */
export async function ativarBancoSetup(
  token: string,
  operacaoId: string,
  destino: DestinoBancoEntrada,
): Promise<BancoAtivarSetupResposta> {
  if (!PADRAO_UUID.test(operacaoId)) throw new ErroSetup(400, 'VALIDACAO', 'Identificador da operação inválido.');
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.bancoAtivar, {
      token,
      corpo: { operacao_id: operacaoId, destino },
      timeoutMs: 120_000,
    }),
    BancoAtivarSetupRespostaSchema,
  );
}

/** `GET /v1/setup/smtp` */
export async function lerStatusSmtpSetup(token: string): Promise<StatusSmtp> {
  return validarSetup(await chamarSetup('GET', CAMINHOS_SETUP.smtp, { token, timeoutMs: 15_000 }), StatusSmtpSchema);
}

/** `POST /v1/setup/smtp/testar-conexao` */
export async function testarConexaoSmtpSetup(
  token: string,
  corpo: TestarConexaoSmtpEntrada,
): Promise<TestarConexaoSmtpResposta> {
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.smtpTestarConexao, { token, corpo, timeoutMs: 25_000 }),
    TestarConexaoSmtpRespostaSchema,
  );
}

/** `POST /v1/setup/smtp/enviar-teste` */
export async function enviarTesteSmtpSetup(
  token: string,
  corpo: EnviarTesteSmtpEntrada,
): Promise<EnviarTesteSmtpResposta> {
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.smtpEnviarTeste, { token, corpo, timeoutMs: 30_000 }),
    EnviarTesteSmtpRespostaSchema,
  );
}

/** `POST /v1/setup/smtp/salvar` */
export async function salvarSmtpSetup(token: string, corpo: ConfigSmtpEntrada): Promise<StatusSmtp> {
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.smtpSalvar, { token, corpo, timeoutMs: 25_000 }),
    StatusSmtpSchema,
  );
}

/** `POST /v1/setup/smtp/pendente` */
export async function marcarSmtpPendenteSetup(token: string): Promise<StatusSmtp> {
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.smtpPendente, { token, timeoutMs: 15_000 }),
    StatusSmtpSchema,
  );
}

/** `POST /v1/setup/concluir` */
export async function concluirSetup(token: string, corpo: ConcluirSetupEntrada): Promise<ConcluirSetupResposta> {
  return validarSetup(
    await chamarSetup('POST', CAMINHOS_SETUP.concluir, { token, corpo, timeoutMs: 25_000 }),
    ConcluirSetupRespostaSchema,
  );
}
