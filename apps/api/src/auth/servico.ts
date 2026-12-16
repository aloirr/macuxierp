/**
 * Login, refresh rotativo e saída (desenho T-0002, seção 2, "Plataforma"):
 * - login por e-mail e senha (ADR 0021: e-mail único no sistema, sem o código da empresa; a conta sai da
 *   `conta_por_email`); argon2id; bloqueio sem prazo após 5 falhas (só a temporária ou o --destravar liberam);
 * - JWT de acesso de 15 min + refresh rotativo (cookie httpOnly, posto pela rota);
 * - refresh reutilizado (já revogado) revoga a família inteira;
 * - troca da própria senha (T-0052, RN-CORE-10): a senha provisória (`deve_trocar_senha`) vai no JWT de acesso e o
 *   `trocarSenha` a zera, revogando as outras sessões do usuário (a família do refresh corrente continua).
 * - senha temporária do "Esqueci a senha" (T-0076) em paralelo à atual: a atual bate = login normal; senão, a temporária
 *   vigente bate = consumo atômico de uso único (zera as duas colunas) e, só se ele devolver true, sessão com a troca
 *   obrigatória de motivo 'temporaria' (o login responde 200 com a sessão; as outras rotas, o 403 `TROCAR_SENHA` do
 *   bloqueio, `SenhaATrocarResposta`); temporária errada ou vencida conta em `falhas_login` como a senha errada; corrida
 *   perdida = a mesma falha neutra. Com a conta travada (hotfix "esqueci a senha desbloqueia"), só a temporária é
 *   conferida: vigente = o mesmo consumo, que também zera `falhas_login` e `bloqueado_ate`, e a mesma sessão; errada,
 *   vencida ou ausente = o 429 da trava de sempre, sem somar falha nem estender a trava; a senha atual segue barrada. O motivo e o fim da temporária vão no JWT (`mtv`, `tex`) e no refresh
 *   (`marcaTemporaria`, coberta pelo hash gravado no banco: adulterar = refresh inexistente) e somem com a troca, que o
 *   dispensa de informar a senha atual. A troca zera as duas colunas da temporária no mesmo UPDATE. Estas regras valem
 *   também para o superadmin (`plataforma/servico.ts`).
 * - pedido (`esqueci`): ordem e regras em `auth/esqueci.ts`.
 * Mensagem de falha única (`MENSAGEM_LOGIN_INVALIDO` do SDK), sem dizer qual campo errou. Empresa suspensa: 403
 * `EMPRESA_SUSPENSA` só depois de a senha conferir, sem sessão (ADR 0021 §3). E-mail só de superadmin: o login devolve
 * `DESVIO_SUPERADMIN` e a rota segue pelo `ServicoPlataforma` (§5 e §7, opção A: o usuário de empresa vem primeiro).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  avaliarRecuperacaoUnificada,
  ErroApi,
  mascararEmailRecuperacao,
  MAX_SESSOES_SIMULTANEAS_BKO,
  erroSenhaForaDaRegra,
  erros,
  erroSessaoExpirada,
  type MotivoExpiracaoSessao,
  MENSAGEM_SENHA_ATUAL_INCORRETA,
  MENSAGEM_SENHA_IGUAL,
  PADRAO_UUID,
  sha256Hex,
  type Banco,
  type ConsultarEsqueciResposta,
  type Relogio,
  type Transacao,
} from '@macuxierp/platform-sdk';
import {
  avaliarPedidoSenhaEsquecida,
  type RepositorioCore,
} from '@macuxierp/core/api';
import { ConferenciaCustoIgual, travaAposFalha, type Recusa } from './apoio-login';
import { erroMuitasTentativas } from './esqueci';
import { registrarSemEnvio, type LogEsqueci } from './esqueci-log';
import { LIMITES_SESSAO_BKO, marcosOuErro, type MarcosAtivos } from './inatividade';
import { emitirTokenAcesso, type SessaoAcesso } from './jwt';
import type { RepositorioAuth, SessaoRefresh, UsuarioAuth } from './portas';
import { ARGON2_PADRAO, conferirSenha, gerarHashSenha, type ParametrosArgon2 } from './senha';
import type { MensagemEmail } from '../email/porta';
import { chaveEmail, TravaContaMemoria } from '../plataforma/limite-ip';
import { custoTemporariaDescartada, emitirTemporaria, lerMarcaTemporaria, marcaTemporaria, mensagemSenhaTemporaria } from './senha-temporaria';
import type { TrocaPendente } from './troca-senha';

export interface ConfigAuth {
  jwtSegredo: string;
  acessoSegundos: number;
  refreshDias: number;
  maxFalhas: number;
  argon2: ParametrosArgon2;
  /** Limite FIFO de sessões simultâneas ativas por usuário no BKO (padrão: MAX_SESSOES_SIMULTANEAS_BKO = 3). */
  maxSessoesSimultaneas?: number;
}

