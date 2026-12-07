/**
 * Plugin de plataforma `/v1/plataforma/banco/*` — Frente D (`Plataforma › Banco de Dados`, ADR 0028, RF-BD-01..14, RN-BD-01..16).
 *
 * Garantias de segurança:
 * - RN-BD-01: exclusivo do Master (`superadmin`). Todas as 7 ações estão fora da matriz (`null`), bloqueando
 *   `administrador` e `consulta_equipe` com `403 PERFIL_SEM_PERMISSAO` antes do corpo, TOTP ou socket; o PostgreSQL
 *   revalida via `plataforma.exigir_perfil_master()` (`MXS13`, migração 0130).
 * - RN-BD-02/03/04: nenhuma execução de shell ou Docker na API; toda operação de VM passa pelo protocolo JSON fechado
 *   do `macuxi-erp-dbctl` via `ClienteDbctl`.
 * - RN-BD-13 (Regra 9): ZERO senha, hash, CA privada ou connection string em respostas, logs ou auditoria; todas as
 *   respostas carregam `Cache-Control: no-store`.
 * - RN-BD-14: `copiar`, `ativar`, `reverter` e `preparar` (modo `completo`) exigem confirmação forte obrigatória:
 *   Senha atual do Master (Argon2id + limite de tentativas) + código 2FA/TOTP de 6 dígitos (RFC 6238, anti-reuso).
 */
import { createHmac } from 'node:crypto';
import {
  AtivarBancoEntrada,
  AtivarBancoResposta,
  CAMINHOS_BANCO_DADOS_PLATAFORMA,
  CopiarBancoEntrada,
  CopiarBancoResposta,
  InspecionarBancoEntrada,
  InspecionarBancoResposta,
  decifrarCampo,
  definirPluginPlataforma,
  definirRotaPlataforma,
  ErroApi,
  LIMITE_TESTAR_BANCO,
  MENSAGEM_CODIGO_TOTP_INVALIDO,
  PADRAO_IDENTIFICADOR_PG,
  PREFIXO_PLATAFORMA,
  PrepararBancoEntrada,
  PrepararBancoResposta,
  ProgressoOperacaoBanco,
  ReverterBancoEntrada,
  ReverterBancoResposta,
  StatusBancoResposta,
  TestarBancoEntrada,
  TestarBancoResposta,
  UltimaViradaBanco,
  conferirCodigoTotp,
  sanitizarTextoSemSegredos,
  uuidDaRota,
  type BancoPlataforma,
  type PluginPlataforma,
  type SessaoPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { erroMuitasTentativas } from '../auth/esqueci';
import { auditarRecusa, ConfirmacaoSenha } from './confirmar-senha';
import { DbctlIndisponivelErro, dbctlIndisponivel, type ClienteDbctl, type RespostaBrutaDbctl } from './dbctl-cliente';
import { noContrato } from './equipe';
import { LimitePorChave } from './limite-ip';

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array => createHmac('sha1', chave).update(dado).digest();

const NO_STORE = Object.freeze({ 'cache-control': 'no-store', pragma: 'no-cache' });
const noStore = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: NO_STORE });

const SQL_BD_MONITORAMENTO = 'SELECT plataforma.bd_monitoramento() AS m';
const SQL_BD_AUDITAR = 'SELECT plataforma.bd_auditar($1, $2::jsonb, $3)';
const SQL_BD_SNAPSHOT =
  'SELECT id, email, nome, senha_hash, perfil, ativo, deve_trocar_senha, totp_segredo_cifrado, totp_ativado_em, totp_ultimo_passo, recuperacao_hashes FROM plataforma.bd_snapshot_superadmin()';
const SQL_TOTP_CONFERIR =
  'SELECT totp_segredo_cifrado, totp_ultimo_passo, totp_ativado_em FROM plataforma.superadmin_totp_para_conferir()';
const SQL_TOTP_CONFIRMAR = 'SELECT plataforma.superadmin_totp_confirmar($1::bigint)';

