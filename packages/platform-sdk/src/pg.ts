/**
 * Adaptadores PostgreSQL das portas da plataforma (`@macuxierp/platform-sdk/pg`), usados só pelos apps (API e worker):
 * o módulo recebe a `Transacao` pronta no `ContextoRota` e nunca abre conexão.
 *
 * - `BancoPg`: uma transação por chamada; `comTenant` põe o tenant com `set_config('app.tenant_id', ..., true)` (o
 *   equivalente a `SET LOCAL`: vale só na transação, nunca na conexão do pool). `papel` faz `SET LOCAL ROLE` (testes e
 *   admin); em produção a conexão já é do papel (`macuxierp_app` na API, `macuxierp_worker` no worker).
 * - `BancoPlataformaPg` (`BancoPg.plataforma()`, ADR 0012): portal `/config`, com `SET LOCAL ROLE macuxierp_config` só
 *   dentro da transação.
 * - Outbox, auditoria, fila de trabalho, catálogo de arquivos, licenças e `Idempotency-Key` sobre `plataforma.*`
 *   (migração 0002).
 * Conexão pelas variáveis padrão do libpq (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`): nada de senha em
 * código.
 */
import pg from 'pg';
import type { Licenca, FonteLicencasComFuso, FonteTodosTenants } from './acesso';
import type { CatalogoArquivos, RegistroArquivo } from './arquivos';
import type { DestinoAuditoria, RegistroAuditoria } from './auditoria';
import { PADRAO_UUID, type Banco, type Transacao } from './banco';
import type { BancoPlataformaComLogin, SessaoPlataforma } from './plataforma-rotas';
import { erros } from './erros';
import type { EnvelopeEvento, Outbox } from './eventos';
import type { ConclusaoIdempotencia, RegistroIdempotencia, RepositorioIdempotencia, ReservaIdempotencia } from './idempotencia';
import { FUSO_PADRAO } from './rotas';
import type { FilaDeTrabalhos, PedidoTrabalho } from './trabalhos';

const PAPEL = /^[a-z_][a-z0-9_]*$/;
/** Papel de plataforma da 0033 (ADR 0012 §4): NOLOGIN, sem BYPASSRLS; só ele executa as funções do portal `/config`. */
export const PAPEL_PLATAFORMA = 'macuxierp_config';

/** Prepara a transação já aberta (papel, configurações locais) antes do `fn`. */
type Preparo = (cliente: pg.PoolClient) => Promise<void>;

/** Preparo comum do portal `/config`: o papel de plataforma só nesta transação. */
const papelPlataforma: Preparo = async (c) => {
  await c.query(`SET LOCAL ROLE ${PAPEL_PLATAFORMA}`);
};

export interface OpcoesBancoPg {
  /** `SET LOCAL ROLE` em toda transação (conexão de admin nos testes). Sem ele, vale o usuário da conexão. */
  papel?: string;
}

export interface OpcoesBancoPlataformaPg extends OpcoesBancoPg {
  /**
   * Padrão `true`: executa `SET LOCAL ROLE macuxierp_config` em cada transação.
   * Com o pool próprio do papel `macuxierp_config` (`MACUXIERP_SENHA_CONFIG`, ADR 0012 §7-A), passa `false`.
   */
  usarSetRole?: boolean;
  /** Quando `true` (pool próprio ligado), grava `macuxierp.totp_obrigatorio = 'on'` em toda transação da plataforma. */
  totpObrigatorio?: boolean;
  /** Quando `false` (`MACUXIERP_PLANOS` desligada), grava `macuxierp.planos_ativos = 'off'` nas transações do portal. */
  planosAtivos?: boolean;
}

const CODIGO_ERRO_PG_SEGURO = /^[A-Za-z0-9_]{1,40}$/;

/**
 * Parâmetros defensivos padrão do `pg.Pool` (API e worker):
 * - `keepAlive` + `keepAliveInitialDelayMillis`: detecta conexões TCP half-open no DBaaS antes de travar o pool;
 * - `connectionTimeoutMillis`: falha rápido ao tentar abrir conexão morta (evita travar `/v1/saude` e `/v1/auth/login`);
 * - `statement_timeout` e `query_timeout`: impede consultas órfãs de ocuparem vagas indefinidamente.
 */