export const CONFIG_AUTH_PADRAO: Omit<ConfigAuth, 'jwtSegredo'> = {
  acessoSegundos: 15 * 60,
  refreshDias: 30,
  maxFalhas: 5,
  argon2: ARGON2_PADRAO,
  maxSessoesSimultaneas: MAX_SESSOES_SIMULTANEAS_BKO,
};

export interface ResultadoLogin {
  token_acesso: string;
  expira_em: Date;
  refresh: string;
  refresh_expira_em: Date;
  /** Tenant da sessão aberta (só para o log da rota; não vai no corpo). */
  tenant_id: string;
  /** `LoginResposta.desbloqueou` do SDK (RN-CORE-15). */
  desbloqueou?: true;
  /** Famílias revogadas por excesso FIFO no novo login (só para invalidar o cache da API; nunca vai no HTTP). */
  revogadas_familias?: string[];
}

/**
 * O e-mail é só de superadmin (ADR 0021 §5 e §7): o `ServicoAuth` não confere nada e a rota segue pelo
 * `ServicoPlataforma` (cookie do `/config`), que paga o argon2 e a trava dele.
 */
export const DESVIO_SUPERADMIN = 'superadmin' as const;
export type DesvioSuperadmin = typeof DESVIO_SUPERADMIN;

/** Saída de dentro da transação do login, devolvida (não lançada) para a falha gravada não ser desfeita. */
type SaidaLogin = Recusa | ResultadoLogin | { suspensa: true; conferencias: number } | null;

/** 400 `VALIDACAO` da senha atual errada na troca (tenant e superadmin): `campos.senha_atual` com o texto da marca. */
export const erroSenhaAtualIncorreta = (): ErroApi => erros.validacao({ senha_atual: MENSAGEM_SENHA_ATUAL_INCORRETA });

/** 400 `VALIDACAO` da senha nova igual à atual na troca (tenant e superadmin): `campos.senha_nova`. */
export const erroSenhaIgual = (): ErroApi => erros.validacao({ senha_nova: MENSAGEM_SENHA_IGUAL });

/**
 * Senha atual da troca (tenant e superadmin), fora da sessão de motivo 'temporaria': ausente ou errada = 400 em
 * `senha_atual` (não conta como falha de login); igual à nova = 400 em `senha_nova`.
 */
export async function exigirSenhaAtual(senhaAtual: string | undefined, senhaNova: string, hashAtual: string): Promise<void> {
  if (!senhaAtual || !(await conferirSenha(senhaAtual, hashAtual))) throw erroSenhaAtualIncorreta();
  if (senhaNova === senhaAtual) throw erroSenhaIgual();
}

/**
 * 400 `VALIDACAO` da senha nova fora da regra única (`erroSenhaForaDaRegra` do SDK): `campos.senha_nova` com os textos das
 * regras descumpridas e `detalhes.regras` com os ids (`RegraSenhaId[]`). `null` quando a senha cumpre todas.
 */
export function erroSenhaNova(senha: string): ErroApi | null {
  const e = erroSenhaForaDaRegra(senha);
  return e && new ErroApi(400, 'VALIDACAO', e.mensagem, { [e.campo]: e.texto }, { regras: e.detalhes });
}

const hashRefresh = sha256Hex;

