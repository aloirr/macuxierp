/**
 * Rotas do portal `/config` na API (ADR 0012 §2): `/v1/plataforma/auth/*` (da apps/api) e as rotas dos plugins de
 * plataforma (`definirPluginPlataforma`, hoje só o do core), FORA do `/v1/<modulo>` e do `ContextoRota` do tenant.
 * - Sessão só pelo cookie `COOKIE_CONFIG` (Path=/v1/plataforma); o JWT do tenant nunca vale em `/v1/plataforma`, e o
 *   cookie de plataforma nunca vale em `/v1/<modulo>` nem em `/v1/auth/*` (cada prefixo lê só a própria credencial).
 * - Anti-CSRF: toda escrita (inclusive o login) exige `CABECALHO_CSRF_CONFIG: 1`, além do SameSite=Strict.
 * - Ordem: anti-CSRF (403) → sessão (401) → troca de senha pendente (403 `TROCAR_SENHA`) →
 *   `permiteAcaoPlataforma(perfil, rota.acao)` com o perfil VIGENTE lido do banco junto com a sessão (0093; 403
 *   `PERFIL_SEM_PERMISSAO`, T-0140-B) → arquivo → `executarPlataforma` (papel de plataforma só na transação) → corpo e
 *   Idempotency-Key → função SECURITY DEFINER, que revalida a sessão e o perfil (MXS13). Sem licença de tenant.
 * - T-0165 (ADR 0012 §1-C): a matriz vigente (RN-CORE-55) vem com a sessão e autoriza a rota (`permiteRotaPlataforma`:
 *   o `GET` pede só o ver do assunto); a porta das contas (`contas.ts`) vai no contexto (`c.contas`) e os e-mails dela só
 *   saem depois do COMMIT; a rota com `confirmarSenhaAoTrocarEmail` confere a `senha_confirmacao` como a `confirmarSenha`.
 * - Rota com `confirmarSenha` (ADR 0024 §3, `confirmar-senha.ts`): depois do perfil, a senha sai do corpo (400) e conta
 *   no limite do superadmin (429); é conferida na transação, antes do corpo da rota (400, sem contar como falha de
 *   login); a resposta sai `no-store`. A recusa (400 ou 429) vai à auditoria (0105) numa transação própria e curta.
 * - Idempotency-Key pelas funções `idem_plataforma_reservar`/`concluir` (tenant de referência). Resposta `no-store`
 *   (senha provisória) conclui a chave sem corpo (SQL NULL) e o reenvio é 409: a senha nunca sai duas vezes.
 * - SQLSTATE → HTTP com mensagem fixa (`erroDaPlataforma`). Log com `superadmin_id`, nunca e-mail, senha, token ou nome.
 * - Deadlock (`40P01`) no `comPlataforma`: a transação é refeita uma vez (`comRetentativaEmDeadlock`, T-0056).
 * - Multipart (T-0058): lido depois da sessão e antes de qualquer transação, com os limites da rota (`lerMultipart`).
 * - Rota `por_etapa` (só a carga do portal; ADR 0013, adendo A1): sem transação em volta; o `executar` abre as próprias.
 * - "Esqueci a senha" (T-0076): `POST /v1/plataforma/auth/esqueci`, pública (com o anti-CSRF), com o limite por IP
 *   (anti-spam) antes do banco e SEMPRE o mesmo 202 neutro; o e-mail sai só depois da
 *   resposta (`auth/esqueci.ts`). Sem a porta de e-mail, o mesmo 202 (sem banco e sem envio). Login com a temporária = 200 com a
 *   sessão e o cookie (`responderLoginPlataforma`, o mesmo da tela única com o e-mail de superadmin); as outras rotas dão o 403
 *   `TROCAR_SENHA` do bloqueio (`SenhaATrocarResposta`, motivo 'temporaria', `expira_em` = o fim da temporária).
 */
