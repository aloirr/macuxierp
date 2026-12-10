import { MENSAGEM_ULTIMO_ADMIN } from '@macuxierp/core/contracts';
import { CAMPO_SENHA_CONFIRMACAO, CODIGO_EMAIL_ATUAL_DIVERGENTE, CODIGO_HIERARQUIA, MENSAGEM_EMAIL_ATUAL_DIVERGENTE, MENSAGEM_HIERARQUIA, MENSAGEM_SENHA_NAO_CONFERE, CODIGO_ULTIMO_ADMIN_EQUIPE, ehConflitoIdempotencia, ehEmailEquipeEmUso, MENSAGEM_EMAIL_EQUIPE_EM_USO, MENSAGEM_LOGIN_INVALIDO, MENSAGEM_ULTIMO_ADMIN_EQUIPE } from '@macuxierp/platform-sdk';
import { erroEmailEmUso } from '../email-em-uso';
import { ehRespostaDefinitiva } from '../descritor/idempotencia';
import { TEXTOS_BLOQUEIO } from '../login-regras';
import { FALHA, SESSAO_EXPIRADA } from '../textos';
import { ERRO_FALHA, ERRO_INDISPONIVEL, ERRO_SEM_COPIA, ERRO_SENHA_ERRADA, textoEspera } from './copiar-chave-textos';
import { SENHA_CONFIRMACAO_ERRADA, textoEsperaEnvio, textoHierarquia } from '../usuarios-textos';
import { ERRO_CODIGO_EM_USO, ERRO_CODIGO_REGRA, ERRO_GERAR_INCERTO, ERRO_PEPPER_AUSENTE, ERRO_REVOGAR } from './entrada-textos';

/** Erros do portal /config. Mensagens fixas: nada de corpo de erro cru, e-mail, nome de empresa ou senha (LGPD, ADR 0012). */
export class ConfigNaoAutenticado extends Error {
  override readonly name = 'ConfigNaoAutenticado' as const;
}
export class ConfigSemPermissao extends Error {
  override readonly name = 'ConfigSemPermissao' as const;
}
export class ConfigIndisponivel extends Error {
  override readonly name = 'ConfigIndisponivel' as const;
  /** `request_id` do 5xx (corpo ou `x-request-id`), mostrado na tela de indisponível. */
  constructor(mensagem?: string, readonly requestId?: string) {
    super(mensagem);
  }
}
export class ConfigMuitasTentativas extends Error {
  override readonly name = 'ConfigMuitasTentativas' as const;
  /** Segundos de espera do `Retry-After` (429 com prazo, RN-CORE-57); ausente = sem tempo na mensagem. */
  constructor(readonly esperaS?: number) {
    super();
  }
}
/** Conta bloqueada por tentativas erradas (423 ou `CONTA_BLOQUEADA`, RN-CORE-15): resultado próprio, distinto do limite por IP (429). */
export class ConfigContaBloqueada extends Error {
  override readonly name = 'ConfigContaBloqueada' as const;
}
/** `detalhes` do corpo de erro da API, só o que a tela usa: o código e, no 422 do zerar, os bloqueios (`cadastro:motivo`). */
export interface DetalhesErro {
  codigo?: string;
  /** 403 HIERARQUIA (RN-CORE-54): por que a ação sobre o usuário foi recusada (`nivel_acima`, `propria_conta`...). */
  motivo?: string;
  bloqueios?: string[];
}
/** 400, 403 `TROCAR_SENHA`, 404, 409 e 422 da API, com o código e os campos (a mensagem da API não vai à tela, salvo o 409/422/503 da integracao_fdv, o 409/422 da receita e a carga, já filtrados). */
export class ErroPlataforma extends Error {
  override readonly name = 'ErroPlataforma' as const;
  constructor(readonly status: number, readonly codigo: string, readonly campos: Record<string, string> = {}, readonly mensagem = '', readonly detalhes: DetalhesErro = {}) {
    super(`plataforma: HTTP ${status} ${codigo}`);
  }
}