/** O refresh carrega o tenant (`<tenant_id>.<aleatório>`) para a busca rodar dentro da RLS dele. */
function tenantDoRefresh(refresh: string): string | null {
  // `<tenant>.<aleatório>` ou `<tenant>.<aleatório>.t<segundos>` (motivo 'temporaria'); o hash cobre o texto todo.
  const [tenant, aleatorio] = refresh.split('.');
  return tenant && aleatorio && PADRAO_UUID.test(tenant) && aleatorio.length >= 40 ? tenant : null;
}

export class ServicoAuth {
  private readonly custoIgual: ConferenciaCustoIgual;
  private readonly travaConta: TravaContaMemoria;

  constructor(
    private readonly banco: Banco,
    private readonly repo: RepositorioAuth,
    private readonly cfg: ConfigAuth,
    private readonly relogio: Relogio,
  ) {
    this.custoIgual = new ConferenciaCustoIgual(cfg.argon2);
    this.travaConta = new TravaContaMemoria(cfg);
  }

  /**
   * Login pela tela única (ADR 0021; RN-CORE-15, T-0111; decisão R-20261126-175321): a conta sai da `conta_por_email`
   * (sem tenant na transação) e a decisão é a `decidirEntrada` (apoio-login.ts), a mesma do superadmin.
   * - sem conta (e-mail inexistente, empresa encerrada, usuário inativo): a trava em memória por e-mail (`chaveEmail`) e o
   *   mesmo custo de argon2 da conta que existe; 401 `MENSAGEM_LOGIN_INVALIDO`;
   * - empresa suspensa: a senha é conferida primeiro; certa = 403 `EMPRESA_SUSPENSA` sem sessão (nem consumo da
   *   temporária, nem `ultimo_acesso_em`); errada = a falha de sempre (401, conta na trava);
   * - só superadmin com o e-mail: `DESVIO_SUPERADMIN`, sem argon2 aqui (a rota chama o `ServicoPlataforma`).
   * O `operador.sh --destravar` (banco) vale na hora.
   */
  async entrar(entrada: { email: string; senha: string }, limite?: () => ErroApi): Promise<ResultadoLogin | DesvioSuperadmin> {
    const agora = this.relogio.agora();
    const email = entrada.email.trim().toLowerCase();
    const falha = erros.loginInvalido;
    const semConta = () => this.custoIgual.recusarSemConta(entrada.senha, this.travaConta, chaveEmail(email), falha, limite);
    const conta = await this.banco.semTenant((tx) => this.repo.contaPorEmail(tx, email));
    if (conta?.tipo === 'superadmin') return DESVIO_SUPERADMIN;
    if (!conta) return semConta();
    const { tenant_id: tenantId, suspensa } = conta;
    // A recusa é devolvida, não lançada, dentro da transação: o erro desfaria a contagem de falhas gravada.
    const r = await this.banco.comTenant(tenantId, async (tx): Promise<SaidaLogin> => {
      const usuario = await this.repo.usuarioPorEmail(tx, email);
      if (!usuario || !usuario.ativo) return null;
      const { resultado, fimTemporaria, conferencias } = await this.custoIgual.decidirEntrada(entrada.senha, usuario, agora, limite !== undefined);
      if (resultado === 'bloqueada') return { recusa: 'bloqueada', conferencias };
      if (resultado === 'falha') {
        // IP no limite: só a temporária foi conferida; a recusa é o 429, sem somar falha na conta
        if (limite) return { recusa: 'falha', conferencias };
        await this.registrarFalha(tx, usuario, agora);
        return { recusa: 'falha', conferencias };
      }
      // ADR 0021 §3: a senha (ou a temporária) conferiu; com a empresa suspensa, nada muda na conta e não há sessão.
      if (suspensa) return { suspensa: true, conferencias };
      if (fimTemporaria) {
        // Uso único (zera falhas_login e bloqueado_ate): só abre a sessão se o consumo atômico devolveu true.
        if (!(await this.repo.consumirTemporaria(tx, usuario.id))) return { recusa: 'falha', conferencias };
        await this.repo.registrarAcesso(tx, usuario.id, agora);
        const s = await this.abrirSessao(tx, { ...usuario, deve_trocar_senha: true }, randomUUID(), agora, { motivo_troca: 'temporaria', temporaria_expira_em: fimTemporaria });
        return resultado === 'entra_desbloqueando' ? { ...s, desbloqueou: true } : s;
      }
      await this.repo.registrarAcesso(tx, usuario.id, agora);
      return this.abrirSessao(tx, usuario, randomUUID(), agora);
    });
    if (r === null) return semConta();
    if ('suspensa' in r) return this.custoIgual.recusar(entrada.senha, r.conferencias, erros.empresaSuspensa);
    if ('recusa' in r) return this.custoIgual.recusarConta(entrada.senha, r, falha, limite);
    return r;
  }