export const CONFIG_POOL_PG_PADRAO = Object.freeze({
  idleTimeoutMillis: 30_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  connectionTimeoutMillis: 8_000,
  statement_timeout: 30_000,
  query_timeout: 30_000,
} as const);

export interface OpcoesPoolPg {
  /** Callback opcional para erros em conexões ociosas do pool (recebe só o nome do pool e o código técnico, sem credenciais). */
  onErro?: (info: { pool: string; codigo: string }) => void;
}

function codigoErroPoolSeguro(erro: unknown): string {
  const bruto = typeof (erro as { code?: unknown })?.code === 'string' ? (erro as { code: string }).code : '';
  return CODIGO_ERRO_PG_SEGURO.test(bruto) ? bruto : 'DESCONHECIDO';
}

/**
 * Registra `pool.on('error')` seguro: sem listener, erro assíncrono em conexão ociosa derruba o processo;
 * com o listener, o `pg.Pool` descarta imediatamente a conexão morta e o log emite apenas `pool` e `codigo` (nunca
 * mensagem bruta, host, senha ou URI).
 */
function registrarErroSeguroPool(pool: pg.Pool, nome: string, onErro?: OpcoesPoolPg['onErro']): pg.Pool {
  pool.on('error', (erro) => {
    const info = { pool: nome, codigo: codigoErroPoolSeguro(erro) };
    if (onErro) {
      onErro(info);
      return;
    }
    process.stderr.write(`${JSON.stringify({ nivel: 'warn', evento: 'pg_pool_erro', ...info })}\n`);
  });
  return pool;
}

/** Pool pelas variáveis do libpq (PG*). `max` padrão 10; `application_name` identifica o processo no servidor. */
export function criarPool(nome: string, max = 10, opcoes?: OpcoesPoolPg): pg.Pool {
  const pool = new pg.Pool({
    ...CONFIG_POOL_PG_PADRAO,
    max,
    application_name: nome,
  });
  return registrarErroSeguroPool(pool, nome, opcoes?.onErro);
}

/** Pool com usuário/senha próprios (ADR 0012 §7-A: `macuxierp_config` atrás de `MACUXIERP_SENHA_CONFIG`), herdando PGHOST/PGPORT/PGDATABASE. */
export function criarPoolComCredenciais(
  nome: string,
  credenciais: { user: string; password: string },
  max = 5,
  opcoes?: OpcoesPoolPg,
): pg.Pool {
  const pool = new pg.Pool({
    ...CONFIG_POOL_PG_PADRAO,
    max,
    application_name: nome,
    user: credenciais.user,
    password: credenciais.password,
  });
  return registrarErroSeguroPool(pool, nome, opcoes?.onErro);
}

export class BancoPg implements Banco {
  constructor(
    private readonly pool: pg.Pool,
    private readonly opcoes: OpcoesBancoPg = {},
  ) {
    if (opcoes.papel !== undefined && !PAPEL.test(opcoes.papel)) throw new RangeError('BancoPg: papel inválido');
  }

  async comTenant<R>(tenantId: string, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    if (!PADRAO_UUID.test(tenantId)) throw new RangeError('BancoPg.comTenant: tenant não é UUID');
    return transacaoPg(this.pool, this.opcoes.papel, async (c) => {
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    }, fn);
  }

  semTenant<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return transacaoPg(this.pool, this.opcoes.papel, async () => undefined, fn);
  }

  /** Banco do portal `/config` (ADR 0012) no mesmo pool e no mesmo papel base: o papel de plataforma entra só na transação. */
  plataforma(): BancoPlataformaPg {
    return new BancoPlataformaPg(this.pool, this.opcoes);
  }

  async ping(): Promise<boolean> {
    const r = await this.pool.query<{ ok: number }>('SELECT 1 AS ok');
    return r.rows[0]?.ok === 1;
  }

  /**
   * Confere o papel efetivo na partida do processo: recusa superusuário e BYPASSRLS (a RLS não valeria) e papel
   * diferente do esperado.
   */
  async conferirPapel(esperado: string): Promise<void> {
    const [r] = await this.semTenant((tx) =>
      tx.consultar<{ papel: string; super: boolean; ignora_rls: boolean }>(
        'SELECT current_user AS papel, rolsuper AS super, rolbypassrls AS ignora_rls FROM pg_roles WHERE rolname = current_user',
      ),
    );
    if (!r || r.super || r.ignora_rls || r.papel !== esperado) {
      throw new Error(`conexão no papel ${r?.papel ?? '?'} (esperado ${esperado}, sem superusuário nem BYPASSRLS)`);
    }
  }
}

