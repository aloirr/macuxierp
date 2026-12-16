/**
 * API do Macuxi ERP (Fastify, monólito modular; desenho T-0002, seção 2).
 * - `/v1/saude` (pública), `/v1/auth/*` (login, refresh rotativo em cookie httpOnly, sair, eu, troca da senha);
 * - tela única de login (T-0076; ADR 0021): `POST /v1/auth/login` só com e-mail e senha; a conta sai do e-mail (usuário
 *   de empresa primeiro) e o e-mail só de superadmin desvia por dentro para o login dele (cookie do `/config`, com o
 *   `CABECALHO_CSRF_CONFIG`); a resposta diz o `destino`; o 401 é o mesmo nos dois lados e o limite por IP também.
 *   "Esqueci a senha": `POST /v1/auth/esqueci` (a conta também sai do e-mail) e `GET /v1/auth/esqueci/situacao`
 *   (`auth/esqueci.ts`);
 * - sessão por inatividade (RN-CORE-41, ADR 0023, T-0141): o pedido com o JWT do BKO confere a família (`sid`) na
 *   `sessao_tocar` antes da rota (`auth/inatividade.ts`); 60 min sem uso ou 12 h = 401 `SESSAO_EXPIRADA` com o motivo.
 *   Situação e "Continuar" em `CAMINHOS_SESSAO` (BKO aqui; /config em `plataforma/sessao-situacao.ts`);
 * - senha provisória (T-0052): com `deve_trocar_senha` no JWT, toda rota do tenant é 403 `TROCAR_SENHA`, menos
 *   `GET /v1/auth/eu`, `POST /v1/auth/sair` e `POST /v1/auth/senha` (`auth/troca-senha.ts`);
 * - cada módulo em `/v1/<modulo>`, montado pelas rotas declaradas no plugin (`definirPlugin` do SDK), com a ordem
 *   sessão → perfil → tenant → licença (RN-CORE-02) em toda rota;
 * - rota multipart (upload do A1, carga de CSV) com limite por arquivo, quantidade e total declarados na rota; os bytes
 *   e os nomes dos arquivos nunca vão para log;
 * - `Idempotency-Key` (`idempotencia` da rota, RN-CORE-05) e tempo máximo por rota (`tempoMaximoMs`, T-0026 D7);
 * - logs pino com `request_id`, `tenant_id`, `usuario_id` e `modulo`; sem corpo, cookie, token nem query string;
 * - portal `/config` em `/v1/plataforma/*` (ADR 0012, `plataforma/rotas.ts`): cookie e sessão próprios, fora do tenant.
 */
import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import {
  auditar,
  chaveDoPedido,
  CABECALHO_CSRF_CONFIG,
  CABECALHO_SEGUNDO_PLANO,
  CAMINHOS_ESQUECI_SENHA,
  CAMINHO_FOTO_PERFIL_BKO,
  CAMINHOS_SESSAO,
  SESSAO_MAXIMA_BKO_MS,
  FotoPerfilDataUrl,
  FotoPerfilEntrada,
  LoginEntrada,
  type LoginResposta,
  ConsultarEsqueciEntrada,
  type ConsultarEsqueciResposta,
  PedirSenhaTemporariaEntrada,
  SituacaoEsqueciResposta,
  type DestinoLogin,
  corpoErroApi,
  criarEvento,
  ErroApi,
  EmailUsuario,
  EuResposta,
  erros,
  eventoDoModulo,
  executarAutorizado,
  executarIdempotente,
  fusoDaRota,
  hashDoPedido,
  modulosLicenciados,
  QUANTIDADE_MAXIMA_ARQUIVOS,
  pode,
  temFuso,
  type Banco,
  type ContextoRota,
  type DadosAuditoria,
  type DestinoAuditoria,
  type FilaDeTrabalhos,
  type FonteLicencas,
  type Outbox,
  type PluginModulo,
  type Relogio,
  type RepositorioIdempotencia,
  type RotaModulo,
  TAMANHO_MAXIMO_ARQUIVO,
  TAMANHO_MAXIMO_MULTIPART,
  transacaoComPrazo,
  type Transacao,
} from '@macuxierp/platform-sdk';
import type { RepositorioCore } from '@macuxierp/core/api';
import { naTransacao } from '@macuxierp/platform-sdk/transacao-corrente';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { ConferenciaInatividade, confereInatividade, registrarExpiracao, situacaoDaSessao } from './auth/inatividade';
import { lerTokenAcesso, type SessaoAcesso } from './auth/jwt';
import type { RepositorioAuth } from './auth/portas';
import { DESVIO_SUPERADMIN, ServicoAuth, type ConfigAuth, type ResultadoLogin } from './auth/servico';
import { opcoesCookieSessao } from './auth/apoio-login';
import { envioAposResposta, erroMuitasTentativas, limitarEsqueciPorIp, type EsqueciMontado } from './auth/esqueci';
import { registrarSemEnvio } from './auth/esqueci-log';
import type { EnvioEmail } from './email/porta';
import type { ContasBkoDaApi } from './contas-bko';
import { bloqueiaPorTrocaDeSenha, CorpoTrocaSenha, corpoTrocarSenha } from './auth/troca-senha';
import { instalarDreno } from './dreno';
import { diagnosticoBanco } from './erro-banco';
import { enfileirarDoModulo, entradaDaChamada, responder } from './execucao-rota';
import { lerMultipart } from './multipart';
import { ipDoCliente } from './plataforma/ip-cliente';
import { instalarCompressaoHttp } from './api-rest/compressao';
import { montarApiRest, type DependenciasApiRest } from './api-rest/montar';
import { montarEntrada, type DependenciasEntrada } from './entrada/montar';
import { LimitePorChave, novosLimitesEsqueci, type LimitesEsqueci } from './plataforma/limite-ip';
import { montarPlataforma, responderLoginPlataforma, traduzido, type DependenciasPlataformaApi } from './plataforma/rotas';
import type { ServicoPlataforma } from './plataforma/servico';
import { montarSessaoPlataforma } from './plataforma/sessao-situacao';
import { montarRotasSetup, type DependenciasRotasSetup } from './setup/rotas';
import { registrarRotasIdentidadesHubErp } from './identidades-hub';
import { registrarRotasSuporteErp } from './suporte';

export const COOKIE_REFRESH = 'macuxierp_refresh';
const CAMINHO_COOKIE = '/v1/auth';
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
/** Campos de texto aceitos num multipart (teto global). */
const CAMPOS_MULTIPART = 50;