  /**
   * Passo 1 do fluxo inteligente de recuperação (0158): verifica se a conta tem e-mail pessoal de recuperação
   * cadastrado (`confirmar_email` + dica mascarada) ou se precisa cadastrar validando `data_nascimento`.
   * Conta inexistente/inativa/suspensa retorna modo neutro `confirmar_email` sem dica.
   */
  async consultarEsqueci(emailEntrada: string): Promise<ConsultarEsqueciResposta | DesvioSuperadmin> {
    const email = emailEntrada.trim().toLowerCase();
    const conta = await this.banco.semTenant((tx) => this.repo.contaPorEmail(tx, email));
    if (conta?.tipo === 'superadmin') return DESVIO_SUPERADMIN;
    if (!conta || conta.suspensa) {
      return { modo: 'confirmar_email', email_mascarado: null, possui_data_nascimento: false };
    }
    return this.banco.comTenant(conta.tenant_id, async (tx) => {
      const usuario = await this.repo.usuarioPorEmail(tx, email);
      if (!usuario || !usuario.ativo) {
        return { modo: 'confirmar_email', email_mascarado: null, possui_data_nascimento: false };
      }
      if (usuario.email_recuperacao) {
        return {
          modo: 'confirmar_email',
          email_mascarado: mascararEmailRecuperacao(usuario.email_recuperacao),
          possui_data_nascimento: Boolean(usuario.data_nascimento),
        };
      }
      return {
        modo: 'cadastrar_recuperacao',
        email_mascarado: null,
        possui_data_nascimento: Boolean(usuario.data_nascimento),
      };
    });
  }

