/**
 * Registro dos módulos montados na API (T-0029) e dependências de produção numa função só (T-0042, achado A-06 da
 * T-0008). Desenho e regras: `docs/desenho/T-0002.md` (§2, "Integração de plataforma da F1", item "Registro dos módulos").
 */
import {
  criarConsultaParaFaturamento,
  criarConsultaParaFiscal,
  criarConsultaCnpjParaCore,
  criarConsultaParaPedido,
  criarPluginCadastros,
  criarPluginPlataformaCadastros,
  criarPluginPlataformaCadastrosZerar,
  criarProjecaoVendedor,
  criarResolvedorChaveErp,
  criarRotasApiRest as criarRotasApiRestCadastros,
  fontesHttp,
  repositoriosSql,
  rotasEntrada,
  type Dependencias as DependenciasCadastros,
  type DependenciasZeragemPlataforma,
  type PortaCertificados,
} from '@macuxierp/cadastros/api';
import {
  avisosA1MaisRecentes,
  criarPluginCore,
  criarPluginPlataformaCore,
  criarPortaA1,
  criarPortaHierarquia,
  LeitorPfxTls,
  RepositorioCoreSql,
  RepositorioPlataformaSql,
  type DependenciasCore,
  type RepositorioCore,
} from '@macuxierp/core/api';
import type { OuvinteUsuarioGravado, PortaHierarquia } from '@macuxierp/core/contracts';
import {
  consultaTitulosPedido,
  criarConsultaNfeProducao,
  criarPluginFaturamento,
  criarUsosPedidosFaturamento,
  repositoriosSql as repositoriosFaturamento,
  rotasApiRest as rotasApiRestFaturamento,
  type ConsultaA1Ativo,
  type DependenciasFaturamento,
  type LogFaturamento,
} from '@macuxierp/faturamento/api';
import { criarCalculoFiscal, criarPluginFiscal } from '@macuxierp/fiscal/api';
import {
  criarPluginIntegracaoFdv,
  criarPluginPlataformaIntegracaoFdv,
  rotasApiRest as rotasApiRestIntegracaoFdv,
} from '@macuxierp/integracao-fdv/api';
import { criarEmissorNFe } from '@macuxierp/nfe-emissor';
import {
  criarAposZerarPedidosSql,
  criarConsultaParaFaturar,
  criarPluginPedido,
  criarPluginPlataformaPedidoZerar,
  criarRotasApiRest as criarRotasApiRestPedido,
  dependenciasDeProducao as dependenciasPedido,
  type Dependencias as DependenciasPedido,
  type LogPedido,
} from '@macuxierp/pedido/api';
import {
  armazenamentoIndisponivel,
  criarEvento,
  definirPlugin,
  ErroApi,
  MODULOS,
  relogioDoSistema,
  type Banco,
  type BancoPlataformaComLogin,
  type ManifestoModulo,
  type Outbox,
  type PluginModulo,
  type PluginPlataforma,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, FilaDeTrabalhosPg, IdempotenciaPg, LicencasPg, OutboxPg } from '@macuxierp/platform-sdk/pg';
import { noTenantCorrente, transacaoCorrente } from '@macuxierp/platform-sdk/transacao-corrente';
import type { DependenciasApp, DependenciasSetupApp } from './app';
import { RepositorioAuthPg } from './auth/repositorio-pg';
import { gerarHashSenha } from './auth/senha';
import { CONFIG_AUTH_PADRAO } from './auth/servico';
import { AutenticadorApiRest, PortaCredencialApiRestPg } from './api-rest';
import { AutenticadorEntrada } from './entrada/autenticacao';
import { PortaCredencialEntradaPg } from './entrada/porta-pg';
import { criarPluginPlataformaEntrada } from './entrada/portal';
import type { ConfigApi, ConfigEmailRuntime } from './config';
import { ContasBkoDaApi } from './contas-bko';
import { criarEnvioEmail, criarEnvioEmailDinamico, emailDisponivel } from './email/porta';
import { criarPluginPlataformaApiRest } from './plataforma/api-rest';
import { criarClienteDbctl, type ClienteDbctl } from './plataforma/dbctl-cliente';
import { dependenciasZeragemProducao } from './plataforma/portas-zeragem';
import type { GerenciadorSetupESmtp } from './setup/estado';