export interface DependenciasSetupApp extends Omit<DependenciasRotasSetup, 'banco' | 'jwtSegredo' | 'cookieSeguro' | 'relogio'> {
  /** Quando `true`, rotas de negócio fora de `/v1/saude` e `/v1/setup/*` são bloqueadas com 503 enquanto o banco não responder. */
  interceptarSemBanco?: boolean;
}

export interface DependenciasApp {
  versao: string;
  auth: ConfigAuth;
  /** `false` só em teste local sem HTTPS; em produção o cookie é sempre `Secure`. */
  cookieSeguro: boolean;
  banco: Banco;
  repoAuth: RepositorioAuth;
  licencas: FonteLicencas;
  outbox: Outbox;
  auditoria: DestinoAuditoria;
  trabalhos: FilaDeTrabalhos;
  relogio: Relogio;
  /** `plataforma.idempotencia`; obrigatório se alguma rota montada declara `idempotencia`. */
  idempotencia?: RepositorioIdempotencia;
  /** Milissegundos monotônicos para o `tempoMaximoMs` das rotas (padrão `performance.now`; os testes trocam). */
  cronometro?: () => number;
  /** Módulos montados (manifesto + rotas). O tenant só acessa os licenciados (MODULO_INATIVO). */
  modulos: readonly PluginModulo[];
  /** Selo do A1 no `/v1/auth/eu`; padrão sem avisos (`async () => []`). O `main.ts` passa o leitor real do core. */
  avisosA1?: LeitorAvisosA1;
  /**
   * Portal `/config` (ADR 0012): `/v1/plataforma/*` com o banco de plataforma e os plugins de plataforma (o do core).
   * Ausente = o prefixo não é montado (404). Produção: `montarDependenciasProducao`.
   */
  plataforma?: DependenciasPlataformaApi;
  /** Limite por IP das falhas do `POST /v1/auth/login` (tenant e superadmin). Padrão: `LIMITE_LOGIN_IP_PADRAO` (ADR 0012 §6). */
  limiteLogin?: LimitePorChave;
  /**
   * "Esqueci a senha" (T-0076): ausente = sem e-mail (`emailDisponivel(config.email)` falso). Ordem e regras: auth/esqueci.ts.
   * `repoCore` grava a temporária do tenant (`emitirSenhaTemporaria` do core, RN-CORE-13); produção: o `RepositorioCoreSql` dos módulos.
   */
  esqueci?: { envio: EnvioEmail; limites?: LimitesEsqueci; repoCore: Pick<RepositorioCore, 'emitirSenhaTemporaria'> };
  /**
   * T-0165: a porta das contas do BKO que o core recebeu (`DependenciasCore.contas`). O `criarApp` a liga com a porta de
   * e-mail do "Esqueci a senha" e o argon2id da auth; o `executarRota` despacha os e-mails do pedido depois do COMMIT e
   * descarta os da rota que falhou. Produção: `montarDependenciasProducao`.
   */
  contasBko?: ContasBkoDaApi;
  /** `/entrada/v1` (T-0057, ADR 0014 §3): rotas do cadastros e a autenticação de máquina. Ausente = não montada. */
  entrada?: DependenciasEntrada;
  /** API REST Central (`/v1/...`, T-0168 Fase 1D, ADR 0027): autenticação de máquina, rotas REST e OpenAPI 3.1. Ausente = não montada. */
  apiRest?: DependenciasApiRest;
  /** Primeira configuração (`/v1/setup/*`) e detecção de `primeira_configuracao` / `manutencao_banco`. */
  setup?: DependenciasSetupApp;
  /** Segredo HMAC-SHA256 compartilhado para o Hub de Identidades ERP ↔ FDV (`/v1/identidades/*`). */
  segredoHmacIdentidade?: string | null;
  /** Opções do pino; `false` desliga (testes). */
  logger?: boolean | Record<string, unknown>;
}

/**
 * Selo do A1 no `GET /v1/auth/eu` (RF-CORE-04): os avisos vigentes no instante `agora`, no tenant da transação (RLS).
 * Produção: `avisosA1MaisRecentes` do core, sobre a `core.aviso_a1` que a rotina diária do worker grava (o aviso de
 * ontem vale até a nova rodada, com `dias` recalculado em `agora`).
 */
export type LeitorAvisosA1 = (tx: Transacao, agora: Date) => Promise<readonly { filial_id: string; dias: number; valido_ate: Date }[]>;

const semAvisosA1: LeitorAvisosA1 = async () => [];

/**
 * O `usuario.email` do `GET /v1/auth/eu` (v0.3.33, "Meu perfil"): o e-mail do próprio usuário, só quando cabe no
 * `EmailUsuario`; fora dele (cadastro antigo) o campo sai ausente, sem 500. Nunca logado.
 */
export function emailDoEu(email: string | null | undefined): { email?: string } {
  const r = EmailUsuario.safeParse(email);
  return r.success ? { email: r.data } : {};
}


declare module 'fastify' {
  interface FastifyRequest {
    sessao: SessaoAcesso | null;
  }
  interface FastifyContextConfig {
    apiRest?: boolean;
    apiRestPublica?: boolean;
    entrada?: boolean;
    setupPublico?: boolean;
  }
}