export type ContextoErro = 'entrar' | 'criar_empresa' | 'criar_empresa_plano' | 'consultar_cnpj' | 'modulos' | 'situacao' | 'senha' | 'perfil' | 'segundo_fator' | 'planos' | 'carregar' | 'email' | 'smtp' | 'ia' | 'integracao_fdv' | 'carga' | 'receita' | 'ficha' | 'entrada' | 'entrada_renomear' | 'entrada_revogar' | 'api_rest' | 'usuario' | 'usuario_senha' | 'equipe' | 'equipe_criar' | 'equipe_senha' | 'perfis' | 'programas' | 'copiar_chave' | 'notificacao' | 'banco_dados';

/**
 * Ficha pela Receita (T-0101): as falhas da fonte (200 `estado: 'erro'`), o 409 e o 422 trazem a `mensagem` do core, que a
 * tela exibe como vem. Aqui só os textos de quando a API não responde (503 enquanto a porta de CNPJ não entra) ou a mensagem
 * do 422 não vem; o mesmo texto do core para `fonte_indisponivel`.
 */
export const RECEITA_INDISPONIVEL = 'Não foi possível consultar a Receita agora. Tente de novo em alguns minutos.';
const RECEITA_DADO_RECUSADO = 'A Receita enviou um dado que o cadastro não aceita. Tente de novo mais tarde.';
export const EMPRESA_NAO_ENCONTRADA = 'Empresa não encontrada. Volte à lista.';

/** Credencial errada e conta travada dão a MESMA mensagem (ADR 0012, seção 6). */
export const CREDENCIAL_INVALIDA = MENSAGEM_LOGIN_INVALIDO;
export const SEM_PERMISSAO = 'Você não tem permissão para esta ação.';
export const SENHA_ATUAL_INCORRETA = 'Senha provisória atual incorreta. Confira e tente de novo.';
export const SENHA_JA_EXIBIDA = 'Este pedido já foi atendido: a senha temporária saiu por e-mail. Para mandar outra, use Enviar senha temporária.';
export const USUARIO_NAO_ENCONTRADO = 'Usuário não encontrado nesta empresa. Atualize a lista.';
/** 409 dos Usuários que não é o e-mail em uso nem a senha: o pedido já foi feito ou o usuário mudou. */
export const USUARIO_CONFLITO = 'O pedido já foi feito ou o usuário mudou. Atualize a lista e tente de novo.';
export const USUARIO_DADO_RECUSADO = 'Confira os dados e tente de novo.';
/** Reenvio da Idempotency-Key do cadastro (409 jaAtendido, sem repetir a senha): o pedido já foi atendido. */
export const EQUIPE_PEDIDO_ATENDIDO = 'O pedido já foi atendido. Confira a lista de usuários.';
/** Acesso da equipe (T-0140-B) e perfis (T-0165). */
export const ENVIO_SENHA_LIMITE = 'Muitos envios de senha temporária. Aguarde um pouco e tente de novo.';
export const ENVIO_SENHA_ALVO_INATIVO = 'Ative o usuário antes de enviar a senha temporária.';
export const PERFIL_PAR_TRAVADO = 'Esta permissão é fixa e não pode ser alterada.';
export const EQUIPE_NAO_ENCONTRADA = 'Usuário não encontrado. Volte à lista.';

export interface MensagemErro {
  texto: string;
  /** Texto por campo, junto do campo (MC-0015). */
  campos: Record<string, string>;
  /** A sessão acabou: a tela volta ao login. */
  expirou: boolean;
  /** A chave de idempotência já foi usada e a API guardou a resposta: a próxima tentativa pede chave nova. */
  chaveNova: boolean;
}