import {
  CABECALHO_CSRF_CONFIG,
  CABECALHOS_CONFIRMAR_SENHA,
  CAMINHO_EMPRESA_ATIVA_PLATAFORMA,
  CAMINHO_ENTRAR_PELO_BKO,
  CAMINHO_FOTO_PERFIL_PLATAFORMA,
  CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  CAMINHOS_TOTP_PLATAFORMA,
  chaveDoPedido,
  COOKIE_CONFIG,
  decidirProximoPassoPlataforma,
  EmpresaAtivaPlataformaEntrada,
  EntrarPlataformaEntrada,
  ErroApi,
  erros,
  CAMINHOS_EQUIPE_PLATAFORMA,
  EmailUsuario,
  EquipeMacuxi,
  EuPlataforma,
  FotoPerfilEntrada,
  perfilNoTenantDaPlataforma,
  permissoesDoPerfilPlataforma,
  SegundoFatorEntrada,
  separarSenhaConfirmacao,
  erroSenhaConfirmacaoNaoConfere,
  TokenEmpresaPlataformaEntrada,
  TokenEmpresaPlataformaResposta,
  TotpAtivarEntrada,
  usuarioEquipeDaLinha,
  veEmailDaEquipe,
  vePerfilDaEquipe,
  executarPlataforma,
  executarPlataformaPorEtapa,
  executarPlataformaSemTransacao,
  CAMINHOS_ESQUECI_SENHA,
  PedirSenhaTemporariaPlataformaEntrada,
  hashDoPedido,
  erroIdempotencia,
  PREFIXO_PLATAFORMA,
  type ArquivoRecebido,
  type BancoPlataformaComLogin,
  type BancoTenantPlataforma,
  type ContextoPlataforma,
  type MotivoSenhaRecusada,
  type PluginPlataforma,
  type Relogio,
  type RespostaRota,
  type RotaPlataforma,
  type SessaoPlataforma,
  type Transacao,
  transacaoComPrazo,
} from '@macuxierp/platform-sdk';
import { bancoComTransacaoCorrente } from '@macuxierp/platform-sdk/transacao-corrente';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { emitirTokenAcesso } from '../auth/jwt';
import type { InvalidacaoSessoesBko } from '../auth/inatividade';
import type { RepositorioAuth } from '../auth/portas';
import type { ConfigAuth } from '../auth/servico';
import { opcoesCookieSessao } from '../auth/apoio-login';
import { envioAposResposta, erroMuitasTentativas, limitarEsqueciPorIp, type EsqueciMontado } from '../auth/esqueci';
import { CorpoTrocaSenha, corpoTrocarSenha } from '../auth/troca-senha';
import { entradaDaChamada, responder } from '../execucao-rota';
import { lerMultipart } from '../multipart';
import { ContasDoPedido, novosLimitesEnvioTemporaria, type DependenciasContas, type LimitesEnvioTemporaria } from './contas';
import { pluginBancoDadosPlataforma } from './banco-dados';
import type { ClienteDbctl } from './dbctl-cliente';
import { pluginEmailPlataforma, type VerificarDominioResend } from './email';
import type { ProvisionarSubdominioDnsFn } from './email-dns';
import { pluginContasUnificadasPlataforma } from './contas-unificadas';
import { criarClienteIdentidadesFdvHttp, type PortaIdentidadesFdv } from '../identidades-hub';
import { exigirAcaoPlataforma, pluginEquipePlataforma } from './equipe';
import { pluginPerfisPlataforma } from './perfis';
import { pluginProgramasPlataforma, enriquecerVersoesProgramas, listarProgramasPlataforma } from './programas';
import { pluginReceitaAvulsaPlataforma, type ConsultarCnpjAvulsoFn } from './receita-avulsa';
import { pluginExcluirEmpresaPlataforma } from './excluir-empresa';
import { pluginSmtpPlataforma } from './smtp';
import { erroDaPlataforma } from './erros';
import { ipDoCliente } from './ip-cliente';
import { LimitePorChave } from './limite-ip';
import { auditarRecusa, ConfirmacaoSenha } from './confirmar-senha';
import { comRetentativaEmDeadlock } from './retentativa';
import { ServicoPlataforma, type LoginPlataforma, type SessaoPlataformaLida } from './servico';
import { GerenciadorSetupESmtp } from '../setup/estado';

const ESCRITAS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface DependenciasPlataformaApi {
  banco: BancoPlataformaComLogin;
  /**
   * Transação de tenant das rotas `por_etapa` (T-0058): o `Banco` da API (`BancoPg` no papel `macuxierp_app`). Só a
   * apps/api injeta, e só aqui. Obrigatório se algum plugin declara rota por etapa.
   */
  bancoTenant?: BancoTenantPlataforma;
  plugins: readonly PluginPlataforma[];
  /** Padrão: `LIMITE_LOGIN_IP_PADRAO` (ADR 0012 §6). */
  limiteLogin?: LimitePorChave;
  /** `MACUXIERP_SEGREDO_BFF` (T-0050); ausente = a prova do BFF nunca vale (`ipDoCliente`). */
  segredoBff: string | null;
  /** Rotas com `confirmarSenha` (ADR 0024 §3). Padrão: uma por processo, com o `LIMITE_CONFIRMAR_SENHA` do SDK. */
  confirmacaoSenha?: ConfirmacaoSenha;
  /**
   * T-0165: `MACUXIERP_CHAVE_INTEGRACAO` (a mesma do `lerConfigApi`), só para o HMAC do e-mail na auditoria (subchave
   * `auditoria-email`); ausente = a troca de e-mail responde 503. Nunca vai a log.
   */
  chaveIntegracao?: Buffer | null;
  /** T-0090: `MACUXIERP_CHAVE_TOTP` (32 bytes); ausente = rotas de TOTP respondem 503. Nunca vai a log. */
  chaveTotp?: Buffer | null;
  /** T-0054: bandeira `MACUXIERP_PLANOS=1`; exposta no `/auth/eu` para a web mostrar/esconder o bloco Plano. */
  planosAtivos?: boolean;
  /** T-0165: limites do envio da senha temporária (RN-CORE-57). Padrão: um par por processo. */
  limitesEnvioTemporaria?: LimitesEnvioTemporaria;
  /** ADR 0028 (Frente D): cliente do controlador local `macuxi-erp-dbctl` via Unix socket; ausente = indisponível. */
  dbctl?: ClienteDbctl;
  /** ADR 0029 (Frente E): chave mestra `MACUXIERP_CHAVE_MAIL` (32 bytes) para o cofre do Macuxi Mail. */
  chaveMail?: Buffer | null;
  /** ADR 0029 (Frente E): verificador Resend injetável para testes sem rede. */
  verificarDominioResend?: VerificarDominioResend;
  /** T-0238: provisionador DNS injetável para testes sem rede. */
  provisionarSubdominioDns?: ProvisionarSubdominioDnsFn;
  /** T-0238: cliente HMAC do Hub de Identidades do FDV (injetável em testes). */
  identidadesFdv?: PortaIdentidadesFdv;
  /** Paridade ADR 0090: chave mestra `MACUXIERP_CHAVE_IA` (32 bytes) para o cofre de provedores de IA. */
  chaveIa?: Buffer | null;
  /** Gerenciador do painel E-mail SMTP (`/v1/plataforma/smtp/*`) compartilhado com o setup inicial. */
  gerenciadorSetupSmtp?: GerenciadorSetupESmtp;
  /** T-0240: consulta CNPJ pré-cadastro na Receita (injetável em testes sem rede). */
  consultarCnpjAvulso?: ConsultarCnpjAvulsoFn;
}

interface Contexto {
  servico: ServicoPlataforma;
  contas: DependenciasContas;
  confirmacao: ConfirmacaoSenha;
  banco: BancoPlataformaComLogin;
  bancoTenant: BancoTenantPlataforma | undefined;
  relogio: Relogio;
  cronometro: () => number;
  cookieSeguro: boolean;
  chaveIa: Buffer | null;
  invalidarSessoes: InvalidacaoSessoesBko | undefined;
}