function camposZod(e: ZodError): Record<string, string> {
  return Object.fromEntries(e.issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export async function criarApp(d: DependenciasApp): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      d.logger === false
        ? false
        : {
            level: 'info',
            // O corpo nunca vai ao log (serializer abaixo); se um log trouxer o corpo, as senhas e PII saem mesmo assim (T-0165, T-0218).
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
                'req.body.senha',
                'req.body.senha_confirmacao',
                'req.body.senha_atual',
                'req.body.senha_nova',
                'body.senha',
                'body.senha_confirmacao',
                'senha_confirmacao',
                'req.body.codigo',
                'req.body.segredo',
                'req.body.otpauth',
                'req.body.recuperacao',
                'body.codigo',
                'body.segredo',
                'body.otpauth',
                'body.recuperacao',
                'req.body.foto_data_url',
                'body.foto_data_url',
                'req.body.documento',
                'req.body.telefone',
                'req.body.email',
                'req.body.contatos',
                'req.body.observacao',
                'body.documento',
                'body.telefone',
                'body.email',
                'body.contatos',
                'body.observacao',
                'segredo',
                'otpauth',
                'recuperacao',
              ],
              remove: true,
            },
            serializers: {
              // Só método e caminho: a query string pode ter CPF ou nome (?busca=), e o corpo nunca vai ao log.
              req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url.split('?')[0] }),
            },
            ...(typeof d.logger === 'object' ? d.logger : {}),
          },
    genReqId: (req) => {
      const h = req.headers['x-request-id'];
      return typeof h === 'string' && REQUEST_ID.test(h) ? h : randomUUID();
    },
    requestIdLogLabel: 'request_id',
    bodyLimit: TAMANHO_MAXIMO_ARQUIVO,
  });
  // Antes de tudo: o hook dos cabeçalhos do dreno vale para todas as rotas (main.ts liga o SIGUSR2; dreno.ts).
  app.decorate('dreno', instalarDreno(app));
  // T-0219: compressão HTTP gzip/br ponta a ponta (saída + entrada com trava anti-zip-bomb de 8 MiB pós-descompressão).
  instalarCompressaoHttp(app);
  const servico = new ServicoAuth(d.banco, d.repoAuth, d.auth, d.relogio);
  const inatividade = new ConferenciaInatividade(d.banco, d.repoAuth, d.relogio);
  const plataformaRef: { atual: ServicoPlataforma | undefined } = { atual: undefined };

  await app.register(cookie);
  // Tetos globais do multipart; o limite de cada arquivo, a quantidade e o total são os da rota (`lerMultipart`).
  // Campo de texto até 64 KB.
  await app.register(multipart, {
    limits: { fileSize: TAMANHO_MAXIMO_MULTIPART, files: QUANTIDADE_MAXIMA_ARQUIVOS, fields: CAMPOS_MULTIPART, fieldSize: 65_536, parts: CAMPOS_MULTIPART + QUANTIDADE_MAXIMA_ARQUIVOS },
  });
  app.decorateRequest('sessao', null);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    const ehSaude = req.routeOptions.url === '/v1/saude';
    const ehSetup = req.routeOptions.config?.setupPublico === true;
    if (d.setup?.interceptarSemBanco && !ehSaude && !ehSetup) {
      const bancoOk = await d.banco.ping().catch(() => false);
      if (!bancoOk) {
        const modo = await d.setup.gerenciador.modoAtual(false);
        if (modo === 'manutencao_banco') {
          return reply
            .status(503)
            .header('cache-control', 'no-store')
            .send({
              codigo: 'MANUTENCAO_BANCO',
              mensagem: 'Banco de dados temporariamente indisponível. O sistema está em manutenção de banco.',
              request_id: req.id,
            });
        }
        if (modo === 'primeira_configuracao') {
          return reply
            .status(503)
            .header('cache-control', 'no-store')
            .send({
              codigo: 'PRIMEIRA_CONFIGURACAO',
              mensagem: 'Servidor aguardando conclusão da primeira configuração em /v1/setup.',
              request_id: req.id,
            });
        }
      }
    }
    if (ehSetup) {
      req.sessao = null;
      return;
    }
    if (req.routeOptions.config?.apiRest || req.routeOptions.config?.apiRestPublica) {
      // RN-INF-15 / ADR 0027 §8: rotas da API REST Central ignoram JWT de sessão de usuário.
      req.sessao = null;
      return;
    }
    const h = req.headers.authorization;
    req.sessao = h?.startsWith('Bearer ') ? lerTokenAcesso(h.slice(7), d.auth.jwtSegredo, d.relogio.agora()) : null;
    // O log de "request completed" sai pelo reply.log: os dois recebem o tenant e o usuário.
    if (req.sessao) req.log = reply.log = req.log.child({ tenant_id: req.sessao.tenant_id, usuario_id: req.sessao.usuario_id });
    // RN-CORE-41: antes da rota e da troca de senha; a revogação já está gravada quando o 401 sai.
    if (req.sessao && confereInatividade(req.method, req.routeOptions.url)) {
      if (req.sessao.suporte) {
        // Fase ERP-1A: JWT `sup: true` usa `sid` de `plataforma.sessao_superadmin`; nunca consulta `plataforma.sessao` do tenant.
        const ativa =
          plataformaRef.atual && req.sessao.sessao_id
            ? await plataformaRef.atual.sessaoAtivaPorId({ superadmin_id: req.sessao.usuario_id, sessao_id: req.sessao.sessao_id })
            : false;
        if (!ativa) {
          req.sessao = null;
          const erro = erros.naoAutenticado();
          return reply.status(erro.status).header('cache-control', 'no-store').send(corpoErroApi(erro));
        }
      } else {
        const expirou = await inatividade.conferir(req.sessao, req.method, req.headers[CABECALHO_SEGUNDO_PLANO], req.log);
        if (expirou) {
          req.sessao = null;
          return reply.status(expirou.status).header('cache-control', 'no-store').send(corpoErroApi(expirou));
        }
      }
    }
    // 403 `SenhaATrocarResposta` com o motivo da sessão (e, na temporária, o fim dela), não o corpo genérico do ErroApi.
    if (req.sessao && bloqueiaPorTrocaDeSenha(req.method, req.routeOptions.url, req.sessao.deve_trocar_senha === true)) {
      return reply.status(403).send(corpoTrocarSenha(req.sessao));
    }
  });

  app.setErrorHandler((recebido, req, reply) => {
    const erro = recebido instanceof ZodError ? erros.validacao(camposZod(recebido)) : recebido;
    const ehApiRest = req.routeOptions.config?.apiRest === true;
    if (erro instanceof ErroApi) {
      // 429 com prazo (`MuitasTentativasResposta`, T-0076): `detalhes.retry_after_s` no corpo e também no Retry-After.
      const espera = erro.status === 429 ? erro.detalhes?.retry_after_s : undefined;
      if (typeof espera === 'number') reply.header('retry-after', String(espera));
      // 405 com métodos aceitos (`Allow`, ADR 0027 §3.3 / RN-INF-19).
      const allow = erro.status === 405 ? erro.detalhes?.allow : undefined;
      if (typeof allow === 'string') reply.header('allow', allow);
      // 5xx (e 4xx da API REST Central, ADR 0027 §3.4) levam `request_id` no corpo.
      const corpo = corpoErroApi(erro);
      return reply.status(erro.status).send(erro.status >= 500 || ehApiRest ? { ...corpo, request_id: req.id } : corpo);
    }
    const status = (erro as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      const codigo = status === 413 ? (ehApiRest ? 'LOTE_MUITO_GRANDE' : 'CORPO_GRANDE') : 'VALIDACAO';
      return reply.status(status).send({ codigo, mensagem: 'Requisição inválida', ...(ehApiRest ? { request_id: req.id } : {}) });
    }
    // Sem a message do erro (LGPD); campos do banco: ver erro-banco.ts.
    const pilha = (erro as Error).stack?.split('\n').slice(1, 6).join('\n');
    req.log.error({ tipo: (erro as Error).name, pilha, ...diagnosticoBanco(erro) }, 'erro interno');
    return reply.status(500).send({ codigo: 'ERRO_INTERNO', mensagem: 'Erro interno', request_id: req.id });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Rota não encontrada' }));

  const porCookie = (reply: FastifyReply, r: ResultadoLogin) =>
    reply.setCookie(COOKIE_REFRESH, r.refresh, opcoesCookieSessao(CAMINHO_COOKIE, d.cookieSeguro, r.refresh_expira_em));
  // 200 `LoginResposta` do destino 'bko' (login e refresh), também com a senha temporária ou a provisória (T-0076): a
  // sessão abre com a troca obrigatória no token, e o 403 `TROCAR_SENHA` sai só nas outras rotas (o bloqueio do
  // onRequest). `expira_em` é o do token de acesso.
  const respostaLogin = (reply: FastifyReply, r: ResultadoLogin) =>
    porCookie(reply, r)
      .header('cache-control', 'no-store')
      .send({ destino: 'bko', token_acesso: r.token_acesso, expira_em: r.expira_em.toISOString(), ...(r.desbloqueou ? { desbloqueou: true as const } : {}) } satisfies LoginResposta);

  app.get('/v1/saude', async (_req, reply) => {
    const bancoOk = await d.banco.ping().catch(() => false);
    if (d.setup) {
      const modo = await d.setup.gerenciador.modoAtual(bancoOk);
      const smtpStatus = (await d.setup.gerenciador.statusSmtp()).status;
      if (modo === 'primeira_configuracao') {
        return reply.status(200).send({
          ok: true,
          status: 'ok',
          modo,
          versao: d.versao,
          banco: bancoOk ? 'ok' : 'pendente',
          smtp: smtpStatus,
        });
      }
      if (modo === 'manutencao_banco') {
        return reply.status(503).send({
          ok: false,
          status: 'degradado',
          modo,
          versao: d.versao,
          banco: 'fora',
          smtp: smtpStatus,
        });
      }
      return reply.status(bancoOk ? 200 : 503).send({
        ok: bancoOk,
        status: bancoOk ? 'ok' : 'degradado',
        modo: 'operacao',
        versao: d.versao,
        banco: bancoOk ? 'ok' : 'fora',
        smtp: smtpStatus,
      });
    }
    return reply.status(bancoOk ? 200 : 503).send({ status: bancoOk ? 'ok' : 'degradado', versao: d.versao, banco: bancoOk ? 'ok' : 'fora' });
  });

  if (d.setup) {
    montarRotasSetup(app, {
      ...d.setup,
      banco: d.banco,
      jwtSegredo: d.auth.jwtSegredo,
      cookieSeguro: d.cookieSeguro,
      relogio: d.relogio,
    });
  }

  // Portal /config (ADR 0012): fora do /v1/<modulo>, sem ContextoRota de tenant e sem licença. Montado antes do login
  // porque a tela única usa o mesmo serviço quando o e-mail é só de superadmin (ADR 0021).
  const esqueci: EsqueciMontado = { envio: d.esqueci?.envio ?? null, limites: d.esqueci?.limites ?? novosLimitesEsqueci() };
  // T-0165: a mesma porta de e-mail e o mesmo argon2id do /config (sem SMTP, o envio só é registrado, RN-CORE-13)
  d.contasBko?.ligar({ argon2: d.auth.argon2, envio: esqueci.envio, relogio: d.relogio });
  const plataforma = d.plataforma
    ? montarPlataforma(app, d.plataforma, {
        auth: d.auth,
        relogio: d.relogio,
        cookieSeguro: d.cookieSeguro,
        ...(d.cronometro ? { cronometro: d.cronometro } : {}),
        esqueci,
        cookieRefreshBko: COOKIE_REFRESH,
        repoAuth: d.repoAuth,
        invalidarSessoes: inatividade,
      })
    : undefined;
  plataformaRef.atual = plataforma;
  if (plataforma) montarSessaoPlataforma(app, plataforma);
  const segredoHmacIdentidade =
    d.segredoHmacIdentidade !== undefined
      ? d.segredoHmacIdentidade
      : process.env.MACUXIERP_CHAVE_IDENTIDADE ??
        (d.plataforma?.chaveIntegracao ? d.plataforma.chaveIntegracao.toString('hex') : null);
  registrarRotasIdentidadesHubErp(app, { banco: d.banco, segredoHmac: segredoHmacIdentidade, invalidarSessoes: inatividade });
  registrarRotasSuporteErp(app, { banco: d.banco, envio: esqueci.envio, ...(plataforma ? { plataforma } : {}) });
  const segredoBff = d.plataforma?.segredoBff ?? null;
  const limiteLogin = d.limiteLogin ?? new LimitePorChave();

  // Tela única (T-0076, ADR 0018 e 0021): limite por IP → corpo → conta pelo e-mail: usuário de empresa = BKO; só
  // superadmin = cookie do /config. O 'config' exige o `CABECALHO_CSRF_CONFIG` como o /config/entrar; sem ele, o mesmo 401
  // neutro (ADR 0018 §6), com o custo de argon2 de uma conferência. O 401 do superadmin sai com o mesmo corpo do tenant.
  // O limite por IP conta as falhas (401 e 423) dos dois lados juntos; estourado, só a senha temporária válida entra
  // (hotfix v0.3.16.1, RN-CORE-15): o resto é o 429 do limite. O campo `empresa` é ignorado (ADR 0021 §6): só conta no log.
  app.post('/v1/auth/login', async (req, reply) => {
    const ip = ipDoCliente(req, segredoBff);
    const agoraMs = d.relogio.agora().getTime();
    const porIp = limiteLogin.excedido(ip, agoraMs);
    const limite = porIp.permitido ? undefined : () => erroMuitasTentativas(porIp.retry_after_s);
    const entrada = LoginEntrada.parse(req.body);
    let tenantDoLogin: string | undefined;
    try {
      const r = await servico.entrar(entrada, limite);
      if (r !== DESVIO_SUPERADMIN) {
        tenantDoLogin = r.tenant_id;
        for (const f of r.revogadas_familias ?? []) inatividade.esquecer(f);
        return respostaLogin(reply, r);
      }
      return await entrarComoSuperadmin(reply, plataforma, entrada, { cookieSeguro: d.cookieSeguro, csrf: req.headers[CABECALHO_CSRF_CONFIG] === '1', limite });
    } catch (e) {
      // 401 e 423 (RN-CORE-15) contam no limite por IP; o login certo, inclusive com a temporária, não
      if (e instanceof ErroApi && (e.status === 401 || e.status === 423)) limiteLogin.registrar(ip, agoraMs);
      throw e;
    } finally {
      if (entrada.empresa !== undefined) contarCampoEmpresa(req, tenantDoLogin);
    }
  });

  app.get(CAMINHOS_ESQUECI_SENHA.situacao, async (_req, reply) =>
    reply.header('cache-control', 'no-store').send({ esqueci_disponivel: esqueci.envio !== null } satisfies SituacaoEsqueciResposta),
  );

  // Passo 1 do fluxo inteligente de recuperação (0158): consulta modo (confirmar_email vs cadastrar_recuperacao)
  app.post(CAMINHOS_ESQUECI_SENHA.consultar, async (req, reply) => {
    const agoraMs = d.relogio.agora().getTime();
    limitarEsqueciPorIp(esqueci.limites, ipDoCliente(req, segredoBff), agoraMs);
    const entrada = ConsultarEsqueciEntrada.parse(req.body);
    if (!d.esqueci) {
      return reply.header('cache-control', 'no-store').send({
        modo: 'confirmar_email',
        email_mascarado: null,
        possui_data_nascimento: false,
      } satisfies ConsultarEsqueciResposta);
    }
    const consulta = await servico.consultarEsqueci(entrada.email);
    if (consulta !== DESVIO_SUPERADMIN) {
      return reply.header('cache-control', 'no-store').send(consulta satisfies ConsultarEsqueciResposta);
    }
    if (!plataforma) {
      return reply.header('cache-control', 'no-store').send({
        modo: 'confirmar_email',
        email_mascarado: null,
        possui_data_nascimento: false,
      } satisfies ConsultarEsqueciResposta);
    }
    const resSa = await traduzido(() => plataforma.consultarEsqueci(entrada.email));
    return reply.header('cache-control', 'no-store').send(resSa satisfies ConsultarEsqueciResposta);
  });

  // Ordem e regras: auth/esqueci.ts.
  const apos = envioAposResposta(esqueci.envio);
  app.post(CAMINHOS_ESQUECI_SENHA.tenant, apos.opcoes, async (req, reply) => {
    const agoraMs = d.relogio.agora().getTime();
    limitarEsqueciPorIp(esqueci.limites, ipDoCliente(req, segredoBff), agoraMs);
    const entrada = PedirSenhaTemporariaEntrada.parse(req.body);
    if (entrada.empresa !== undefined) contarCampoEmpresa(req, undefined);
    if (!d.esqueci) return apos.responder(req, reply, await servico.esqueciSemEnvio(req.log));
    const mensagem = await servico.esqueci(
      {
        email: entrada.email,
        ...(entrada.email_recuperacao !== undefined ? { email_recuperacao: entrada.email_recuperacao } : {}),
        ...(entrada.data_nascimento !== undefined ? { data_nascimento: entrada.data_nascimento } : {}),
      },
      d.esqueci.repoCore,
      async (tx, conta) => {
        const ctx = { ...conta, request_id: req.id };
        await auditar(d.auditoria, tx, ctx, { acao: 'core.usuario.senha_esquecida', entidade: 'usuario', entidade_id: conta.usuario_id }, d.relogio.agora());
      },
      req.log,
    );
    if (mensagem !== DESVIO_SUPERADMIN) return apos.responder(req, reply, mensagem);
    // ADR 0021 §5: e-mail só de superadmin = o pedido do `/config`, com o mesmo 202
    if (!plataforma) {
      registrarSemEnvio(req.log, 'plataforma_indisponivel');
      return apos.responder(req, reply, null);
    }
    const extraSa =
      entrada.email_recuperacao !== undefined || entrada.data_nascimento !== undefined
        ? {
            ...(entrada.email_recuperacao !== undefined ? { email_recuperacao: entrada.email_recuperacao } : {}),
            ...(entrada.data_nascimento !== undefined ? { data_nascimento: entrada.data_nascimento } : {}),
          }
        : undefined;
    return apos.responder(req, reply, await traduzido(() => plataforma.esqueci(entrada.email, req.log, extraSa)));
  });

  // RN-CORE-41: o giro não conta uso; a família ociosa ou no limite cai aqui com o 401 `SESSAO_EXPIRADA`.
  const aoExpirar = (req: FastifyRequest) => (dados: Parameters<typeof registrarExpiracao>[1]) => registrarExpiracao(req.log, dados);
  const aoRevogarFamilia = (familia: string) => inatividade.esquecer(familia);
  app.post('/v1/auth/refresh', async (req, reply) => respostaLogin(reply, await servico.renovar(req.cookies[COOKIE_REFRESH], aoExpirar(req), aoRevogarFamilia)));

  // Situação (sem contar uso) e "Continuar" (conta uso) da sessão do BKO, pelo cookie de refresh: funcionam com o JWT
  // vencido e não giram o refresh. 200 `SituacaoSessaoResposta`; expirada = 401 `SESSAO_EXPIRADA`.
  const responderSituacao = async (req: FastifyRequest, reply: FastifyReply, contarUso: boolean) => {
    reply.header('cache-control', 'no-store');
    const s = await servico.situacao(req.cookies[COOKIE_REFRESH], contarUso, aoExpirar(req), aoRevogarFamilia);
    if (contarUso) inatividade.esquecer(s.familia);
    return reply.send(situacaoDaSessao(s, new Date(s.iniciada_em.getTime() + SESSAO_MAXIMA_BKO_MS)));
  };
  app.get(CAMINHOS_SESSAO.bko.situacao, (req, reply) => responderSituacao(req, reply, false));
  app.post(CAMINHOS_SESSAO.bko.continuar, (req, reply) => responderSituacao(req, reply, true));

  app.post('/v1/auth/sair', async (req, reply) => {
    const familias = await servico.sair(req.cookies[COOKIE_REFRESH], req.sessao);
    for (const familia of familias) inatividade.esquecer(familia);
    if (req.sessao && !req.sessao.suporte && req.sessao.sessao_id) inatividade.esquecer(req.sessao.sessao_id);
    return reply.clearCookie(COOKIE_REFRESH, { path: CAMINHO_COOKIE }).status(204).send();
  });

  // Troca da própria senha (T-0052): 204 sem corpo. A sessão corrente (o refresh do cookie) continua; o BKO renova o
  // acesso (`POST /v1/auth/refresh`) para sair do JWT com a senha provisória. Auditoria só com ids e contagem.
  app.post('/v1/auth/senha', async (req, reply) => {
    if (!req.sessao) throw erros.naoAutenticado();
    const sessao = req.sessao;
    const entrada = CorpoTrocaSenha.parse(req.body);
    await servico.trocarSenha(sessao, req.cookies[COOKIE_REFRESH], entrada, async (tx, sessoesRevogadas) => {
      const ctx = { tenant_id: sessao.tenant_id, usuario_id: sessao.usuario_id, request_id: req.id };
      const dados = { acao: 'core.usuario.senha_trocada', entidade: 'usuario', entidade_id: sessao.usuario_id, depois: { sessoes_revogadas: sessoesRevogadas } };
      await auditar(d.auditoria, tx, ctx, dados, d.relogio.agora());
    });
    inatividade.esquecerUsuario(sessao.usuario_id);
    return reply.header('cache-control', 'no-store').status(204).send();
  });

  app.get('/v1/auth/eu', async (req, reply) => {
    // Revisão da v0.3.33: o /eu leva o e-mail (dado pessoal) e não pode ficar em cache, como o /v1/plataforma/auth/eu.
    // Posto antes de tudo, vale também para o 401 e o 500.
    reply.header('cache-control', 'no-store');
    const agora = d.relogio.agora();
    if (req.sessao?.suporte) {
      // Fase ERP-1A: o superadmin não existe em `plataforma.usuario` do tenant. Dados dele saem de `plataforma` FORA
      // da transação do tenant (sem disputa de pool), e os dados da empresa saem em `banco.comTenant` (100% RLS).
      if (!plataforma || !req.sessao.sessao_id) throw erros.naoAutenticado();
      const superadmin = await plataforma.dadosDoSuperadminParaEu({ superadmin_id: req.sessao.usuario_id, sessao_id: req.sessao.sessao_id });
      const foto = FotoPerfilDataUrl.safeParse(superadmin.foto_data_url);
      return executarAutorizado({
        sessao: req.sessao,
        acao: 'sessao',
        agora,
        banco: d.banco,
        licencas: d.licencas,
        executar: async (tx, s) => {
          const [tenant, licencas, filiais, avisos] = await Promise.all([
            d.repoAuth.tenantPorId(tx, s.tenant_id),
            d.licencas.ler(tx, s.tenant_id),
            d.repoAuth.filiaisDoTenant(tx),
            (d.avisosA1 ?? semAvisosA1)(tx, agora),
          ]);
          if (!tenant || tenant.situacao === 'encerrado') throw erros.naoAutenticado();
          const ativos = new Set(modulosLicenciados(licencas, agora));
          const eu = EuResposta.safeParse({
            usuario: {
              id: s.usuario_id,
              nome: superadmin.nome,
              perfil: s.perfil,
              ...emailDoEu(superadmin.email),
              ...(foto.success ? { foto_data_url: foto.data } : {}),
              deve_trocar_senha: false,
            },
            empresa: { id: tenant.id, slug: tenant.slug, razao_social: tenant.razao_social, fuso: tenant.fuso },
            filiais,
            modulos: d.modulos.filter((m) => ativos.has(m.manifesto.id)).map((m) => ({ id: m.manifesto.id, menus: [...(m.manifesto.web?.menus ?? [])] })),
            avisos_a1: avisos.map((a) => ({ filial_id: a.filial_id, dias: a.dias, valido_ate: a.valido_ate.toISOString() })),
            acesso_config: true,
          } satisfies EuResposta);
          if (!eu.success) throw new Error(`GET /v1/auth/eu fora do contrato EuResposta: ${eu.error.issues.map((i) => i.path.join('.')).join(', ')}`);
          return eu.data;
        },
      });
    }
    const eu = await executarAutorizado({
      sessao: req.sessao,
      acao: 'sessao',
      agora,
      banco: d.banco,
      licencas: d.licencas,
      executar: async (tx, s) => {
        const [usuario, tenant, licencas] = await Promise.all([d.repoAuth.usuarioPorId(tx, s.usuario_id), d.repoAuth.tenantPorId(tx, s.tenant_id), d.licencas.ler(tx, s.tenant_id)]);
        if (!usuario || !usuario.ativo || !tenant || tenant.situacao !== 'ativo') throw erros.naoAutenticado();
        const ativos = new Set(modulosLicenciados(licencas, agora));
        const filiais = await d.repoAuth.filiaisPorIds(tx, usuario.filial_ids);
        const avisos = await (d.avisosA1 ?? semAvisosA1)(tx, agora);
        // A saída passa pelo contrato: campo a mais (tenant_id, hash) não vaza, e dado fora dele é 500 (erro nosso),
        // nunca o 400 VALIDACAO do ZodError, que é do corpo do pedido. O e-mail (v0.3.33, "Meu perfil") é só o do
        // próprio usuário da sessão e nunca vai para log; a mensagem do 500 abaixo leva só os caminhos, nunca o valor.
        // E-mail gravado fora do `EmailUsuario` (cadastro antigo) sai omitido, sem derrubar o /eu.
        const eu = EuResposta.safeParse({
          usuario: {
            id: usuario.id,
            nome: usuario.nome,
            perfil: usuario.perfil,
            ...emailDoEu(usuario.email),
            ...(usuario.foto_data_url ? { foto_data_url: usuario.foto_data_url } : {}),
            ...(usuario.ultimo_acesso_em ? { ultimo_acesso_em: usuario.ultimo_acesso_em.toISOString() } : {}),
            deve_trocar_senha: usuario.deve_trocar_senha,
            ...(usuario.deve_trocar_senha && req.sessao?.motivo_troca ? { motivo_troca: req.sessao.motivo_troca } : {}),
          },
          empresa: { id: tenant.id, slug: tenant.slug, razao_social: tenant.razao_social, fuso: tenant.fuso },
          filiais,
          modulos: d.modulos.filter((m) => ativos.has(m.manifesto.id)).map((m) => ({ id: m.manifesto.id, menus: [...(m.manifesto.web?.menus ?? [])] })),
          avisos_a1: avisos.map((a) => ({ filial_id: a.filial_id, dias: a.dias, valido_ate: a.valido_ate.toISOString() })),
        } satisfies EuResposta);
        if (!eu.success) throw new Error(`GET /v1/auth/eu fora do contrato EuResposta: ${eu.error.issues.map((i) => i.path.join('.')).join(', ')}`);
        return eu.data;
      },
    });
    // 45 A: o item "Configuração" do menu (ADR 0012 §1-A), FORA da transação do tenant: dentro dela, a 2ª conexão do banco de
    // plataforma esperava o mesmo pool que a `tx` segurava, e N pedidos /eu simultâneos (N = tamanho do pool) travavam a API.
    // Só depois do /eu autorizado; falha no banco de plataforma não derruba o /eu, só esconde o item.
    if (!plataforma || !req.sessao) return eu;
    const { tenant_id, usuario_id } = req.sessao;
    const acesso = await plataforma.acessoPeloBko(tenant_id, usuario_id).catch((e: unknown) => {
      req.log.warn({ err_code: (e as { code?: unknown } | null)?.code ?? null }, 'acesso_config: leitura falhou; item escondido');
      return false;
    });
    return acesso ? EuResposta.parse({ ...eu, acesso_config: true }) : eu;
  });

  // T-0171 (migração 0127): foto de perfil do próprio usuário autenticado no BKO (grava ou remove com null).
  app.put(CAMINHO_FOTO_PERFIL_BKO, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const entrada = FotoPerfilEntrada.parse(req.body);
    await executarAutorizado({
      sessao: req.sessao,
      acao: 'sessao',
      agora: d.relogio.agora(),
      banco: d.banco,
      licencas: d.licencas,
      executar: async (tx, s) => {
        if (!d.repoAuth.atualizarFotoPerfil) throw erros.naoEncontrado('Foto de perfil indisponível.');
        await d.repoAuth.atualizarFotoPerfil(tx, s.usuario_id, entrada.foto_data_url);
      },
    });
    return reply.status(204).send();
  });

  for (const plugin of d.modulos) montarModulo(app, plugin, d, inatividade);
  if (d.entrada) montarEntrada(app, d.entrada, { banco: d.banco, licencas: d.licencas, trabalhos: d.trabalhos, relogio: d.relogio, segredoBff, repoAuth: d.repoAuth });
  if (d.apiRest) {
    montarApiRest(app, d.apiRest, {
      banco: d.banco,
      licencas: d.licencas,
      outbox: d.outbox,
      auditoria: d.auditoria,
      trabalhos: d.trabalhos,
      ...(d.idempotencia ? { idempotencia: d.idempotencia } : {}),
      relogio: d.relogio,
      segredoBff,
      repoAuth: d.repoAuth,
      ...(d.cronometro ? { cronometro: d.cronometro } : {}),
    });
  }
  return app;
}