interface MonitoramentoSqlBruto {
  banco: string;
  versao_pg: string;
  tamanho_bytes: number;
  conexoes_ativas: number;
  conexoes_totais: number;
  conexoes_maximas: number;
  tls_ativo: boolean;
  tls_versao: string | null;
  ultima_migracao: { nome: string; aplicada_em: string } | null;
  maiores_tabelas: Array<{ schema: string; tabela: string; tamanho_bytes: number; linhas_estimadas: number }>;
  papeis: Array<{
    papel: string;
    existe: boolean;
    login: boolean;
    superuser: boolean;
    bypassrls: boolean;
    createdb: boolean;
    createrole: boolean;
    membro_cruzado: boolean;
    integro: boolean;
  }>;
}

export interface DependenciasBancoDadosPlataforma {
  banco: BancoPlataforma;
  dbctl?: ClienteDbctl;
  chaveTotp?: Buffer | null;
  confirmacaoSenha?: ConfirmacaoSenha;
  limiteTestar?: LimitePorChave;
  poolApp?: number;
  poolWorker?: number;
  ambientePadrao?: { host?: string; porta?: number; banco?: string };
}

function erroDoDbctl(res: RespostaBrutaDbctl, segredos: readonly (string | null | undefined)[] = []): ErroApi {
  const codigo = typeof res.codigo === 'string' ? res.codigo : 'ERRO_CONTROLADOR';
  const motivo = sanitizarTextoSemSegredos(
    typeof res.motivo === 'string' && res.motivo.trim() ? res.motivo : 'Operação recusada pelo controlador.',
    segredos,
  );
  switch (codigo) {
    case 'DESTINO_INVALIDO':
    case 'TLS_OBRIGATORIO':
    case 'VERSAO_PG_INCOMPATIVEL':
    case 'PRIVILEGIOS_INSUFICIENTES':
    case 'ESPACO_INSUFICIENTE':
      return new ErroApi(422, codigo, motivo);
    case 'DESTINO_COM_DADOS':
      return new ErroApi(409, 'DESTINO_COM_DADOS', motivo, undefined, { exige_confirmar_sobrescrita: true });
    case 'OPERACAO_INVALIDA':
    case 'OPERACAO_NAO_VALIDADA':
    case 'PARAMETROS_ALTERADOS':
    case 'OPERACAO_EM_ANDAMENTO':
    case 'SEM_BANCO_ANTERIOR':
      return new ErroApi(409, codigo, motivo);
    case 'OPERACAO_NAO_ENCONTRADA':
      return new ErroApi(404, codigo, motivo);
    case 'ROLLBACK_EXECUTADO':
      return new ErroApi(503, 'ROLLBACK_EXECUTADO', motivo, undefined, { rollback_executado: true });
    case 'BANCO_ANTERIOR_INDISPONIVEL':
    case 'FALHA_REVERSAO':
    case 'FALHA_CONEXAO':
    case 'FALHA_PREPARO':
    case 'FALHA_ATIVACAO':
      return new ErroApi(503, codigo, motivo);
    default:
      return new ErroApi(503, codigo, motivo);
  }
}

async function auditarBanco(
  tx: Transacao,
  acao:
    | 'plataforma.banco.status'
    | 'plataforma.banco.testar'
    | 'plataforma.banco.preparar'
    | 'plataforma.banco.copiar'
    | 'plataforma.banco.ativar'
    | 'plataforma.banco.reverter'
    | 'plataforma.banco.rollback',
  detalhes: Record<string, unknown>,
  requestId: string,
): Promise<void> {
  await tx.consultar(SQL_BD_AUDITAR, [acao, JSON.stringify(detalhes), requestId]);
}

async function auditarForaTransacao(
  banco: BancoPlataforma,
  sessao: SessaoPlataforma,
  acao: Parameters<typeof auditarBanco>[1],
  detalhes: Record<string, unknown>,
  requestId: string,
  log?: { warn(obj: Record<string, unknown>, msg: string): void },
): Promise<void> {
  try {
    await banco.comPlataforma(sessao, (tx) => auditarBanco(tx, acao, detalhes, requestId));
  } catch (err) {
    const codigo = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : null;
    log?.warn({ evento: 'bd_auditoria_falhou', acao, codigo }, 'auditoria de banco não gravada');
  }
}

/**
 * Revalidação forte obrigatória (RN-BD-14): Senha atual do Master (Argon2id + limite de tentativas) + 2FA/TOTP (RFC 6238,
 * janela ±1, anti-reuso). Executa numa transação curta que fecha imediatamente antes de qualquer chamada longa ao `dbctl`;
 * recusas de senha são auditadas em transação própria depois do rollback.
 */
