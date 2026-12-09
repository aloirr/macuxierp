'use server';
import {
  AutorizarSetupEntradaSchema,
  COOKIE_SETUP_SESSAO,
  ConcluirSetupEntradaSchema,
  ConfigSmtpEntradaSchema,
  DestinoBancoEntrada,
  EnviarTesteSmtpEntradaSchema,
  TestarConexaoSmtpEntradaSchema,
  type EstadoSetup,
  type StatusSmtp,
} from '@macuxierp/platform-sdk';
import { cookies } from 'next/headers';
import {
  ErroSetup,
  SetupIndisponivel,
  ativarBancoSetup,
  autorizarSetup,
  concluirSetup,
  consultarEstadoSetup,
  consultarOperacaoBancoSetup,
  enviarTesteSmtpSetup,
  lerTokenSetup,
  marcarSmtpPendenteSetup,
  opcoesCookieSetup,
  prepararBancoSetup,
  salvarSmtpSetup,
  testarBancoSetup,
  testarConexaoSmtpSetup,
  type BancoAtivarSetupResposta,
  type BancoOperacaoSetupResposta,
  type BancoPrepararSetupResposta,
  type BancoTestarSetupResposta,
  type ConcluirSetupResposta,
} from '@/lib/setup/api';

export type ResultadoSetupAcao<T> =
  | { ok: true; valor: T }
  | { ok: false; erro: string; campos?: Record<string, string>; sessaoExpirada?: boolean; setupEncerrado?: boolean };

function errosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

function traduzirErroSetup(e: unknown): ResultadoSetupAcao<never> {
  if (e instanceof ErroSetup) {
    return {
      ok: false,
      erro: e.mensagem,
      ...(Object.keys(e.campos).length > 0 ? { campos: e.campos } : {}),
      ...(e.status === 401 ? { sessaoExpirada: true } : {}),
      ...(e.codigo === 'SETUP_ENCERRADO' ? { setupEncerrado: true } : {}),
    };
  }
  if (e instanceof SetupIndisponivel) {
    return { ok: false, erro: 'Servidor indisponível no momento. Tente novamente em instantes.' };
  }
  return { ok: false, erro: 'Não foi possível concluir a operação. Tente novamente.' };
}

async function exigirSessaoSetup(): Promise<string> {
  const token = await lerTokenSetup();
  if (!token) {
    throw new ErroSetup(401, 'NAO_AUTENTICADO', 'Sessão temporária ausente ou expirada. Valide um código da VM.');
  }
  return token;
}