/**
 * ADR 0021 §6: o campo `empresa` do login e do "esqueci" fica opcional e ignorado na v0.3.30. Uma linha de log por pedido
 * que ainda o manda, para contar (`evento`), com `modulo`, `request_id` (do pino) e o `tenant_id` só quando o login abriu a
 * sessão do BKO. Sem e-mail nem o código digitado (LGPD).
 */
function contarCampoEmpresa(req: FastifyRequest, tenantId: string | undefined): void {
  try {
    req.log.info({ evento: 'auth.campo_empresa_ignorado', modulo: 'core', ...(tenantId ? { tenant_id: tenantId } : {}) }, 'pedido com o campo empresa (ignorado)');
  } catch {
    // o log nunca derruba o pedido
  }
}

/**
 * Superadmin na tela única (T-0076, ADR 0018; ADR 0021 §5: o e-mail é só de superadmin): o login com o cookie do
 * `/config` e 200 `LoginResposta` do destino 'config' (`{ destino, expira_em }`, sem token no corpo), também com a senha
 * temporária. Sem o `CABECALHO_CSRF_CONFIG` (`csrf` falso), o 401 neutro com o custo de uma conferência, antes do
 * banco. O 401 sai com o mesmo corpo do tenant (`erros.loginInvalido`), para a tela não revelar o lado.
 */