/** @deprecated use o de @macuxierp/platform-sdk */
export { armazenamentoIndisponivel } from '@macuxierp/platform-sdk';

export type EntradaModulo = PluginModulo | ManifestoModulo;

export class RegistroModulosInvalido extends Error {
  override readonly name = 'RegistroModulosInvalido';
}

const ehPlugin = (e: EntradaModulo): e is PluginModulo => 'manifesto' in e;

export function registrarModulos(entradas: readonly EntradaModulo[]): readonly PluginModulo[] {
  const porId = new Map<string, PluginModulo>();
  for (const e of entradas) {
    const plugin = ehPlugin(e) ? e : definirPlugin(e, []);
    const id = plugin.manifesto.id;
    if (!(MODULOS as readonly string[]).includes(id)) throw new RegistroModulosInvalido(`módulo "${id}" fora da v1`);
    if (porId.has(id)) throw new RegistroModulosInvalido(`módulo "${id}" montado duas vezes`);
    porId.set(id, plugin);
  }
  for (const p of porId.values()) {
    const falta = p.manifesto.depende.filter((dep) => !porId.has(dep));
    if (falta.length) throw new RegistroModulosInvalido(`${p.manifesto.id} depende de ${falta.join(', ')}, que não está montado`);
  }
  return Object.freeze(MODULOS.flatMap((id) => porId.get(id) ?? []));
}

/** A1 válido da filial para o cadastros (consulta de IE, RN-CORE-06), pela porta pública do core, na transação da rota. */
export function certificadosDoCore(repo: RepositorioCore): PortaCertificados {
  return {
    async filialTemA1Valido(tx, filialId, agora) {
      const porta = criarPortaA1({ repo, noTenant: (fn) => fn(tx), agora: () => agora });
      return (await porta.a1ValidoDaFilial(filialId)).valido;
    },
  };
}

/**
 * `ConsultaA1Ativo` do faturamento (RN-CORE-06) sobre a porta pública do core, na transação da rota (`noTenant: fn => fn(tx)`).
 * Só o veredito sobre os metadados (`valido_de`, `valido_ate`, `ativo`): a API nunca decifra o A1 (ADR 0005 item 4).
 */
export function a1AtivoDoCore(repo: RepositorioCore, agora?: () => Date): ConsultaA1Ativo {
  return {
    temA1Ativo: (tx, filial_id) => criarPortaA1({ repo, noTenant: (fn) => fn(tx), ...(agora ? { agora } : {}) }).a1ValidoDaFilial(filial_id),
  };
}

/**
 * `PortaHierarquia` do core (ADR 0025 §5, RN-CORE-45 a 47) para cadastros e pedido: como a `PortaA1`, roda na transação de
 * quem chama, que a apps/api põe como corrente (`naTransacao`) em volta do `executar` da rota e da etapa de tenant do portal.
 */
export function hierarquiaDoCore(repo: RepositorioCore): PortaHierarquia {
  return criarPortaHierarquia({ repo, noTenant: noTenantCorrente });
}

/**
 * Projeção do vendedor do cadastros como ouvinte do core (ADR 0025 §5.2, RN-CORE-46, RN-CAD-21), na transação da gravação do
 * usuário: o `contexto()` entrega a transação corrente e publica na outbox da rota, com o autor e o `request_id` dela. Só
 * `cadastros.vendedor.*` (o ouvinte publica em nome do cadastros dentro da rota do core).
 */
export function projecaoVendedorNoCore(o: { repositorios: DependenciasCadastros['repositorios']; hierarquia: PortaHierarquia }): OuvinteUsuarioGravado {
  return criarProjecaoVendedor({
    repositorios: o.repositorios,
    hierarquia: o.hierarquia,
    contexto() {
      const c = transacaoCorrente();
      return {
        tx: c.tx,
        async publicar(e) {
          if (!e.nome.startsWith('cadastros.vendedor.')) throw new Error(`projeção do vendedor publicando evento fora dela: ${e.nome}`);
          if (!c.outbox) throw new Error('projeção do vendedor fora de uma rota do BKO (sem a outbox da rota)');
          const evento = criarEvento({ ...e, tenant_id: c.tenant_id, ator: c.ator, request_id: c.request_id }, c.agora);
          return { ...evento, versao: await c.outbox.gravar(c.tx, evento) };
        },
      };
    },
  });
}