type Lido = { corpo: unknown; todosArquivos: Record<string, ArquivoRecebido[]> };

/** Sem dado do banco no erro: a tradução vale para todas as rotas do prefixo. */
export async function traduzido<R>(fn: () => Promise<R>): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    throw erroDaPlataforma(e);
  }
}

/** 403 `ORIGEM_RECUSADA` da escrita do portal sem o `CABECALHO_CSRF_CONFIG` (também no "Continuar", `sessao-situacao.ts`). */
export function exigirCsrf(req: FastifyRequest): void {
  if (ESCRITAS.has(req.method) && req.headers[CABECALHO_CSRF_CONFIG] !== '1') {
    throw new ErroApi(403, 'ORIGEM_RECUSADA', `Escrita do portal sem o cabeçalho ${CABECALHO_CSRF_CONFIG}`);
  }
}

async function sessaoDoPedido(req: FastifyRequest, reply: FastifyReply, c: Contexto): Promise<SessaoPlataformaLida | null> {
  const s = await c.servico.sessaoDoToken(req.cookies[COOKIE_CONFIG]);
  if (s) req.log = reply.log = req.log.child({ superadmin_id: s.superadmin_id });
  return s;
}

/**
 * Resposta do login do superadmin (`/v1/plataforma/auth/entrar` e, pela tela única, `/v1/auth/login` com o e-mail de superadmin): o
 * cookie `COOKIE_CONFIG` (Path=/v1/plataforma) e 200 `{ expira_em }` (a sessão), também com a senha temporária ou a
 * provisória (a troca pendente sai no `GET /v1/plataforma/auth/eu` e no 403 das outras rotas). `extra` entra no corpo
 * (o `destino` da tela única, `LoginResposta`).
 */
export function responderLoginPlataforma(reply: FastifyReply, r: LoginPlataforma, cookieSeguro: boolean, extra: Record<string, string> = {}) {
  return reply
    .setCookie(COOKIE_CONFIG, r.token, opcoesCookieSessao(PREFIXO_PLATAFORMA, cookieSeguro, r.expira_em))
    .header('cache-control', 'no-store')
    .send({
      expira_em: r.expira_em.toISOString(),
      ...extra,
      ...(r.desbloqueou ? { desbloqueou: true } : {}),
    });
}