/**
 * Uma transação por chamada: `BEGIN` → `SET LOCAL ROLE <papel base>` (testes) → preparo → `fn` → `COMMIT`. Tudo o que o
 * preparo põe (`SET LOCAL ROLE`, `set_config(..., true)`) some no `COMMIT` ou no `ROLLBACK`; a conexão cujo `ROLLBACK`
 * falha não volta ao pool (poderia voltar ainda no papel ou com a configuração da transação).
 */
async function transacaoPg<R>(pool: pg.Pool, papel: string | undefined, preparar: Preparo, fn: (tx: Transacao) => Promise<R>): Promise<R> {
  const cliente = await pool.connect();
  let quebrada: Error | undefined;
  let fila: Promise<unknown> = Promise.resolve();
  try {
    await cliente.query('BEGIN');
    if (papel) await cliente.query(`SET LOCAL ROLE ${papel}`);
    await preparar(cliente);
    // Uma conexão roda um comando por vez: consultas em paralelo (Promise.all) entram em fila, e o COMMIT ou o
    // ROLLBACK só sai depois da última.
    const tx: Transacao = {
      consultar: <L>(sql: string, parametros: readonly unknown[] = []) => {
        const r = fila.then(() => cliente.query(sql, parametros as unknown[]));
        fila = r.catch(() => undefined);
        return r.then((x) => x.rows as L[]);
      },
    };
    const r = await fn(tx);
    await fila;
    await cliente.query('COMMIT');
    return r;
  } catch (e) {
    await fila;
    await cliente.query('ROLLBACK').catch((erro: Error) => {
      quebrada = erro; // conexão quebrada não volta ao pool
    });
    throw e;
  } finally {
    cliente.release(quebrada);
  }
}

/**
 * Banco do portal `/config` (ADR 0012 §4): `SET LOCAL ROLE macuxierp_config` SÓ dentro da transação (nunca na conexão
 * do pool; a API segue no `macuxierp_app` fora dela) e, em `comPlataforma`, a sessão do superadmin em
 * `macuxierp.sessao_superadmin` (`set_config(..., true)`), que as funções SECURITY DEFINER revalidam. `antesDaSessao`
 * serve só ao login (funções "não" e "troca" da lista fechada). Nenhum SQL de tabela aqui: quem chama usa só funções.
 */
export class BancoPlataformaPg implements BancoPlataformaComLogin {
  constructor(
    private readonly pool: pg.Pool,
    private readonly opcoes: OpcoesBancoPlataformaPg = {},
  ) {
    if (opcoes.papel !== undefined && !PAPEL.test(opcoes.papel)) throw new RangeError('BancoPlataformaPg: papel inválido');
  }

  private async prepararBase(c: pg.PoolClient): Promise<void> {
    if (this.opcoes.usarSetRole !== false) {
      await papelPlataforma(c);
    }
    if (this.opcoes.totpObrigatorio) {
      await c.query("SELECT set_config('macuxierp.totp_obrigatorio', 'on', true)");
    }
    if (this.opcoes.planosAtivos === false) {
      await c.query("SELECT set_config('macuxierp.planos_ativos', 'off', true)");
    }
  }

  comPlataforma<R>(sessao: SessaoPlataforma, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    if (!PADRAO_UUID.test(sessao.sessao_id)) return Promise.reject(new RangeError('BancoPlataformaPg.comPlataforma: sessão não é UUID'));
    return transacaoPg(this.pool, this.opcoes.papel, async (c) => {
      await this.prepararBase(c);
      await c.query("SELECT set_config('macuxierp.sessao_superadmin', $1, true)", [sessao.sessao_id]);
    }, fn);
  }

  antesDaSessao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return transacaoPg(this.pool, this.opcoes.papel, (c) => this.prepararBase(c), fn);
  }
}

