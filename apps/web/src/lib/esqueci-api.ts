import {
  CAMINHOS_ESQUECI_SENHA,
  ConsultarEsqueciEntrada,
  ConsultarEsqueciResposta,
  PedirSenhaTemporariaEntrada,
  SituacaoEsqueciResposta,
} from '@macuxierp/platform-sdk';
import { buscarNaApi, usaApiFalsaAgora } from './api';
import {
  interpretarEsqueci,
  TEXTOS_ESQUECI,
  type EntradaEnviarEsqueci,
  type ResultadoConsultaEsqueci,
  type ResultadoEsqueci,
} from './esqueci-resultado';
import { validarComSdk } from './login-regras';

/** Só no servidor (leva a prova do BFF e o IP do cliente ao limite por IP). Sem API configurada (fixture, fora de produção) o link aparece e o pedido responde neutro. */

/** `GET /v1/auth/esqueci/situacao`: falha de qualquer tipo = indisponível (o link some). */
export async function lerSituacaoEsqueci(): Promise<boolean> {
  if (usaApiFalsaAgora()) return true;
  try {
    const r = await buscarNaApi(CAMINHOS_ESQUECI_SENHA.situacao, { method: 'GET' });
    if (!r.ok) return false;
    const p = SituacaoEsqueciResposta.safeParse(await r.json());
    return p.success && p.data.esqueci_disponivel;
  } catch {
    return false;
  }
}

/** `POST /v1/auth/esqueci/consultar`: passo 1 da recuperação unificada (indica Cenário A ou Cenário B). */
export async function consultarEsqueci(entrada: { email: string }): Promise<ResultadoConsultaEsqueci> {
  const v = validarComSdk(ConsultarEsqueciEntrada, ['email'], entrada);
  if (!v.ok) return { tipo: 'campos', erros: v.erros };
  if (usaApiFalsaAgora()) return { tipo: 'ok', modo: 'cadastrar_recuperacao', possui_data_nascimento: true };
  try {
    const r = await buscarNaApi(CAMINHOS_ESQUECI_SENHA.consultar, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(v.dados),
    });
    const corpo = await r.json().catch(() => null);
    if (r.ok) {
      const p = ConsultarEsqueciResposta.safeParse(corpo);
      if (p.success) {
        return {
          tipo: 'ok',
          modo: p.data.modo,
          email_mascarado: p.data.email_mascarado,
          possui_data_nascimento: p.data.possui_data_nascimento,
        };
      }
      return { tipo: 'erro', texto: TEXTOS_ESQUECI.erroGenerico };
    }
    const falha = interpretarEsqueci(r.status, corpo);
    if (falha.tipo === 'ok') return { tipo: 'erro', texto: TEXTOS_ESQUECI.erroGenerico };
    return falha;
  } catch {
    return { tipo: 'erro', texto: TEXTOS_ESQUECI.erroGenerico };
  }
}

/** `POST /v1/auth/esqueci`: envia senha temporária validando Cenário A (e-mail) ou Cenário B (data de nascimento + e-mail pessoal). */
export async function pedirSenhaTemporaria(entrada: EntradaEnviarEsqueci): Promise<ResultadoEsqueci> {
  const limpo: EntradaEnviarEsqueci = {
    email: entrada.email,
    ...(entrada.email_recuperacao?.trim() ? { email_recuperacao: entrada.email_recuperacao.trim() } : {}),
    ...(entrada.data_nascimento?.trim() ? { data_nascimento: entrada.data_nascimento.trim() } : {}),
  };
  const p = PedirSenhaTemporariaEntrada.safeParse(limpo);
  if (!p.success) {
    const vEmail = validarComSdk(ConsultarEsqueciEntrada, ['email'], { email: entrada.email });
    if (!vEmail.ok) return { tipo: 'campos', erros: vEmail.erros };
    const erros: Record<string, string> = {};
    for (const issue of p.error.issues) {
      const campo = String(issue.path[0] ?? '');
      if (campo === 'email_recuperacao') erros.email_recuperacao = 'E-mail de recuperação inválido. Confira o endereço.';
      else if (campo === 'data_nascimento') erros.data_nascimento = TEXTOS_ESQUECI.erroDataInvalida;
    }
    return Object.keys(erros).length > 0
      ? { tipo: 'campos', erros }
      : { tipo: 'erro', texto: TEXTOS_ESQUECI.erroGenerico };
  }
  if (usaApiFalsaAgora()) return { tipo: 'ok' };
  try {
    const r = await buscarNaApi(CAMINHOS_ESQUECI_SENHA.tenant, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(p.data),
    });
    return interpretarEsqueci(r.status, await r.json().catch(() => null));
  } catch {
    return { tipo: 'erro', texto: TEXTOS_ESQUECI.erroGenerico };
  }
}
