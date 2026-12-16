/**
 * Login, sessão, saída e troca de senha do superadmin (ADR 0012 §2, §4 e §6). Só chama as funções da lista fechada da
 * 0033 (`superadmin_*`), dentro do `BancoPlataformaComLogin` (papel `macuxierp_config` só na transação):
 * - o token da sessão é opaco (32 bytes aleatórios, base64url) e só o SHA-256 vai ao banco; o token só existe no cookie;
 * - argon2id conferido na API (`conferirSenha`); `maxFalhas` falhas seguidas bloqueiam sem prazo (`ConfigAuth`,
 *   `travaAposFalha`); mensagem única e o mesmo custo de argon2 (`ConferenciaCustoIgual`) quando o e-mail não existe ou
 *   a conta está travada;
 * - nada de e-mail, senha, token ou nome em log ou erro;
 * - senha temporária do "Esqueci a senha" (T-0076): as regras do login e da troca são as do `auth/servico.ts`; aqui, pelas
 *   funções da 0048, `superadmin_emitir_temporaria(p_id, p_hash, p_expira_em)` (pedido; substitui a anterior) e
 *   `superadmin_consumir_temporaria(p_id) → boolean` (login; atômica, de uso único, zera as duas colunas e liga a troca;
 *   desde a 0051, zera também a trava, que a `superadmin_abrir_sessao` da 0033 exige zerada).
 *   A marca da temporária (`marcaTemporaria`) vai no começo do próprio token; `superadmin_trocar_senha` zera a temporária.
 */
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import {
  cifrarCampo,
  codificarBase32,
  conferirCodigoTotp,
  ContextoEmpresasPlataforma,
  decifrarCampo,
  ErroApi,
  erros,
  gerarCodigosRecuperacao,
  gerarUriOtpAuth,
  MatrizPermissoesPlataforma,
  MENSAGEM_CODIGO_TOTP_INVALIDO,
  montarMatrizPlataforma,
  PADRAO_UUID,
  pareceCodigoRecuperacao,
  pareceCodigoTotp,
  SESSAO_TOQUE_MS,
  sha256Hex,
  SITUACOES_EMPRESA,
  type LinhaEquipeBanco,
  PerfilPlataforma,
  type SegundoFatorResposta,
  type TotpAtivarResposta,
  type TotpCadastroResposta,
  VALIDADE_SESSAO_CONFIG_MS,
  avaliarRecuperacaoUnificada,
  mascararEmailRecuperacao,
  type BancoPlataformaComLogin,
  type ConsultarEsqueciResposta,
  type Relogio,
  type SessaoPlataforma,
} from '@macuxierp/platform-sdk';
import { z } from 'zod';
import { custoTemporariaDescartada, emitirTemporaria, lerMarcaTemporaria, marcaTemporaria, mensagemSenhaTemporaria } from '../auth/senha-temporaria';
import { erroMuitasTentativas } from '../auth/esqueci';
import { registrarSemEnvio, type LogEsqueci } from '../auth/esqueci-log';
import type { TrocaPendente } from '../auth/troca-senha';
import type { MensagemEmail } from '../email/porta';
import { chaveEmail, TravaContaMemoria } from './limite-ip';
import { ConferenciaCustoIgual, travaAposFalha, type Recusa } from '../auth/apoio-login';
import { conferirSenha, gerarHashSenha } from '../auth/senha';
import { erroEntrarPeloBko, SQLSTATE_SESSAO_INVALIDA } from './erros';
import { consultarEquipeLinhas } from './equipe';
import { erroSenhaAtualIncorreta, erroSenhaNova, exigirSenhaAtual, type ConfigAuth } from '../auth/servico';

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array => createHmac('sha1', chave).update(dado).digest();

/** A matriz de quem não tem permissão nenhuma (matriz lida fora do contrato). */
const MATRIZ_NENHUMA: MatrizPermissoesPlataforma = Object.freeze(montarMatrizPlataforma(() => false));

/** 32 bytes em base64url, sem preenchimento; com `<marcaTemporaria>.` na frente = sessão aberta pela temporária (T-0076). */
const PADRAO_TOKEN = /^(?:(t\d{1,12})\.)?[A-Za-z0-9_-]{43}$/;

const MAXIMO_CACHE_SESSOES_PLATAFORMA = 10_000;
const UUID_SENTINELA_EMPRESA = '00000000-0000-0000-0000-000000000000';
const ResumoEmpresaParaToken = z.object({ id: z.string().regex(PADRAO_UUID), situacao: z.enum(SITUACOES_EMPRESA) });

const hashToken = sha256Hex;

/**
 * Folga de relógio da sessão do `/config` (v0.3.26). A `superadmin_abrir_sessao` (0033) recusa com 23514 (422
 * REGRA_PLATAFORMA) o `p_expira_em` acima de `now() + 8 h` do banco, e a API mandava exatamente o relógio dela + 8 h:
 * com a VM adiantada em relação ao DBaaS, o login do superadmin dava 422 intermitente em produção (27/11/2026). A
 * validade enviada é 8 h menos esta folga, que absorve até 1 min de diferença entre os relógios.
 */