export async function autorizarSetupAcao(codigoBruto: string): Promise<ResultadoSetupAcao<EstadoSetup>> {
  const p = AutorizarSetupEntradaSchema.safeParse({ codigo: codigoBruto });
  if (!p.success) {
    return { ok: false, erro: 'Informe um código temporário válido gerado na VM.', campos: errosZod(p.error.issues) };
  }
  try {
    const { token, expira_em } = await autorizarSetup(p.data.codigo);
    const jar = await cookies();
    jar.set(COOKIE_SETUP_SESSAO, token, opcoesCookieSetup(expira_em));
    const estado = await consultarEstadoSetup(token);
    return { ok: true, valor: estado };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function recarregarEstadoSetupAcao(): Promise<ResultadoSetupAcao<EstadoSetup>> {
  try {
    const token = await lerTokenSetup();
    const estado = await consultarEstadoSetup(token);
    return { ok: true, valor: estado };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function testarBancoSetupAcao(destinoBruto: unknown): Promise<ResultadoSetupAcao<BancoTestarSetupResposta>> {
  const p = DestinoBancoEntrada.safeParse(destinoBruto);
  if (!p.success) {
    return { ok: false, erro: 'Confira os dados do servidor PostgreSQL.', campos: errosZod(p.error.issues) };
  }
  try {
    const token = await exigirSessaoSetup();
    return { ok: true, valor: await testarBancoSetup(token, p.data) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function prepararBancoSetupAcao(
  operacaoId: string,
  destinoBruto: unknown,
): Promise<ResultadoSetupAcao<BancoPrepararSetupResposta>> {
  const p = DestinoBancoEntrada.safeParse(destinoBruto);
  if (!p.success) {
    return { ok: false, erro: 'Confira os dados do servidor PostgreSQL antes de preparar.', campos: errosZod(p.error.issues) };
  }
  try {
    const token = await exigirSessaoSetup();
    return { ok: true, valor: await prepararBancoSetup(token, operacaoId, p.data) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function consultarOperacaoBancoSetupAcao(
  operacaoId: string,
): Promise<ResultadoSetupAcao<BancoOperacaoSetupResposta>> {
  try {
    const token = await exigirSessaoSetup();
    return { ok: true, valor: await consultarOperacaoBancoSetup(token, operacaoId) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function ativarBancoSetupAcao(
  operacaoId: string,
  destinoBruto: unknown,
): Promise<ResultadoSetupAcao<{ ativacao: BancoAtivarSetupResposta; estado: EstadoSetup }>> {
  const p = DestinoBancoEntrada.safeParse(destinoBruto);
  if (!p.success) {
    return { ok: false, erro: 'Confira os dados do servidor PostgreSQL antes de ativar.', campos: errosZod(p.error.issues) };
  }
  try {
    const token = await exigirSessaoSetup();
    const ativacao = await ativarBancoSetup(token, operacaoId, p.data);
    const estado = await consultarEstadoSetup(token);
    return { ok: true, valor: { ativacao, estado } };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function testarConexaoSmtpSetupAcao(entrada: unknown) {
  const p = TestarConexaoSmtpEntradaSchema.safeParse(entrada);
  if (!p.success) {
    return { ok: false as const, erro: 'Confira os parâmetros SMTP antes de testar.', campos: errosZod(p.error.issues) };
  }
  try {
    const token = await exigirSessaoSetup();
    return { ok: true as const, valor: await testarConexaoSmtpSetup(token, p.data) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function enviarTesteSmtpSetupAcao(entrada: unknown) {
  const p = EnviarTesteSmtpEntradaSchema.safeParse(entrada);
  if (!p.success) {
    return { ok: false as const, erro: 'Confira os parâmetros SMTP e o destinatário.', campos: errosZod(p.error.issues) };
  }
  try {
    const token = await exigirSessaoSetup();
    return { ok: true as const, valor: await enviarTesteSmtpSetup(token, p.data) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function salvarSmtpSetupAcao(entrada: unknown): Promise<ResultadoSetupAcao<StatusSmtp>> {
  const p = ConfigSmtpEntradaSchema.safeParse(entrada);
  if (!p.success) {
    return { ok: false, erro: 'Confira os parâmetros SMTP antes de salvar.', campos: errosZod(p.error.issues) };
  }
  try {
    const token = await exigirSessaoSetup();
    return { ok: true, valor: await salvarSmtpSetup(token, p.data) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function marcarSmtpPendenteSetupAcao(): Promise<ResultadoSetupAcao<StatusSmtp>> {
  try {
    const token = await exigirSessaoSetup();
    return { ok: true, valor: await marcarSmtpPendenteSetup(token) };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}

export async function concluirSetupAcao(entrada: unknown): Promise<ResultadoSetupAcao<ConcluirSetupResposta>> {
  const p = ConcluirSetupEntradaSchema.safeParse(entrada);
  if (!p.success) {
    return {
      ok: false,
      erro: 'Confira nome completo, e-mail válido e senha com no mínimo 8 caracteres, com letras e caractere especial.',
      campos: errosZod(p.error.issues),
    };
  }
  try {
    const token = await exigirSessaoSetup();
    const res = await concluirSetup(token, p.data);
    const jar = await cookies();
    jar.delete({ name: COOKIE_SETUP_SESSAO, path: '/' });
    return { ok: true, valor: res };
  } catch (e) {
    return traduzirErroSetup(e);
  }
}
