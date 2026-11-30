/**
 * Bandeira `confirmarSenha` das rotas de plataforma (ADR 0024 §3, T-0143, RN-CORE-42): o superadmin confirma a própria
 * senha antes de uma ação sensível (o "Copiar chave" das chaves de integração). Ordem, montada em `rotas.ts`:
 * anti-CSRF (403) → sessão (401) → troca de senha pendente (403 `TROCAR_SENHA`) → perfil (403 `PERFIL_SEM_PERMISSAO`) →
 * `preparar` (senha no corpo, senão 400; limite por superadmin, senão 429) → transação da rota → `conferir` (400 se a
 * senha não confere) → corpo da rota e `executar` (sem a senha) → resposta `no-store`.
 * - Senha errada NÃO é falha de login: não chama `superadmin_registrar_falha`, não trava a conta e não entra no limite por
 *   IP do login. O limite daqui é outro: `LIMITE_CONFIRMAR_SENHA` tentativas (certas ou erradas) por superadmin na janela;
 *   esgotado, 429 sem conferir a senha (sem argon2: a força bruta com uma sessão roubada para na 5ª tentativa).
 * - Em memória do processo, por `superadmin_id` (uma API por VM, ADR 0003; reiniciar a API zera a janela).
 * - A senha só existe nesta chamada: nunca vai a log, erro, auditoria, `Idempotency-Key` nem ao `executar`.
 * - Recusa auditada (0105, ADR 0024 §3, adendo): senha errada (motivo `senha`) e limite esgotado (motivo `limite`) vão à
 *   `plataforma.auditoria` pela `superadmin_confirmar_senha_recusada`, numa transação de plataforma PRÓPRIA e curta, com
 *   a mesma sessão (`auditarRecusa`). No 400 ela abre depois do rollback da transação da rota (que o 400 desfaz); no 429,
 *   já no `preparar`. Se a gravação falhar, `warn` sem dado pessoal e a resposta (400 ou 429) sai igual.
 */
import {
  erroSenhaNaoConfere,
  executarPlataforma,
  LIMITE_CONFIRMAR_SENHA,
  parametrosSenhaRecusada,
  separarSenhaDoCorpo,
  type BancoPlataforma,
  type MotivoSenhaRecusada,
  type SenhaRecusada,
  type SessaoPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { erroMuitasTentativas } from '../auth/esqueci';
import { conferirSenha } from '../auth/senha';
import { LimitePorChave } from './limite-ip';

/** Hash argon2id do superadmin da sessão (0033; vale para os dois perfis, a rota já conferiu o perfil). */
export const SQL_SENHA_DA_SESSAO = 'SELECT plataforma.superadmin_senha_atual() AS h';

/** Confirmação recusada (0105): `p_motivo`, `p_acao`, `p_request_id`; nunca a senha nem o hash. */
export const SQL_SENHA_RECUSADA = 'SELECT plataforma.superadmin_confirmar_senha_recusada($1, $2, $3)';

/** Grava a recusa do pedido corrente (motivo); a rota monta com a sessão, a ação da rota e o `request_id`. */
export type RegistrarRecusa = (motivo: MotivoSenhaRecusada) => Promise<void>;

interface LogAviso {
  warn(obj: object, msg: string): void;
}

/**
 * Grava a recusa numa transação de plataforma própria e curta, com a mesma sessão (a 0105 revalida a sessão: MXS01).
 * Nunca lança: falha vira `warn` com motivo, ação e SQLSTATE (sem a mensagem do banco, sem senha, hash ou e-mail).
 */
export async function auditarRecusa(banco: BancoPlataforma, sessao: SessaoPlataforma, recusa: SenhaRecusada, log: LogAviso): Promise<void> {
  try {
    await executarPlataforma({ sessao, banco, executar: (tx) => tx.consultar(SQL_SENHA_RECUSADA, parametrosSenhaRecusada(recusa)) });
  } catch (e) {
    const codigo = typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : null;
    log.warn({ evento: 'confirmar_senha_recusada_sem_auditoria', motivo: recusa.motivo, acao: recusa.acao, codigo }, 'confirmação de senha recusada não auditada');
  }
}

export class ConfirmacaoSenha {
  constructor(
    private readonly limite = new LimitePorChave(LIMITE_CONFIRMAR_SENHA.maximo, LIMITE_CONFIRMAR_SENHA.janela_s * 1000),
    private readonly conferirHash: (senha: string, hash: string) => Promise<boolean> = conferirSenha,
  ) {}

  /**
   * Fora de qualquer transação: separa a senha do corpo (400 sem ela) e conta a tentativa do superadmin (429 com
   * `Retry-After` acima do limite, depois de `registrar('limite')`). Devolve a senha e o corpo SEM ela, que é o que a
   * rota valida. Senha ausente ou malformada não é tentativa: nem conta no limite nem é auditada.
   */
  async preparar(corpo: unknown, superadminId: string, agoraMs: number, registrar: RegistrarRecusa): Promise<{ senha: string; corpo: Record<string, unknown> }> {
    const separado = separarSenhaDoCorpo(corpo);
    const r = this.limite.registrar(superadminId, agoraMs);
    if (!r.permitido) {
      await registrar('limite');
      throw erroMuitasTentativas(r.retry_after_s);
    }
    return separado;
  }

  /** Na transação da rota, antes do `executar`: a senha confere com o hash do superadmin da sessão, senão 400. */
  async conferir(tx: Transacao, senha: string): Promise<void> {
    const [l] = await tx.consultar<{ h: string | null }>(SQL_SENHA_DA_SESSAO);
    // sem hash (não acontece com a sessão válida, que a função confere: MXS01) = não confere, como no `trocarSenha`
    if (!l?.h || !(await this.conferirHash(senha, l.h))) throw erroSenhaNaoConfere();
  }
}
