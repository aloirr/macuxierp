/**
 * Porta das contas do `/config` (T-0165; ADR 0012 §1-C §4 e §5; RN-CORE-56 a RN-CORE-58): a implementação da
 * `ContasPlataforma` do SDK que a apps/api põe no `ContextoPlataforma` de cada rota comum (`c.contas`).
 * - Senha temporária: os limites (`LIMITES_ENVIO_SENHA_TEMPORARIA`: 20 por hora por quem envia, 1 a cada 60 s por alvo;
 *   429 com `Retry-After` antes de qualquer escrita), a geração pela fonte única (`gerarSenhaTemporaria`, RN-CORE-10) e o
 *   hash argon2id. A senha em claro fica só aqui e no e-mail; o plugin recebe o hash.
 * - E-mails (temporária, boas-vindas e o aviso ao e-mail antigo) ficam pendentes e só saem depois do COMMIT da rota
 *   (`despachar`), pela porta de e-mail (`agendarEnvioEmail`, 2 tentativas). Rota que falha não manda nada. Sem a porta
 *   (homologação e teste sem SMTP), o envio só é registrado (RN-CORE-13), com um id sem ligação com a conta.
 * - HMAC do e-mail para a auditoria (D4 A) com a subchave `auditoria-email` da `MACUXIERP_CHAVE_INTEGRACAO`; sem a chave,
 *   503 (nunca grava o e-mail em claro nem um hash sem chave).
 * - Retentativa em deadlock (`comRetentativaEmDeadlock`): cada tentativa começa sem pendentes (`novaTentativa`), e o
 *   limite conta uma vez por pedido e por alvo (a 2ª tentativa não vira 429).
 * Nada daqui vai a log: nem destinatário, nem senha, nem hash, nem HMAC.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  emailComSenhaTemporaria,
  emailEmailAlterado,
  erros,
  hmacEmailAuditoria,
  LIMITES_ENVIO_SENHA_TEMPORARIA,
  type ContasPlataforma,
  type ModeloEmailComSenha,
  type Relogio,
} from '@macuxierp/platform-sdk';
import { erroMuitasTentativas } from '../auth/esqueci';
import { gerarHashSenha, type ParametrosArgon2 } from '../auth/senha';
import { gerarSenhaTemporaria } from '../auth/senha-temporaria';
import { agendarEnvioEmail, type LogEnvioEmail } from '../email/envio-apos-resposta';
import type { EnvioEmail, MensagemEmail } from '../email/porta';
import { LimitePorChave } from './limite-ip';

/** Os dois limites do envio, um par por processo (uma API por VM, ADR 0003; reiniciar zera as janelas). */
export interface LimitesEnvioTemporaria {
  porRemetente: LimitePorChave;
  porAlvo: LimitePorChave;
}

export const novosLimitesEnvioTemporaria = (): LimitesEnvioTemporaria => ({
  porRemetente: new LimitePorChave(LIMITES_ENVIO_SENHA_TEMPORARIA.por_remetente.maximo, LIMITES_ENVIO_SENHA_TEMPORARIA.por_remetente.janela_s * 1000),
  porAlvo: new LimitePorChave(LIMITES_ENVIO_SENHA_TEMPORARIA.por_alvo.maximo, LIMITES_ENVIO_SENHA_TEMPORARIA.por_alvo.janela_s * 1000),
});

/** O que a porta precisa da apps/api (montado uma vez em `montarPlataforma`). */
export interface DependenciasContas {
  argon2: ParametrosArgon2;
  /** A porta de e-mail; `null` = sem SMTP (homologação e teste): o envio só é registrado. */
  envio: EnvioEmail | null;
  /** `MACUXIERP_CHAVE_INTEGRACAO` (32 bytes); `null` = a troca de e-mail responde 503. */
  chaveIntegracao: Buffer | null;
  /**
   * Limites da RN-CORE-57 contados pela porta (o `/config`). `null` = quem chama já limita (o BKO: `LIMITES_BKO` do
   * módulo core, antes de pedir a temporária), e a porta não conta de novo.
   */
  limites: LimitesEnvioTemporaria | null;
  relogio: Relogio;
  /** Padrão: `gerarSenhaTemporaria` (CSPRNG). Injetável só nos testes. */
  gerarSenha?: () => string;
}

