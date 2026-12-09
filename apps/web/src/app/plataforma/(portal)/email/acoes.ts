'use server';
import {
  AssinaturaPadraoMailEntrada,
  AtivarContaMailComHashEntrada,
  AtualizarCaixaMailEntrada,
  AtualizarContaMailEntrada,
  CriarCaixaMailEntrada,
  CriarContaMailEntrada,
  DefinirMembrosCaixaMailEntrada,
  RedefinirSenhaMailEntrada,
  SalvarConfigDnsMailEntrada,
  SalvarConfigResendMailEntrada,
} from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import {
  ativarContaEmailComHash,
  atualizarCaixaEmail,
  atualizarContaEmail,
  criarCaixaEmail,
  criarContaEmail,
  definirMembrosCaixaEmail,
  lerPainelEmail,
  listarEntregasEmail,
  listarUsuariosElegiveisEmail,
  provisionarSubdominioEmail,
  redefinirSenhaContaEmail,
  revalidarSubdominioEmail,
  revogarChavesResendEmail,
  salvarAssinaturaPadraoEmail,
  salvarConfigDnsEmail,
  salvarConfigResendEmail,
  testarConexaoResendEmail,
} from '@/lib/config/api';
import { executarConfig, falha } from '@/lib/config/executar';
import { ROTA_EMAIL } from '@/lib/config/menu-config';

function errosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export async function recarregarPainelEmailAcao() {
  const r = await executarConfig('email', (token) => lerPainelEmail(token));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function listarUsuariosElegiveisEmailAcao() {
  return executarConfig('email', (token) => listarUsuariosElegiveisEmail(token));
}

export async function ativarContaEmailComHashAcao(entrada: unknown) {
  const p = AtivarContaMailComHashEntrada.safeParse(entrada);
  if (!p.success) {
    return falha(p.error.issues[0]?.message ?? 'Confira o nome de exibição e o e-mail secundário.', errosZod(p.error.issues));
  }
  const r = await executarConfig('email', (token) => ativarContaEmailComHash(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function salvarConfigDnsEmailAcao(entrada: unknown) {
  const p = SalvarConfigDnsMailEntrada.safeParse(entrada);
  if (!p.success) {
    return falha(p.error.issues[0]?.message ?? 'Confira o token de API DNS e o ID da zona.', errosZod(p.error.issues));
  }
  const r = await executarConfig('email', (token) => salvarConfigDnsEmail(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function provisionarSubdominioEmailAcao(slug: string) {
  const r = await executarConfig('email', (token) => provisionarSubdominioEmail(token, slug));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function revalidarSubdominioEmailAcao(slug: string) {
  const r = await executarConfig('email', (token) => revalidarSubdominioEmail(token, slug));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function criarContaEmailAcao(entrada: unknown) {
  const p = CriarContaMailEntrada.safeParse(entrada);
  if (!p.success) {
    return falha(p.error.issues[0]?.message ?? 'Confira o nome, o e-mail corporativo e o e-mail secundário.', errosZod(p.error.issues));
  }
  const r = await executarConfig('email', (token) => criarContaEmail(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function atualizarContaEmailAcao(id: string, entrada: unknown) {
  const p = AtualizarContaMailEntrada.safeParse(entrada);
  if (!p.success) {
    return falha(p.error.issues[0]?.message ?? 'Confira os dados da conta.', errosZod(p.error.issues));
  }
  const r = await executarConfig('email', (token) => atualizarContaEmail(token, id, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function redefinirSenhaContaEmailAcao(id: string, entrada: unknown = {}) {
  const p = RedefinirSenhaMailEntrada.safeParse(entrada);
  if (!p.success) return falha('Senha temporária inválida.', errosZod(p.error.issues));
  const r = await executarConfig('email', (token) => redefinirSenhaContaEmail(token, id, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function criarCaixaEmailAcao(entrada: unknown) {
  const p = CriarCaixaMailEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira o nome e o endereço da caixa compartilhada.', errosZod(p.error.issues));
  const r = await executarConfig('email', (token) => criarCaixaEmail(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function atualizarCaixaEmailAcao(id: string, entrada: unknown) {
  const p = AtualizarCaixaMailEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira os dados da caixa compartilhada.', errosZod(p.error.issues));
  const r = await executarConfig('email', (token) => atualizarCaixaEmail(token, id, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function definirMembrosCaixaEmailAcao(id: string, entrada: unknown) {
  const p = DefinirMembrosCaixaMailEntrada.safeParse(entrada);
  if (!p.success) return falha('Selecione membros válidos.', errosZod(p.error.issues));
  const r = await executarConfig('email', (token) => definirMembrosCaixaEmail(token, id, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function salvarAssinaturaPadraoEmailAcao(entrada: unknown) {
  const p = AssinaturaPadraoMailEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira o texto da assinatura padrão.', errosZod(p.error.issues));
  const r = await executarConfig('email', (token) => salvarAssinaturaPadraoEmail(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function salvarConfigResendEmailAcao(entrada: unknown) {
  const p = SalvarConfigResendMailEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira o domínio, as chaves e o e-mail de aviso.', errosZod(p.error.issues));
  const r = await executarConfig('email', (token) => salvarConfigResendEmail(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function testarConexaoResendEmailAcao() {
  const r = await executarConfig('email', (token) => testarConexaoResendEmail(token));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function revogarChavesResendEmailAcao() {
  const r = await executarConfig('email', (token) => revogarChavesResendEmail(token));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function listarEntregasEmailAcao(filtro: { tipo?: string; busca?: string; limite?: number }) {
  return executarConfig('email', (token) => listarEntregasEmail(token, filtro));
}