/** Monta `/v1/plataforma/*` e devolve o serviço do superadmin (a tela única do `/v1/auth/login` e do esqueci usa o mesmo). */
export function montarPlataforma(
  app: FastifyInstance,
  d: DependenciasPlataformaApi,
  o: {
    auth: ConfigAuth;
    relogio: Relogio;
    cookieSeguro: boolean;
    cronometro?: () => number;
    esqueci: EsqueciMontado;
    cookieRefreshBko?: string;
    repoAuth?: Pick<RepositorioAuth, 'filiaisDoTenant'>;
    invalidarSessoes?: InvalidacaoSessoesBko;
  },
): ServicoPlataforma {
  // O serviço (sair, troca de senha) loga pelo log da app; as rotas dos plugins, pelo do pedido (request_id, superadmin_id).
  const servico = new ServicoPlataforma(comRetentativaEmDeadlock(d.banco, app.log), o.auth, o.relogio);
  const contas: DependenciasContas = {
    argon2: o.auth.argon2,
    envio: o.esqueci.envio,
    chaveIntegracao: d.chaveIntegracao ?? null,
    limites: d.limitesEnvioTemporaria ?? novosLimitesEnvioTemporaria(),
    relogio: o.relogio,
  };
  const c: Contexto = {
    servico,
    contas,
    confirmacao: d.confirmacaoSenha ?? new ConfirmacaoSenha(),
    banco: d.banco,
    bancoTenant: d.bancoTenant,
    relogio: o.relogio,
    cronometro: o.cronometro ?? (() => performance.now()),
    cookieSeguro: o.cookieSeguro,
    chaveIa: d.chaveIa ?? null,
    invalidarSessoes: o.invalidarSessoes,
  };
  const limite = d.limiteLogin ?? new LimitePorChave();
  const caminhoCookie = PREFIXO_PLATAFORMA;

  app.post(`${PREFIXO_PLATAFORMA}/auth/entrar`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      // Como a tela única (hotfix v0.3.16.1): o IP conta só as falhas; no limite, só a temporária válida entra.
      const ip = ipDoCliente(req, d.segredoBff);
      const agoraMs = o.relogio.agora().getTime();
      const porIp = limite.excedido(ip, agoraMs);
      const { email, senha } = EntrarPlataformaEntrada.parse(req.body);
      const r = await c.servico.entrar(email, senha, porIp.permitido ? undefined : () => erroMuitasTentativas(porIp.retry_after_s)).catch((e: unknown) => {
        if (e instanceof ErroApi && (e.status === 401 || e.status === 423)) limite.registrar(ip, agoraMs);
        throw e;
      });
      req.log = reply.log = req.log.child({ superadmin_id: r.superadmin_id });
      return responderLoginPlataforma(reply, r, c.cookieSeguro);
    }),
  );

  montarEsqueciPlataforma(app, d, o.esqueci, servico, o.relogio);

  // 45 A (ADR 0012 §1-A): o BKO abre o /config sem novo login. No /v1/auth (o refresh do BKO só vai para lá), com o
  // anti-CSRF do portal; a resposta é a do login do superadmin (o cookie COOKIE_CONFIG no Path=/v1/plataforma).
  if (o.cookieRefreshBko) {
    const cookieRefresh = o.cookieRefreshBko;
    app.post(CAMINHO_ENTRAR_PELO_BKO, async (req, reply) =>
      traduzido(async () => {
        exigirCsrf(req);
        const r = await c.servico.entrarPeloBko(req.cookies[cookieRefresh]);
        req.log = reply.log = req.log.child({ superadmin_id: r.superadmin_id });
        return responderLoginPlataforma(reply, r, c.cookieSeguro);
      }),
    );
  }

  app.post(`${PREFIXO_PLATAFORMA}/auth/sair`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (s) await c.servico.sair(s);
      return reply.clearCookie(COOKIE_CONFIG, { path: caminhoCookie }).status(204).send();
    }),
  );

  // T-0090 (ADR 0012 §7-A §3): cadastro, ativação e verificação do segundo fator TOTP / recuperação.
  const exigirChaveTotp = (): Buffer => {
    if (!d.chaveTotp) throw new ErroApi(503, 'TOTP_INDISPONIVEL', 'Autenticador temporariamente indisponível.');
    return d.chaveTotp;
  };

  app.post(`${PREFIXO_PLATAFORMA}${CAMINHOS_TOTP_PLATAFORMA.cadastrar}`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s) throw erros.naoAutenticado();
      if (s.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(s));
      const r = await c.servico.cadastrarTotp(s, exigirChaveTotp());
      return reply.header('cache-control', 'no-store').send(r);
    }),
  );

  app.post(`${PREFIXO_PLATAFORMA}${CAMINHOS_TOTP_PLATAFORMA.ativar}`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s) throw erros.naoAutenticado();
      if (s.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(s));
      const { codigo } = TotpAtivarEntrada.parse(req.body);
      const r = await c.servico.ativarTotp(s, exigirChaveTotp(), codigo);
      return reply.header('cache-control', 'no-store').send(r);
    }),
  );

  app.post(`${PREFIXO_PLATAFORMA}${CAMINHOS_TOTP_PLATAFORMA.segundoFator}`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const ip = ipDoCliente(req, d.segredoBff);
      const agoraMs = o.relogio.agora().getTime();
      const porIp = limite.excedido(ip, agoraMs);
      if (!porIp.permitido) throw erroMuitasTentativas(porIp.retry_after_s);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s) throw erros.naoAutenticado();
      if (s.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(s));
      const { codigo } = SegundoFatorEntrada.parse(req.body);
      const r = await c.servico.verificarSegundoFator(s, exigirChaveTotp(), codigo).catch((e: unknown) => {
        if (e instanceof ErroApi && (e.status === 401 || e.status === 423)) limite.registrar(ip, agoraMs);
        throw e;
      });
      return reply.header('cache-control', 'no-store').send(r);
    }),
  );

  app.get(`${PREFIXO_PLATAFORMA}/auth/eu`, async (req, reply) =>
    traduzido(async () => {
      const s = await sessaoDoPedido(req, reply, c);
      if (!s) throw erros.naoAutenticado();
      // v0.3.33: o e-mail do próprio superadmin ("Meu perfil"). Falha na leitura (função ainda não migrada, banco) não
      // derruba o /eu, só omite o campo; o log leva só o código do erro, nunca o e-mail.
      const email = await c.servico.emailDaSessao(s).catch((e: unknown) => {
        req.log.warn({ err_code: (e as { code?: unknown } | null)?.code ?? null }, 'email do superadmin: leitura falhou; campo omitido');
        return null;
      });
      const lido = EmailUsuario.safeParse(email);
      const contexto = s.segundo_fator_pendente
        ? null
        : await c.servico.contextoEmpresas(s).catch((e: unknown) => {
            req.log.warn({ err_code: (e as { code?: unknown } | null)?.code ?? null }, 'contexto de empresas do superadmin: leitura falhou; campo omitido');
            return null;
          });
      const foto = await c.servico.lerFotoPerfil(s).catch(() => null);
      const proximo_passo = decidirProximoPassoPlataforma(s);
      // T-0140-B: o perfil vigente (lido do banco com a sessão, a cada pedido) e as permissões de navegação dele.
      const eu: EuPlataforma = {
        superadmin: {
          id: s.superadmin_id,
          nome: s.nome,
          ...(lido.success ? { email: lido.data } : {}),
          perfil: s.perfil,
          ...(foto ? { foto_data_url: foto } : {}),
        },
        permissoes: [...permissoesDoPerfilPlataforma(s.perfil, s.matriz)],
        matriz: s.matriz,
        deve_trocar_senha: s.deve_trocar_senha,
        ...(s.motivo_troca ? { motivo_troca: s.motivo_troca } : {}),
        sessao_expira_em: s.expira_em.toISOString(),
        ...(contexto ? { empresa_ativa: contexto.empresa_ativa, empresas: contexto.empresas } : {}),
        ...(s.segundo_fator_pendente ? { segundo_fator_pendente: true } : {}),
        ...(s.totp_ativo ? { totp_ativo: true } : {}),
        ...(proximo_passo ? { proximo_passo } : {}),
        ...(d.planosAtivos ? { planos_ativos: true } : {}),
      };
      return reply.header('cache-control', 'no-store').send(EuPlataforma.parse(eu));
    }),
  );

  // T-0171 (migração 0127): foto de perfil do próprio superadmin no /plataforma.
  app.put(`${PREFIXO_PLATAFORMA}${CAMINHO_FOTO_PERFIL_PLATAFORMA}`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s || s.segundo_fator_pendente) throw erros.naoAutenticado();
      if (s.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(s));
      const entrada = FotoPerfilEntrada.parse(req.body);
      await c.servico.gravarFotoPerfil(s, entrada.foto_data_url);
      return reply.header('cache-control', 'no-store').status(204).send();
    }),
  );

  app.put(`${PREFIXO_PLATAFORMA}${CAMINHO_EMPRESA_ATIVA_PLATAFORMA}`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s || s.segundo_fator_pendente) throw erros.naoAutenticado();
      if (s.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(s));
      const { empresa_id } = EmpresaAtivaPlataformaEntrada.parse(req.body);
      const atualizado = await c.servico.definirEmpresaAtiva(s, empresa_id);
      return reply.header('cache-control', 'no-store').send(atualizado);
    }),
  );

  // Fase ERP-1A (Unificação Casca/Menu): emite JWT de acesso BKO curto (15 min, `sup: true`) para a empresa selecionada,
  // mantendo o cookie `COOKIE_CONFIG` isolado em `/v1/plataforma/*` (ADR 0012) e 100% de RLS em `/v1/<modulo>/*`.
  app.post(CAMINHO_TOKEN_EMPRESA_PLATAFORMA, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s || s.segundo_fator_pendente) throw erros.naoAutenticado();
      if (s.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(s));
      const { empresa_id } = TokenEmpresaPlataformaEntrada.parse(req.body ?? {});
      const sessao: SessaoPlataforma = { superadmin_id: s.superadmin_id, sessao_id: s.sessao_id };
      const alvo =
        empresa_id !== undefined
          ? await c.servico.resumoEmpresaParaToken(sessao, empresa_id)
          : (await c.servico.contextoEmpresas(sessao)).empresa_ativa;
      if (!alvo) throw erros.naoEncontrado('Empresa');
      if (alvo.situacao === 'encerrado') throw new ErroApi(403, 'EMPRESA_ENCERRADA', 'A empresa selecionada está encerrada.');
      if (!c.bancoTenant) throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Contexto de empresa indisponível.');
      const filiais = await c.bancoTenant.comTenant(alvo.id, async (tx) =>
        o.repoAuth
          ? (await o.repoAuth.filiaisDoTenant(tx)).map((f) => f.id)
          : (await tx.consultar<{ id: string }>('SELECT id FROM cadastros.filial_resumo ORDER BY nome, id')).map((f) => f.id),
      );
      const perfil = perfilNoTenantDaPlataforma(s.perfil, s.matriz);
      const { token } = emitirTokenAcesso(
        {
          usuario_id: s.superadmin_id,
          tenant_id: alvo.id,
          perfil,
          filial_ids: filiais,
          sessao_id: s.sessao_id,
          suporte: true,
        },
        o.auth.jwtSegredo,
        c.relogio.agora(),
        o.auth.acessoSegundos,
      );
      const corpo = TokenEmpresaPlataformaResposta.parse({
        token_acesso: token,
        expira_em_segundos: o.auth.acessoSegundos,
        empresa_id: alvo.id,
        perfil,
      });
      return reply.header('cache-control', 'no-store').send(corpo);
    }),
  );

  // REP (0119): Plataforma › Repositórios de programas — leitura aberta a qualquer membro autenticado da equipe
  // (mesma regra da 0119, independente da matriz de `integracao × ver`); escritas seguem no plugin (`integracao × editar`).
  app.get(`${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.listar}`, async (req, reply) =>
    traduzido(async () => {
      req.log = reply.log = req.log.child({ modulo: 'plataforma' });
      const lida = await sessaoDoPedido(req, reply, c);
      if (!lida || lida.segundo_fator_pendente) throw erros.naoAutenticado();
      if (lida.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(lida));
      const sessao = { superadmin_id: lida.superadmin_id, sessao_id: lida.sessao_id };
      const lista = await d.banco.comPlataforma(sessao, (tx) => listarProgramasPlataforma(tx));
      const corpo = await enriquecerVersoesProgramas(lista);
      return reply.send(corpo);
    }),
  );

  // Menu "Acesso" (v0.3.33, T-0140; perfis da T-0140-B): a equipe Macuxi ERP, só leitura. Na apps/api, como o /auth/eu: o superadmin é
  // identidade de plataforma, sem módulo no meio (ADR 0012 §1). Mesma ordem das rotas dos plugins: sessão (401), troca
  // de senha pendente (403 TROCAR_SENHA), perfil (403), transação de plataforma. A saída passa pelo contrato (dado fora dele = 500,
  // com só os caminhos na mensagem, nunca o nome nem o e-mail). no-store: a lista tem dado pessoal.
  app.get(`${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA.listar}`, async (req, reply) =>
    traduzido(async () => {
      req.log = reply.log = req.log.child({ modulo: 'plataforma' });
      const lida = await sessaoDoPedido(req, reply, c);
      if (!lida || lida.segundo_fator_pendente) throw erros.naoAutenticado();
      if (lida.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(lida));
      const sessao = { superadmin_id: lida.superadmin_id, sessao_id: lida.sessao_id };
      // Matriz da T-0140-B: `plataforma.equipe.ver` (os dois perfis); ambos veem o e-mail e só o superadmin vê o perfil
      // dos membros (a 0093 nem o devolve à consulta).
      exigirAcaoPlataforma(lida, { acao: 'plataforma.equipe.ver', metodo: 'GET' });
      const linhas = await c.servico.equipeListar(sessao);
      const vista = { verEmail: veEmailDaEquipe(lida.perfil), verPerfil: vePerfilDaEquipe(lida.perfil) };
      const r = EquipeMacuxi.safeParse({ usuarios: linhas.map((l) => usuarioEquipeDaLinha(l, vista)) });
      if (!r.success) throw new Error(`GET ${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA.listar} fora do contrato EquipeMacuxi: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}`);
      return reply.header('cache-control', 'no-store').send(r.data);
    }),
  );

  app.post(`${PREFIXO_PLATAFORMA}/auth/senha`, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const s = await sessaoDoPedido(req, reply, c);
      if (!s) throw erros.naoAutenticado();
      // Mesmo corpo e mesmos 400 da troca do tenant (erroSenhaNova); senha atual dispensada no motivo 'temporaria'.
      const { senha_atual, senha_nova } = CorpoTrocaSenha.parse(req.body);
      await c.servico.trocarSenha(s, senha_atual, senha_nova);
      return reply.status(204).send();
    }),
  );

  const vistas = new Set<string>();
  // A gestão da equipe (T-0140-B) e o Banco de Dados (ADR 0028) são da apps/api: fora de módulo de tenant.
  const pluginBancoDados = pluginBancoDadosPlataforma({
    banco: d.banco,
    ...(d.dbctl ? { dbctl: d.dbctl } : {}),
    chaveTotp: d.chaveTotp ?? null,
    confirmacaoSenha: c.confirmacao,
  });
  const identidadesFdv =
    d.identidadesFdv ??
    (process.env.MACUXIERP_FDV_URL && (process.env.MACUXIERP_CHAVE_IDENTIDADE || d.chaveIntegracao)
      ? criarClienteIdentidadesFdvHttp({
          baseUrl: process.env.MACUXIERP_FDV_URL,
          segredo: process.env.MACUXIERP_CHAVE_IDENTIDADE || d.chaveIntegracao!.toString('hex'),
        })
      : undefined);
  const pluginEmail = pluginEmailPlataforma({
    chaveMail: d.chaveMail ?? null,
    ...(d.verificarDominioResend ? { verificarDominioResend: d.verificarDominioResend } : {}),
    ...(d.provisionarSubdominioDns ? { provisionarSubdominioDns: d.provisionarSubdominioDns } : {}),
    ...(identidadesFdv ? { identidadesFdv } : {}),
  });
  const pluginContasUnificadas = pluginContasUnificadasPlataforma({
    ...(identidadesFdv ? { identidadesFdv } : {}),
  });
  const gerenciadorSmtp =
    d.gerenciadorSetupSmtp ??
    new GerenciadorSetupESmtp({
      setupDir: process.env.MACUXIERP_SETUP_DIR || '/etc/macuxi/erp',
      ...(d.dbctl ? { dbctl: d.dbctl } : {}),
      relogio: o.relogio,
    });
  const pluginSmtp = pluginSmtpPlataforma({ gerenciador: gerenciadorSmtp });
  const pluginReceitaAvulsa = pluginReceitaAvulsaPlataforma({
    ...(d.consultarCnpjAvulso ? { consultarCnpjAvulso: d.consultarCnpjAvulso } : {}),
  });
  for (const plugin of [...d.plugins, pluginEquipePlataforma(), pluginPerfisPlataforma(), pluginProgramasPlataforma(), pluginBancoDados, pluginEmail, pluginContasUnificadas, pluginSmtp, pluginReceitaAvulsa, pluginExcluirEmpresaPlataforma()]) {
    for (const rota of plugin.rotas) {
      const id = `${rota.metodo} ${rota.caminho}`;
      if (vistas.has(id)) throw new Error(`plataforma: rota ${id} montada por dois plugins`);
      // ADR 0024 §3: a senha é conferida só na transação única; a rota por etapa a pularia (o plugin montado sem o
      // `definirPluginPlataforma` não passa pela validação do SDK, então a API recusa de novo aqui)
      if ((rota.confirmarSenha || rota.confirmarSenhaAoTrocarEmail) && (rota.transacoes === 'por_etapa' || rota.transacoes === 'sem_transacao')) {
        const rotulo = rota.transacoes === 'por_etapa' ? 'por etapa' : 'sem transação';
        throw new Error(`plataforma: rota ${rotulo} ${id} com confirmação de senha`);
      }
      if (rota.transacoes === 'por_etapa' && !d.bancoTenant) throw new Error(`plataforma: rota por etapa ${id} sem o bancoTenant na API`);
      vistas.add(id);
      app.route({ method: rota.metodo, url: `${PREFIXO_PLATAFORMA}${rota.caminho}`, handler: (req, reply) => traduzido(() => executarRotaPlataforma(req, reply, rota, c)) });
    }
  }
  return servico;
}

