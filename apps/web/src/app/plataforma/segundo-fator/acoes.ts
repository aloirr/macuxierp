'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ativarTotp, confirmarSegundoFator, iniciarCadastroTotp, type CadastroTotpNormalizado } from '@/lib/config/api';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';
import { ROTA_AUTENTICADOR, ROTA_BANCO_DADOS } from '@/lib/config/menu-config';
import { emitirEGravarTokenEmpresa } from '@/lib/sessao';

const CODIGO_6 = /^\d{6}$/;

/** T-0090 / ERP-04 (ADR 0012 §7-A): ações de servidor do segundo fator (TOTP e códigos de recuperação). */
export async function iniciarCadastroTotpAcao(): Promise<Resultado<CadastroTotpNormalizado>> {
  return executarConfig('segundo_fator', (t) => iniciarCadastroTotp(t));
}

export async function ativarTotpAcao(codigo: string): Promise<Resultado<{ codigos_recuperacao: string[] }>> {
  const limpo = codigo.replace(/\s+/g, '');
  if (!CODIGO_6.test(limpo)) return falha('Informe os 6 dígitos do autenticador.', { codigo: 'Use exatamente 6 dígitos.' });
  const r = await executarConfig('segundo_fator', (t) => ativarTotp(t, limpo));
  if (r.ok) {
    revalidatePath(ROTA_AUTENTICADOR);
    revalidatePath(ROTA_BANCO_DADOS);
  }
  return r;
}

export async function confirmarSegundoFatorAcao(entrada: {
  modo: 'totp' | 'recuperacao';
  valor: string;
}): Promise<Resultado<never>> {
  const limpo = entrada.valor.trim();
  if (entrada.modo === 'totp') {
    const digitos = limpo.replace(/\s+/g, '');
    if (!CODIGO_6.test(digitos)) return falha('Informe os 6 dígitos do autenticador.', { codigo: 'Use exatamente 6 dígitos.' });
    const r = await executarConfig('segundo_fator', async (t) => {
      await confirmarSegundoFator(t, { codigo: digitos });
      await emitirEGravarTokenEmpresa(t, { limparFilial: true });
    });
    if (!r.ok) return r;
    redirect('/');
  }
  if (limpo.length < 8 || limpo.length > 32) {
    return falha('Informe um código de recuperação válido.', { recuperacao: 'Confira o código guardado.' });
  }
  const r = await executarConfig('segundo_fator', async (t) => {
    await confirmarSegundoFator(t, { recuperacao: limpo });
    await emitirEGravarTokenEmpresa(t, { limparFilial: true });
  });
  if (!r.ok) return r;
  redirect('/');
}