  /**
   * Pedido de senha temporária pela tela de login (T-0076; ADR 0021 §4; fluxo unificado 0158): a conta sai da
   * `conta_por_email`, sem empresa. Só superadmin com o e-mail = `DESVIO_SUPERADMIN`.
   * Quando `email_recuperacao` é informado, executa a validação inteligente (Cenário A confirmar e-mail ou Cenário B
   * validar `data_nascimento` + cadastrar e-mail pessoal, com trava brute-force 5 falhas / 15 min) e envia a senha
   * temporária de 72 h para `email_recuperacao`. Sem `email_recuperacao`, mantém compatibilidade com o fluxo legado.
   */
  async esqueci(
    entrada: { email: string; email_recuperacao?: string; data_nascimento?: string },
    repoCore: Pick<RepositorioCore, 'emitirSenhaTemporaria'>,
    aoGravar: (tx: Transacao, conta: { tenant_id: string; usuario_id: string }) => Promise<void>,
    log?: LogEsqueci,
  ): Promise<MensagemEmail | null | DesvioSuperadmin> {
    const email = entrada.email.trim().toLowerCase();
    const conta = await this.banco.semTenant((tx) => this.repo.contaPorEmail(tx, email));
    if (conta?.tipo === 'superadmin') return DESVIO_SUPERADMIN;
    const agora = this.relogio.agora();
    const temporaria = await emitirTemporaria(this.cfg.argon2, agora);
    if (!conta) {
      registrarSemEnvio(log, 'conta_inexistente_ou_inativa');
      return null;
    }
    const tenantId = conta.tenant_id;
    type SaidaEsqueci =
      | { ok: true; destino: string }
      | { ok: false; motivo: 'usuario_inexistente' | 'usuario_inativo' | 'empresa_inativa' }
      | { erro: ErroApi };

    const r = await this.banco.comTenant(tenantId, async (tx): Promise<SaidaEsqueci> => {
      const usuario = await this.repo.usuarioPorEmail(tx, email);
      const avaliacao = avaliarPedidoSenhaEsquecida(
        usuario && { ativo: usuario.ativo, excluido: false },
        { situacao: conta.suspensa ? 'suspenso' : 'ativo' },
      );
      if (!avaliacao.enviar) return { ok: false, motivo: avaliacao.motivo };
      if (!usuario) return { ok: false, motivo: 'usuario_inexistente' };

      if (entrada.data_nascimento !== undefined && entrada.email_recuperacao === undefined) {
        return {
          erro: erros.validacao({
            email_recuperacao: 'Informe o e-mail de recuperação.',
          }),
        };
      }

      if (entrada.email_recuperacao !== undefined) {
        const res = avaliarRecuperacaoUnificada(
          {
            encontrada: true,
            ativa: usuario.ativo,
            email: usuario.email,
            email_recuperacao: usuario.email_recuperacao ?? null,
            data_nascimento: usuario.data_nascimento ?? null,
            recuperacao_falhas: usuario.recuperacao_falhas ?? 0,
            recuperacao_bloqueado_ate: usuario.recuperacao_bloqueado_ate ?? null,
          },
          {
            email_recuperacao: entrada.email_recuperacao,
            data_nascimento: entrada.data_nascimento ?? null,
          },
          agora,
        );
        if (res.status === 'bloqueada') {
          const secs = Math.max(1, Math.ceil((res.bloqueado_ate.getTime() - agora.getTime()) / 1000));
          return { erro: erroMuitasTentativas(secs) };
        }
        if (res.status === 'email_recuperacao_invalido') {
          return {
            erro: erros.validacao({
              email_recuperacao: 'Informe um e-mail pessoal válido diferente do e-mail de acesso.',
            }),
          };
        }
        if (res.status === 'sem_data_nascimento') {
          return {
            erro: erros.regra(
              'RN-CORE-13',
              'Data de nascimento não cadastrada. Solicite ao administrador da empresa o cadastro antes de recuperar a senha.',
            ),
          };
        }
        if (res.status === 'dados_nao_conferem') {
          const falhaReg = await this.repo.registrarFalhaRecuperacao?.(tx, usuario.id, agora);
          const bloqNovo = falhaReg?.recuperacao_bloqueado_ate ?? res.novo_bloqueado_ate;
          if (bloqNovo && bloqNovo.getTime() > agora.getTime()) {
            const secs = Math.max(1, Math.ceil((bloqNovo.getTime() - agora.getTime()) / 1000));
            return { erro: erroMuitasTentativas(secs) };
          }
          return {
            erro: erros.validacao({
              recuperacao: 'Os dados informados não conferem com o cadastro.',
            }),
          };
        }
        if (res.status !== 'ok') {
          return { ok: false, motivo: 'usuario_inativo' };
        }

        if (res.salvar_email_recuperacao) {
          await this.repo.salvarEmailRecuperacao?.(tx, usuario.id, res.email_destino);
        } else {
          await this.repo.limparFalhasRecuperacao?.(tx, usuario.id);
        }
        await repoCore.emitirSenhaTemporaria(tx, usuario.id, temporaria.hash, temporaria.expira_em);
        await aoGravar(tx, { tenant_id: tenantId, usuario_id: usuario.id });
        return { ok: true, destino: res.email_destino };
      }

      // Fluxo legado (chamadas diretas apenas com `{ email }`): respeita trava brute-force e usa `email_recuperacao` se existir
      if (usuario.recuperacao_bloqueado_ate && usuario.recuperacao_bloqueado_ate.getTime() > agora.getTime()) {
        const secs = Math.max(1, Math.ceil((usuario.recuperacao_bloqueado_ate.getTime() - agora.getTime()) / 1000));
        return { erro: erroMuitasTentativas(secs) };
      }
      await repoCore.emitirSenhaTemporaria(tx, usuario.id, temporaria.hash, temporaria.expira_em);
      await aoGravar(tx, { tenant_id: tenantId, usuario_id: usuario.id });
      return { ok: true, destino: usuario.email_recuperacao ?? email };
    });

    if ('erro' in r) throw r.erro;
    if (r.ok) return mensagemSenhaTemporaria(r.destino, temporaria.senha, email);
    registrarSemEnvio(log, r.motivo === 'empresa_inativa' ? 'empresa_inexistente_ou_suspensa' : 'conta_inexistente_ou_inativa');
    return null;
  }

