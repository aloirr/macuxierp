/**
 * Erros da API (desenho T-0002, seção 2). A API traduz cada um no status e no corpo `{ codigo, mensagem, campos?, detalhes? }`
 * (`corpoErroApi`). Regra de negócio: 422 com `codigo` = a RN (`RN-CAD-01`). A mensagem nunca leva dado pessoal nem segredo.
 */

export type CamposErro = Record<string, string>;

/** Valor de `detalhes`: escalar ou lista de escalares (JSON simples). */
export type ValorDetalhe = string | number | boolean | null | readonly (string | number)[];

/**
 * Dados estruturados do erro de regra (T-0016, pedido do `modulo-pedido`; desenho T-0013 §2): ex. `{ possiveis: ['aprovado'] }`
 * na RN-PED-02 e `{ bloqueantes: ['estoque_insuficiente'] }` na RN-PED-03. Só códigos, status e ids: nunca dado pessoal.
 */
export type DetalhesErro = Readonly<Record<string, ValorDetalhe>>;

export type StatusErroApi = 400 | 401 | 403 | 404 | 405 | 409 | 412 | 413 | 422 | 423 | 429 | 503;

export class ErroApi extends Error {
  override readonly name = 'ErroApi';
  constructor(
    readonly status: StatusErroApi,
    readonly codigo: string,
    mensagem: string,
    readonly campos?: CamposErro,
    readonly detalhes?: DetalhesErro,
  ) {
    super(mensagem);
  }
}

/** Corpo HTTP do `ErroApi` (a API e os apoios de teste dos módulos usam o mesmo): `campos` e `detalhes` só quando há. */
export function corpoErroApi(e: ErroApi): { codigo: string; mensagem: string; campos?: CamposErro; detalhes?: DetalhesErro } {
  return { codigo: e.codigo, mensagem: e.message, ...(e.campos ? { campos: e.campos } : {}), ...(e.detalhes ? { detalhes: e.detalhes } : {}) };
}

/** Código de regra de negócio (`RN-CORE-06`, `RN-CAD-01`): o `codigo` dos 422 e a citação nos testes (RD-0001). */
export const PADRAO_RN = /^RN-[A-Z]+-\d{2}$/;

/**
 * Conta bloqueada por tentativas (RN-CORE-15, T-0111): 423, com o MESMO corpo para e-mail existente ou não, no tenant e no
 * superadmin (anti-enumeração). Sem tempo restante nem contagem: o texto é fixo. A trava por IP continua 429.
 */
export const CODIGO_CONTA_BLOQUEADA = 'CONTA_BLOQUEADA';
export const MENSAGEM_CONTA_BLOQUEADA = 'Conta bloqueada por segurança, depois de várias tentativas com a senha errada.';
/**
 * Textos do login por e-mail único (ADR 0021, seção "Textos"): travados pelo PO (28/11/2026), exatamente assim, com
 * maiúscula e ponto. Fonte única do ERP (a API, os módulos e a apps/web importam daqui); nenhuma rota escreve variante.
 * - 401 `NAO_AUTENTICADO` do login: e-mail inexistente ou senha errada, no tenant e no superadmin (§3);
 * - 403 `EMPRESA_SUSPENSA`: só depois de a senha conferir, sem abrir sessão (§3, decisão do PO);
 * - `email_em_uso`: criação ou troca de e-mail com um e-mail já usado em qualquer empresa (§1). Não diz qual empresa.
 */
export const MENSAGEM_LOGIN_INVALIDO = 'E-mail ou senha inválidos.';
export const CODIGO_EMPRESA_SUSPENSA = 'EMPRESA_SUSPENSA';
export const MENSAGEM_EMPRESA_SUSPENSA = 'Sua empresa está suspensa. Fale com o administrador da Macuxi.';
export const CODIGO_EMAIL_EM_USO = 'email_em_uso';
export const MENSAGEM_EMAIL_EM_USO = 'Este e-mail já está em uso em outra empresa. Use outro e-mail.';

export const RECUPERAR_CONTA_BLOQUEADA =
  'Use "Esqueci a senha" para receber uma senha temporária, que também desbloqueia a conta, ou fale com o administrador da sua empresa.';