/**
 * A `plataforma.evento` (migração 0002) não tem colunas para `ator` e `request_id` do envelope: até o banco-dados
 * criá-las, a coluna `payload` guarda `{ ator, request_id, payload }`. Só estas duas funções conhecem o formato.
 */
export interface LinhaEvento {
  id: string;
  tenant_id: string;
  nome: string;
  agregado_id: string;
  versao: string | number;
  ocorrido_em: Date;
  payload: { ator: EnvelopeEvento['ator']; request_id: string; payload: Record<string, unknown> };
}

export const SELECT_EVENTO = 'id, tenant_id, nome, agregado_id, versao, ocorrido_em, payload';

export function envelopeDaLinha(l: LinhaEvento): EnvelopeEvento {
  return {
    id: l.id,
    nome: l.nome,
    tenant_id: l.tenant_id,
    agregado_id: l.agregado_id,
    versao: Number(l.versao),
    ocorrido_em: l.ocorrido_em.toISOString(),
    ator: l.payload.ator,
    request_id: l.payload.request_id,
    payload: l.payload.payload,
  };
}

/**
 * Versão por agregado (T-0034): o advisory lock da transação serializa quem grava no mesmo `(tenant_id, agregado_id)`;
 * depois vem `max(versao) + 1` e o INSERT, em comandos separados (o snapshot de cada comando já enxerga o que outra
 * transação confirmou antes de soltar o lock). Rollback solta o lock sem consumir a versão.
 */
export class OutboxPg implements Outbox {
  async gravar(tx: Transacao, e: EnvelopeEvento): Promise<number> {
    await tx.consultar(`SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2::text, 0))`, [e.tenant_id, e.agregado_id]);
    const corpo: LinhaEvento['payload'] = { ator: e.ator, request_id: e.request_id, payload: e.payload };
    const [inserido] = await tx.consultar<{ versao: string | number }>(
      `INSERT INTO plataforma.evento (id, tenant_id, nome, agregado_id, versao, ocorrido_em, proximo_em, payload)
       SELECT $1, $2, $3, $4, coalesce(max(versao), 0) + 1, $5, $5, $6
         FROM plataforma.evento
        WHERE tenant_id = $2 AND agregado_id = $4
       RETURNING versao`,
      [e.id, e.tenant_id, e.nome, e.agregado_id, e.ocorrido_em, corpo],
    );
    return Number(inserido!.versao);
  }

  async gravarEmLote(tx: Transacao, eventos: readonly EnvelopeEvento[]): Promise<number[]> {
    if (eventos.length === 0) return [];
    if (eventos.length === 1) return [await this.gravar(tx, eventos[0]!)];
    // Locks em ordem determinística de (tenant_id, agregado_id) distintos evitam deadlock sob concorrência.
    const chavesUnicas = [...new Set(eventos.map((e) => `${e.tenant_id}:${e.agregado_id}`))].sort();
    await tx.consultar(
      `SELECT pg_advisory_xact_lock(hashtextextended(c, 0)) FROM unnest($1::text[]) AS c`,
      [chavesUnicas],
    );
    const ids = eventos.map((e) => e.id);
    const tenants = eventos.map((e) => e.tenant_id);
    const nomes = eventos.map((e) => e.nome);
    const agregados = eventos.map((e) => e.agregado_id);
    const ocorridos = eventos.map((e) => e.ocorrido_em);
    const payloads = eventos.map((e) => JSON.stringify({ ator: e.ator, request_id: e.request_id, payload: e.payload } satisfies LinhaEvento['payload']));
    const inseridos = await tx.consultar<{ ord: number; versao: string | number }>(
      `WITH entrada AS (
         SELECT ord::int AS ord, id, tenant_id, nome, agregado_id, ocorrido_em, payload
           FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::uuid[], $5::timestamptz[], $6::jsonb[])
                WITH ORDINALITY AS u(id, tenant_id, nome, agregado_id, ocorrido_em, payload, ord)
       ),
       bases AS (
         SELECT p.tenant_id, p.agregado_id, coalesce(max(ev.versao), 0) AS base
           FROM (SELECT DISTINCT tenant_id, agregado_id FROM entrada) p
           LEFT JOIN plataforma.evento ev
             ON ev.tenant_id = p.tenant_id AND ev.agregado_id = p.agregado_id
          GROUP BY p.tenant_id, p.agregado_id
       ),
       calculado AS (
         SELECT e.ord, e.id, e.tenant_id, e.nome, e.agregado_id,
                b.base + row_number() OVER (PARTITION BY e.tenant_id, e.agregado_id ORDER BY e.ord) AS versao,
                e.ocorrido_em, e.payload
           FROM entrada e
           JOIN bases b ON b.tenant_id = e.tenant_id AND b.agregado_id = e.agregado_id
       ),
       gravado AS (
         INSERT INTO plataforma.evento (id, tenant_id, nome, agregado_id, versao, ocorrido_em, proximo_em, payload)
         SELECT id, tenant_id, nome, agregado_id, versao, ocorrido_em, ocorrido_em, payload
           FROM calculado
          ORDER BY ord
         RETURNING id, versao
       )
       SELECT c.ord, g.versao
         FROM gravado g
         JOIN calculado c ON c.id = g.id
        ORDER BY c.ord`,
      [ids, tenants, nomes, agregados, ocorridos, payloads],
    );
    return inseridos.map((l) => Number(l.versao));
  }
}