async function entrarComoSuperadmin(
  reply: FastifyReply,
  plataforma: ServicoPlataforma | undefined,
  entrada: { email: string; senha: string },
  o: { cookieSeguro: boolean; csrf: boolean; limite?: (() => ErroApi) | undefined },
) {
  try {
    if (!plataforma) throw o.limite ? o.limite() : erros.loginInvalido();
    if (!o.csrf) return await plataforma.recusarComCustoIgual(entrada.senha);
    const r = await traduzido(() => plataforma.entrar(entrada.email.trim().toLowerCase(), entrada.senha, o.limite));
    reply.log = reply.request.log = reply.request.log.child({ superadmin_id: r.superadmin_id });
    return responderLoginPlataforma(reply, r, o.cookieSeguro, { destino: 'config' satisfies DestinoLogin });
  } catch (e) {
    if (e instanceof ErroApi && e.status === 401) throw erros.loginInvalido();
    throw e;
  }
}

function montarModulo(app: FastifyInstance, plugin: PluginModulo, d: DependenciasApp, inatividade: ConferenciaInatividade): void {
  const modulo = plugin.manifesto.id;
  for (const rota of plugin.rotas) {
    if (rota.idempotencia && !d.idempotencia) throw new Error(`${modulo}: ${rota.metodo} ${rota.caminho} declara idempotencia sem o repositório na API`);
    app.route({
      method: rota.metodo,
      url: `/v1/${modulo}${rota.caminho}`,
      handler: (req, reply) => executarRota(req, reply, rota, modulo, d, inatividade),
    });
  }
}