/** Traduz o erro da API na mensagem da tela (o problema e a ação). Pura: testada sem rede. */
export function mensagemDoErro(e: unknown, ctx: ContextoErro): MensagemErro {
  const base = { campos: {}, expirou: false, chaveNova: false };
  if (e instanceof ConfigNaoAutenticado) return { ...base, texto: SESSAO_EXPIRADA, expirou: true };
  // Copiar chave (T-0143, ADR 0024): 400 senha errada (no campo), 422 RN-CORE-42, 429 com o tempo (`mensagem` = segundos), 503. Nunca a mensagem da API.
  if (ctx === 'copiar_chave') {
    if (e instanceof ConfigSemPermissao) return { ...base, texto: SEM_PERMISSAO };
    if (e instanceof ConfigIndisponivel) return { ...base, texto: ERRO_INDISPONIVEL };
    if (e instanceof ErroPlataforma) {
      if (e.status === 400) return { ...base, texto: '', campos: { senha: ERRO_SENHA_ERRADA } };
      if (e.status === 422) return { ...base, texto: ERRO_SEM_COPIA };
      if (e.status === 429) return { ...base, texto: textoEspera(e.mensagem ? Number(e.mensagem) : null) };
      if (e.status === 503) return { ...base, texto: ERRO_INDISPONIVEL };
    }
    return { ...base, texto: ERRO_FALHA };
  }
  // T-0165 (RN-CORE-57): limite de envios da senha temporária (429): o texto diz o que fazer.
  if (e instanceof ConfigMuitasTentativas && ctx === 'equipe_senha') return { ...base, texto: ENVIO_SENHA_LIMITE };
  if (e instanceof ConfigMuitasTentativas && e.esperaS !== undefined && (ctx === 'usuario' || ctx === 'usuario_senha')) return { ...base, texto: textoEsperaEnvio(e.esperaS) };
  if (e instanceof ConfigMuitasTentativas) return { ...base, texto: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' };
  if (e instanceof ConfigContaBloqueada) return { ...base, texto: `${TEXTOS_BLOQUEIO.titulo}. ${TEXTOS_BLOQUEIO.texto}` };
  if (e instanceof ConfigSemPermissao) return { ...base, texto: SEM_PERMISSAO };
  // Entrada de dados (T-0057 A1): textos fixos do desenho; nunca a mensagem da API (503 cita a variável do servidor).
  if (ctx === 'entrada_revogar') return { ...base, texto: ERRO_REVOGAR };
  if (ctx === 'entrada_renomear') {
    if (e instanceof ErroPlataforma) {
      if (e.status === 404) return { ...base, texto: 'Esta integração foi revogada ou não existe mais. Atualize a página.' };
      if (e.status === 409) return { ...base, texto: e.mensagem || 'A integração mudou. Atualize a página e tente de novo.', chaveNova: ehRespostaDefinitiva(e.status) };
      if (e.status === 400 || e.status === 422) {
        const msg = e.campos.nome ?? (e.mensagem || 'Use de 1 a 80 caracteres.');
        return { ...base, texto: '', campos: { ...e.campos, nome: msg }, chaveNova: ehRespostaDefinitiva(e.status) };
      }
    }
    return { ...base, texto: FALHA };
  }
  if (ctx === 'entrada') {
    if (e instanceof ErroPlataforma) {
      // E3 (ADR 0014 §4, emenda de 26/11): sem o pepper, 503 INDISPONIVEL; o conector_id preso a outra empresa, 409 CONFLITO.
      if (e.status === 503) return { ...base, texto: ERRO_PEPPER_AUSENTE };
      if (e.status === 409) return { ...base, texto: '', campos: { conector_id: ERRO_CODIGO_EM_USO }, chaveNova: true };
      if (e.status === 400 || e.status === 422) return { ...base, texto: '', campos: { conector_id: ERRO_CODIGO_REGRA }, chaveNova: true };
    }
    return { ...base, texto: ERRO_GERAR_INCERTO };
  }
  if (ctx === 'api_rest') {
    if (e instanceof ErroPlataforma) {
      if (e.status === 503) return { ...base, texto: 'Serviço de integração REST indisponível no momento. Tente novamente em instantes.' };
      if (e.status === 404) return { ...base, texto: 'Credencial ou webhook não encontrado. Atualize a página.' };
      if (e.status === 409) {
        return {
          ...base,
          texto: Object.keys(e.campos).length > 0 ? '' : e.mensagem || 'Conflito ao salvar a integração. Atualize a página e tente novamente.',
          campos: e.campos,
          chaveNova: true,
        };
      }
      if (e.status === 412 || e.status === 422) {
        return {
          ...base,
          texto: e.mensagem || 'Operação não permitida para o estado atual desta integração.',
          campos: e.campos,
          chaveNova: true,
        };
      }
      if (e.status === 400) {
        return {
          ...base,
          texto: Object.keys(e.campos).length > 0 ? '' : e.mensagem || 'Confira os dados informados e tente novamente.',
          campos: e.campos,
          chaveNova: true,
        };
      }
    }
    return { ...base, texto: FALHA };
  }
  if (e instanceof ErroPlataforma) {
    // Acesso da equipe (T-0140-B): o último administrador mantém o cadastro (409 ULTIMO_ADMIN_EQUIPE, texto do SDK); e-mail repetido (409) fica no campo.
    if (ctx === 'equipe' || ctx === 'equipe_criar' || ctx === 'equipe_senha' || ctx === 'perfis') {
      // T-0165: hierarquia (403 HIERARQUIA, RN-CORE-54), e-mail atual que mudou (409, RN-CORE-56) e senha de quem edita errada (400 no campo).
      if (e.status === 403 && e.codigo === CODIGO_HIERARQUIA) return { ...base, texto: MENSAGEM_HIERARQUIA };
      if (e.status === 409 && e.detalhes.codigo === CODIGO_EMAIL_ATUAL_DIVERGENTE) return { ...base, texto: MENSAGEM_EMAIL_ATUAL_DIVERGENTE, chaveNova: true };
      if (e.status === 400 && e.campos[CAMPO_SENHA_CONFIRMACAO] !== undefined) return { ...base, texto: '', campos: { [CAMPO_SENHA_CONFIRMACAO]: MENSAGEM_SENHA_NAO_CONFERE } };
      if (e.status === 422 && e.detalhes.codigo === 'alvo_inativo') return { ...base, texto: ENVIO_SENHA_ALVO_INATIVO };
      if (e.status === 422 && e.detalhes.codigo === 'par_travado') return { ...base, texto: PERFIL_PAR_TRAVADO };
      if (e.status === 409 && e.codigo === CODIGO_ULTIMO_ADMIN_EQUIPE) return { ...base, texto: MENSAGEM_ULTIMO_ADMIN_EQUIPE };
      if (ehEmailEquipeEmUso(e.status, e.detalhes)) return { ...base, texto: '', campos: { email: MENSAGEM_EMAIL_EQUIPE_EM_USO }, chaveNova: true };
      if (ehConflitoIdempotencia(e.status, e.detalhes)) return { ...base, texto: ctx === 'equipe_criar' ? EQUIPE_PEDIDO_ATENDIDO : USUARIO_CONFLITO, chaveNova: true };
      if (e.status === 409) return { ...base, texto: USUARIO_CONFLITO };
      if (e.status === 404) return { ...base, texto: EQUIPE_NAO_ENCONTRADA };
      if (e.status === 400 || e.status === 422) return { ...base, texto: USUARIO_DADO_RECUSADO, campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    }
    if (ctx === 'programas') {
      if (ehConflitoIdempotencia(e.status, e.detalhes)) return { ...base, texto: USUARIO_CONFLITO, chaveNova: true };
      if (e.status === 409) return { ...base, texto: e.mensagem || USUARIO_CONFLITO, campos: e.campos, chaveNova: true };
      if (e.status === 404) return { ...base, texto: 'Programa não encontrado. Atualize a lista.' };
      if (e.status === 400 || e.status === 422) return { ...base, texto: e.mensagem || USUARIO_DADO_RECUSADO, campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    }
    if (ctx === 'receita') {
      const definitiva = ehRespostaDefinitiva(e.status);
      if (e.status === 503) return { ...base, texto: RECEITA_INDISPONIVEL };
      if (e.status === 409) return { ...base, texto: e.mensagem || FALHA, chaveNova: definitiva };
      if (e.status === 422 || e.status === 400) return { ...base, texto: e.mensagem || RECEITA_DADO_RECUSADO, chaveNova: definitiva };
    }
    if (ctx === 'consultar_cnpj') {
      const definitiva = ehRespostaDefinitiva(e.status);
      if (e.status === 503) return { ...base, texto: RECEITA_INDISPONIVEL };
      if (e.status === 404) {
        const msg = e.mensagem || 'CNPJ não encontrado na Receita Federal.';
        return { ...base, texto: msg, campos: { cnpj: msg }, chaveNova: definitiva };
      }
      if (e.status === 409) return { ...base, texto: e.mensagem || FALHA, chaveNova: definitiva };
      if (e.status === 422 || e.status === 400) return { ...base, texto: e.mensagem || RECEITA_DADO_RECUSADO, chaveNova: definitiva };
    }
    if (ctx === 'criar_empresa_plano') {
      const definitiva = ehRespostaDefinitiva(e.status);
      if (e.status === 400 || e.status === 409 || e.status === 422) {
        const emailEmUso = erroEmailEmUso(e.status, e.detalhes);
        if (emailEmUso) return { ...base, texto: emailEmUso.mensagem, campos: emailEmUso.campos, chaveNova: definitiva };
        return {
          ...base,
          texto: e.mensagem || 'Não foi possível criar a empresa. Confira os dados informados.',
          campos: e.campos,
          chaveNova: definitiva,
        };
      }
    }
    // Ficha editável (RN-CORE-16): a mensagem curta do core no conflito e na falta da porta (ex.: sem CNPJ, consulta de notas fora).
    if (ctx === 'ficha' && (e.status === 409 || e.status === 503) && e.mensagem) return { ...base, texto: e.mensagem, chaveNova: ehRespostaDefinitiva(e.status) };
    // ADR 0021 §1: e-mail já usado em outra empresa (409 com detalhes.codigo = email_em_uso): texto do SDK, junto do campo e-mail, em qualquer contexto.
    const emailEmUso = erroEmailEmUso(e.status, e.detalhes);
    if (emailEmUso) return { ...base, texto: emailEmUso.mensagem, campos: emailEmUso.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    // Usuários (v0.3.29): RN-CORE-01 (422) tem texto fixo do contrato; RN-CORE-17 (422) leva a mensagem curta da API. O e-mail em uso
    // (409 email_em_uso) já saiu acima (ADR 0021). Outro 409 é a repetição da Idempotency-Key: só no Redefinir senha ('usuario_senha')
    // ele quer dizer "a senha já foi exibida"; nas outras ações, o texto genérico de conflito. A próxima tentativa usa chave nova.
    if (ctx === 'usuario' || ctx === 'usuario_senha') {
      // T-0165: 403 HIERARQUIA com o motivo (inclui `propria_conta`) e 400 em `senha_confirmacao` junto do campo (RN-CORE-54 e RN-CORE-56).
      if (e.status === 403 && e.codigo === CODIGO_HIERARQUIA) return { ...base, texto: textoHierarquia(e.detalhes.motivo) };
      if (e.status === 400 && e.campos[CAMPO_SENHA_CONFIRMACAO] !== undefined) return { ...base, texto: '', campos: { [CAMPO_SENHA_CONFIRMACAO]: SENHA_CONFIRMACAO_ERRADA } };
      if (e.status === 404) return { ...base, texto: USUARIO_NAO_ENCONTRADO };
      if (e.status === 422) return { ...base, texto: e.codigo === 'RN-CORE-01' ? MENSAGEM_ULTIMO_ADMIN : e.mensagem || USUARIO_DADO_RECUSADO, campos: e.campos, chaveNova: true };
      if (e.status === 409) return { ...base, texto: ctx === 'usuario_senha' ? SENHA_JA_EXIBIDA : USUARIO_CONFLITO, chaveNova: true };
      if (e.status === 400) return { ...base, texto: USUARIO_DADO_RECUSADO, campos: e.campos, chaveNova: true };
    }
    if (e.status === 409) {
      if (ctx === 'criar_empresa') return { ...base, texto: '', campos: { codigo: 'Já existe uma empresa com esse código. Escolha outro.' }, chaveNova: ehRespostaDefinitiva(e.status) };
    }
    if (ctx === 'integracao_fdv' && (e.status === 409 || e.status === 422 || e.status === 503) && e.mensagem) return { ...base, texto: e.mensagem, campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    // Carga (T-0058): a mensagem curta da API (arquivo recusado, código de confirmação errado) é o texto da tela.
    if (ctx === 'carga' && (e.status === 400 || e.status === 409 || e.status === 422 || e.status === 503) && e.mensagem) return { ...base, texto: e.mensagem, chaveNova: ehRespostaDefinitiva(e.status) };
    if (e.status === 422 && ctx === 'modulos') {
      if (e.codigo === 'ADICIONAL_NAO_CONTRATADO' && e.mensagem) {
        return { ...base, texto: e.mensagem, chaveNova: ehRespostaDefinitiva(e.status) };
      }
      const faltas = Object.entries(e.campos).map(([campo, t]) => ({ campo, t }));
      return { ...base, texto: 'Os módulos escolhidos não são permitidos. Revise as dependências.', campos: Object.fromEntries(faltas.map((f) => [f.campo, f.t])), chaveNova: ehRespostaDefinitiva(e.status) };
    }
    if (ctx === 'segundo_fator') {
      if (e.status === 503) return { ...base, texto: 'Segundo fator indisponível no momento. Tente de novo em instantes.' };
      if (e.status === 400 || e.status === 422) {
        return { ...base, texto: e.mensagem || 'Código inválido. Confira no autenticador e tente de novo.', campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
      }
    }
    if (ctx === 'planos') {
      if (e.status === 404) return { ...base, texto: 'Gestão de planos desativada nesta instalação.' };
      if (e.status === 400 || e.status === 409 || e.status === 422) {
        return { ...base, texto: e.mensagem || 'Não foi possível atualizar o plano. Confira o uso atual da empresa.', campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
      }
    }
    if (ctx === 'banco_dados') {
      if (e.status === 401) return { ...base, texto: e.mensagem || 'Código 2FA (TOTP) inválido. Confira no autenticador e tente de novo.', campos: { codigo_totp: 'Código 2FA inválido.' } };
      if (e.status === 403 && e.codigo === 'TOTP_OBRIGATORIO') return { ...base, texto: e.mensagem || 'Ative o 2FA (TOTP) na sua conta Master antes de continuar.' };
      if (e.status === 404) return { ...base, texto: e.mensagem || 'Operação não encontrada ou expirada. Teste a conexão novamente.' };
      if (e.status === 400 || e.status === 409 || e.status === 422 || e.status === 503) {
        return { ...base, texto: e.mensagem || 'Não foi possível concluir a operação no banco de dados.', campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
      }
    }
    if (ctx === 'ia' && (e.status === 400 || e.status === 422 || e.status === 503)) {
      return { ...base, texto: e.mensagem || 'Não foi possível concluir a operação do Assistente IA.', campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    }
    if (ctx === 'smtp' && (e.status === 400 || e.status === 409 || e.status === 422 || e.status === 503)) {
      return { ...base, texto: e.mensagem || 'Não foi possível concluir a operação de E-mail (SMTP).', campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    }
    if (ctx === 'senha' && (e.status === 400 || e.status === 422)) return { ...base, texto: e.campos.senha_atual ?? e.campos.senha_nova ?? SENHA_ATUAL_INCORRETA, chaveNova: ehRespostaDefinitiva(e.status) };
    if (e.status === 400 || e.status === 422) return { ...base, texto: 'Confira os dados e tente de novo.', campos: e.campos, chaveNova: ehRespostaDefinitiva(e.status) };
    if (e.status === 404 && ctx === 'notificacao') return { ...base, texto: 'Este comunicado não existe mais. Atualize a lista.' };
    if (e.status === 404 && ctx === 'email') return { ...base, texto: 'A empresa ainda não tem 1º administrador.' };
    if (e.status === 404) return { ...base, texto: EMPRESA_NAO_ENCONTRADA };
  }
  // 5xx sem código (porta de CNPJ ainda sem ligar): a fonte está indisponível, não a rede do usuário.
  if (ctx === 'receita' && e instanceof ConfigIndisponivel) return { ...base, texto: RECEITA_INDISPONIVEL };
  if (ctx === 'banco_dados' && e instanceof ConfigIndisponivel) return { ...base, texto: 'Controlador de banco de dados indisponível no momento.' };
  if (ctx === 'ia' && e instanceof ConfigIndisponivel) return { ...base, texto: 'Serviço do Assistente IA indisponível no momento.' };
  if (ctx === 'smtp' && e instanceof ConfigIndisponivel) return { ...base, texto: 'Serviço de E-mail (SMTP) indisponível no momento.' };
  return { ...base, texto: FALHA };
}