async function exigirConfirmacaoForteMaster<R = void>(p: {
  comPlataforma: <T>(fn: (tx: Transacao) => Promise<T>) => Promise<T>;
  banco: BancoPlataforma;
  sessao: SessaoPlataforma;
  acao: string;
  requestId: string;
  agoraMs: number;
  senhaMaster: string;
  codigoTotp: string;
  chaveTotp: Buffer | null;
  confirmacao: ConfirmacaoSenha;
  log?: { warn(obj: Record<string, unknown>, msg: string): void };
  aposConfirmar?: (tx: Transacao) => Promise<R>;
}): Promise<R> {
  const registrarRecusa = (motivo: 'senha' | 'limite') =>
    auditarRecusa(
      p.banco,
      p.sessao,
      { motivo, acao: p.acao, request_id: p.requestId },
      p.log ?? { warn: () => undefined },
    );

  // 1. Limite + preparo da senha fora da transação
  const preparado = await p.confirmacao.preparar({ senha: p.senhaMaster }, p.sessao.superadmin_id, p.agoraMs, registrarRecusa);

  let senhaRecusada = false;
  try {
    return await p.comPlataforma(async (tx) => {
      try {
        await p.confirmacao.conferir(tx, preparado.senha);
      } catch (err) {
        if (err instanceof ErroApi) {
          senhaRecusada = true;
        }
        throw err;
      }

      // 2. Conferência obrigatória de 2FA/TOTP (nunca dispensada no ERP)
      if (!p.chaveTotp) {
        throw new ErroApi(503, 'TOTP_INDISPONIVEL', 'Autenticador 2FA indisponível no servidor.');
      }
      const [linhaTotp] = await tx.consultar<{
        totp_segredo_cifrado: Buffer | null;
        totp_ultimo_passo: string | number | null;
        totp_ativado_em: Date | null;
      }>(SQL_TOTP_CONFERIR);

      if (!linhaTotp?.totp_ativado_em || !linhaTotp.totp_segredo_cifrado) {
        throw new ErroApi(
          403,
          'TOTP_OBRIGATORIO',
          'Ative o autenticador 2FA (TOTP) na sua conta Master antes de executar operações críticas no banco de dados.',
        );
      }

      const segredo = decifrarCampo({
        chave: p.chaveTotp,
        tenantId: p.sessao.superadmin_id,
        cifrado: linhaTotp.totp_segredo_cifrado,
      });
      const ultimoPasso = linhaTotp.totp_ultimo_passo === null ? null : Number(linhaTotp.totp_ultimo_passo);
      const conf = conferirCodigoTotp(segredo, p.codigoTotp, p.agoraMs, hmacSha1, ultimoPasso);
      if (!conf.valido) {
        throw new ErroApi(401, 'NAO_AUTENTICADO', MENSAGEM_CODIGO_TOTP_INVALIDO);
      }
      await tx.consultar(SQL_TOTP_CONFIRMAR, [conf.passo]);

      return (p.aposConfirmar ? await p.aposConfirmar(tx) : undefined) as R;
    });
  } catch (err) {
    if (senhaRecusada) {
      await registrarRecusa('senha');
    }
    throw err;
  }
}

async function chamarDbctl(
  dbctl: ClienteDbctl,
  payload: Record<string, unknown>,
  opcoes: { timeoutMs?: number; segredos?: readonly (string | null | undefined)[] } = {},
): Promise<RespostaBrutaDbctl> {
  try {
    return await dbctl.enviar(payload, opcoes);
  } catch (err) {
    if (err instanceof DbctlIndisponivelErro) {
      throw new ErroApi(503, 'CONTROLADOR_INDISPONIVEL', err.message);
    }
    throw new ErroApi(
      503,
      'CONTROLADOR_INDISPONIVEL',
      sanitizarTextoSemSegredos(err instanceof Error ? err.message : 'Falha no controlador local.', opcoes.segredos),
    );
  }
}