/**
 * RN-FAT-04 e regra 7: emissão (e reenvio) em filial de PRODUÇÃO fiscal recusada com 422 antes de reservar o número, até a T-0046 (transporte
 * real homologado). Constante de propósito, sem variável de ambiente: ligar a produção é mudança de código, por PR, na T-0046.
 */
export const EMISSAO_PRODUCAO_HABILITADA = false;

/** Sem log (testes que não passam um): descarta. Em produção o `main.ts` passa o pino da API. */
const SEM_LOG: LogPedido = { info: () => undefined, warn: () => undefined };

/**
 * `LogFaturamento` sobre o log da API: uma linha `warn` por ocorrência (geração de título pendente, leitura da bandeira que falhou), com
 * `modulo` e só o que o faturamento manda (ids, códigos e motivo de regra; nunca dado pessoal, regra 8).
 */
export function logFaturamentoDe(log: LogPedido = SEM_LOG): LogFaturamento {
  return (e) => log.warn({ modulo: 'faturamento', ...e }, e.evento);
}

/**
 * Dependências de produção do faturamento na API (README do faturamento, "O que o apps/api e o apps/worker ligam"): repositórios SQL, a
 * consulta do pedido, a de cadastros (#165), o cálculo do fiscal (emitente pela `criarConsultaParaFiscal` do cadastros, #189), o emissor
 * só para `montar` e o veredito do A1 pelo core. SEM `lerA1` e sem assinatura: o tipo `DependenciasFaturamento` não os aceita (ADR 0005
 * item 4); quem assina é o worker.
 */
function dependenciasFaturamento(o: {
  repos: ReturnType<typeof repositoriosFaturamento>;
  repoCore: RepositorioCore;
  repositoriosCadastros: DependenciasCadastros['repositorios'];
  log?: LogPedido;
}): DependenciasFaturamento {
  const { repos } = o;
  const cadastros = criarConsultaParaFaturamento(o.repositoriosCadastros);
  // RN-CORE-47 (T-0151): o vendedor lê só a própria carteira de notas, gerente e supervisor a equipe; a tradução usuário -> vendedor é a do pedido
  const { vendedorDoUsuario, vendedoresDosUsuarios } = criarConsultaParaPedido(o.repositoriosCadastros);
  return {
    emissor: criarEmissorNFe(),
    pedidos: repos.pedidos,
    situacao: criarConsultaParaFaturar(),
    cadastros,
    calculo: criarCalculoFiscal({ emitentes: criarConsultaParaFiscal(o.repositoriosCadastros) }),
    ambiente: repos.ambiente,
    notas: repos.notas,
    eventos: repos.eventos,
    certificado: a1AtivoDoCore(o.repoCore),
    titulos: repos.titulos,
    configuracao: repos.configuracao,
    contingencia: repos.contingencia,
    escopo: { hierarquia: hierarquiaDoCore(o.repoCore), vendedorDoUsuario, vendedoresDosUsuarios },
    log: logFaturamentoDe(o.log),
    emissaoProducaoHabilitada: EMISSAO_PRODUCAO_HABILITADA,
  };
}

export interface DependenciasModulos {
  core: DependenciasCore;
  /** Padrão: adaptador SQL, fontes HTTP reais e o A1 pela porta do core. Os testes trocam o que precisarem. */
  cadastros?: Partial<DependenciasCadastros>;
  /**
   * Padrão (T-0016, R-20261121-234202): `dependenciasDeProducao` do pedido (adaptador SQL, com a nota em aberto e os títulos
   * do faturamento) sobre a `criarConsultaParaPedido` do cadastros com os mesmos repositórios do cadastros.
   */
  pedido?: Partial<DependenciasPedido>;
  /** Padrão: `dependenciasFaturamento` (SQL, cadastros, fiscal, emissor e o A1 pelo core). Os testes trocam o que precisarem. */
  faturamento?: Partial<DependenciasFaturamento>;
  /** Log dos módulos que recebem um (pedido e faturamento): o pino da API. Só ids e códigos (regra 8). Sem ele, o módulo não loga. */
  log?: LogPedido;
}