// `POST /v1/plataforma/auth/esqueci` (T-0076), com o anti-CSRF antes de tudo. Ordem e regras: auth/esqueci.ts.
function montarEsqueciPlataforma(app: FastifyInstance, d: DependenciasPlataformaApi, e: EsqueciMontado, servico: ServicoPlataforma, relogio: Relogio): void {
  const apos = envioAposResposta(e.envio);
  app.post(CAMINHOS_ESQUECI_SENHA.plataforma, apos.opcoes, async (req, reply) =>
    traduzido(async () => {
      exigirCsrf(req);
      const agoraMs = relogio.agora().getTime();
      limitarEsqueciPorIp(e.limites, ipDoCliente(req, d.segredoBff), agoraMs);
      const { email, email_recuperacao, data_nascimento } = PedirSenhaTemporariaPlataformaEntrada.parse(req.body);
      const extra =
        email_recuperacao !== undefined || data_nascimento !== undefined
          ? {
              ...(email_recuperacao !== undefined ? { email_recuperacao } : {}),
              ...(data_nascimento !== undefined ? { data_nascimento } : {}),
            }
          : undefined;
      return apos.responder(req, reply, e.envio ? await servico.esqueci(email, req.log, extra) : await servico.esqueciSemEnvio(req.log));
    }),
  );
}