export class AuditoriaPg implements DestinoAuditoria {
  async inserir(tx: Transacao, r: RegistroAuditoria): Promise<void> {
    await tx.consultar(
      `INSERT INTO plataforma.auditoria (tenant_id, usuario_id, acao, entidade, entidade_id, antes, depois, request_id, ocorrido_em)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
      // jsonb pelo texto: um valor de string ("x") também vira JSON válido.
      [r.tenant_id, r.usuario_id, r.acao, r.entidade, r.entidade_id, JSON.stringify(r.antes), JSON.stringify(r.depois), r.request_id, r.ocorrido_em],
    );
  }
}

export class FilaDeTrabalhosPg implements FilaDeTrabalhos {
  /** Idempotente por `external_id` (único por tenant): o reenvio devolve o id do trabalho já enfileirado. */
  async enfileirar(tx: Transacao, p: PedidoTrabalho): Promise<{ id: string }> {
    const [novo] = await tx.consultar<{ id: string }>(
      `INSERT INTO plataforma.trabalho (tenant_id, tipo, payload, external_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, external_id) WHERE external_id IS NOT NULL DO NOTHING RETURNING id`,
      [p.tenant_id, p.tipo, p.payload, p.external_id ?? null],
    );
    if (novo) return novo;
    const [existente] = await tx.consultar<{ id: string; tipo: string }>(
      'SELECT id, tipo FROM plataforma.trabalho WHERE tenant_id = $1 AND external_id = $2',
      [p.tenant_id, p.external_id],
    );
    if (!existente || existente.tipo !== p.tipo) throw erros.conflito('external_id já usado por outro trabalho');
    return { id: existente.id };
  }
}

export class CatalogoArquivosPg implements CatalogoArquivos {
  async inserir(tx: Transacao, r: RegistroArquivo): Promise<void> {
    await tx.consultar(
      `INSERT INTO plataforma.arquivo (id, tenant_id, chave_s3, tipo, sha256, tamanho, imutavel, guarda_ate)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [r.id, r.tenant_id, r.chave_s3, r.tipo, r.sha256, r.tamanho, r.imutavel, r.guarda_ate?.toISOString().slice(0, 10) ?? null],
    );
  }
}

/** `plataforma.tenant_modulo` do tenant da transação (a RLS só mostra a dele). */
export class LicencasPg implements FonteLicencasComFuso {
  async ler(tx: Transacao, tenantId: string): Promise<Licenca[]> {
    return tx.consultar<Licenca>(
      'SELECT modulo, ativo, valido_ate FROM plataforma.tenant_modulo WHERE tenant_id = $1 AND deleted_at IS NULL',
      [tenantId],
    );
  }