/**
 * Dependências do cadastros com os padrões de produção (adaptador SQL, fontes HTTP reais e o A1 pela porta do core), sobre
 * o que o chamador trocar. O `montarDependenciasProducao` monta uma vez e entrega o mesmo objeto ao plugin do BKO e ao de
 * plataforma (carga do portal `/config`, T-0058): o que vale num vale no outro.
 */
export function dependenciasCadastros(repoCore: RepositorioCore, parcial: Partial<DependenciasCadastros> = {}): DependenciasCadastros {
  return {
    repositorios: parcial.repositorios ?? repositoriosSql,
    fontes: parcial.fontes ?? fontesHttp(),
    certificados: parcial.certificados ?? certificadosDoCore(repoCore),
    // ADR 0025 §5: escopo da equipe e carteira (sem a porta, 503), vendedor novo da carga como usuário sem acesso
    hierarquia: parcial.hierarquia ?? hierarquiaDoCore(repoCore),
    ...(parcial.usoCadastros ? { usoCadastros: parcial.usoCadastros } : {}),
  };
}

function dependenciasPedidoProducao(o: {
  repositoriosCadastros: DependenciasCadastros['repositorios'];
  reposFaturamento: ReturnType<typeof repositoriosFaturamento>;
  hierarquia?: PortaHierarquia;
  log?: LogPedido;
}): DependenciasPedido {
  // P-2: nota em aberto bloqueia o cancelamento do pedido (a porta inversa vem do faturamento, `notaEmAbertoSql`). RN-PED-04: o saldo
  // aberto do cliente vem dos títulos do faturamento (produção ou `conta_como_real`, titulos.md).
  // RN-PED-02 (#210, #222): a porta do faturamento entrega também `notasAutorizadas`, usada pelo pedido sem ler tabela de outro schema.
  return {
    ...dependenciasPedido(criarConsultaParaPedido(o.repositoriosCadastros), {
      notas: o.reposFaturamento.notaEmAberto,
      titulos: consultaTitulosPedido(o.reposFaturamento.titulos),
      resolvedorChaves: criarResolvedorChaveErp(o.repositoriosCadastros),
      ...(o.log ? { log: o.log } : {}),
    }),
    // ADR 0025 §5.4: retrato do trio (RN-CAD-22) e escopo da equipe (RN-CORE-47)
    ...(o.hierarquia ? { hierarquia: o.hierarquia } : {}),
  };
}

export interface DependenciasApiRestModulos {
  cadastros: Pick<DependenciasCadastros, 'repositorios' | 'hierarquia'>;
  pedido: DependenciasPedido;
}

/**
 * Reúne as rotas da API REST Central (`/v1/...`, T-0168 Fase 3F, ADR 0027) dos 4 módulos publicadores:
 * - `cadastros`: 10 recursos de cadastros + `/produtos/:id/unidades` + `/lotes`, `/cursores`, `/sinal`;
 * - `pedido`: `/pedidos`, `/pedidos/:id`, `/pedidos/:id/retorno`, `/pedidos/:id/cancelar`;
 * - `faturamento`: `/titulos` (+ `/baixas`) e `/notas-fiscais` (estritamente somente leitura + 405, RN-INF-19);
 * - `integracao-fdv`: `/pre-cadastros`.
 */
export function montarRotasApiRest(d: DependenciasApiRestModulos): readonly RotaApiRest[] {
  return Object.freeze<RotaApiRest[]>([
    ...criarRotasApiRestCadastros({
      repositorios: d.cadastros.repositorios,
      ...(d.cadastros.hierarquia ? { hierarquia: d.cadastros.hierarquia } : {}),
    }),
    ...criarRotasApiRestPedido(d.pedido),
    ...rotasApiRestFaturamento,
    ...rotasApiRestIntegracaoFdv,
  ]);
}

