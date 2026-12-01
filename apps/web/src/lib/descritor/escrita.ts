/** Regras puras da escrita pelo shell: que caminho de API uma tela pode chamar e como a resposta vira texto (sem dado pessoal). */
import { type EuResposta, type ManifestoModulo, type ModuloId } from '@macuxierp/platform-sdk';
import { ehRespostaDefinitiva } from './idempotencia';
import { erroEmailEmUso } from '../email-em-uso';
import { FALHA, SESSAO_EXPIRADA } from '../textos';
import { textoEsperaEnvio, textoHierarquia } from '../usuarios-textos';

const CAMINHO_ESCRITA = /^\/v1\/([a-z][a-z0-9-]*)\/[A-Za-z0-9/_-]*$/;
const METODOS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * O caminho é `/v1/<modulo>/...`, o módulo está licenciado para a empresa e o perfil entra no manifesto dele. É só a primeira
 * barreira do shell: a API checa de novo perfil, tenant, licença e a ação (RN-CORE-02).
 */
export function escritaPermitida(metodo: string, caminho: string, eu: EuResposta, manifestos: readonly ManifestoModulo[]): ModuloId | null {
  return METODOS.has(metodo) ? caminhoPermitido(caminho, eu, manifestos) : null;
}

/** Mesma barreira da escrita, para a leitura (GET) de um diálogo: caminho `/v1/<modulo>/...`, módulo licenciado e perfil no manifesto. */
export const leituraPermitida = caminhoPermitido;

function caminhoPermitido(caminho: string, eu: EuResposta, manifestos: readonly ManifestoModulo[]): ModuloId | null {
  if (caminho.includes('..')) return null;
  const m = CAMINHO_ESCRITA.exec(caminho);
  if (!m) return null;
  const modulo = m[1] as ModuloId;
  const licenciado = eu.modulos.some((x) => x.id === modulo);
  const perfilOk = manifestos.some((f) => f.id === modulo && f.perfis.includes(eu.usuario.perfil));
  return licenciado && perfilOk ? modulo : null;
}

export interface ResultadoEscrita {
  ok: boolean;
  mensagem: string;
  /** `id` do registro criado, quando a API devolve. */
  id?: string;
  /** Campo -> mensagem, quando a API aponta. */
  campos?: Record<string, string>;
  /** Status HTTP da falha e `codigo` do corpo de erro da API (o texto da tela é do módulo; nunca dado do registro). */
  status?: number;
  codigo?: string;
  /** 412/409: a versão mudou; a tela recarrega. */
  desatualizado?: boolean;
  /** 4xx definitivo (a API guardou a resposta da Idempotency-Key): corpo novo pede chave nova. */
  definitivo?: boolean;
  /** Valor que vale uma vez (senha provisória, RN-CORE-10): vai só à tela que o mostra e some ao fechar; nunca a log. */
  segredo?: string;
  /** RN-CORE-58: a API mandou a senha temporária por e-mail (`email_enviado`); a tela só avisa, nunca mostra senha. */
  emailEnviado?: boolean;
}

export { SESSAO_EXPIRADA };

const FIXAS: Readonly<Record<number, string>> = {
  403: 'Seu perfil não pode fazer esta ação.',
  404: 'Registro não encontrado.',
  409: 'O registro mudou ou a ação não vale mais neste estado. Atualize a página.',
  412: 'Outra pessoa alterou este registro. Atualize a página e tente de novo.',
  422: 'Não foi possível concluir. Confira os dados e tente de novo.',
  429: 'Muitas tentativas. Aguarde um instante.',
};

/** Lê `mensagem` e `campos` do corpo de erro da API, sem repassar nada fora do esperado. */
export function resultadoDaResposta(status: number, ok: boolean, corpo: unknown, campoSegredo?: string): ResultadoEscrita {
  const c = (corpo && typeof corpo === 'object' ? corpo : {}) as { id?: unknown; mensagem?: unknown; campos?: unknown; detalhes?: { codigo?: unknown; motivo?: unknown; retry_after_s?: unknown } } & Record<string, unknown>;
  if (ok) {
    const segredo = campoSegredo ? c[campoSegredo] : undefined;
    return { ok: true, mensagem: 'Feito.', ...(typeof c.id === 'string' ? { id: c.id } : {}), ...(typeof segredo === 'string' && segredo !== '' ? { segredo } : {}), ...(c.email_enviado === true ? { emailEnviado: true } : {}) };
  }
  // ADR 0021 §1: 409 email_em_uso (cadastro ou troca de e-mail de usuário): texto e campo do SDK; não é versão velha, a tela não recarrega.
  const emailEmUso = erroEmailEmUso(status, c.detalhes);
  if (emailEmUso) return { ok: false, mensagem: emailEmUso.mensagem, status, campos: emailEmUso.campos, ...(ehRespostaDefinitiva(status) ? { definitivo: true } : {}) };
  // T-0165: 403 HIERARQUIA (RN-CORE-54) diz o motivo e 429 diz o tempo de espera (`detalhes.retry_after_s`); nunca dado do alvo.
  const doStatus = status === 403 && c.codigo === 'HIERARQUIA' ? textoHierarquia(c.detalhes?.motivo) : status === 429 && typeof c.detalhes?.retry_after_s === 'number' ? textoEsperaEnvio(c.detalhes.retry_after_s) : undefined;
  const mensagem = doStatus ?? (typeof c.mensagem === 'string' && c.mensagem.trim() && status < 500 ? c.mensagem.trim() : (FIXAS[status] ?? FALHA));
  const campos: Record<string, string> = {};
  if (c.campos && typeof c.campos === 'object') for (const [k, v] of Object.entries(c.campos)) if (typeof v === 'string') campos[k] = v;
  const codigo = typeof c.codigo === 'string' ? { codigo: c.codigo } : {};
  return { ok: false, mensagem, status, ...codigo, ...(Object.keys(campos).length ? { campos } : {}), ...(status === 409 || status === 412 ? { desatualizado: true } : {}), ...(ehRespostaDefinitiva(status) ? { definitivo: true } : {}) };
}