async function executarRotaPlataforma(req: FastifyRequest, reply: FastifyReply, rota: RotaPlataforma, c: Contexto) {
  req.log = reply.log = req.log.child({ modulo: 'plataforma' });
  const inicio = c.cronometro();
  exigirCsrf(req);
  const lida = await sessaoDoPedido(req, reply, c);
  if (lida?.deve_trocar_senha) return reply.status(403).send(corpoTrocarSenha(lida));
  // T-0090 (ADR 0012 §7-A): sessão da classe "fator" não acessa nenhuma rota de negócio (401).
  if (lida?.segundo_fator_pendente) throw erros.naoAutenticado();
  // T-0140-B: o perfil vigente (lido com a sessão, neste pedido) autoriza a ação antes do arquivo, do corpo, da
  // Idempotency-Key e de qualquer transação; a função SQL revalida (MXS13).
  if (lida) exigirAcaoPlataforma(lida, rota);
  const sessao = lida && { superadmin_id: lida.superadmin_id, sessao_id: lida.sessao_id };
  // O multipart só é lido com sessão (não aceita bytes de quem não entrou) e antes de qualquer transação (não segura
  // conexão enquanto o arquivo sobe), como no BKO.
  if (rota.multipart && !sessao) throw erros.naoAutenticado();
  const agora = c.relogio.agora();
  // ADR 0024 §3 (T-0143): depois da sessão e do perfil, a senha sai do corpo (400 sem ela) e a tentativa conta no
  // limite do superadmin (429); ela é conferida já na transação da rota, antes do corpo da rota e do `executar`.
  // A recusa (429 aqui; 400 depois do rollback da rota) vai à auditoria numa transação própria e curta (0105).
  let senha: string | null = null;
  let senhaRecusada = false;
  let lido: Lido;
  const recusar = (motivo: MotivoSenhaRecusada) =>
    sessao ? auditarRecusa(c.banco, sessao, { motivo, acao: rota.acao, request_id: req.id }, req.log) : Promise.resolve();
  if (rota.confirmarSenha) {
    if (!sessao) throw erros.naoAutenticado();
    const p = await c.confirmacao.preparar(req.body, sessao.superadmin_id, agora.getTime(), recusar);
    senha = p.senha;
    lido = { corpo: p.corpo, todosArquivos: {} };
  } else if (rota.confirmarSenhaAoTrocarEmail) {
    // T-0165 (RN-CORE-56): só o editar que traz `email` pede a senha; ela sai do corpo e conta no mesmo limite.
    if (!sessao) throw erros.naoAutenticado();
    const p = separarSenhaConfirmacao(req.body);
    if (p.senha !== null) senha = (await c.confirmacao.preparar({ senha: p.senha }, sessao.superadmin_id, agora.getTime(), recusar)).senha;
    lido = { corpo: p.corpo, todosArquivos: {} };
  } else {
    lido = rota.multipart ? await lerMultipart(req, rota.multipart) : { corpo: req.body, todosArquivos: {} };
  }
  if (rota.transacoes === 'por_etapa') return executarPorEtapa(req, reply, rota, c, { sessao, lido, agora, inicio });
  if (rota.transacoes === 'sem_transacao') return executarSemTransacao(req, reply, rota, c, { sessao, lido, agora });
  const contas = sessao ? new ContasDoPedido(c.contas, sessao.superadmin_id) : null;
  const resultado = await executarPlataforma({
    sessao,
    banco: comRetentativaEmDeadlock(c.banco, req.log),
    executar: async (tx, sessao) => {
      contas?.novaTentativa();
      const ctx: ContextoPlataforma = {
        sessao,
        tx,
        request_id: req.id,
        agora,
        log: req.log,
        ...(contas ? { contas } : {}),
        ...(lida ? { ator: { perfil: lida.perfil, matriz: lida.matriz } } : {}),
        chaveIa: c.chaveIa,
        // A 0033 grava a auditoria do portal dentro de cada função (autor = superadmin_id); o papel de plataforma não
        // tem INSERT em plataforma.auditoria. Rota que precisar auditar à parte pede função nova na lista fechada (ADR).
        auditar: () => Promise.reject(new Error('plataforma: a auditoria do portal é gravada pelas funções da 0033')),
      };
      if (senha !== null) {
        const conferida = rota.confirmarSenhaAoTrocarEmail
          ? c.confirmacao.conferir(tx, senha).catch((erro: unknown) => {
              throw erro instanceof ErroApi ? erroSenhaConfirmacaoNaoConfere() : erro;
            })
          : c.confirmacao.conferir(tx, senha);
        await conferida.catch((erro: unknown) => {
          // só o 400 da senha que não confere; erro do banco (MXS01 etc.) segue o caminho normal, sem auditoria
          senhaRecusada = erro instanceof ErroApi;
          throw erro;
        });
      }
      const e = entradaDaChamada(req, rota, lido);
      const chave = rota.idempotencia ? chaveDoPedido(e.cabecalhos, rota.idempotencia) : null;
      if (!chave) return { resposta: await rota.executar(ctx, e), repetida: false };
      return executarIdempotentePlataforma(tx, { chave, rota: `${rota.metodo} ${PREFIXO_PLATAFORMA}${rota.caminho}`, hash_corpo: hashDoPedido(e) }, () => rota.executar(ctx, e));
    },
  }).catch(async (erro: unknown) => {
    // O 400 desfez a transação da rota; a recusa vai numa transação nova (depois do rollback) e o 400 sai igual.
    if (senhaRecusada) await recusar('senha');
    throw erro;
  });
  // Depois do COMMIT: os e-mails da porta das contas (senha temporária, boas-vindas, aviso ao e-mail antigo)
  // e invalidação imediata do cache de inatividade das sessões BKO afetadas (2A-03).
  if (!resultado.repetida) {
    contas?.despachar(req.log);
    invalidarCacheAposRotaPlataforma(c.invalidarSessoes, rota, req.params);
  }
  const resposta = rota.confirmarSenha || senha !== null ? { ...resultado.resposta, cabecalhos: { ...resultado.resposta.cabecalhos, ...CABECALHOS_CONFIRMAR_SENHA } } : resultado.resposta;
  return responder(reply, resposta, resultado.repetida);
}