export function montarModulos(d: DependenciasModulos): readonly PluginModulo[] {
  const depsCadastros = dependenciasCadastros(d.core.repo, d.cadastros);
  const repositoriosCadastros = depsCadastros.repositorios;
  const cadastros = criarPluginCadastros(depsCadastros);
  const hierarquia = depsCadastros.hierarquia;
  const reposFaturamento = repositoriosFaturamento({ outbox: new OutboxPg() });
  const faturamento = { ...dependenciasFaturamento({ repos: reposFaturamento, repoCore: d.core.repo, repositoriosCadastros, ...(d.log ? { log: d.log } : {}) }), ...d.faturamento };
  const pedido = criarPluginPedido({
    ...dependenciasPedidoProducao({
      repositoriosCadastros,
      reposFaturamento,
      ...(hierarquia ? { hierarquia } : {}),
      ...(d.log ? { log: d.log } : {}),
    }),
    ...d.pedido,
  });
  // ADR 0025 §5.2: o cadastros projeta o vendedor na mesma transação de toda gravação de usuário do core
  const ouvintesUsuario = [...(d.core.ouvintesUsuario ?? [])];
  if (hierarquia) ouvintesUsuario.push(projecaoVendedorNoCore({ repositorios: repositoriosCadastros, hierarquia }));
  // Fiscal: `/v1/fiscal/regras` e `/v1/fiscal/catalogo` (T-0127), SQL na transação do tenant.
  // Integração FDV no BKO do tenant: só leitura (ADR 0013 §6); a escrita é do portal `/config` (`pluginsPlataforma`).
  return registrarModulos([criarPluginCore({ ...d.core, ouvintesUsuario }), cadastros, pedido, criarPluginFaturamento(faturamento), criarPluginFiscal(), criarPluginIntegracaoFdv()]);
}

export interface EntradaProducao {
  /** `BancoPg` sobre o pool da API, no papel `macuxierp_app` (o `main.ts` confere o papel antes). */
  banco: Banco;
  /** Chave mestra do A1 (ADR 0005), lida do secret do servidor; nunca vai para log. */
  chaveA1: Buffer;
  /**
   * Chave mestra das credenciais do conector (`MACUXIERP_CHAVE_INTEGRACAO`, versão 1), lida pelo `lerConfigApi`; nunca vai para
   * log. Serve só às rotas do portal (`pluginsPlataforma`, ADR 0013); ver `ConfigApi.chaveIntegracao`.
   */
  chaveIntegracao?: Buffer | null;
  /** `MACUXIERP_PEPPER_ENTRADA` (`ConfigApi.pepperEntrada`); sem ele a `/entrada/v1` fica montada e responde 503. */
  pepperEntrada?: Buffer | null;
  /**
   * `email` (T-0076): sem ele, ou `desligado`, o "Esqueci a senha" segue montado com o 202 neutro, sem gravar nem enviar
   * (a situação diz indisponível).
   */
  config: Pick<ConfigApi, 'versao' | 'jwtSegredo' | 'cookieSeguro' | 'segredoBff'> & Partial<Pick<ConfigApi, 'email' | 'chaveTotp' | 'chaveMail' | 'chaveIa' | 'planosAtivos' | 'dbctlSocket'>>;
  /** Pino da API para o log dos módulos (o `main.ts` cria; os testes passam um com destino em memória). */
  log?: LogPedido;
  /**
   * Banco do portal `/config` (ADR 0012). Padrão: `banco.plataforma()` quando o `banco` é um `BancoPg` (mesmo pool, papel
   * de plataforma só na transação). Sem nenhum dos dois, `/v1/plataforma/*` não é montado.
   */
  bancoPlataforma?: BancoPlataformaComLogin;
  /** Gerenciador de setup + painel SMTP (`/v1/setup/*` e `/v1/plataforma/smtp/*`), quando habilitado. */
  setup?: DependenciasSetupApp;
  /** Cliente `dbctl` compartilhado entre setup e plataforma. */
  dbctl?: ClienteDbctl;
  /** ConfigEmailRuntime para recarregamento dinâmico de SMTP. */
  emailRuntime?: ConfigEmailRuntime;
}

/** Banco stub usado no boot sem PostgreSQL (`primeira_configuracao` ou `manutencao_banco`). */
export function criarBancoPendente(): Banco {
  const indisponivel = () =>
    Promise.reject(new ErroApi(503, 'BANCO_NAO_CONFIGURADO', 'Banco de dados ainda não configurado ou indisponível.'));
  return {
    ping: async () => false,
    comTenant: indisponivel,
    semTenant: indisponivel,
  };
}

