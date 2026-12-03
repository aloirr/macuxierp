/**
 * Confirmação da própria senha nas rotas sensíveis do portal `/config` (ADR 0024 §3, T-0143, RN-CORE-42): a rota de
 * plataforma declara `confirmarSenha: true` e a apps/api confere a senha do superadmin da sessão antes do `executar`.
 * Só os contratos, os limites e as funções puras ficam aqui (sem Node e sem Fastify: a apps/web usa o mesmo corpo).
 * - A senha vai no corpo do POST (nunca em GET, URL ou consulta), é separada do resto do corpo antes do `executar` e
 *   nunca vai a log, auditoria, `Idempotency-Key` nem resposta guardada.
 * - Senha errada = 400 `VALIDACAO` em `campos.senha`; NÃO conta como falha de login (nada de `superadmin_registrar_falha`,
 *   nem trava da conta, nem o limite por IP do login).
 * - Limite próprio por superadmin: `LIMITE_CONFIRMAR_SENHA` tentativas (certas ou erradas) por janela; esgotado, 429
 *   `MUITAS_TENTATIVAS` com `Retry-After`, sem conferir a senha.
 * - A recusa (senha errada ou limite) fica na `plataforma.auditoria` pela função da 0105, numa transação própria e curta
 *   (ADR 0024 §3, adendo): só o motivo, a ação da rota e o `request_id`; nunca a senha nem o hash.
 */
import { z } from 'zod';
import { erros, type ErroApi } from './erros';
import { SenhaInformada } from './senha';

/** 5 confirmações por superadmin a cada 15 min (ADR 0024 §3). */
export const LIMITE_CONFIRMAR_SENHA = Object.freeze({ maximo: 5, janela_s: 15 * 60 });

/** Texto do 400 da senha que não confere (o mesmo para senha vazia ou errada: não revela qual foi). */
export const MENSAGEM_SENHA_NAO_CONFERE = 'Senha incorreta.';

/** Corpo mínimo da rota com `confirmarSenha`: a senha atual do superadmin. O resto do corpo é o da rota. */
export const ConfirmarSenhaEntrada = z.object({ senha: SenhaInformada });
export type ConfirmarSenhaEntrada = z.infer<typeof ConfirmarSenhaEntrada>;

/** 400 `VALIDACAO` com `campos.senha` (senha ausente, fora do tamanho ou errada). */
export const erroSenhaNaoConfere = (): ErroApi => erros.validacao({ senha: MENSAGEM_SENHA_NAO_CONFERE });

/**
 * Separa a senha do corpo (ADR 0024 §3): devolve a senha e o corpo SEM ela, que é o que a rota valida e o `executar`
 * recebe. Corpo que não é objeto, senha ausente, vazia ou longa demais = 400 `erroSenhaNaoConfere` (o texto não ecoa
 * o valor). Não altera o objeto recebido.
 */
export function separarSenhaDoCorpo(corpo: unknown): { senha: string; corpo: Record<string, unknown> } {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) throw erroSenhaNaoConfere();
  const { senha, ...resto } = corpo as Record<string, unknown>;
  const lida = ConfirmarSenhaEntrada.safeParse({ senha });
  if (!lida.success) throw erroSenhaNaoConfere();
  return { senha: lida.data.senha, corpo: resto };
}

/** Cabeçalho obrigatório da resposta da rota com `confirmarSenha` (o segredo nunca fica em cache). */
export const CABECALHOS_CONFIRMAR_SENHA = Object.freeze({ 'cache-control': 'no-store' } as const);

/** Motivos da confirmação recusada que a 0105 aceita: senha que não confere (400) e limite esgotado (429). */
export const MOTIVOS_SENHA_RECUSADA = Object.freeze(['senha', 'limite'] as const);
export type MotivoSenhaRecusada = (typeof MOTIVOS_SENHA_RECUSADA)[number];

/** Ação que a 0105 grava na `plataforma.auditoria` (rótulo em `modules/core/web/listas.ts`). */
export const ACAO_AUDITORIA_SENHA_RECUSADA = 'plataforma.superadmin.confirmar_senha_recusada';

/** Formato do `p_acao` da 0105 (o mesmo do banco): 2 ou mais segmentos `[a-z][a-z0-9_-]*` separados por ponto, até 100. */
export const FORMATO_ACAO_SENHA_RECUSADA = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;
export const acaoValidaSenhaRecusada = (acao: string): boolean => acao.length <= 100 && FORMATO_ACAO_SENHA_RECUSADA.test(acao);

export interface SenhaRecusada {
  motivo: MotivoSenhaRecusada;
  /** A ação da rota que pediu a confirmação (`RotaPlataforma.acao`). */
  acao: string;
  request_id: string;
}

/**
 * Parâmetros posicionais de `plataforma.superadmin_confirmar_senha_recusada(p_motivo, p_acao, p_request_id)` (0105).
 * Monta a lista campo a campo: nada além dos três vai ao banco, mesmo que o objeto recebido traga outros campos.
 */
export const parametrosSenhaRecusada = (r: SenhaRecusada): readonly [string, string, string] => [r.motivo, r.acao, r.request_id];

// ---- Troca do e-mail de outra pessoa (T-0165, RN-CORE-56; ADR 0012 §1-C §4) ----

/**
 * Campo da senha de quem edita no corpo do editar que troca o e-mail (`PATCH /equipe/:id` e o editar do usuário do
 * cliente no `/config`). Mesmas regras da `senha` da RN-CORE-42: mesmo limite (`LIMITE_CONFIRMAR_SENHA`, certas ou
 * erradas), a errada não conta como falha de login, recusa auditada (0105) e nunca vai a log, auditoria nem resposta.
 */
export const CAMPO_SENHA_CONFIRMACAO = 'senha_confirmacao';
/** A senha de quem edita, no formato da senha informada (sem a regra da senha nova). */
export const SenhaConfirmacao = SenhaInformada;

/** 400 `VALIDACAO` em `campos.senha_confirmacao` (ausente, fora do tamanho ou errada; o texto não diz qual). */
export const erroSenhaConfirmacaoNaoConfere = (): ErroApi => erros.validacao({ [CAMPO_SENHA_CONFIRMACAO]: MENSAGEM_SENHA_NAO_CONFERE });

/**
 * Separa a `senha_confirmacao` do corpo do editar (RN-CORE-56). Com `email` no corpo, ela é obrigatória (senão 400
 * `erroSenhaConfirmacaoNaoConfere`) e volta em `senha`; sem `email`, `senha` = `null` e o campo, se veio, é descartado
 * (nunca chega ao `executar`). Corpo que não é objeto passa como está (a validação da rota responde). Não altera o objeto
 * recebido. Função pura.
 */
export function separarSenhaConfirmacao(corpo: unknown): { senha: string | null; corpo: unknown } {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) return { senha: null, corpo };
  const { [CAMPO_SENHA_CONFIRMACAO]: senha, ...resto } = corpo as Record<string, unknown>;
  if (resto.email === undefined) return { senha: null, corpo: resto };
  const lida = SenhaConfirmacao.safeParse(senha);
  if (!lida.success) throw erroSenhaConfirmacaoNaoConfere();
  return { senha: lida.data, corpo: resto };
}