export const erros = {
  naoAutenticado: (mensagem = 'Sessão ausente ou vencida') => new ErroApi(401, 'NAO_AUTENTICADO', mensagem),
  /** 403 do perfil; a mensagem vem do módulo quando a rota declara `semPermissao` (T-0129). */
  perfilSemPermissao: (mensagem = 'Seu perfil não permite esta ação') => new ErroApi(403, 'PERFIL_SEM_PERMISSAO', mensagem),
  moduloInativo: (modulo: string) => new ErroApi(403, 'MODULO_INATIVO', `O módulo ${modulo} não está licenciado para a empresa`),
  /** 404 do recurso do tenant (`erros.naoEncontrado('Cliente')`). O objeto é o nome da entidade, nunca o valor buscado. */
  naoEncontrado: (objeto: string) => new ErroApi(404, 'NAO_ENCONTRADO', `${objeto} não encontrado`),
  validacao: (campos: CamposErro) => new ErroApi(400, 'VALIDACAO', 'Dados inválidos', campos),
  conflito: (mensagem: string) => new ErroApi(409, 'CONFLITO', mensagem),
  /** Corpo ou arquivo acima do limite declarado pela rota (multipart). */
  arquivoGrande: (campo: string, limiteBytes: number) =>
    new ErroApi(413, 'ARQUIVO_GRANDE', 'Arquivo acima do limite', { [campo]: `até ${Math.floor(limiteBytes / 1024)} KB` }),
  /** A rota passou do `tempoMaximoMs`: a transação foi desfeita (nada gravado). */
  tempoEsgotado: (segundos: number) =>
    new ErroApi(503, 'TEMPO_ESGOTADO', `A operação passou de ${segundos} s e foi desfeita: divida o envio ou tente de novo`),
  /** 401 do login (ADR 0021 §3): o mesmo corpo para e-mail inexistente, senha errada e empresa encerrada. */
  loginInvalido: () => new ErroApi(401, 'NAO_AUTENTICADO', MENSAGEM_LOGIN_INVALIDO),
  /** 403 da empresa suspensa (ADR 0021 §3): só com a senha certa; sem sessão. */
  empresaSuspensa: () => new ErroApi(403, CODIGO_EMPRESA_SUSPENSA, MENSAGEM_EMPRESA_SUSPENSA),
  /** 409 do e-mail já usado em outra empresa (ADR 0021 §1): `campos.email` para o formulário e `detalhes.codigo` = `email_em_uso`. */
  emailEmUso: () => new ErroApi(409, 'CONFLITO', MENSAGEM_EMAIL_EM_USO, { email: MENSAGEM_EMAIL_EM_USO }, { codigo: CODIGO_EMAIL_EM_USO }),
  /** 423 da conta bloqueada (RN-CORE-15, T-0111): corpo fixo, igual para qualquer e-mail (`ContaBloqueadaResposta`). */
  contaBloqueada: () => new ErroApi(423, CODIGO_CONTA_BLOQUEADA, MENSAGEM_CONTA_BLOQUEADA, undefined, { recuperar: RECUPERAR_CONTA_BLOQUEADA }),
  /**
   * 429 do limite de tentativas. `retryAfterS` (RN-CORE-13, "esqueci a senha"): segundos até a janela abrir, em
   * `detalhes.retry_after_s` (`MuitasTentativasResposta`); ausente = corpo de antes (login travado).
   */
  muitasTentativas: (mensagem: string, retryAfterS?: number) => {
    if (retryAfterS === undefined) return new ErroApi(429, 'MUITAS_TENTATIVAS', mensagem);
    if (!Number.isInteger(retryAfterS) || retryAfterS < 1) throw new RangeError('erros.muitasTentativas: retry_after_s precisa ser inteiro ≥ 1');
    return new ErroApi(429, 'MUITAS_TENTATIVAS', mensagem, undefined, { retry_after_s: retryAfterS });
  },
  /** Dependência externa fora do ar (SEFAZ, BrasilAPI, Hub do FDV): 503, o cliente tenta de novo mais tarde. */
  indisponivel: (servico: string) => new ErroApi(503, 'INDISPONIVEL', `${servico} indisponível no momento: tente de novo em instantes`),
  /** Regra de negócio violada: 422 com o código da RN (ex.: `RN-CAD-01`); `detalhes` estruturados opcionais (`DetalhesErro`). */
  regra: (codigoRn: string, mensagem: string, campos?: CamposErro, detalhes?: DetalhesErro) => {
    if (!PADRAO_RN.test(codigoRn)) throw new RangeError(`erros.regra: "${codigoRn}" não é código de RN`);
    return new ErroApi(422, codigoRn, mensagem, campos, detalhes);
  },
};

/**
 * Violação de regra apontada pelo `domain` (RD-0235): `rn` é a RN (`RN-PED-03`) ou a decisão do desenho (`D7`, `REF`);
 * `campo` é o caminho no corpo (`itens[0].desconto_centavos`). A API decide o erro: RN vira 422 (`erros.regra`), o resto 400.
 * Sem dado pessoal na mensagem. Sem Node: serve ao `domain` e ao `web` (`@macuxierp/platform-sdk/erros`).
 */
export interface Violacao {
  rn: string;
  campo: string;
  mensagem: string;
}

export const violacao = (rn: string, campo: string, mensagem: string): Violacao => ({ rn, campo, mensagem });