const ACOES_INVALIDAM_TENANT = new Set<string>([
  'plataforma.empresa.situacao',
  'plataforma.empresa.excluir',
  'plataforma.admin.redefinir_senha',
  'plataforma.empresa.zerar',
]);

const ACOES_INVALIDAM_USUARIO = new Set<string>([
  'plataforma.usuario.inativar',
  'plataforma.usuario.excluir',
  'plataforma.usuario.redefinir_senha',
  'plataforma.usuario.editar',
]);

const ACOES_INVALIDAM_TODOS = new Set<string>([
  'plataforma.contas.inativar',
  'plataforma.contas.editar',
]);

function invalidarCacheAposRotaPlataforma(invalidar: InvalidacaoSessoesBko | undefined, rota: RotaPlataforma, paramsBrutos: unknown): void {
  if (!invalidar || rota.metodo === 'GET') return;
  const params = (paramsBrutos ?? {}) as Record<string, string | undefined>;
  if (ACOES_INVALIDAM_TENANT.has(rota.acao)) {
    if (params.id) invalidar.esquecerTenant(params.id);
    else invalidar.esquecerTodos();
    return;
  }
  if (ACOES_INVALIDAM_USUARIO.has(rota.acao)) {
    if (params.usuario) invalidar.esquecerUsuario(params.usuario);
    else if (params.id) invalidar.esquecerTenant(params.id);
    else invalidar.esquecerTodos();
    return;
  }
  if (ACOES_INVALIDAM_TODOS.has(rota.acao)) {
    invalidar.esquecerTodos();
  }
}