async function executarRota(req: FastifyRequest, reply: FastifyReply, rota: RotaModulo, modulo: string, d: DependenciasApp, inatividade: ConferenciaInatividade) {
  req.log = reply.log = req.log.child({ modulo });
  const cronometro = d.cronometro ?? (() => performance.now());
  const inicio = cronometro();
  const estourou = () => rota.tempoMaximoMs !== undefined && cronometro() - inicio > rota.tempoMaximoMs;
  // O multipart é lido antes da transação (não segura conexão enquanto o arquivo sobe), mas só depois da sessão e do
  // perfil, na ordem da RN-CORE-02; tenant e licença seguem no `executarAutorizado`, antes de qualquer uso dos dados.
  if (rota.multipart && !req.sessao) throw erros.naoAutenticado();
  if (rota.multipart && !pode(req.sessao!.perfil, rota.acao)) throw erros.perfilSemPermissao(rota.semPermissao);
  const entrada = rota.multipart ? await lerMultipart(req, rota.multipart) : { corpo: req.body, todosArquivos: {} };
  if (estourou()) throw erros.tempoEsgotado(Math.round(rota.tempoMaximoMs! / 1000));
  const agora = d.relogio.agora();
  const fonte = licencasComFuso(d);
  // T-0165: auditoria pedida pela rota para depois da transação dela (`auditarForaDaTransacao`), com o tenant da sessão
  const foraDaTransacao: PendenteForaDaTransacao[] = [];
  const resultado = await executarAutorizado({
    sessao: req.sessao,
    acao: rota.acao,
    semPermissao: rota.semPermissao,
    agora,
    banco: d.banco,
    licencas: fonte,
    executar: async (txTenant, sessao) => {
      const tx = rota.tempoMaximoMs === undefined ? txTenant : transacaoComPrazo(txTenant, { restanteMs: rota.tempoMaximoMs - (cronometro() - inicio), limiteRotaMs: rota.tempoMaximoMs }, cronometro);
      const fuso = fusoDaRota({ fuso: (await fonte.fuso(txTenant, sessao.tenant_id)) ?? undefined });
      const ctx: ContextoRota = {
        sessao,
        tx,
        request_id: req.id,
        agora,
        fuso,
        publicar: async (e) => {
          if (!eventoDoModulo(modulo, e.nome)) throw new Error(`${modulo} publicando evento de outro módulo: ${e.nome}`);
          const { versao: _ignorada, ...dados } = e;
          const evento = criarEvento({ ...dados, tenant_id: sessao.tenant_id, ator: sessao.usuario_id, request_id: req.id }, agora);
          return { ...evento, versao: await d.outbox.gravar(tx, evento) };
        },
        ...(d.outbox.gravarEmLote
          ? {
              publicarEmLote: async (lista) => {
                if (lista.length === 0) return [];
                const eventos = lista.map((e) => {
                  if (!eventoDoModulo(modulo, e.nome)) throw new Error(`${modulo} publicando evento de outro módulo: ${e.nome}`);
                  const { versao: _ignorada, ...dados } = e;
                  return criarEvento({ ...dados, tenant_id: sessao.tenant_id, ator: sessao.usuario_id, request_id: req.id }, agora);
                });
                const versoes = await d.outbox.gravarEmLote!(tx, eventos);
                return eventos.map((ev, idx) => ({ ...ev, versao: versoes[idx] ?? ev.versao }));
              },
            }
          : {}),
        auditar: async (dados) => {
          await auditar(d.auditoria, tx, { tenant_id: sessao.tenant_id, usuario_id: sessao.usuario_id, request_id: req.id }, dados, agora);
        },
        enfileirar: enfileirarDoModulo(modulo, d.trabalhos, tx, sessao.tenant_id),
        auditarForaDaTransacao: (dados) => {
          foraDaTransacao.push({ tenant_id: sessao.tenant_id, usuario_id: sessao.usuario_id, dados });
        },
      };
      const e = entradaDaChamada(req, rota, entrada);
      // ADR 0025 §5: as portas sem `tx` (hierarquia do core, projeção do vendedor) rodam nesta transação.
      const corrente = { tx, tenant_id: sessao.tenant_id, ator: sessao.usuario_id, request_id: req.id, agora, outbox: d.outbox };
      const executar = () => naTransacao(corrente, () => rota.executar(ctx, e));
      const chave = rota.idempotencia ? chaveDoPedido(e.cabecalhos, rota.idempotencia) : null;
      if (!chave) return { resposta: await executar(), repetida: false };
      const pedido = { tenant_id: sessao.tenant_id, chave, rota: `${rota.metodo} /v1/${modulo}${rota.caminho}`, hash_corpo: hashDoPedido(e), agora };
      return executarIdempotente(d.idempotencia!, tx, pedido, executar);
    },
  })
    .catch((erro: unknown) => {
      // ROLLBACK: os e-mails da porta das contas deste pedido não saem (T-0165, RN-CORE-58)
      d.contasBko?.descartar(req.id);
      throw erro;
    })
    .finally(() => auditarDepoisDaRota(d, req, foraDaTransacao, agora));
  // Depois do COMMIT: os e-mails da porta das contas (boas-vindas, temporária, aviso ao e-mail antigo); a resposta
  // repetida da Idempotency-Key não manda de novo.
  if (resultado.repetida) {
    d.contasBko?.descartar(req.id);
  } else {
    d.contasBko?.despachar(req.id, req.log);
    // 2A-03: mutação de usuário pelo módulo core (inativar, excluir, editar, redefinir senha) invalida o cache 30s na hora.
    if (modulo === 'core' && rota.metodo !== 'GET' && rota.caminho.startsWith('/usuarios/:id')) {
      const alvoId = (req.params as Record<string, string | undefined> | undefined)?.id;
      if (alvoId) inatividade.esquecerUsuario(alvoId);
    }
  }
  return responder(reply, resultado.resposta, resultado.repetida);
}