  /**
   * As mesmas licenças do `ler` e o `plataforma.tenant.fuso`, numa consulta só (T-0042). Parte de uma linha fixa: o
   * tenant sem licença ainda devolve o fuso, e as licenças não dependem da linha do tenant.
   */
  async lerComFuso(tx: Transacao, tenantId: string): Promise<{ licencas: Licenca[]; fuso: string | null }> {
    const linhas = await tx.consultar<{ fuso: string | null; modulo: Licenca['modulo'] | null; ativo: boolean | null; valido_ate: Date | null }>(
      `SELECT t.fuso, m.modulo, m.ativo, m.valido_ate
         FROM (SELECT $1::uuid AS id) p
         LEFT JOIN plataforma.tenant t ON t.id = p.id
         LEFT JOIN plataforma.tenant_modulo m ON m.tenant_id = p.id AND m.deleted_at IS NULL`,
      [tenantId],
    );
    const licencas = linhas.flatMap((l) => (l.modulo === null ? [] : [{ modulo: l.modulo, ativo: l.ativo === true, valido_ate: l.valido_ate }]));
    return { licencas, fuso: linhas[0]?.fuso ?? null };
  }
}

/**
 * Fuso IANA do tenant (`plataforma.tenant.fuso`) para o worker (desenho T-0152, seção 3.2; RN do fuso a numerar pelo PO):
 * lido na hora do uso, na transação do tenant (a RLS só mostra a linha dele), sem cache entre trabalhos. Tenant invisível
 * ou sem fuso cai em `FUSO_PADRAO`, como o `fusoDaRota` da API.
 */
export async function fusoDoTenant(tx: Transacao, tenantId: string): Promise<string> {
  const [linha] = await tx.consultar<{ fuso: string | null }>('SELECT fuso FROM plataforma.tenant WHERE id = $1', [tenantId]);
  return linha?.fuso ?? FUSO_PADRAO;
}

/**
 * TODOS os tenants de `plataforma.tenant`, inclusive suspensos, encerrados e apagados (soft delete), para as rotinas de retenção (LGPD: o prazo
 * vale para quem saiu). Roda em `semTenant`: a RLS do `plataforma.tenant` não mostra linha sem tenant, então a lista vem da função
 * `plataforma.tenants_todos()` (SECURITY DEFINER, EXECUTE só para o `macuxierp_worker`, como a `tenants_ativos()` da 0009), pedida ao banco-dados.
 */
export class TodosTenantsPg implements FonteTodosTenants {
  async todos(tx: Transacao): Promise<string[]> {
    const linhas = await tx.consultar<{ id: string }>('SELECT t AS id FROM plataforma.tenants_todos() t');
    return linhas.map((l) => l.id);
  }
}

/**
 * `plataforma.idempotencia` na transação do tenant (RLS). A vencida é apagada e substituída; a reserva concorrente com
 * a mesma chave espera o `COMMIT` da 1ª no índice único e então lê a resposta dela.
 */
export class IdempotenciaPg implements RepositorioIdempotencia {
  async reservar(tx: Transacao, p: ReservaIdempotencia): Promise<RegistroIdempotencia | null> {
    const chave = [p.tenant_id, p.chave, p.rota];
    await tx.consultar('DELETE FROM plataforma.idempotencia WHERE tenant_id = $1 AND chave = $2 AND rota = $3 AND expira_em <= $4', [...chave, p.agora]);
    const [nova] = await tx.consultar<{ id: string }>(
      `INSERT INTO plataforma.idempotencia (tenant_id, chave, rota, hash_corpo, expira_em) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, chave, rota) DO NOTHING RETURNING id`,
      [...chave, p.hash_corpo, p.expira_em],
    );
    if (nova) return null;
    const [r] = await tx.consultar<RegistroIdempotencia>(
      'SELECT hash_corpo, status, resposta FROM plataforma.idempotencia WHERE tenant_id = $1 AND chave = $2 AND rota = $3',
      chave,
    );
    if (!r) throw erros.conflito('Idempotency-Key em uso: tente de novo');
    return r;
  }

  async concluir(tx: Transacao, p: ConclusaoIdempotencia): Promise<void> {
    await tx.consultar(
      'UPDATE plataforma.idempotencia SET status = $4, resposta = $5::jsonb WHERE tenant_id = $1 AND chave = $2 AND rota = $3',
      // jsonb pelo texto (como na auditoria): string ou null também viram JSON válido.
      [p.tenant_id, p.chave, p.rota, p.status, JSON.stringify(p.resposta ?? null)],
    );
  }
}