  /** Pedido com o e-mail desligado (T-0076): o mesmo custo de argon2 do `esqueci`, sem banco, sem temporária e sem envio. */
  esqueciSemEnvio(log?: LogEsqueci): Promise<null> {
    registrarSemEnvio(log, 'email_desligado');
    return custoTemporariaDescartada(this.cfg.argon2);
  }

  /**
   * Giro do refresh. Antes, a família passa pela `sessao_tocar` sem contar uso (RN-CORE-41: o refresh não é uso): 60 min
   * sem uso ou 12 h desde o login = a família revogada (gravada antes do 401) e 401 `SESSAO_EXPIRADA` com o motivo
   * (`aoExpirar` registra o log). A linha nova copia o início e o último uso da família.
   */
  async renovar(
    refresh: string | undefined,
    aoExpirar?: (d: { tenant_id: string; usuario_id: string; motivo: MotivoExpiracaoSessao }) => void,
    aoRevogarFamilia?: (familia: string) => void,
  ): Promise<ResultadoLogin> {
    const tenantId = refresh ? tenantDoRefresh(refresh) : null;
    if (!refresh || !tenantId) throw erros.naoAutenticado();
    const agora = this.relogio.agora();
    type SaidaRenovar = ResultadoLogin | { revogada: string } | { expirou: MotivoExpiracaoSessao; usuario_id: string; familia: string } | null;
    const resultado = await this.banco.comTenant(tenantId, async (tx): Promise<SaidaRenovar> => {
      const atual = await this.repo.sessaoPorHash(tx, hashRefresh(refresh));
      if (!atual) return null;
      if (atual.revogada_em) {
        // Reuso: alguém tem uma cópia do refresh. Derruba a família inteira (o dono legítimo entra de novo).
        await this.repo.revogarFamilia(tx, atual.familia, agora);
        return { revogada: atual.familia };
      }
      if (atual.expira_em.getTime() <= agora.getTime()) return { revogada: atual.familia };
      // Expirada: devolvida, não lançada, para a revogação da `sessao_tocar` ser gravada.
      const toque = await this.repo.tocarSessao(tx, atual.familia, false, LIMITES_SESSAO_BKO, agora);
      if (toque.estado === 'inatividade' || toque.estado === 'limite') return { expirou: toque.estado, usuario_id: atual.usuario_id, familia: atual.familia };
      const marcos = marcosOuErro(toque);
      if (marcos instanceof ErroApi) return { revogada: atual.familia };
      const [usuario, tenant] = await Promise.all([this.repo.usuarioPorId(tx, atual.usuario_id), this.repo.tenantPorId(tx, tenantId)]);
      if (!usuario || !usuario.ativo || !tenant || tenant.situacao !== 'ativo') {
        await this.repo.revogarFamilia(tx, atual.familia, agora);
        return { revogada: atual.familia };
      }
      await this.repo.revogarSessao(tx, atual.id, agora);
      // O motivo 'temporaria' segue enquanto a troca obrigatória estiver pendente.
      return this.abrirSessao(tx, usuario, atual.familia, agora, usuario.deve_trocar_senha ? lerMarcaTemporaria(refresh.split('.')[2]) : {}, marcos);
    });
    if (!resultado) throw erros.naoAutenticado();
    if ('revogada' in resultado) {
      aoRevogarFamilia?.(resultado.revogada);
      throw erros.naoAutenticado();
    }
    if ('expirou' in resultado) {
      aoRevogarFamilia?.(resultado.familia);
      aoExpirar?.({ tenant_id: tenantId, usuario_id: resultado.usuario_id, motivo: resultado.expirou });
      throw erroSessaoExpirada(resultado.expirou);
    }
    return resultado;
  }