/**
 * Monta dependências mínimas da API para boot limpo sem PostgreSQL e sem SMTP (`primeira_configuracao` ou
 * `manutencao_banco`): não toca em `conferirPapel` nem `plataforma.plano`, expõe `/v1/saude` e `/v1/setup/*`,
 * e bloqueia rotas de negócio com 503 até o banco estar ativo.
 */
export function montarDependenciasModoSetup(e: {
  config: Pick<ConfigApi, 'versao' | 'jwtSegredo' | 'cookieSeguro'>;
  gerenciador: GerenciadorSetupESmtp;
  dbctl?: ClienteDbctl;
  banco?: Banco;
}): DependenciasApp {
  const banco = e.banco ?? criarBancoPendente();
  return {
    versao: e.config.versao,
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: e.config.jwtSegredo },
    cookieSeguro: e.config.cookieSeguro,
    banco,
    repoAuth: new RepositorioAuthPg(),
    licencas: new LicencasPg(),
    outbox: new OutboxPg(),
    auditoria: new AuditoriaPg(),
    trabalhos: new FilaDeTrabalhosPg(),
    idempotencia: new IdempotenciaPg(),
    relogio: relogioDoSistema,
    modulos: [],
    setup: {
      gerenciador: e.gerenciador,
      ...(e.dbctl ? { dbctl: e.dbctl } : {}),
      interceptarSemBanco: true,
    },
  };
}

/**
 * Dependências de produção da API (T-0042, achado A-06 da T-0008): adaptadores PostgreSQL da plataforma, auth em SQL,
 * argon2id, relógio do sistema, selo do A1 do core e os módulos com os adaptadores reais (`RepositorioCoreSql`,
 * `LeitorPfxTls`, armazenamento indisponível até a T-0024; cadastros e pedido com os padrões do `montarModulos`; a chave do
 * conector vai só ao plugin de plataforma da integração FDV, T-0056). O `main.ts` e
 * os testes de ponta a ponta usam esta mesma função: o que muda num muda no outro.
 */