/**
 * Rota por etapa (carga do portal, T-0058): sem transação em volta e sem Idempotency-Key. O prazo (`tempoMaximoMs`)
 * conta desde o pedido, como no BKO: estourado na leitura do arquivo é 503 antes de qualquer transação; depois, vale
 * para a transação de tenant.
 */
async function executarPorEtapa(
  req: FastifyRequest,
  reply: FastifyReply,
  rota: RotaPlataforma,
  c: Contexto,
  p: { sessao: { superadmin_id: string; sessao_id: string } | null; lido: Lido; agora: Date; inicio: number },
) {
  // Mesmo critério do multipart: sem sessão, 401 antes de ler o corpo (senão o Zod do corpo responderia 400).
  if (!p.sessao) throw erros.naoAutenticado();
  const limite = rota.tempoMaximoMs;
  if (p.sessao && limite !== undefined && c.cronometro() - p.inicio > limite) throw erros.tempoEsgotado(Math.round(limite / 1000));
  const e = entradaDaChamada(req, rota, p.lido);
  const resposta = await executarPlataformaPorEtapa({
    sessao: p.sessao,
    banco: comRetentativaEmDeadlock(c.banco, req.log),
    // Montagem garante o bancoTenant quando há rota por etapa.
    // A etapa de tenant vira a transação corrente (ADR 0025 §5: a porta da hierarquia na carga do portal).
    bancoTenant: bancoComTransacaoCorrente(c.bancoTenant!, { request_id: req.id, agora: p.agora }),
    tenantDaRota: e.params.id ?? '',
    request_id: req.id,
    agora: p.agora,
    ...(limite === undefined
      ? {}
      : { prazoTenant: (tx: Transacao) => transacaoComPrazo(tx, { restanteMs: limite - (c.cronometro() - p.inicio), limiteRotaMs: limite }, c.cronometro) }),
    executar: (ctx) => rota.executar(ctx, e),
  });
  return responder(reply, resposta, false);
}

/**
 * Rota sem transação envolvente (ex.: `/v1/plataforma/banco/*`): evita segurar conexão do pool `macuxierp_config` /
 * `macuxierp_app` aberta durante chamadas longas ao `dbctl`. A própria rota abre transações curtas via `c.comPlataforma`.
 */
async function executarSemTransacao(
  req: FastifyRequest,
  reply: FastifyReply,
  rota: RotaPlataforma,
  c: Contexto,
  p: { sessao: { superadmin_id: string; sessao_id: string } | null; lido: Lido; agora: Date },
) {
  if (!p.sessao) throw erros.naoAutenticado();
  const e = entradaDaChamada(req, rota, p.lido);
  const resposta = await executarPlataformaSemTransacao({
    sessao: p.sessao,
    banco: comRetentativaEmDeadlock(c.banco, req.log),
    request_id: req.id,
    agora: p.agora,
    log: req.log,
    executar: (ctx) => rota.executar(ctx, e),
  });
  return responder(reply, resposta, false);
}

const semGuarda = (r: RespostaRota) => /no-store/i.test(r.cabecalhos?.['cache-control'] ?? '');

/**
 * Idempotency-Key do portal pelas funções da 0033 (na mesma transação da rota: se a rota falha, a reserva some junto).
 * Concluída com corpo = repete; concluída sem corpo (SQL NULL, resposta `no-store`) = 409; outro corpo ou em andamento = 409.
 */
async function executarIdempotentePlataforma(
  tx: Transacao,
  p: { chave: string; rota: string; hash_corpo: string },
  executar: () => Promise<RespostaRota>,
): Promise<{ resposta: RespostaRota; repetida: boolean }> {
  const [r] = await tx.consultar<{ situacao: string; status: number | null; resposta: unknown; sem_corpo: boolean }>(
    'SELECT situacao, status, resposta, resposta IS NULL AS sem_corpo FROM plataforma.idem_plataforma_reservar($1, $2, $3)',
    [p.chave, p.rota, p.hash_corpo],
  );
  switch (r?.situacao) {
    case 'nova':
      break;
    case 'concluida':
      if (r.sem_corpo || r.status === null) throw erroIdempotencia('jaAtendido');
      return { resposta: { status: r.status, corpo: r.resposta }, repetida: true };
    case 'conflito':
      throw erroIdempotencia('outroPedido');
    default:
      throw erroIdempotencia('emAndamento');
  }
  const resposta = await executar();
  // Corpo JSON (jsonb; `undefined` vira o JSON null, que repete); resposta no-store fica SQL NULL (nunca guarda senha).
  const corpo = semGuarda(resposta) ? null : JSON.stringify(resposta.corpo ?? null);
  await tx.consultar('SELECT plataforma.idem_plataforma_concluir($1, $2, $3, $4::jsonb)', [p.chave, p.rota, resposta.status ?? 200, corpo]);
  return { resposta, repetida: false };
}