  /**
   * Situação da sessão do BKO pelo cookie de refresh (`CAMINHOS_SESSAO.bko`, RN-CORE-41), sem girar: `contarUso` falso na
   * situação (o aviso) e verdadeiro no "Continuar". Não reabre sessão expirada: 60 min sem uso ou 12 h = família
   * revogada (gravada) e 401 `SESSAO_EXPIRADA`; refresh ausente, revogado ou vencido = 401 `NAO_AUTENTICADO`.
   */
  async situacao(
    refresh: string | undefined,
    contarUso: boolean,
    aoExpirar?: (d: { tenant_id: string; usuario_id: string; motivo: MotivoExpiracaoSessao }) => void,
    aoRevogarFamilia?: (familia: string) => void,
  ): Promise<MarcosAtivos & { familia: string }> {
    const tenantId = refresh ? tenantDoRefresh(refresh) : null;
    if (!refresh || !tenantId) throw erros.naoAutenticado();
    const agora = this.relogio.agora();
    const r = await this.banco.comTenant(tenantId, async (tx) => {
      const atual = await this.repo.sessaoPorHash(tx, hashRefresh(refresh));
      if (!atual || atual.revogada_em || atual.expira_em.getTime() <= agora.getTime()) return null;
      return { atual, toque: await this.repo.tocarSessao(tx, atual.familia, contarUso, LIMITES_SESSAO_BKO, agora) };
    });
    const marcos = marcosOuErro(r?.toque ?? null);
    if (!(marcos instanceof ErroApi)) return { ...marcos, familia: r!.atual.familia };
    if (r) {
      aoRevogarFamilia?.(r.atual.familia);
      if (r.toque.estado === 'inatividade' || r.toque.estado === 'limite') {
        aoExpirar?.({ tenant_id: tenantId, usuario_id: r.atual.usuario_id, motivo: r.toque.estado });
      }
    }
    throw marcos;
  }

  /**
   * Revoga a família do refresh (cookie) e/ou do JWT autenticado (`sid`) quando o cookie está ausente (2A-03).
   * Idempotente: sem cookie e sem sessão válida não é erro. Devolve as famílias revogadas para limpeza imediata do cache.
   */
  async sair(
    refresh: string | undefined,
    sessao?: Pick<SessaoAcesso, 'tenant_id' | 'sessao_id' | 'suporte'> | null,
  ): Promise<string[]> {
    const agora = this.relogio.agora();
    const familias = new Set<string>();
    const tenantId = refresh ? tenantDoRefresh(refresh) : null;
    if (refresh && tenantId) {
      await this.banco.comTenant(tenantId, async (tx) => {
        const atual = await this.repo.sessaoPorHash(tx, hashRefresh(refresh));
        if (atual) {
          await this.repo.revogarFamilia(tx, atual.familia, agora);
          familias.add(atual.familia);
        }
      });
    }
    if (sessao && !sessao.suporte && sessao.sessao_id && !familias.has(sessao.sessao_id)) {
      const familiaJwt = sessao.sessao_id;
      await this.banco.comTenant(sessao.tenant_id, async (tx) => {
        await this.repo.revogarFamilia(tx, familiaJwt, agora);
      });
      familias.add(familiaJwt);
    }
    return [...familias];
  }