/** Log mínimo (o do pedido, já com `superadmin_id` e `request_id`). */
type LogContas = LogEnvioEmail;

/** Prefixo da chave do limite por alvo: o mesmo id não colide entre equipe e usuário de cliente. */
const chaveAlvo = (alvo: string) => `alvo:${alvo.toLowerCase()}`;

/** A porta de um pedido. Criada por pedido, depois da sessão (`remetente` = o `superadmin_id`). */
export class ContasDoPedido implements ContasPlataforma {
  #pendentes: MensagemEmail[] = [];
  /** Alvos (e o "sem alvo" da criação) já contados neste pedido: a retentativa não conta de novo. */
  readonly #contados = new Set<string>();

  constructor(
    private readonly d: DependenciasContas,
    private readonly remetente: string,
  ) {}

  /** Início de cada tentativa da transação da rota: o que a tentativa anterior agendou não vale (foi desfeito). */
  novaTentativa(): void {
    this.#pendentes = [];
  }

  async senhaTemporaria(p: { alvo_id?: string; para: string; modelo: ModeloEmailComSenha }): Promise<{ hash: string }> {
    this.#limitar(p.alvo_id);
    const senha = (this.d.gerarSenha ?? gerarSenhaTemporaria)();
    const hash = await gerarHashSenha(senha, this.d.argon2);
    this.#pendentes.push({ para: p.para, ...emailComSenhaTemporaria(p.modelo, { senha, email: p.para }) });
    return { hash };
  }

  async hashDescartado(): Promise<string> {
    return gerarHashSenha(randomBytes(32).toString('base64url'), this.d.argon2);
  }

  hmacEmail(email: string): string {
    if (!this.d.chaveIntegracao) throw erros.indisponivel('Troca de e-mail');
    return hmacEmailAuditoria(this.d.chaveIntegracao, email);
  }

  avisarEmailAlterado(para: string): void {
    this.#pendentes.push({ para, ...emailEmailAlterado({ quando: this.d.relogio.agora() }) });
  }

  /**
   * Depois do COMMIT da rota: agenda os e-mails pendentes (depois da resposta, `setImmediate`). Sem a porta de e-mail, só
   * registra que o envio aconteceu (um id aleatório por e-mail, como o transporte `arquivo`). Nunca lança.
   */
  despachar(log: LogContas): void {
    const pendentes = this.#pendentes;
    this.#pendentes = [];
    for (const m of pendentes) {
      if (this.d.envio) agendarEnvioEmail(this.d.envio, m, { log });
      else log.info({ evento: 'email.so_registrado', envio_id: randomUUID() }, 'e-mail não enviado (sem SMTP; só registrado)');
    }
  }

  /** Limites da RN-CORE-57, contados uma vez por pedido e por alvo. Acima, 429 antes de qualquer escrita. */
  #limitar(alvo: string | undefined): void {
    const limites = this.d.limites;
    if (!limites) return;
    const chave = alvo === undefined ? '' : chaveAlvo(alvo);
    if (this.#contados.has(chave)) return;
    const agoraMs = this.d.relogio.agora().getTime();
    const porAlvo = alvo === undefined ? null : limites.porAlvo.registrar(chave, agoraMs);
    if (porAlvo && !porAlvo.permitido) throw erroMuitasTentativas(porAlvo.retry_after_s);
    const porRemetente = limites.porRemetente.registrar(this.remetente, agoraMs);
    if (!porRemetente.permitido) throw erroMuitasTentativas(porRemetente.retry_after_s);
    this.#contados.add(chave);
  }
}
