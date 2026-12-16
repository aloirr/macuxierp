'use server';
import { consultarEsqueci, pedirSenhaTemporaria } from '@/lib/esqueci-api';
import type { EntradaEnviarEsqueci, ResultadoConsultaEsqueci, ResultadoEsqueci } from '@/lib/esqueci-resultado';

/** Ações do painel "Esqueci a senha": o navegador nunca chama a API direto (a prova do BFF e o IP vão daqui). */
export async function consultarEsqueciAction(dados: { email: string }): Promise<ResultadoConsultaEsqueci> {
  return consultarEsqueci({ email: String(dados.email ?? '') });
}

export async function pedirEsqueciAction(dados: EntradaEnviarEsqueci): Promise<ResultadoEsqueci> {
  return pedirSenhaTemporaria({
    email: String(dados.email ?? ''),
    ...(dados.email_recuperacao !== undefined ? { email_recuperacao: String(dados.email_recuperacao) } : {}),
    ...(dados.data_nascimento !== undefined ? { data_nascimento: String(dados.data_nascimento) } : {}),
  });
}