  /**
   * Troca da própria senha (`POST /v1/auth/senha`, T-0052). Ordem: regra da senha nova (400 com `detalhes`, sem tocar
   * o banco) → senha atual (400 em `senha_atual`; NÃO conta como falha de login; dispensada na sessão de motivo
   * 'temporaria' com a troca pendente, T-0076) → nova igual à atual (400 em `senha_nova`) → grava o hash, zera `deve_trocar_senha`, revoga as outras sessões (a família do `refresh` corrente,
   * se for deste usuário, continua) e chama `aoTrocar` na mesma transação (a auditoria). Devolve quantas sessões caíram.
   */
  async trocarSenha(
    sessao: SessaoAcesso,
    refresh: string | undefined,
    entrada: { senha_atual?: string | undefined; senha_nova: string },
    aoTrocar: (tx: Transacao, sessoesRevogadas: number) => Promise<void>,
  ): Promise<number> {
    const foraDaRegra = erroSenhaNova(entrada.senha_nova);
    if (foraDaRegra) throw foraDaRegra;
    const agora = this.relogio.agora();
    return this.banco.comTenant(sessao.tenant_id, async (tx) => {
      const usuario = await this.repo.usuarioPorId(tx, sessao.usuario_id);
      if (!usuario || !usuario.ativo) throw erros.naoAutenticado();
      if (!(sessao.motivo_troca === 'temporaria' && usuario.deve_trocar_senha)) await exigirSenhaAtual(entrada.senha_atual, entrada.senha_nova, usuario.senha_hash);
      await this.repo.trocarSenha(tx, usuario.id, await gerarHashSenha(entrada.senha_nova, this.cfg.argon2));
      const corrente = refresh && tenantDoRefresh(refresh) === sessao.tenant_id ? await this.repo.sessaoPorHash(tx, hashRefresh(refresh)) : null;
      const familia = corrente && corrente.usuario_id === usuario.id && !corrente.revogada_em ? corrente.familia : null;
      const revogadas = await this.repo.revogarOutrasSessoes(tx, usuario.id, familia, agora);
      await aoTrocar(tx, revogadas);
      return revogadas;
    });
  }

  /** `marcos` = o início e o último uso da família (o giro copia); sem `marcos` = novo login (começa em `agora` e aplica teto FIFO). */
  private async abrirSessao(
    tx: Transacao,
    u: UsuarioAuth,
    familia: string,
    agora: Date,
    troca: TrocaPendente = {},
    marcos?: Pick<MarcosAtivos, 'iniciada_em' | 'ultimo_uso_em'>,
  ): Promise<ResultadoLogin> {
    const ehNovoLogin = marcos === undefined;
    const inicio = marcos?.iniciada_em ?? agora;
    const ultimoUso = marcos?.ultimo_uso_em ?? agora;
    const sessao: SessaoAcesso = {
      usuario_id: u.id,
      sessao_id: familia,
      tenant_id: u.tenant_id,
      perfil: u.perfil,
      filial_ids: u.filial_ids,
      ...(u.deve_trocar_senha ? { deve_trocar_senha: true as const, ...troca } : {}),
    };
    const marca = marcaTemporaria(sessao);
    const refresh = `${u.tenant_id}.${randomBytes(32).toString('base64url')}${marca ? `.${marca}` : ''}`;
    const linha: SessaoRefresh = {
      id: randomUUID(),
      tenant_id: u.tenant_id,
      usuario_id: u.id,
      familia,
      refresh_hash: hashRefresh(refresh),
      expira_em: new Date(agora.getTime() + this.cfg.refreshDias * 86_400_000),
      revogada_em: null,
      iniciada_em: inicio,
      ultimo_uso_em: ultimoUso,
    };
    await this.repo.criarSessao(tx, linha);
    let revogadas: string[] = [];
    if (ehNovoLogin && this.repo.revogarExcessoSessoes) {
      const limite = this.cfg.maxSessoesSimultaneas ?? MAX_SESSOES_SIMULTANEAS_BKO;
      if (limite > 0) {
        revogadas = await this.repo.revogarExcessoSessoes(tx, u.id, Math.max(0, limite - 1), familia, agora);
      }
    }
    const acesso = emitirTokenAcesso(sessao, this.cfg.jwtSegredo, agora, this.cfg.acessoSegundos);
    return {
      token_acesso: acesso.token,
      expira_em: acesso.expira_em,
      refresh,
      refresh_expira_em: linha.expira_em,
      tenant_id: u.tenant_id,
      ...(revogadas.length > 0 ? { revogadas_familias: revogadas } : {}),
    };
  }

  private async registrarFalha(tx: Transacao, u: UsuarioAuth, agora: Date): Promise<void> {
    // bloqueio antigo (de antes do hotfix, com prazo) já vencido: a contagem recomeça
    const travaVencida = u.bloqueado_ate !== null && u.bloqueado_ate.getTime() <= agora.getTime();
    const falhas = (travaVencida ? 0 : u.falhas_login) + 1;
    const trava = travaAposFalha(falhas, this.cfg);
    await this.repo.registrarFalha(tx, u.id, trava ? 0 : falhas, trava);
  }

}