export function pluginBancoDadosPlataforma(deps: DependenciasBancoDadosPlataforma): PluginPlataforma {
  const C = CAMINHOS_BANCO_DADOS_PLATAFORMA;
  const dbctl = deps.dbctl ?? dbctlIndisponivel;
  const confirmacao = deps.confirmacaoSenha ?? new ConfirmacaoSenha();
  const limiteTestar = deps.limiteTestar ?? new LimitePorChave(LIMITE_TESTAR_BANCO.maximo, LIMITE_TESTAR_BANCO.janela_s * 1000);
  const chaveTotp = deps.chaveTotp ?? null;
  const poolApp = deps.poolApp ?? 10;
  const poolWorker = deps.poolWorker ?? 5;

  return definirPluginPlataforma([
    // 1. GET /v1/plataforma/banco/status — monitoramento SQL real + estado do controlador macuxi-erp-dbctl
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.status,
      acao: 'plataforma.banco.status',
      transacoes: 'sem_transacao',
      async executar(c) {
        const inicio = performance.now();
        const sql = await c.comPlataforma(async (tx) => {
          const [linha] = await tx.consultar<{ m: MonitoramentoSqlBruto }>(SQL_BD_MONITORAMENTO);
          return linha?.m;
        });
        const latencia_ms = Math.max(1, Math.round(performance.now() - inicio));
        if (!sql) {
          throw new ErroApi(503, 'BANCO_INDISPONIVEL', 'Não foi possível ler o monitoramento do PostgreSQL.');
        }

        let ctlStatus: RespostaBrutaDbctl | null = null;
        let controlador_disponivel = false;
        try {
          const r = await dbctl.enviar({ verbo: 'status', request_id: c.request_id }, { timeoutMs: 5_000 });
          if (r.ok) {
            ctlStatus = r;
            controlador_disponivel = true;
          }
        } catch {
          controlador_disponivel = false;
        }

        const volume_gib = Math.max(1, Number(ctlStatus?.volume_gib ?? 20));
        const volumeBytes = volume_gib * 1024 * 1024 * 1024;
        const percentual_uso = Math.min(100, Math.round((Number(sql.tamanho_bytes) / volumeBytes) * 1000) / 10);
        const host =
          (typeof ctlStatus?.host === 'string' && ctlStatus.host) ||
          deps.ambientePadrao?.host ||
          process.env.PGHOST ||
          '127.0.0.1';
        const porta = Number(ctlStatus?.porta ?? deps.ambientePadrao?.porta ?? (Number(process.env.PGPORT) || 5432));
        const tlsModoBruto = ctlStatus?.tls_modo;
        const tls_modo: 'verify-full' | 'require' | 'no-verify' =
          tlsModoBruto === 'verify-full' || tlsModoBruto === 'require' || tlsModoBruto === 'no-verify'
            ? tlsModoBruto
            : sql.tls_ativo
              ? 'require'
              : 'no-verify';

        const backupBruto = ctlStatus?.backup as { ultimo_em_utc?: string | null; situacao?: 'ok' | 'atrasado' | 'indisponivel' } | undefined;
        const anteriorBruto = ctlStatus?.banco_anterior as { host?: string; porta?: number; banco?: string; salvo_em_utc?: string | null } | null | undefined;
        const ultimaViradaParse =
          controlador_disponivel && ctlStatus?.ultima_virada != null
            ? UltimaViradaBanco.safeParse(ctlStatus.ultima_virada)
            : null;
        const ultima_virada = ultimaViradaParse?.success
          ? {
              ...ultimaViradaParse.data,
              motivo:
                ultimaViradaParse.data.motivo !== null
                  ? sanitizarTextoSemSegredos(ultimaViradaParse.data.motivo)
                  : null,
            }
          : null;
        const pg_auth_members_ok = sql.papeis.every((p) => !p.membro_cruzado);
        const adminUsuarioBruto = typeof ctlStatus?.admin_usuario === 'string' ? ctlStatus.admin_usuario.trim() : '';
        const admin_usuario = PADRAO_IDENTIFICADOR_PG.test(adminUsuarioBruto) ? adminUsuarioBruto : undefined;

        const corpo = {
          conexao: {
            conectado: true,
            latencia_ms,
            pool_app: poolApp,
            pool_worker: poolWorker,
          },
          servidor: {
            origem: ctlStatus?.origem === 'superadmin' ? ('superadmin' as const) : ('secrets_github' as const),
            host,
            porta,
            banco: sql.banco,
            ...(admin_usuario ? { admin_usuario } : {}),
            versao_pg: sql.versao_pg,
            tls_ativo: Boolean(sql.tls_ativo),
            tls_modo,
            tls_versao: sql.tls_versao ?? null,
          },
          uso: {
            tamanho_bytes: Number(sql.tamanho_bytes),
            volume_gib,
            percentual_uso,
            conexoes_ativas: Number(sql.conexoes_ativas),
            conexoes_totais: Number(sql.conexoes_totais),
            conexoes_maximas: Math.max(1, Number(sql.conexoes_maximas)),
          },
          migracoes: {
            ultima_migracao: sql.ultima_migracao?.nome ?? null,
            aplicada_em_utc: sql.ultima_migracao?.aplicada_em ?? null,
          },
          backup: {
            ultimo_em_utc: backupBruto?.ultimo_em_utc ?? null,
            situacao: backupBruto?.situacao ?? ('indisponivel' as const),
          },
          maiores_tabelas: sql.maiores_tabelas,
          papeis: sql.papeis,
          pg_auth_members_ok,
          controlador_disponivel,
          reversao_disponivel: Boolean(ctlStatus?.reversao_disponivel),
          banco_anterior:
            anteriorBruto && typeof anteriorBruto.host === 'string' && typeof anteriorBruto.banco === 'string'
              ? {
                  host: anteriorBruto.host,
                  porta: Number(anteriorBruto.porta ?? 5432),
                  banco: anteriorBruto.banco,
                  salvo_em_utc: anteriorBruto.salvo_em_utc ?? null,
                }
              : null,
          operacao_vm_em_andamento: Boolean(controlador_disponivel && ctlStatus?.operacao_vm_em_andamento),
          ultima_virada,
          atualizado_em_utc: c.agora.toISOString(),
        };

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.status',
          { resultado: 'ok', controlador_disponivel, banco: sql.banco },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`GET ${PREFIXO_PLATAFORMA}${C.status}`, StatusBancoResposta, corpo));
      },
    }),

    // 2. POST /v1/plataforma/banco/testar — valida destino (TLS, PG 16, privilégios, espaço, dados) e emite operacao_id
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.testar,
      acao: 'plataforma.banco.testar',
      transacoes: 'sem_transacao',
      corpo: TestarBancoEntrada,
      async executar(c, { corpo }) {
        const lim = limiteTestar.registrar(c.sessao.superadmin_id, c.agora.getTime());
        if (!lim.permitido) throw erroMuitasTentativas(lim.retry_after_s);

        const tamanhoOrigem = await c.comPlataforma(async (tx) => {
          const [linha] = await tx.consultar<{ m: MonitoramentoSqlBruto }>(SQL_BD_MONITORAMENTO);
          return Number(linha?.m?.tamanho_bytes ?? 0);
        });

        const res = await chamarDbctl(
          dbctl,
          {
            verbo: 'testar',
            request_id: c.request_id,
            ator_id: c.sessao.superadmin_id,
            destino: corpo.destino,
            modo_preparo: corpo.modo_preparo,
            tamanho_origem_bytes: tamanhoOrigem,
          },
          { timeoutMs: 25_000, segredos: [corpo.destino.admin_senha] },
        );

        if (!res.ok) {
          await auditarForaTransacao(
            deps.banco,
            c.sessao,
            'plataforma.banco.testar',
            {
              host: corpo.destino.host,
              porta: corpo.destino.porta,
              banco: corpo.destino.banco,
              resultado: 'erro',
              codigo: typeof res.codigo === 'string' ? res.codigo : 'FALHA_CONEXAO',
            },
            c.request_id,
            c.log,
          );
          throw erroDoDbctl(res, [corpo.destino.admin_senha]);
        }

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.testar',
          {
            host: corpo.destino.host,
            porta: corpo.destino.porta,
            banco: corpo.destino.banco,
            operacao_id: res.operacao_id,
            resultado: 'ok',
          },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`POST ${PREFIXO_PLATAFORMA}${C.testar}`, TestarBancoResposta, res));
      },
    }),

    // 2b. POST /v1/plataforma/banco/inspecionar — consulta multibanco + tabelas internas do destino (exclusivo Master, somente leitura)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.inspecionar,
      acao: 'plataforma.banco.inspecionar',
      transacoes: 'sem_transacao',
      corpo: InspecionarBancoEntrada,
      async executar(c, { corpo }) {
        const lim = limiteTestar.registrar(c.sessao.superadmin_id, c.agora.getTime());
        if (!lim.permitido) throw erroMuitasTentativas(lim.retry_after_s);

        // Revalida perfil Master no banco antes de consultar o controlador local (mesmo gate do testar/operacao)
        await c.comPlataforma((tx) => tx.consultar(SQL_BD_MONITORAMENTO));

        const res = await chamarDbctl(
          dbctl,
          {
            verbo: 'inspecionar',
            request_id: c.request_id,
            ator_id: c.sessao.superadmin_id,
            destino: corpo.destino,
            ...(corpo.banco_alvo ? { banco_alvo: corpo.banco_alvo } : {}),
          },
          { timeoutMs: 25_000, segredos: [corpo.destino.admin_senha] },
        );

        if (!res.ok) {
          await auditarForaTransacao(
            deps.banco,
            c.sessao,
            'plataforma.banco.status',
            {
              subacao: 'inspecionar',
              host: corpo.destino.host,
              porta: corpo.destino.porta,
              banco: corpo.banco_alvo ?? corpo.destino.banco,
              resultado: 'erro',
              codigo: typeof res.codigo === 'string' ? res.codigo : 'FALHA_CONEXAO',
            },
            c.request_id,
            c.log,
          );
          throw erroDoDbctl(res, [corpo.destino.admin_senha]);
        }

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.status',
          {
            subacao: 'inspecionar',
            host: corpo.destino.host,
            porta: corpo.destino.porta,
            banco: corpo.banco_alvo ?? corpo.destino.banco,
            resultado: 'ok',
          },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`POST ${PREFIXO_PLATAFORMA}${C.inspecionar}`, InspecionarBancoResposta, res));
      },
    }),

    // 3. POST /v1/plataforma/banco/preparar — prepara banco novo (modo superadmin ou completo com Senha + 2FA)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.preparar,
      acao: 'plataforma.banco.preparar',
      transacoes: 'sem_transacao',
      corpo: PrepararBancoEntrada,
      async executar(c, { corpo }) {
        if (corpo.modo_preparo === 'completo') {
          await exigirConfirmacaoForteMaster({
            comPlataforma: c.comPlataforma,
            banco: deps.banco,
            sessao: c.sessao,
            acao: 'plataforma.banco.preparar',
            requestId: c.request_id,
            agoraMs: c.agora.getTime(),
            senhaMaster: corpo.senha_master ?? '',
            codigoTotp: corpo.codigo_totp ?? '',
            chaveTotp,
            confirmacao,
            log: c.log,
          });
        }

        let superadmin_snapshot: Record<string, unknown> | undefined;
        if (corpo.modo_preparo === 'superadmin') {
          const snap = await c.comPlataforma(async (tx) => {
            const [linha] = await tx.consultar<Record<string, unknown>>(SQL_BD_SNAPSHOT);
            return linha;
          });
          if (snap) superadmin_snapshot = snap;
        }

        const res = await chamarDbctl(
          dbctl,
          {
            verbo: 'preparar',
            request_id: c.request_id,
            ator_id: c.sessao.superadmin_id,
            operacao_id: corpo.operacao_id,
            destino: corpo.destino,
            modo_preparo: corpo.modo_preparo,
            confirmar_sobrescrita: corpo.confirmar_sobrescrita === true,
            ...(superadmin_snapshot ? { superadmin_snapshot } : {}),
          },
          { timeoutMs: 120_000, segredos: [corpo.destino.admin_senha, corpo.senha_master] },
        );

        if (!res.ok) {
          await auditarForaTransacao(
            deps.banco,
            c.sessao,
            'plataforma.banco.preparar',
            {
              host: corpo.destino.host,
              porta: corpo.destino.porta,
              banco: corpo.destino.banco,
              modo_preparo: corpo.modo_preparo,
              resultado: 'erro',
              codigo: typeof res.codigo === 'string' ? res.codigo : 'FALHA_PREPARO',
            },
            c.request_id,
            c.log,
          );
          throw erroDoDbctl(res, [corpo.destino.admin_senha, corpo.senha_master]);
        }

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.preparar',
          {
            host: corpo.destino.host,
            porta: corpo.destino.porta,
            banco: corpo.destino.banco,
            modo_preparo: corpo.modo_preparo,
            operacao_id: corpo.operacao_id,
            resultado: 'ok',
          },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`POST ${PREFIXO_PLATAFORMA}${C.preparar}`, PrepararBancoResposta, res));
      },
    }),

    // 4. POST /v1/plataforma/banco/copiar — inicia cópia assíncrona em 4 etapas (Senha + 2FA obrigatórios + sobrescrita explícita)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.copiar,
      acao: 'plataforma.banco.copiar',
      transacoes: 'sem_transacao',
      corpo: CopiarBancoEntrada,
      async executar(c, { corpo }) {
        const tamanhoOrigem = await exigirConfirmacaoForteMaster({
          comPlataforma: c.comPlataforma,
          banco: deps.banco,
          sessao: c.sessao,
          acao: 'plataforma.banco.copiar',
          requestId: c.request_id,
          agoraMs: c.agora.getTime(),
          senhaMaster: corpo.senha_master,
          codigoTotp: corpo.codigo_totp,
          chaveTotp,
          confirmacao,
          log: c.log,
          aposConfirmar: async (tx) => {
            const [linha] = await tx.consultar<{ m: MonitoramentoSqlBruto }>(SQL_BD_MONITORAMENTO);
            return Number(linha?.m?.tamanho_bytes ?? 0);
          },
        });

        const res = await chamarDbctl(
          dbctl,
          {
            verbo: 'copiar',
            request_id: c.request_id,
            ator_id: c.sessao.superadmin_id,
            operacao_id: corpo.operacao_id,
            destino: corpo.destino,
            ...(corpo.banco_origem ? { banco_origem: corpo.banco_origem } : {}),
            confirmar_sobrescrita: corpo.confirmar_sobrescrita,
            tamanho_origem_bytes: tamanhoOrigem,
          },
          { timeoutMs: 20_000, segredos: [corpo.destino.admin_senha, corpo.senha_master] },
        );

        if (!res.ok) {
          await auditarForaTransacao(
            deps.banco,
            c.sessao,
            'plataforma.banco.copiar',
            {
              host: corpo.destino.host,
              porta: corpo.destino.porta,
              banco: corpo.destino.banco,
              ...(corpo.banco_origem ? { banco_origem: corpo.banco_origem } : {}),
              operacao_id: corpo.operacao_id,
              confirmar_sobrescrita: corpo.confirmar_sobrescrita,
              resultado: 'erro',
              codigo: typeof res.codigo === 'string' ? res.codigo : 'FALHA_COPIA',
            },
            c.request_id,
            c.log,
          );
          throw erroDoDbctl(res, [corpo.destino.admin_senha, corpo.senha_master]);
        }

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.copiar',
          {
            host: corpo.destino.host,
            porta: corpo.destino.porta,
            banco: corpo.destino.banco,
            ...(corpo.banco_origem ? { banco_origem: corpo.banco_origem } : {}),
            operacao_id: corpo.operacao_id,
            confirmar_sobrescrita: corpo.confirmar_sobrescrita,
            resultado: 'iniciada',
          },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`POST ${PREFIXO_PLATAFORMA}${C.copiar}`, CopiarBancoResposta, res.progresso), 202);
      },
    }),

    // 5. GET /v1/plataforma/banco/operacoes/:id — acompanha progresso real das 4 etapas e conferência pós-cópia
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.operacao,
      acao: 'plataforma.banco.operacao',
      transacoes: 'sem_transacao',
      async executar(c, { params }) {
        const operacao_id = uuidDaRota(params, 'id');
        // Garante revalidação Master no PostgreSQL em transação curta antes de consultar o controlador
        await c.comPlataforma((tx) => tx.consultar('SELECT plataforma.bd_monitoramento()'));
        const res = await chamarDbctl(
          dbctl,
          { verbo: 'operacao', request_id: c.request_id, operacao_id },
          { timeoutMs: 10_000 },
        );
        if (!res.ok) throw erroDoDbctl(res);
        return noStore(noContrato(`GET ${PREFIXO_PLATAFORMA}${C.operacao}`, ProgressoOperacaoBanco, res.progresso));
      },
    }),

    // 6. POST /v1/plataforma/banco/ativar — efetiva virada na VM com Senha + 2FA, trava prévia e rollback automático <= 30 s
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.ativar,
      acao: 'plataforma.banco.ativar',
      transacoes: 'sem_transacao',
      corpo: AtivarBancoEntrada,
      async executar(c, { corpo }) {
        await exigirConfirmacaoForteMaster({
          comPlataforma: c.comPlataforma,
          banco: deps.banco,
          sessao: c.sessao,
          acao: 'plataforma.banco.ativar',
          requestId: c.request_id,
          agoraMs: c.agora.getTime(),
          senhaMaster: corpo.senha_master,
          codigoTotp: corpo.codigo_totp,
          chaveTotp,
          confirmacao,
          log: c.log,
        });

        const res = await chamarDbctl(
          dbctl,
          {
            verbo: 'ativar',
            request_id: c.request_id,
            ator_id: c.sessao.superadmin_id,
            operacao_id: corpo.operacao_id,
            destino: corpo.destino,
          },
          { timeoutMs: 90_000, segredos: [corpo.destino.admin_senha, corpo.senha_master] },
        );

        if (!res.ok) {
          const acaoAud = res.codigo === 'ROLLBACK_EXECUTADO' ? 'plataforma.banco.rollback' : 'plataforma.banco.ativar';
          await auditarForaTransacao(
            deps.banco,
            c.sessao,
            acaoAud,
            {
              host: corpo.destino.host,
              porta: corpo.destino.porta,
              banco: corpo.destino.banco,
              operacao_id: corpo.operacao_id,
              resultado: res.codigo === 'ROLLBACK_EXECUTADO' ? 'rollback_executado' : 'erro',
              codigo: typeof res.codigo === 'string' ? res.codigo : 'FALHA_ATIVACAO',
            },
            c.request_id,
            c.log,
          );
          throw erroDoDbctl(res, [corpo.destino.admin_senha, corpo.senha_master]);
        }

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.ativar',
          {
            host: corpo.destino.host,
            porta: corpo.destino.porta,
            banco: corpo.destino.banco,
            operacao_id: corpo.operacao_id,
            resultado: 'ok',
          },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`POST ${PREFIXO_PLATAFORMA}${C.ativar}`, AtivarBancoResposta, res));
      },
    }),

    // 7. POST /v1/plataforma/banco/reverter — reversão sob demanda para banco anterior com Senha + 2FA
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.reverter,
      acao: 'plataforma.banco.reverter',
      transacoes: 'sem_transacao',
      corpo: ReverterBancoEntrada,
      async executar(c, { corpo }) {
        await exigirConfirmacaoForteMaster({
          comPlataforma: c.comPlataforma,
          banco: deps.banco,
          sessao: c.sessao,
          acao: 'plataforma.banco.reverter',
          requestId: c.request_id,
          agoraMs: c.agora.getTime(),
          senhaMaster: corpo.senha_master,
          codigoTotp: corpo.codigo_totp,
          chaveTotp,
          confirmacao,
          log: c.log,
        });

        const res = await chamarDbctl(
          dbctl,
          {
            verbo: 'reverter',
            request_id: c.request_id,
            ator_id: c.sessao.superadmin_id,
            ...(corpo.motivo ? { motivo: corpo.motivo } : {}),
          },
          { timeoutMs: 90_000, segredos: [corpo.senha_master] },
        );

        if (!res.ok) {
          await auditarForaTransacao(
            deps.banco,
            c.sessao,
            'plataforma.banco.reverter',
            {
              resultado: 'erro',
              codigo: typeof res.codigo === 'string' ? res.codigo : 'FALHA_REVERSAO',
            },
            c.request_id,
            c.log,
          );
          throw erroDoDbctl(res, [corpo.senha_master]);
        }

        await auditarForaTransacao(
          deps.banco,
          c.sessao,
          'plataforma.banco.reverter',
          {
            host: typeof res.host === 'string' ? res.host : 'anterior',
            porta: Number(res.porta ?? 5432),
            banco: typeof res.banco === 'string' ? res.banco : 'anterior',
            resultado: 'ok',
          },
          c.request_id,
          c.log,
        );

        return noStore(noContrato(`POST ${PREFIXO_PLATAFORMA}${C.reverter}`, ReverterBancoResposta, res));
      },
    }),
  ]);
}