interface PendenteForaDaTransacao {
  tenant_id: string;
  usuario_id: string;
  dados: DadosAuditoria;
}

/**
 * T-0165: a auditoria que a rota pediu fora da transação dela (`ContextoRota.auditarForaDaTransacao`), numa transação
 * própria e curta do tenant, depois do COMMIT ou do ROLLBACK da rota (como a recusa da 0105 no `/config`). Nunca lança: a
 * falha vira `warn` só com a ação e o SQLSTATE (sem mensagem do banco, sem dado pessoal).
 */
async function auditarDepoisDaRota(d: DependenciasApp, req: FastifyRequest, pendentes: readonly PendenteForaDaTransacao[], agora: Date): Promise<void> {
  for (const p of pendentes) {
    try {
      await d.banco.comTenant(p.tenant_id, (tx) => auditar(d.auditoria, tx, { tenant_id: p.tenant_id, usuario_id: p.usuario_id, request_id: req.id }, p.dados, agora));
    } catch (e) {
      const codigo = typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : null;
      req.log.warn({ evento: 'auditoria_fora_da_transacao_falhou', acao: p.dados.acao, codigo }, 'auditoria fora da transação da rota não gravada');
    }
  }
}

/**
 * Licenças da rota com o fuso do tenant (T-0042, regra 4): com o `LicencasPg` (produção), o fuso vem na mesma consulta
 * das licenças, sem ida extra ao banco. Fonte sem `lerComFuso` (dublê): lê o tenant pelo `repoAuth`, como o `/eu`.
 * Uma por pedido (guarda o fuso lido entre a checagem da licença e o `executar`).
 */
function licencasComFuso(d: DependenciasApp): FonteLicencas & { fuso(tx: Transacao, tenantId: string): Promise<string | null> } {
  const base = d.licencas;
  if (!temFuso(base)) {
    return { ler: (tx, t) => base.ler(tx, t), fuso: async (tx, t) => (await d.repoAuth.tenantPorId(tx, t))?.fuso ?? null };
  }
  let lido: { tenantId: string; fuso: string | null } | null = null;
  return {
    ler: async (tx, t) => {
      const r = await base.lerComFuso(tx, t);
      lido = { tenantId: t, fuso: r.fuso };
      return r.licencas;
    },
    // A rota de módulo sempre checa a licença antes; o fallback só cobre ação sem módulo.
    fuso: async (tx, t) => (lido?.tenantId === t ? lido.fuso : (await base.lerComFuso(tx, t)).fuso),
  };
}