export const FOLGA_RELOGIO_SESSAO_MS = 60_000;

/** A sessão lida; a `TrocaPendente` (T-0076) só com a troca ainda pendente. */
export interface SessaoPlataformaLida extends SessaoPlataforma, TrocaPendente {
  nome: string;
  /** Perfil vigente (0093), lido do banco a cada pedido: a autorização das rotas de plataforma sai dele (T-0140-B). */
  perfil: PerfilPlataforma;
  /** Matriz vigente do perfil (0110, RN-CORE-55), lida do banco junto com a sessão, a cada pedido (o Master com tudo). */
  matriz: MatrizPermissoesPlataforma;
  deve_trocar_senha: boolean;
  expira_em: Date;
  /** T-0090 (0126): sessão aguardando validação/cadastro do segundo fator TOTP. */
  segundo_fator_pendente: boolean;
  /** T-0090 (0126): indica se o superadmin já possui TOTP ativado. */
  totp_ativo: boolean;
}

/** Linha da `plataforma.superadmin_sessao_situacao` (0094, RN-CORE-41): datas nulas quando `revogada`. */
export interface SituacaoSessaoConfigLida {
  estado: 'ativa' | 'inatividade' | 'limite' | 'revogada';
  iniciada_em: Date | null;
  ultimo_uso_em: Date | null;
  expira_em: Date | null;
  agora: Date;
}

export interface LoginPlataforma {
  token: string;
  expira_em: Date;
  superadmin_id: string;
  /** `LoginResposta.desbloqueou` do SDK (RN-CORE-15). */
  desbloqueou?: true;
}

interface LinhaLogin {
  id: string;
  senha_hash: string;
  ativo: boolean;
  falhas_login: number;
  bloqueado_ate: Date | null;
  senha_temporaria_hash: string | null;
  senha_temporaria_expira_em: Date | null;
}

const SQL_PARA_LOGIN =
  'SELECT id, senha_hash, ativo, falhas_login, bloqueado_ate, senha_temporaria_hash, senha_temporaria_expira_em FROM plataforma.superadmin_para_login($1)';

export class ServicoPlataforma {
  private readonly custoIgual: ConferenciaCustoIgual;
  private readonly travaConta: TravaContaMemoria;
  /** Cache curto de 30 s (`SESSAO_TOQUE_MS`) para validar `sid` de JWT `sup: true` sem bater no banco a cada pedido. */
  private readonly sessoesAtivasCache = new Map<string, number>();
  /** Nome do superadmin indexado por `sessao_id` (evita chamada extra a `equipe_listar` no `/v1/auth/eu`). */
  private readonly nomesPorSessao = new Map<string, string>();

  constructor(
    private readonly banco: BancoPlataformaComLogin,
    private readonly cfg: Pick<ConfigAuth, 'maxFalhas' | 'argon2'>,
    private readonly relogio: Relogio,
  ) {
    this.custoIgual = new ConferenciaCustoIgual(cfg.argon2);
    this.travaConta = new TravaContaMemoria(cfg);
  }

  /**
   * Login do superadmin (RN-CORE-15, T-0111; decisão R-20261126-175321): a mesma `decidirEntrada` do tenant, com a trava em
   * memória da chave do e-mail (`chaveEmail`, ADR 0021 §4) para a conta que não existe.
   */
  async entrar(email: string, senha: string, limite?: () => ErroApi): Promise<LoginPlataforma> {
    const agora = this.relogio.agora();
    // o 401 do `/config/entrar` e da tela de login: o mesmo texto do SDK (ADR 0021, seção Textos)
    const falha = erros.loginInvalido;
    // A recusa é devolvida, não lançada, dentro da transação: o erro desfaria a contagem de falhas gravada.
    const r = await this.banco.antesDaSessao(async (tx): Promise<Recusa | LoginPlataforma | null> => {
      const [sa] = await tx.consultar<LinhaLogin>(SQL_PARA_LOGIN, [email]);
      if (!sa || !sa.ativo) return null;
      const { resultado, fimTemporaria, conferencias } = await this.custoIgual.decidirEntrada(senha, sa, agora, limite !== undefined);
      if (resultado === 'bloqueada') return { recusa: 'bloqueada', conferencias };
      if (resultado === 'falha') {
        // IP no limite: só a temporária foi conferida; a recusa é o 429, sem somar falha na conta
        if (limite) return { recusa: 'falha', conferencias };
        // A 0033 só sobe a contagem (zera no login certo); a partir da `maxFalhas`-ésima falha seguida, bloqueia sem prazo.
        const falhas = sa.falhas_login + 1;
        await tx.consultar('SELECT plataforma.superadmin_registrar_falha($1::uuid, $2, $3)', [sa.id, falhas, travaAposFalha(falhas, this.cfg)]);
        return { recusa: 'falha', conferencias };
      }
      if (fimTemporaria) {
        // 0048/0051: atômica e de uso único, zera a trava; só abre a sessão com true (quem perde a corrida recebe a falha neutra).
        const [c] = await tx.consultar<{ ok: boolean | null }>('SELECT plataforma.superadmin_consumir_temporaria($1::uuid) AS ok', [sa.id]);
        if (c?.ok !== true) return { recusa: 'falha', conferencias };
      }
      const marca = fimTemporaria ? marcaTemporaria({ motivo_troca: 'temporaria', temporaria_expira_em: fimTemporaria }) : null;
      const token = `${marca ? `${marca}.` : ''}${randomBytes(32).toString('base64url')}`;
      const expira_em = new Date(agora.getTime() + VALIDADE_SESSAO_CONFIG_MS - FOLGA_RELOGIO_SESSAO_MS);
      await tx.consultar('SELECT plataforma.superadmin_abrir_sessao($1::uuid, $2, $3)', [sa.id, hashToken(token), expira_em]);
      return { token, expira_em, superadmin_id: sa.id, ...(resultado === 'entra_desbloqueando' ? { desbloqueou: true as const } : {}) };
    });
    if (r === null) return this.custoIgual.recusarSemConta(senha, this.travaConta, chaveEmail(email), falha, limite);
    if ('recusa' in r) return this.custoIgual.recusarConta(senha, r, falha, limite);
    return r;
  }

