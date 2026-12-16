import {
  converterIsoParaDataBr,
  MENSAGEM_ESQUECI_NEUTRA,
  normalizarDataNascimento,
  textoMuitasTentativas,
  type ModoRecuperacaoSenha,
} from '@macuxierp/platform-sdk';
import { erroDaApi, type ErrosLogin } from './login-regras';

/** "Esqueci a senha" na tela única (RN-CORE-13 + recuperação unificada em 3 etapas). Pura: serve ao cliente e ao servidor. */
export const TEXTOS_ESQUECI = {
  /** Texto do link na tela de entrada. */
  titulo: 'Esqueci a senha',
  /** Título (h1) e rótulo do painel aberto (T-0111): "Recuperar a senha". */
  tituloPainel: 'Recuperar a senha',
  rotuloEmailAcesso: 'E-mail de acesso',
  rotuloEmailRecuperacao: 'Repita o e-mail de recuperação',
  rotuloEmailPessoal: 'E-mail pessoal de recuperação',
  rotuloDataNascimento: 'Data de nascimento',
  botaoContinuar: 'Continuar',
  botao: 'Enviar senha temporária',
  botaoCadastrar: 'Validar e enviar senha temporária',
  voltar: 'Voltar para entrar',
  voltarEtapa: 'Voltar',
  /** Confirmação neutra do 202 (ADR 0021): o texto do SDK, igual exista ou não a conta. */
  confirmacao: MENSAGEM_ESQUECI_NEUTRA,
  erroGenerico: 'Não foi possível enviar agora. Tente de novo.',
  erroDataInvalida: 'Informe a data de nascimento no formato DD/MM/AAAA.',
  erroEmailRecuperacao: 'Informe o e-mail de recuperação.',
  erroEmailPessoalIgual: 'Informe um e-mail pessoal diferente do e-mail de acesso.',
} as const;

export type CampoEsqueci = 'email' | 'email_recuperacao' | 'data_nascimento';
export type ErrosEsqueci = Partial<Record<CampoEsqueci, string>> & ErrosLogin;
export type DadosEsqueci = Partial<Record<CampoEsqueci, string>>;
export type PassoEsqueci = 'email' | ModoRecuperacaoSenha;

export type ResultadoConsultaEsqueci =
  | { tipo: 'ok'; modo: ModoRecuperacaoSenha; email_mascarado?: string | null | undefined; possui_data_nascimento?: boolean | undefined }
  | { tipo: 'limite'; texto: string }
  | { tipo: 'campos'; erros: ErrosEsqueci }
  | { tipo: 'erro'; texto: string };

export type ResultadoEsqueci =
  | { tipo: 'ok' }
  | { tipo: 'limite'; texto: string }
  | { tipo: 'campos'; erros: ErrosEsqueci }
  | { tipo: 'erro'; texto: string };

export interface EntradaEnviarEsqueci {
  email: string;
  email_recuperacao?: string | undefined;
  data_nascimento?: string | undefined;
}

export type ConsultarEsqueci = (dados: { email: string }) => Promise<ResultadoConsultaEsqueci>;
export type EnviarEsqueci = (dados: EntradaEnviarEsqueci) => Promise<ResultadoEsqueci>;

/** Formata digitação livre de data para `DD/MM/AAAA`. */
export function mascararDataBr(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** Converte `DD/MM/AAAA` ou `YYYY-MM-DD` válido em `YYYY-MM-DD`; retorna `null` se inválido ou futuro. */
export function converterDataParaIso(valor: string): string | null {
  return normalizarDataNascimento(valor);
}

export { converterIsoParaDataBr };

function camposEsqueciDoEnvelope(campos: unknown): ErrosEsqueci {
  const saida: ErrosEsqueci = {};
  if (campos && typeof campos === 'object') {
    for (const c of ['email', 'email_recuperacao', 'data_nascimento'] as const) {
      const v = (campos as Record<string, unknown>)[c];
      if (typeof v === 'string' && v.trim()) saida[c] = v.trim();
    }
  }
  return saida;
}

/** Status e corpo da API na resposta da tela: 202 neutro, 429 com `retry_after_s`, 400/422 por campo ou mensagem. */
export function interpretarEsqueci(status: number, corpo: unknown): ResultadoEsqueci {
  if (status === 202) return { tipo: 'ok' };
  const f = erroDaApi(status, corpo);
  if (f?.tipo === 'limite') return { tipo: 'limite', texto: textoMuitasTentativas(f.retry_after_s) };
  if (status === 400 || status === 422) {
    const camposRaw = (corpo as { campos?: Record<string, unknown> } | null)?.campos;
    const erros = camposEsqueciDoEnvelope(camposRaw);
    if (Object.keys(erros).length > 0) return { tipo: 'campos', erros };
    const erroRec = camposRaw?.recuperacao;
    if (typeof erroRec === 'string' && erroRec.trim()) return { tipo: 'erro', texto: erroRec.trim() };
    const msg = (corpo as { mensagem?: unknown } | null)?.mensagem;
    if (typeof msg === 'string' && msg.trim()) return { tipo: 'erro', texto: msg.trim() };
  }
  if (f) return f;
  return { tipo: 'erro', texto: TEXTOS_ESQUECI.erroGenerico };
}