export function montarDependenciasProducao(e: EntradaProducao): DependenciasApp {
  const repoCore = new RepositorioCoreSql();
  const cadastros = dependenciasCadastros(repoCore);
  const outbox = new OutboxPg();
  const reposFaturamento = repositoriosFaturamento({ outbox });
  const depsPedido = dependenciasPedidoProducao({
    repositoriosCadastros: cadastros.repositorios,
    reposFaturamento,
    ...(cadastros.hierarquia ? { hierarquia: cadastros.hierarquia } : {}),
    ...(e.log ? { log: e.log } : {}),
  });
  // T-0165 (RN-CORE-56 a 58): a porta das contas do BKO, ligada no `criarApp` com a porta de e-mail e o argon2id do /config;
  // os e-mails saem depois do COMMIT (`executarRota`), e sem SMTP o envio só é registrado (RN-CORE-13)
  const contasBko = new ContasBkoDaApi(e.chaveIntegracao ?? null);
  const modulos = montarModulos({
    core: {
      repo: repoCore,
      hashSenha: (senha) => gerarHashSenha(senha),
      leitorPfx: new LeitorPfxTls(),
      chaveA1: e.chaveA1,
      armazenamento: armazenamentoIndisponivel,
      contas: contasBko.porPedido,
      verificarSenha: contasBko.verificarSenha,
    },
    cadastros,
    pedido: depsPedido,
    ...(e.log ? { log: e.log } : {}),
  });
  const bancoPlataforma = e.bancoPlataforma ?? (temPlataforma(e.banco) ? e.banco.plataforma() : undefined);
  // "Esqueci a senha" (T-0076): a porta só com o e-mail ligado (`smtp` ou `arquivo`), que loga pelo pino da API sem dado
  // pessoal; sem ela, as rotas respondem o 202 neutro sem gravar nem enviar.
  const emailRuntime = e.emailRuntime;
  const emailConfig = e.config.email;
  const envioEmail = emailRuntime
    ? emailDisponivel(emailRuntime.obter())
      ? criarEnvioEmailDinamico(() => emailRuntime.obter(), e.log ? { log: e.log } : {})
      : null
    : emailConfig && emailDisponivel(emailConfig)
      ? criarEnvioEmail(emailConfig, e.log ? { log: e.log } : {})
      : null;
  const dbctl = e.dbctl ?? criarClienteDbctl(e.config.dbctlSocket);
  return {
    versao: e.config.versao,
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: e.config.jwtSegredo },
    cookieSeguro: e.config.cookieSeguro,
    banco: e.banco,
    repoAuth: new RepositorioAuthPg(),
    licencas: new LicencasPg(),
    outbox,
    auditoria: new AuditoriaPg(),
    trabalhos: new FilaDeTrabalhosPg(),
    idempotencia: new IdempotenciaPg(),
    relogio: relogioDoSistema,
    avisosA1: avisosA1MaisRecentes,
    modulos,
    contasBko,
    // `/entrada/v1` (T-0057): as rotas do cadastros com a autenticação de máquina pela `cadastros.entrada_autenticar`
    entrada: { rotas: rotasEntrada, autenticador: new AutenticadorEntrada(e.banco, new PortaCredencialEntradaPg(), e.pepperEntrada ?? null) },
    // API REST Central `/v1/...` (T-0168 Fases 1D–3F, ADR 0027): 14 recursos reais dos 4 módulos + OpenAPI 3.1
    apiRest: {
      rotas: montarRotasApiRest({ cadastros, pedido: depsPedido }),
      autenticador: new AutenticadorApiRest(e.banco, new PortaCredencialApiRestPg(), e.pepperEntrada ?? null),
    },
    ...(envioEmail ? { esqueci: { envio: envioEmail, repoCore } } : {}),
    ...(e.setup ? { setup: e.setup } : {}),
    ...(bancoPlataforma ? {
          plataforma: {
            banco: bancoPlataforma,
            // Transação de tenant das rotas por etapa do portal (carga, T-0058): o mesmo `Banco` do BKO (papel `macuxierp_app`).
            bancoTenant: e.banco,
            plugins: pluginsPlataforma(modulos, { chaveIntegracao: e.chaveIntegracao ?? null, pepperEntrada: e.pepperEntrada ?? null, outbox, cadastros, bancoTenant: e.banco }),
            segredoBff: e.config.segredoBff,
            // T-0165: o HMAC do e-mail na auditoria (subchave `auditoria-email`); ausente = troca de e-mail 503
            chaveIntegracao: e.chaveIntegracao ?? null,
            // T-0090: chave de cifra do segredo TOTP
            chaveTotp: e.config.chaveTotp ?? null,
            // ADR 0029: chave mestra do cofre do Macuxi Mail
            chaveMail: e.config.chaveMail ?? null,
            // Paridade ADR 0090: chave mestra do cofre de IA
            chaveIa: e.config.chaveIa ?? null,
            // T-0054: bandeira MACUXIERP_PLANOS
            planosAtivos: e.config.planosAtivos,
            // ADR 0028: controlador local macuxi-erp-dbctl via Unix socket
            dbctl,
            ...(e.setup ? { gerenciadorSetupSmtp: e.setup.gerenciador } : {}),
          },
        } : {}),
  };
}

const temPlataforma = (b: Banco): b is Banco & { plataforma(): BancoPlataformaComLogin } => typeof (b as { plataforma?: unknown }).plataforma === 'function';

/** Dependências dos plugins de plataforma que vêm do processo (secrets do servidor), não do registro dos módulos. */
export interface DependenciasPlataformaModulos {
  /** `MACUXIERP_CHAVE_INTEGRACAO` (versão 1), a mesma do `lerConfigApi`; nunca vai para log. Ver `ConfigApi.chaveIntegracao`. */
  chaveIntegracao: Buffer | null;
  /** O pepper da `/entrada/v1` (`ConfigApi.pepperEntrada`): sem ele, criar ou trocar a chave no portal responde 503. */
  pepperEntrada?: Buffer | null;
  /** Outbox da API (a mesma do `DependenciasApp`): os eventos da carga do portal saem na transação do tenant. Padrão: `OutboxPg`. */
  outbox?: Outbox;
  /** Padrão: dependenciasCadastros(new RepositorioCoreSql()). */
  cadastros?: DependenciasCadastros;
  /** Portas do "Zerar dados" (RN-CAD-10, T-0058). Padrão: `dependenciasZeragemProducao()` (só as `portal_*` da 0043). */
  zeragem?: DependenciasZeragemPlataforma;
  /**
   * RN-CORE-16: o `Banco` do BKO (papel `macuxierp_app`, com RLS) da porta `ConsultaNfeProducao` do faturamento, que trava a
   * troca do CNPJ com NF-e autorizada em produção. Ausente = a troca responde 503 e a situação sai `consulta_indisponivel`.
   */
  bancoTenant?: Pick<Banco, 'comTenant'>;
}