  /** Passo 1 da recuperação inteligente (0158) para contas de equipe/superadmin. */
  async consultarEsqueci(email: string): Promise<ConsultarEsqueciResposta> {
    const para = email.trim().toLowerCase();
    const row = await this.banco
      .antesDaSessao(async (tx) => {
        const [r] = await tx.consultar<{
          id: string;
          email: string;
          ativo: boolean;
          email_recuperacao: string | null;
          data_nascimento: Date | string | null;
        }>('SELECT id, email, ativo, email_recuperacao, data_nascimento FROM plataforma.superadmin_recuperacao_consultar($1)', [para]);
        return r ?? null;
      })
      .catch(() => null);
    if (!row || !row.ativo) {
      return { modo: 'confirmar_email', email_mascarado: null, possui_data_nascimento: false };
    }
    if (row.email_recuperacao) {
      return {
        modo: 'confirmar_email',
        email_mascarado: mascararEmailRecuperacao(row.email_recuperacao),
        possui_data_nascimento: row.data_nascimento !== null && row.data_nascimento !== undefined,
      };
    }
    return {
      modo: 'cadastrar_recuperacao',
      email_mascarado: null,
      possui_data_nascimento: row.data_nascimento !== null && row.data_nascimento !== undefined,
    };
  }

  /** Pedido de senha temporária (T-0076 + fluxo unificado 0158). Ordem e regras: auth/esqueci.ts. */
  async esqueci(
    email: string,
    log?: LogEsqueci,
    extra?: { email_recuperacao?: string; data_nascimento?: string },
  ): Promise<MensagemEmail | null> {
    const para = email.trim().toLowerCase();
    const agora = this.relogio.agora();
    const temporaria = await emitirTemporaria(this.cfg.argon2, agora);

    if (extra?.data_nascimento !== undefined && extra?.email_recuperacao === undefined) {
      throw erros.validacao({ email_recuperacao: 'Informe o e-mail de recuperação.' });
    }

    if (extra?.email_recuperacao !== undefined) {
      type SaidaSa = { ok: true; destino: string } | { ok: false } | { erro: ErroApi };
      const r = await this.banco.antesDaSessao(async (tx): Promise<SaidaSa> => {
        const [sa] = await tx.consultar<{
          id: string;
          email: string;
          ativo: boolean;
          email_recuperacao: string | null;
          data_nascimento: Date | string | null;
          recuperacao_falhas: number;
          recuperacao_bloqueado_ate: Date | string | null;
        }>(
          'SELECT id, email, ativo, email_recuperacao, data_nascimento, recuperacao_falhas, recuperacao_bloqueado_ate FROM plataforma.superadmin_recuperacao_consultar($1)',
          [para],
        );
        if (!sa || !sa.ativo) return { ok: false };
        const dnStr =
          sa.data_nascimento instanceof Date
            ? sa.data_nascimento.toISOString().slice(0, 10)
            : typeof sa.data_nascimento === 'string'
              ? sa.data_nascimento.slice(0, 10)
              : null;
        const bloq =
          sa.recuperacao_bloqueado_ate instanceof Date
            ? sa.recuperacao_bloqueado_ate
            : typeof sa.recuperacao_bloqueado_ate === 'string'
              ? new Date(sa.recuperacao_bloqueado_ate)
              : null;
        const av = avaliarRecuperacaoUnificada(
          {
            encontrada: true,
            ativa: sa.ativo,
            email: sa.email,
            email_recuperacao: sa.email_recuperacao,
            data_nascimento: dnStr,
            recuperacao_falhas: Number(sa.recuperacao_falhas ?? 0),
            recuperacao_bloqueado_ate: bloq,
          },
          {
            email_recuperacao: extra.email_recuperacao!,
            data_nascimento: extra.data_nascimento ?? null,
          },
          agora,
        );
        if (av.status === 'bloqueada') {
          const secs = Math.max(1, Math.ceil((av.bloqueado_ate.getTime() - agora.getTime()) / 1000));
          return { erro: erroMuitasTentativas(secs) };
        }
        if (av.status === 'email_recuperacao_invalido') {
          return {
            erro: erros.validacao({
              email_recuperacao: 'Informe um e-mail pessoal válido diferente do e-mail de acesso.',
            }),
          };
        }
        if (av.status === 'sem_data_nascimento') {
          return {
            erro: erros.regra(
              'RN-CORE-13',
              'Data de nascimento não cadastrada. Solicite ao administrador da plataforma o cadastro antes de recuperar a senha.',
            ),
          };
        }
        if (av.status === 'dados_nao_conferem') {
          const [falhaRow] = await tx.consultar<{ recuperacao_bloqueado_ate: Date | string | null }>(
            'SELECT recuperacao_bloqueado_ate FROM plataforma.superadmin_recuperacao_registrar_falha($1::uuid)',
            [sa.id],
          );
          const bloqNovo = falhaRow?.recuperacao_bloqueado_ate
            ? new Date(falhaRow.recuperacao_bloqueado_ate)
            : av.novo_bloqueado_ate;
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
        if (av.status !== 'ok') return { ok: false };

        if (av.salvar_email_recuperacao) {
          await tx.consultar('SELECT plataforma.superadmin_recuperacao_salvar_email($1::uuid, $2)', [
            sa.id,
            av.email_destino,
          ]);
        } else {
          await tx.consultar('SELECT plataforma.superadmin_recuperacao_limpar_falhas($1::uuid)', [sa.id]);
        }
        await tx.consultar('SELECT plataforma.superadmin_emitir_temporaria($1::uuid, $2, $3)', [
          sa.id,
          temporaria.hash,
          temporaria.expira_em,
        ]);
        return { ok: true, destino: av.email_destino };
      });
      if ('erro' in r) throw r.erro;
      if (r.ok) return mensagemSenhaTemporaria(r.destino, temporaria.senha, para);
      registrarSemEnvio(log, 'conta_inexistente_ou_inativa');
      return null;
    }

    // Fluxo legado (chamadas diretas apenas com `{ email }`): respeita trava brute-force e envia para `email_recuperacao ?? para`
    type SaidaLegadoSa = { ok: true; destino: string } | { ok: false } | { erro: ErroApi };
    const rLegado = await this.banco.antesDaSessao(async (tx): Promise<SaidaLegadoSa> => {
      const [sa] = await tx.consultar<LinhaLogin>(SQL_PARA_LOGIN, [para]);
      if (!sa || !sa.ativo) return { ok: false };
      let emailRec: string | null = null;
      let bloqAte: Date | null = null;
      const [meta] = await tx
        .consultar<{ email_recuperacao: string | null; recuperacao_bloqueado_ate: Date | string | null }>(
          'SELECT email_recuperacao, recuperacao_bloqueado_ate FROM plataforma.superadmin_recuperacao_consultar($1)',
          [para],
        )
        .catch(() => []);
      if (meta) {
        emailRec = meta.email_recuperacao ?? null;
        bloqAte = meta.recuperacao_bloqueado_ate ? new Date(meta.recuperacao_bloqueado_ate) : null;
      }
      if (bloqAte && bloqAte.getTime() > agora.getTime()) {
        const secs = Math.max(1, Math.ceil((bloqAte.getTime() - agora.getTime()) / 1000));
        return { erro: erroMuitasTentativas(secs) };
      }
      await tx.consultar('SELECT plataforma.superadmin_emitir_temporaria($1::uuid, $2, $3)', [sa.id, temporaria.hash, temporaria.expira_em]);
      return { ok: true, destino: emailRec ?? para };
    });
    if ('erro' in rLegado) throw rLegado.erro;
    if (rLegado.ok) return mensagemSenhaTemporaria(rLegado.destino, temporaria.senha, para);
    registrarSemEnvio(log, 'conta_inexistente_ou_inativa');
    return null;
  }

  /** Pedido com o e-mail desligado (T-0076): o mesmo custo de argon2 do `esqueci`, sem banco, sem temporária e sem envio. */
  esqueciSemEnvio(log?: LogEsqueci): Promise<null> {
    registrarSemEnvio(log, 'email_desligado');
    return custoTemporariaDescartada(this.cfg.argon2);
  }

  /**
   * 45 A (ADR 0012 §1-A): abre a sessão do `/config` pelo refresh da sessão do BKO, sem argon2 e sem efeito no login do
   * superadmin. A `superadmin_abrir_sessao_pelo_bko` (0076) só lê a sessão do BKO, revoga a do `/config` aberta antes por
   * ela (pela família do refresh) e audita; o teto (o menor entre o fim da sessão do BKO e as 8 h) é do banco: a API
   * manda só as 8 h. Aqui sem `FOLGA_RELOGIO_SESSAO_MS`: a 0076 corta com `least(...)` em vez de recusar com 23514.
   * Sem linha = 401; usuário com troca pendente = 403 `TROCAR_SENHA`; sem superadmin válido = 403 `SEM_ACESSO_CONFIG`.
   */
  async entrarPeloBko(refresh: string | undefined): Promise<LoginPlataforma> {
    if (!refresh) throw erros.naoAutenticado();
    const token = randomBytes(32).toString('base64url');
    const teto = new Date(this.relogio.agora().getTime() + VALIDADE_SESSAO_CONFIG_MS);
    const [r] = await this.banco
      .antesDaSessao((tx) =>
        tx.consultar<{ superadmin_id: string; expira_em: Date }>(
          'SELECT superadmin_id, expira_em FROM plataforma.superadmin_abrir_sessao_pelo_bko($1, $2, $3)',
          [hashToken(refresh), hashToken(token), teto],
        ),
      )
      .catch((e: unknown) => {
        throw erroEntrarPeloBko(e) ?? e;
      });
    if (!r) throw erros.naoAutenticado();
    return { token, expira_em: new Date(r.expira_em), superadmin_id: r.superadmin_id };
  }

  /** `acesso_config` do `GET /v1/auth/eu` (45 A): só um boolean, pela `superadmin_acesso_pelo_bko` (0076; nunca o e-mail). */
  async acessoPeloBko(tenantId: string, usuarioId: string): Promise<boolean> {
    const [r] = await this.banco.antesDaSessao((tx) =>
      tx.consultar<{ ok: boolean | null }>('SELECT plataforma.superadmin_acesso_pelo_bko($1::uuid, $2::uuid) AS ok', [tenantId, usuarioId]),
    );
    return r?.ok === true;
  }

  /** A sessão válida do token do cookie (renova a ociosidade no banco); `null` se ausente, malformada ou inválida. */
  async sessaoDoToken(token: string | undefined): Promise<SessaoPlataformaLida | null> {
    const formato = token ? PADRAO_TOKEN.exec(token) : null;
    if (!token || !formato) return null;
    const [linha] = await this.banco.antesDaSessao((tx) =>
      tx.consultar<
        Omit<SessaoPlataformaLida, 'matriz' | 'segundo_fator_pendente' | 'totp_ativo'> & {
          permissoes: unknown;
          segundo_fator_pendente?: boolean | null;
          totp_ativo?: boolean | null;
        }
      >(
        'SELECT sessao_id, superadmin_id, nome, deve_trocar_senha, expira_em, perfil, permissoes, segundo_fator_pendente, totp_ativo FROM plataforma.superadmin_sessao_por_token($1)',
        [hashToken(token)],
      ),
    );
    // T-0140-B: perfil fora da lista (o CHECK da 0093 não deixa) = sem sessão, nunca um acesso a mais.
    if (!linha || !PerfilPlataforma.safeParse(linha.perfil).success) return null;
    const { permissoes, segundo_fator_pendente, totp_ativo, ...l } = linha;
    // T-0165: a matriz fora do contrato (não acontece com a 0110) = nada além do Master, nunca um acesso a mais.
    const lida = MatrizPermissoesPlataforma.safeParse(permissoes);
    const sessao: SessaoPlataformaLida = {
      ...l,
      matriz: lida.success ? lida.data : MATRIZ_NENHUMA,
      segundo_fator_pendente: Boolean(segundo_fator_pendente),
      totp_ativo: Boolean(totp_ativo),
    };
    this.guardarLimitado(this.nomesPorSessao, sessao.sessao_id, sessao.nome);
    return sessao.deve_trocar_senha ? { ...sessao, ...lerMarcaTemporaria(formato[1]) } : sessao;
  }

  /**
   * Fase ERP-1A: valida que a sessão de superadmin (`sid` de um JWT `sup: true`) segue ativa em `plataforma.sessao_superadmin`,
   * sem troca de senha nem 2FA pendentes (via `plataforma.exigir_superadmin()`, chamado dentro de `plataforma.empresa_ler`),
   * com cache curto de 30 s (`SESSAO_TOQUE_MS`) invalidado imediatamente em `sair()` ou ao detectar `MXS01`.
   */
  async sessaoAtivaPorId(sessao: SessaoPlataforma): Promise<boolean> {
    if (!PADRAO_UUID.test(sessao.sessao_id) || !PADRAO_UUID.test(sessao.superadmin_id)) return false;
    const agoraMs = this.relogio.agora().getTime();
    const salvo = this.sessoesAtivasCache.get(sessao.sessao_id);
    if (salvo !== undefined && agoraMs - salvo < SESSAO_TOQUE_MS) return true;
    try {
      await this.banco.comPlataforma(sessao, (tx) => tx.consultar('SELECT plataforma.empresa_ler($1::uuid) AS ok', [UUID_SENTINELA_EMPRESA]));
      this.guardarLimitado(this.sessoesAtivasCache, sessao.sessao_id, agoraMs);
      return true;
    } catch (e: unknown) {
      if ((e as { code?: unknown } | null)?.code === SQLSTATE_SESSAO_INVALIDA) {
        this.esquecerSessao(sessao.sessao_id);
        return false;
      }
      throw e;
    }
  }

  /** Limpa o cache curto da sessão de plataforma (logout, revogação detectada). */
  esquecerSessao(sessaoId: string): void {
    this.sessoesAtivasCache.delete(sessaoId);
    this.nomesPorSessao.delete(sessaoId);
  }

  /**
   * Lê o resumo mínimo da empresa alvo para emissão do token efêmero (`POST /v1/plataforma/auth/token-empresa`),
   * pela `plataforma.empresa_ler` (0033/0063, `exigir_superadmin()` + `empresa_visivel`). `null` = inexistente/excluída/referência.
   */
  async resumoEmpresaParaToken(
    sessao: SessaoPlataforma,
    empresaId: string,
  ): Promise<{ id: string; situacao: (typeof SITUACOES_EMPRESA)[number] } | null> {
    const [linha] = await this.banco.comPlataforma(sessao, (tx) =>
      tx.consultar<{ r: unknown }>('SELECT plataforma.empresa_ler($1::uuid) AS r', [empresaId]),
    );
    if (linha?.r === null || linha?.r === undefined) return null;
    const lido = ResumoEmpresaParaToken.safeParse(linha.r);
    return lido.success ? lido.data : null;
  }

  /**
   * Dados do superadmin para montar `usuario` no `GET /v1/auth/eu` quando `req.sessao.suporte === true`,
   * rodando em transações curtas de plataforma (FORA da transação `comTenant` do tenant, evitando deadlock de pool).
   */
  async dadosDoSuperadminParaEu(sessao: SessaoPlataforma): Promise<{ nome: string; email: string | null; foto_data_url: string | null }> {
    const email = await this.emailDaSessao(sessao).catch((e: unknown) => {
      if ((e as { code?: unknown } | null)?.code === SQLSTATE_SESSAO_INVALIDA) {
        this.esquecerSessao(sessao.sessao_id);
        throw erros.naoAutenticado();
      }
      return null;
    });
    const foto_data_url = await this.lerFotoPerfil(sessao).catch((e: unknown) => {
      if ((e as { code?: unknown } | null)?.code === SQLSTATE_SESSAO_INVALIDA) {
        this.esquecerSessao(sessao.sessao_id);
        throw erros.naoAutenticado();
      }
      return null;
    });
    let nome = this.nomesPorSessao.get(sessao.sessao_id);
    if (!nome) {
      const equipe = await this.equipeListar(sessao).catch(() => null);
      const proprio = equipe?.find((m) => m.id === sessao.superadmin_id);
      if (proprio?.nome) {
        nome = proprio.nome;
        this.guardarLimitado(this.nomesPorSessao, sessao.sessao_id, nome);
      }
    }
    return { nome: nome ?? 'Equipe Macuxi', email, foto_data_url };
  }

  private guardarLimitado<V>(mapa: Map<string, V>, chave: string, valor: V): void {
    mapa.delete(chave);
    if (mapa.size >= MAXIMO_CACHE_SESSOES_PLATAFORMA) {
      const maisAntiga = mapa.keys().next().value;
      if (maisAntiga !== undefined) mapa.delete(maisAntiga);
    }
    mapa.set(chave, valor);
  }

  /**
   * Situação da sessão do token do cookie, SEM renovar o uso (`superadmin_sessao_situacao`, 0094; o aviso de inatividade
   * e o motivo depois de um 401). Token ausente ou fora do formato = `null` (o 401 `NAO_AUTENTICADO`).
   */
  async situacaoDoToken(token: string | undefined): Promise<SituacaoSessaoConfigLida | null> {
    if (!token || !PADRAO_TOKEN.test(token)) return null;
    const [l] = await this.banco.antesDaSessao((tx) =>
      tx.consultar<SituacaoSessaoConfigLida>('SELECT estado, iniciada_em, ultimo_uso_em, expira_em, agora FROM plataforma.superadmin_sessao_situacao($1)', [hashToken(token)]),
    );
    return l ?? null;
  }

  /**
   * O 401 neutro com o mesmo custo de argon2 de uma conferência (`ConferenciaCustoIgual`), sem tocar o banco: o login
   * da tela única que leva ao superadmin sem o `CABECALHO_CSRF_CONFIG` (ADR 0018 §5 e §6; ADR 0021 §5).
   */
  recusarComCustoIgual(senha: string): Promise<never> {
    return this.custoIgual.recusar(senha, 0, erros.loginInvalido);
  }

  /**
   * Menu "Acesso" (T-0140, T-0140-B): a equipe pela `plataforma.equipe_listar()` (0092/0093, SECURITY DEFINER, só
   * `macuxierp_config`, sessão dos dois perfis exigida no banco; o `perfil` dos membros só vem para o superadmin), na
   * ordem do banco. Só leitura; nome e e-mail nunca vão para log.
   */
  async equipeListar(sessao: SessaoPlataforma): Promise<LinhaEquipeBanco[]> {
    return this.banco.comPlataforma(sessao, (tx) => consultarEquipeLinhas(tx));
  }

  /**
   * `superadmin.email` do `GET /v1/plataforma/auth/eu` (v0.3.33, "Meu perfil"): o e-mail do próprio superadmin da sessão,
   * pela `plataforma.superadmin_email_da_sessao()` (SECURITY DEFINER, `exigir_superadmin(true)`, só `macuxierp_config`;
   * migração do banco-dados). Fora da `superadmin_sessao_por_token` de propósito: a sessão lida segue sem o e-mail
   * (premissa da T-0050), e ele só existe nesta resposta. Nunca vai para log. `null` = sem linha.
   */
  async emailDaSessao(sessao: SessaoPlataforma): Promise<string | null> {
    const [r] = await this.banco.comPlataforma(sessao, (tx) => tx.consultar<{ email: string | null }>('SELECT plataforma.superadmin_email_da_sessao() AS email'));
    return r?.email ?? null;
  }

  /** Foto de perfil do próprio superadmin (0127, T-0171). */
  async lerFotoPerfil(sessao: SessaoPlataforma): Promise<string | null> {
    const [r] = await this.banco.comPlataforma(sessao, (tx) => tx.consultar<{ foto: string | null }>('SELECT plataforma.superadmin_foto_perfil_ler() AS foto'));
    return r?.foto ?? null;
  }

  /** Grava ou remove (null) a foto de perfil do próprio superadmin (0127, T-0171). */
  async gravarFotoPerfil(sessao: SessaoPlataforma, fotoDataUrl: string | null): Promise<void> {
    await this.banco.comPlataforma(sessao, (tx) => tx.consultar('SELECT plataforma.superadmin_foto_perfil_gravar($1)', [fotoDataUrl]));
  }

  /** Contexto da caixinha lateral de empresas do superadmin (`ultima_empresa_id` ou 1ª ativa em pt-BR + lista ordenada). */
  async contextoEmpresas(sessao: SessaoPlataforma): Promise<ContextoEmpresasPlataforma> {
    const [r] = await this.banco.comPlataforma(sessao, (tx) => tx.consultar<{ r: unknown }>('SELECT plataforma.superadmin_contexto_empresas() AS r'));
    return ContextoEmpresasPlataforma.parse(r?.r);
  }

  /** Grava `ultima_empresa_id` do membro da plataforma (0118) e devolve o contexto atualizado. */
  async definirEmpresaAtiva(sessao: SessaoPlataforma, empresaId: string): Promise<ContextoEmpresasPlataforma> {
    const [r] = await this.banco.comPlataforma(sessao, (tx) =>
      tx.consultar<{ r: unknown }>('SELECT plataforma.superadmin_empresa_ativa_definir($1::uuid) AS r', [empresaId]),
    );
    return ContextoEmpresasPlataforma.parse(r?.r);
  }

  async sair(sessao: SessaoPlataforma): Promise<void> {
    try {
      await this.banco.comPlataforma(sessao, (tx) => tx.consultar('SELECT plataforma.superadmin_sair($1::uuid)', [sessao.sessao_id]));
    } finally {
      this.esquecerSessao(sessao.sessao_id);
    }
  }

  /**
   * Troca a senha (só hashes vão ao banco), na mesma ordem e com os mesmos 400 do ServicoAuth.trocarSenha. Na sessão de
   * motivo 'temporaria' (T-0076), a senha atual é dispensada; `superadmin_trocar_senha` zera a temporária.
   */
  async trocarSenha(sessao: SessaoPlataforma & Pick<TrocaPendente, 'motivo_troca'>, senhaAtual: string | undefined, senhaNova: string): Promise<void> {
    const foraDaRegra = erroSenhaNova(senhaNova);
    if (foraDaRegra) throw foraDaRegra;
    await this.banco.comPlataforma(sessao, async (tx) => {
      const [l] = await tx.consultar<{ h: string | null }>('SELECT plataforma.superadmin_senha_atual() AS h');
      if (!l?.h) throw erroSenhaAtualIncorreta();
      if (sessao.motivo_troca !== 'temporaria') await exigirSenhaAtual(senhaAtual, senhaNova, l.h);
      const nova = await gerarHashSenha(senhaNova, this.cfg.argon2);
      await tx.consultar('SELECT plataforma.superadmin_trocar_senha($1, $2)', [l.h, nova]);
    });
  }

  /**
   * T-0090 (ADR 0012 §7-A §3): gera segredo TOTP de 20 bytes, cifra com `MACUXIERP_CHAVE_TOTP` (AAD = `superadmin_id`),
   * grava via `superadmin_totp_cadastrar` e devolve uma única vez a chave base32 e a URI `otpauth://` (sem e-mail).
   */
  async cadastrarTotp(sessao: SessaoPlataforma, chaveTotp: Buffer): Promise<TotpCadastroResposta> {
    const segredo = randomBytes(20);
    const cifrado = cifrarCampo({ chave: chaveTotp, tenantId: sessao.superadmin_id, claro: segredo });
    await this.banco.comPlataforma(sessao, (tx) =>
      tx.consultar('SELECT plataforma.superadmin_totp_cadastrar($1)', [cifrado]),
    );
    const chave_base32 = codificarBase32(segredo);
    return { chave_base32, otpauth_uri: gerarUriOtpAuth(chave_base32) };
  }

  /**
   * T-0090 (ADR 0012 §7-A §3): confere o código de 6 dígitos contra o segredo pendente, gera 10 códigos de recuperação
   * (18 chars), grava só os hashes argon2id via `superadmin_totp_ativar` e devolve os 10 códigos uma única vez.
   */
  async ativarTotp(sessao: SessaoPlataforma, chaveTotp: Buffer, codigo: string): Promise<TotpAtivarResposta> {
    const agoraMs = this.relogio.agora().getTime();
    const passo = await this.banco.comPlataforma(sessao, async (tx) => {
      const [l] = await tx.consultar<{ totp_segredo_cifrado: Buffer | null; totp_ativado_em: Date | null }>(
        'SELECT totp_segredo_cifrado, totp_ativado_em FROM plataforma.superadmin_totp_para_conferir()',
      );
      if (l?.totp_ativado_em) throw new ErroApi(409, 'TOTP_JA_ATIVO', 'O autenticador já está ativo nesta conta.');
      if (!l?.totp_segredo_cifrado) {
        throw new ErroApi(422, 'SEGREDO_PENDENTE_AUSENTE', 'Inicie o cadastro do autenticador antes de ativar.');
      }
      const segredo = decifrarCampo({ chave: chaveTotp, tenantId: sessao.superadmin_id, cifrado: l.totp_segredo_cifrado });
      const conf = conferirCodigoTotp(segredo, codigo, agoraMs, hmacSha1);
      if (!conf.valido) throw new ErroApi(401, 'NAO_AUTENTICADO', MENSAGEM_CODIGO_TOTP_INVALIDO);
      return conf.passo;
    });
    const codigos = gerarCodigosRecuperacao((n) => randomInt(n));
    const hashes = await Promise.all(codigos.map((c) => gerarHashSenha(c, this.cfg.argon2)));
    await this.banco.comPlataforma(sessao, (tx) =>
      tx.consultar('SELECT plataforma.superadmin_totp_ativar($1::bigint, $2::text[])', [passo, hashes]),
    );
    return { codigos_recuperacao: codigos };
  }

  /**
   * T-0090 (ADR 0012 §7-A §3 e §4): valida código TOTP de 6 dígitos ou código de recuperação de 18 caracteres na sessão "fator".
   * Em erro: registra falha via `superadmin_totp_registrar_falha()`; na 5ª falha seguida devolve 423 `CONTA_BLOQUEADA`.
   */
  async verificarSegundoFator(sessao: SessaoPlataforma, chaveTotp: Buffer, codigo: string): Promise<SegundoFatorResposta> {
    const limpo = codigo.trim();
    const agoraMs = this.relogio.agora().getTime();
    const resultado = await this.banco.comPlataforma(sessao, async (tx): Promise<SegundoFatorResposta | { falha: true; bloqueada: boolean }> => {
      const [l] = await tx.consultar<{
        totp_segredo_cifrado: Buffer | null;
        totp_ultimo_passo: string | number | null;
        totp_ativado_em: Date | null;
        recuperacao_hashes: string[] | null;
      }>('SELECT totp_segredo_cifrado, totp_ultimo_passo, totp_ativado_em, recuperacao_hashes FROM plataforma.superadmin_totp_para_conferir()');

      if (l?.totp_ativado_em && l.totp_segredo_cifrado) {
        if (pareceCodigoTotp(limpo)) {
          const segredo = decifrarCampo({ chave: chaveTotp, tenantId: sessao.superadmin_id, cifrado: l.totp_segredo_cifrado });
          const ultimo = l.totp_ultimo_passo === null ? null : Number(l.totp_ultimo_passo);
          const conf = conferirCodigoTotp(segredo, limpo, agoraMs, hmacSha1, ultimo);
          if (conf.valido) {
            await tx.consultar('SELECT plataforma.superadmin_totp_confirmar($1::bigint)', [conf.passo]);
            return { ok: true, meio: 'totp' };
          }
        } else if (pareceCodigoRecuperacao(limpo) && Array.isArray(l.recuperacao_hashes)) {
          for (let i = 0; i < l.recuperacao_hashes.length; i += 1) {
            const hash = l.recuperacao_hashes[i]!;
            if (await conferirSenha(limpo, hash)) {
              const [r] = await tx.consultar<{ restantes: number }>(
                'SELECT plataforma.superadmin_recuperacao_usar($1::integer) AS restantes',
                [i + 1],
              );
              return { ok: true, meio: 'recuperacao', recuperacao_restantes: r?.restantes ?? 0 };
            }
          }
        }
      }

      const [falha] = await tx.consultar<{ falhas: number; bloqueada: boolean }>(
        'SELECT falhas, bloqueada FROM plataforma.superadmin_totp_registrar_falha()',
      );
      return { falha: true, bloqueada: Boolean(falha?.bloqueada) };
    });

    if ('falha' in resultado) {
      if (resultado.bloqueada) throw erros.contaBloqueada();
      throw new ErroApi(401, 'NAO_AUTENTICADO', MENSAGEM_CODIGO_TOTP_INVALIDO);
    }
    return resultado;
  }
}
