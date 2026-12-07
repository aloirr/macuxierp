'use server';
import {
  AtivarBancoEntrada,
  CopiarBancoEntrada,
  InspecionarBancoEntrada,
  PrepararBancoEntrada,
  ReverterBancoEntrada,
  TestarBancoEntrada,
} from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import {
  ativarBanco,
  copiarBanco,
  inspecionarBanco,
  lerOperacaoBanco,
  lerStatusBanco,
  prepararBanco,
  reverterBanco,
  testarBanco,
} from '@/lib/config/api';
import { ConfigIndisponivel, ErroPlataforma } from '@/lib/config/erros';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';
import { ROTA_BANCO_DADOS } from '@/lib/config/menu-config';

function ehQuedaTransitoriaApi(e: unknown): boolean {
  if (e instanceof ConfigIndisponivel) return true;
  return e instanceof ErroPlataforma && (e.status === 502 || e.status === 503 || e.status === 504);
}

function errosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export async function atualizarStatusBancoAcao() {
  const r = await executarConfig('banco_dados', (token) => lerStatusBanco(token));
  if (r.ok) revalidatePath(ROTA_BANCO_DADOS);
  return r;
}

export async function testarBancoAcao(entrada: unknown) {
  const p = TestarBancoEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira os dados do servidor e tente de novo.', errosZod(p.error.issues));
  return executarConfig('banco_dados', (token) => testarBanco(token, p.data));
}

export async function inspecionarBancoAcao(entrada: unknown) {
  const p = InspecionarBancoEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira os dados do servidor e tente de novo.', errosZod(p.error.issues));
  return executarConfig('banco_dados', (token) => inspecionarBanco(token, p.data));
}

export async function prepararBancoAcao(entrada: unknown, chave: string) {
  const p = PrepararBancoEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira os dados antes de preparar o novo banco.', errosZod(p.error.issues));
  const r = await executarConfig('banco_dados', (token) => prepararBanco(token, p.data, chave));
  if (r.ok) revalidatePath(ROTA_BANCO_DADOS);
  return r;
}

export type ResultadoCopiaAcao =
  | Resultado<Awaited<ReturnType<typeof copiarBanco>>>
  | { ok: false; erro: string; campos: Record<string, string>; chaveNova: boolean; exigeSobrescrita?: true };

export async function copiarBancoAcao(entrada: unknown, chave: string): Promise<ResultadoCopiaAcao> {
  const p = CopiarBancoEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira os dados e a confirmação 2FA.', errosZod(p.error.issues));
  let exigeSobrescrita = false;
  const r = await executarConfig('banco_dados', async (token) => {
    try {
      return await copiarBanco(token, p.data, chave);
    } catch (e) {
      if (e instanceof ErroPlataforma && e.status === 409 && e.codigo === 'DESTINO_COM_DADOS') {
        exigeSobrescrita = true;
      }
      throw e;
    }
  });
  if (!r.ok && exigeSobrescrita) {
    return { ...r, exigeSobrescrita: true };
  }
  return r;
}

export async function consultarOperacaoBancoAcao(operacaoId: string) {
  return executarConfig('banco_dados', (token) => lerOperacaoBanco(token, operacaoId));
}

export type ResultadoViradaBancoAcao<
  T = Awaited<ReturnType<typeof ativarBanco>> | Awaited<ReturnType<typeof reverterBanco>>,
> =
  | Resultado<T>
  | { ok: false; erro: string; campos: Record<string, string>; chaveNova: boolean; reconectar?: true };

export async function ativarBancoAcao(
  entrada: unknown,
  chave: string,
): Promise<ResultadoViradaBancoAcao<Awaited<ReturnType<typeof ativarBanco>>>> {
  const p = AtivarBancoEntrada.safeParse(entrada);
  if (!p.success) return falha('Informe sua senha atual e o código 2FA (6 dígitos).', errosZod(p.error.issues));
  let reconectar = false;
  const r = await executarConfig('banco_dados', async (token) => {
    try {
      return await ativarBanco(token, p.data, chave);
    } catch (e) {
      if (ehQuedaTransitoriaApi(e)) {
        reconectar = true;
      }
      throw e;
    }
  });
  if (r.ok) revalidatePath(ROTA_BANCO_DADOS);
  if (!r.ok && reconectar) {
    return { ...r, reconectar: true };
  }
  return r;
}

export async function reverterBancoAcao(
  entrada: unknown,
  chave: string,
): Promise<ResultadoViradaBancoAcao<Awaited<ReturnType<typeof reverterBanco>>>> {
  const p = ReverterBancoEntrada.safeParse(entrada);
  if (!p.success) return falha('Informe sua senha atual e o código 2FA (6 dígitos).', errosZod(p.error.issues));
  let reconectar = false;
  const r = await executarConfig('banco_dados', async (token) => {
    try {
      return await reverterBanco(token, p.data, chave);
    } catch (e) {
      if (ehQuedaTransitoriaApi(e)) {
        reconectar = true;
      }
      throw e;
    }
  });
  if (r.ok) revalidatePath(ROTA_BANCO_DADOS);
  if (!r.ok && reconectar) {
    return { ...r, reconectar: true };
  }
  return r;
}