/**
 * Plugins de plataforma do portal `/config` (ADR 0012): o do core, com o repositório que chama só as funções da 0033 e
 * os `depende` dos manifestos montados (RN-CORE-02), e a senha provisória do 1º admin com o argon2id de produção; e o da
 * integração FDV (ADR 0013, T-0056), com a chave do conector (versão 1) e o repositório que chama só as `portal_*` da 0038;
 * e o da carga de cadastros (T-0058, ADR 0013, adendo de 23/11/2026), com as dependências do cadastros do BKO e a outbox da API;
 * e o do "Zerar dados" (RN-CAD-10, T-0058, v0.3.6), com as portas que chamam só as `portal_*` da 0043 (`plataforma/portas-zeragem.ts`);
 * e o do "Zerar pedidos não faturados" (RN-CAD-10, T-0093).
 * `dependencias`: padrão sem chave do conector, com a `OutboxPg` e o cadastros de produção (os testes de isolamento só listam as rotas).
 */
export function pluginsPlataforma(
  modulos: readonly PluginModulo[],
  dependencias: DependenciasPlataformaModulos = { chaveIntegracao: null },
): readonly PluginPlataforma[] {
  const manifestos = modulos.map((m) => ({ id: m.manifesto.id, depende: m.manifesto.depende }));
  const cadastros = dependencias.cadastros ?? dependenciasCadastros(new RepositorioCoreSql());
  // "Atualizar pela Receita" (T-0101, ADR 0012): a consulta do RF-CAD-02 do cadastros, ligada aqui (o core não importa cadastros/api)
  const consultaCnpj = criarConsultaCnpjParaCore({ repositorios: cadastros.repositorios, fontes: cadastros.fontes, relogio: relogioDoSistema });
  return [
    criarPluginPlataformaCore({
      repo: new RepositorioPlataformaSql(),
      manifestos,
      hashSenha: (senha) => gerarHashSenha(senha),
      consultaReceita: consultaCnpj,
      // RN-CORE-16: a porta do faturamento, ligada aqui (o core não importa o faturamento, regra 1)
      ...(dependencias.bancoTenant ? { consultaNfeProducao: criarConsultaNfeProducao(dependencias.bancoTenant) } : {}),
    }),
    criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: dependencias.chaveIntegracao }),
    criarPluginPlataformaCadastros({ deps: cadastros, outbox: dependencias.outbox ?? new OutboxPg() }),
    criarPluginPlataformaCadastrosZerar(dependencias.zeragem ?? dependenciasZeragemProducao()),
    // T-0093: a porta do faturamento é ligada aqui (o pedido não importa o faturamento, regra 1); a aposZerar libera o
    // reenvio do FDV e descarta o a_faturar na mesma transação do zerar (critério 3, docs/desenho/T-0093.md; ADR 0013 A3)
    criarPluginPlataformaPedidoZerar({ faturamento: criarUsosPedidosFaturamento(), aposZerar: criarAposZerarPedidosSql() }),
    // T-0057 E3: credencial da /entrada/v1 (a chave nasce na API; o banco guarda só o HMAC com o pepper)
    criarPluginPlataformaEntrada({ pepper: dependencias.pepperEntrada ?? null, chaveIntegracao: dependencias.chaveIntegracao }),
    // T-0168 Fase 3C (ADR 0027 §§7 e 9.2, migração 0123): credenciais da API REST Central, webhooks, DLQ e trava 30%
    criarPluginPlataformaApiRest({ pepper: dependencias.pepperEntrada ?? null, chaveIntegracao: dependencias.chaveIntegracao }),
  ];
}
