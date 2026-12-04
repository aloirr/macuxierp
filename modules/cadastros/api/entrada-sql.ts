/**
 * T-0057 C3/C4 + T-0168 Fase 2B (ADR 0014 §3 e ADR 0027 §§5, 9): porta e adaptador SQL das tabelas da entrada
 * (`0071`, `0074`, `0123`): lote (delta e completo com trava 30%), cursor, estatísticas e sinal.
 * A API (papel `macuxierp_app`) cria o lote, confirma inativação, lê resultado/cursor e grava sinal;
 * o worker (`macuxierp_worker`) pega o lote da fila, grava resultado, avalia/aplica a trava de 30% e avança o cursor.
 * O `tenant_id` vem sempre da transação (`plataforma.tenant_atual()`, RLS). Nunca guarda nem devolve o dado dos registros
 * depois do estado final: o `corpo` é zerado e os erros levam só índice, `external_id`, campo e código (LGPD).
 */
import { timingSafeEqual } from 'node:crypto';
import { erros, type Transacao } from '@macuxierp/platform-sdk';
import type { CorpoLote, CursorHub, ModoLote, SessaoLote } from '@macuxierp/platform-sdk/hub-v1';
import { cursorDaLinha, type AvisoGuardado, type ErroGuardado, type estadoFinalDoLote, type LoteGuardado } from '../domain';

export interface LoteCriado {
  id: string;
  entidade: string;
  modo: ModoLote;
  recebidos: number;
  hash_corpo: string;
}

export interface LotePendente {
  id: string;
  conector_id: string;
  entidade: string;
  modo?: ModoLote;
  estado?: LoteGuardado['estado'];
  corpo: unknown;
  recebidos: number;
  com_erro?: number;
  sessao_id?: string | null;
  sessao_parte?: number | null;
  sessao_ultimo?: boolean | null;
  confirmado_em?: string | null;
  inativacao_resumo?: Readonly<Record<string, unknown>> | null;
}

export interface ResultadoGravado {
  estado: ReturnType<typeof estadoFinalDoLote>;
  com_erro: number;
  contagens: Readonly<Record<string, number>>;
  erros: readonly ErroGuardado[];
  /** T-0146: avisos por linha; guardados dentro de `contagens` (jsonb) sob a chave `avisos`. */
  avisos?: readonly AvisoGuardado[];
  cursor: CursorHub | null;
  inativacao_resumo?: Readonly<Record<string, unknown>> | null;
  inativadas?: number;
}

export interface AguardandoConfirmacaoGravado {
  com_erro: number;
  contagens: Readonly<Record<string, number>>;
  erros: readonly ErroGuardado[];
  avisos?: readonly AvisoGuardado[];
  confirmacao_token_hash: string;
  confirmacao_expira_em: Date;
  inativacao_resumo: Readonly<Record<string, unknown>>;
}

export interface EstatisticasCursorEntidade {
  total_lotes: number;
  concluidos: number;
  aguardando_confirmacao: number;
  ultimo_lote_id: string | null;
  ultimo_status: LoteGuardado['estado'] | null;
  ultima_sincronizacao_em: string | null;
}

export type ResultadoConfirmacaoApi =
  | { readonly status: 'nao_encontrado' }
  | { readonly status: 'estado_invalido'; readonly lote: LoteGuardado }
  | { readonly status: 'expirado'; readonly lote: LoteGuardado }
  | { readonly status: 'token_invalido'; readonly lote: LoteGuardado }
  | { readonly status: 'confirmado'; readonly lote: LoteGuardado };

export interface SinalGravado {
  versao_conector: string;
  parado_por_versao: boolean;
  /** IP de origem já truncado (`/24` ou `/48`, `RN-INF-21`); opcional para compatibilidade com `/v1/entrada`. */
  ip_origem?: string | null;
}

export interface RepositorioEntrada {
  /** Cria o lote `recebido`; com a mesma `Idempotency-Key` do conector devolve o que já existe (`criado: false`). */
  criarLote(p: {
    credencial_id: string; conector_id: string; entidade: string; modo: ModoLote; idempotency_key: string; hash_corpo: string;
    corpo: CorpoLote; recebidos: number; sessao?: SessaoLote;
  }): Promise<{ lote: LoteCriado; criado: boolean }>;
  lerLote(conectorId: string, id: string): Promise<LoteGuardado | null>;
  lerCursor(conectorId: string, entidade: string): Promise<{ cursor: CursorHub | null; atualizado_em: string | null } | null>;
  estatisticasCursor?(conectorId: string, entidade: string): Promise<EstatisticasCursorEntidade>;
  gravarSinal(conectorId: string, s: SinalGravado, agora: Date): Promise<void>;
  confirmarInativacaoApi?(conectorId: string, id: string, tokenHashHex: string, agora: Date): Promise<ResultadoConfirmacaoApi>;
  // Worker
  /** Trava a fila da entidade do conector e devolve o lote `recebido` (ou `aguardando_confirmacao` já confirmado) mais antigo dela. */
  proximoDaFila(loteId: string): Promise<LotePendente | null>;
  marcarProcessando(id: string, agora: Date): Promise<void>;
  concluir(id: string, r: ResultadoGravado, agora: Date): Promise<void>;
  aguardarConfirmacao?(id: string, r: AguardandoConfirmacaoGravado, agora: Date): Promise<void>;
  concluirConfirmacao?(id: string, r: { estado: ReturnType<typeof estadoFinalDoLote>; cursor: CursorHub | null; inativacao_resumo: Readonly<Record<string, unknown>>; inativadas: number }, agora: Date): Promise<void>;
  falhar(id: string, codigo: string, agora: Date): Promise<void>;
  avancarCursor(conectorId: string, entidade: string, cursor: CursorHub, loteId: string): Promise<void>;
  vistosDaSessao?(conectorId: string, entidade: string, sessaoId: string): Promise<Set<string>>;
  ativosDaEntidade?(entidade: string): Promise<{ id: string; external_id: string | null }[]>;
  inativarCandidatosEntidade?(entidade: string, ids: readonly string[]): Promise<string[]>;
  /** RN-CAD-09 (0074): forma de pagamento do tenant ainda sem condição, pelo `external_id` do Hub; null = não existe (ou foi apagada). */
  lerForma(externalId: string): Promise<FormaGuardada | null>;
  /**
   * RN-CAD-09 (v0.3.26): a forma de mesmo código (sem diferenciar maiúsculas) que o tenant já tem: a da condição com `forma_codigo` igual,
   * a derivada do tPag (condição sem `forma_external_id`) ou a mais antiga de `entrada_forma`. `external_id` nulo = a derivada do tPag.
   */
  formaPorCodigo(codigo: string, tpag: string | null): Promise<{ external_id: string | null } | null>;
  /** Grava ou atualiza a forma por (tenant, external_id); `igual` = nada mudou. O reenvio de uma forma apagada a revive. */
  gravarForma(f: FormaParaGravar): Promise<'nova' | 'alterada' | 'igual'>;
  /** LGPD: o lote `recebido` ou `processando` criado antes do `corte` vira `falhou` (`erro_codigo`), com o corpo zerado. Devolve quantos. Idempotente. */
  expurgarCorpos(corte: Date, codigo: string, agora: Date): Promise<number>;
}

/** Forma de pagamento da `cadastros.entrada_forma`; `tpag` nulo = o ERP ainda não sabe o tPag dela. */
export interface FormaGuardada {
  codigo: string;
  nome: string;
  tpag: string | null;
}

/** A forma como o worker a grava: a guardada mais o conector que a enviou, o `external_id` do Hub e o `ativo`. */
export type FormaParaGravar = FormaGuardada & { conector_id: string; external_id: string; ativo: boolean };

type Linha = Record<string, unknown>;

const ISO = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const TABELA_ENTIDADE_INATIVACAO: Readonly<Record<string, { tabela: string; ondeAtivo: string; temAtivo: boolean }>> = {
  filial: { tabela: 'cadastros.filial', ondeAtivo: 'deleted_at IS NULL AND padrao = false', temAtivo: false },
  vendedor: { tabela: 'cadastros.vendedor', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  catalogo_no: { tabela: 'cadastros.catalogo_no', ondeAtivo: 'deleted_at IS NULL AND ativo = true', temAtivo: true },
  forma_pagamento: { tabela: 'cadastros.entrada_forma', ondeAtivo: 'deleted_at IS NULL AND ativo = true', temAtivo: true },
  prazo_pagamento: { tabela: 'cadastros.condicao_pagamento', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  produto: { tabela: 'cadastros.produto', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  produto_unidade: { tabela: 'cadastros.produto_unidade', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  preco: { tabela: 'cadastros.tabela_preco_item', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  estoque: { tabela: 'cadastros.estoque_saldo', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  cliente: { tabela: 'cadastros.cliente', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
  cliente_endereco: { tabela: 'cadastros.cliente_endereco', ondeAtivo: 'deleted_at IS NULL', temAtivo: false },
};

function hashesIguais(esperadoHex: string, recebidoHex: string): boolean {
  if (esperadoHex.length !== 64 || recebidoHex.length !== 64) return false;
  return timingSafeEqual(Buffer.from(esperadoHex, 'hex'), Buffer.from(recebidoHex, 'hex'));
}

const SELECT_LOTE = `
  id, entidade, modo, estado, contagens, erros, erro_codigo,
  ${ISO('cursor_alterado_em')} AS cursor_alterado_em, cursor_external_id,
  ${ISO('created_at')} AS recebido_em, ${ISO('concluido_em')} AS concluido_em,
  sessao_id, sessao_parte, sessao_ultimo,
  confirmacao_token_hash, ${ISO('confirmacao_expira_em')} AS confirmacao_expira_em,
  ${ISO('confirmado_em')} AS confirmado_em, inativacao_resumo, inativadas`;

export function entradaSql(tx: Transacao): RepositorioEntrada {
  const consultar = <L = Linha>(sql: string, p: readonly unknown[] = []) => tx.consultar<L>(sql, p);
  return {
    async criarLote(p) {
      let novo: LoteCriado[];
      try {
        novo = await consultar<LoteCriado>(
          `INSERT INTO cadastros.entrada_lote (
             tenant_id, credencial_id, conector_id, entidade, modo, idempotency_key, hash_corpo, corpo, recebidos,
             sessao_id, sessao_parte, sessao_ultimo
           )
           VALUES (plataforma.tenant_atual(), $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
           ON CONFLICT (tenant_id, conector_id, idempotency_key) DO NOTHING
           RETURNING id, entidade, modo, recebidos, hash_corpo`,
          [
            p.credencial_id, p.conector_id, p.entidade, p.modo, p.idempotency_key, p.hash_corpo,
            JSON.stringify(p.corpo), p.recebidos,
            p.sessao?.id ?? null, p.sessao?.parte ?? null, p.sessao?.ultimo ?? null,
          ],
        );
      } catch (e) {
        const pg = e as { code?: string; constraint?: string };
        if (pg.code === '23505' && pg.constraint === 'entrada_lote_sessao_parte_uq') {
          throw erros.conflito('Sessão e parte do lote já foram enviadas com outra Idempotency-Key');
        }
        throw e;
      }
      if (novo[0]) return { lote: novo[0], criado: true };
      const antigo = await consultar<LoteCriado>(
        'SELECT id, entidade, modo, recebidos, hash_corpo FROM cadastros.entrada_lote WHERE conector_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL',
        [p.conector_id, p.idempotency_key],
      );
      if (!antigo[0]) throw new Error('lote da entrada: conflito de idempotência sem a linha existente');
      return { lote: antigo[0], criado: false };
    },

    async lerLote(conectorId, id) {
      const r = await consultar<LoteGuardado>(
        `SELECT ${SELECT_LOTE}
           FROM cadastros.entrada_lote WHERE id = $1 AND conector_id = $2 AND deleted_at IS NULL`,
        [id, conectorId],
      );
      return r[0] ?? null;
    },

    async lerForma(externalId) {
      const r = await consultar<FormaGuardada>('SELECT codigo, nome, tpag FROM cadastros.entrada_forma WHERE external_id = $1 AND deleted_at IS NULL', [externalId]);
      return r[0] ?? null;
    },

    async formaPorCodigo(codigo, tpag) {
      const c = await consultar<{ external_id: string | null }>(
        `SELECT forma_external_id AS external_id FROM cadastros.condicao_pagamento
          WHERE deleted_at IS NULL AND (upper(forma_codigo) = upper($1) OR (forma_codigo IS NULL AND forma_external_id IS NULL AND $2::text IS NOT NULL AND forma_tpag = $2::text))
          ORDER BY (forma_external_id IS NULL), created_at, id LIMIT 1`,
        [codigo, tpag],
      );
      if (c[0]) return c[0];
      const e = await consultar<{ external_id: string | null }>(
        'SELECT external_id FROM cadastros.entrada_forma WHERE upper(codigo) = upper($1) AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1', [codigo],
      );
      return e[0] ?? null;
    },

    async gravarForma(f) {
      const r = await consultar<{ nova: boolean }>(
        `INSERT INTO cadastros.entrada_forma (tenant_id, conector_id, external_id, codigo, nome, tpag, ativo)
         VALUES (plataforma.tenant_atual(), $1::cadastros.entrada_conector_id, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, external_id) DO UPDATE
           SET conector_id = EXCLUDED.conector_id, codigo = EXCLUDED.codigo, nome = EXCLUDED.nome, tpag = EXCLUDED.tpag, ativo = EXCLUDED.ativo,
               deleted_at = NULL, updated_at = now()
           WHERE (cadastros.entrada_forma.codigo, cadastros.entrada_forma.nome, cadastros.entrada_forma.tpag, cadastros.entrada_forma.ativo) IS DISTINCT FROM
                 (EXCLUDED.codigo, EXCLUDED.nome, EXCLUDED.tpag, EXCLUDED.ativo) OR cadastros.entrada_forma.deleted_at IS NOT NULL
         RETURNING (xmax = 0) AS nova`,
        [f.conector_id, f.external_id, f.codigo, f.nome, f.tpag, f.ativo],
      );
      return r[0] ? (r[0].nova ? 'nova' : 'alterada') : 'igual';
    },

    async lerCursor(conectorId, entidade) {
      const r = await consultar<{ alterado_em: string | null; external_id: string | null; atualizado_em: string | null }>(
        `SELECT ${ISO('cursor_alterado_em')} AS alterado_em, cursor_external_id AS external_id, ${ISO('updated_at')} AS atualizado_em
           FROM cadastros.entrada_cursor WHERE conector_id = $1 AND entidade = $2 AND deleted_at IS NULL`,
        [conectorId, entidade],
      );
      const l = r[0];
      if (!l) return null;
      return { cursor: cursorDaLinha(l.alterado_em, l.external_id), atualizado_em: l.atualizado_em };
    },

    async estatisticasCursor(conectorId, entidade) {
      const r = await consultar<EstatisticasCursorEntidade>(
        `SELECT
           count(*)::int AS total_lotes,
           count(*) FILTER (WHERE estado IN ('concluido', 'concluido_com_erros'))::int AS concluidos,
           count(*) FILTER (WHERE estado = 'aguardando_confirmacao')::int AS aguardando_confirmacao,
           (SELECT id FROM cadastros.entrada_lote x WHERE x.conector_id = $1 AND x.entidade = $2 AND x.deleted_at IS NULL ORDER BY x.created_at DESC, x.id DESC LIMIT 1) AS ultimo_lote_id,
           (SELECT estado FROM cadastros.entrada_lote x WHERE x.conector_id = $1 AND x.entidade = $2 AND x.deleted_at IS NULL ORDER BY x.created_at DESC, x.id DESC LIMIT 1) AS ultimo_status,
           ${ISO('max(concluido_em)')} AS ultima_sincronizacao_em
         FROM cadastros.entrada_lote
         WHERE conector_id = $1 AND entidade = $2 AND deleted_at IS NULL`,
        [conectorId, entidade],
      );
      return r[0] ?? {
        total_lotes: 0,
        concluidos: 0,
        aguardando_confirmacao: 0,
        ultimo_lote_id: null,
        ultimo_status: null,
        ultima_sincronizacao_em: null,
      };
    },

    async gravarSinal(conectorId, s, agora) {
      await consultar(
        `INSERT INTO cadastros.entrada_sinal (tenant_id, conector_id, ultimo_sinal_em, versao_conector, parado_por_versao, ip_origem)
         VALUES (plataforma.tenant_atual(), $1, $2, $3, $4, $5::cidr)
         ON CONFLICT (tenant_id, conector_id) DO UPDATE
           SET ultimo_sinal_em = EXCLUDED.ultimo_sinal_em,
               versao_conector = EXCLUDED.versao_conector,
               parado_por_versao = EXCLUDED.parado_por_versao,
               ip_origem = COALESCE(EXCLUDED.ip_origem, cadastros.entrada_sinal.ip_origem)`,
        [conectorId, agora.toISOString(), s.versao_conector, s.parado_por_versao, s.ip_origem ?? null],
      );
    },

    async confirmarInativacaoApi(conectorId, id, tokenHashHex, agora) {
      const r = await consultar<LoteGuardado>(
        `SELECT ${SELECT_LOTE}
           FROM cadastros.entrada_lote
          WHERE id = $1 AND conector_id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
        [id, conectorId],
      );
      const lote = r[0];
      if (!lote) return { status: 'nao_encontrado' };
      if (lote.estado !== 'aguardando_confirmacao' || lote.confirmado_em !== null) {
        return { status: 'estado_invalido', lote };
      }
      if (!lote.confirmacao_expira_em || new Date(lote.confirmacao_expira_em).getTime() <= agora.getTime()) {
        return { status: 'expirado', lote };
      }
      if (!lote.confirmacao_token_hash || !hashesIguais(lote.confirmacao_token_hash.toLowerCase(), tokenHashHex.toLowerCase())) {
        return { status: 'token_invalido', lote };
      }
      const agoraIso = agora.toISOString();
      const atualizados = await consultar<LoteGuardado>(
        `UPDATE cadastros.entrada_lote
            SET confirmado_em = $3::timestamptz,
                confirmacao_token_hash = NULL,
                confirmacao_expira_em = NULL,
                inativacao_resumo = coalesce(inativacao_resumo, '{}'::jsonb) || jsonb_build_object(
                  'situacao', 'confirmada',
                  'confirmada_em', $4::text,
                  'confirmada_via', 'api',
                  'confirmacao_requerida', false
                )
          WHERE id = $1 AND conector_id = $2
          RETURNING ${SELECT_LOTE}`,
        [id, conectorId, agoraIso, agoraIso],
      );
      return { status: 'confirmado', lote: atualizados[0] ?? lote };
    },

    async proximoDaFila(loteId) {
      const base = await consultar<{ conector_id: string; entidade: string }>('SELECT conector_id, entidade FROM cadastros.entrada_lote WHERE id = $1 AND deleted_at IS NULL', [loteId]);
      const chave = base[0];
      if (!chave) return null;
      // Serializa o conector e a entidade na transação: dois trabalhos do mesmo par nunca processam ao mesmo tempo.
      await consultar('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`cadastros.entrada_lote/${chave.conector_id}/${chave.entidade}`]);
      const r = await consultar<LotePendente>(
        `SELECT id, conector_id, entidade, modo, estado, corpo, recebidos, com_erro,
                sessao_id, sessao_parte, sessao_ultimo, ${ISO('confirmado_em')} AS confirmado_em, inativacao_resumo
           FROM cadastros.entrada_lote
          WHERE conector_id = $1 AND entidade = $2
            AND (estado = 'recebido' OR (estado = 'aguardando_confirmacao' AND confirmado_em IS NOT NULL))
            AND deleted_at IS NULL
          ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
        [chave.conector_id, chave.entidade],
      );
      return r[0] ?? null;
    },

    async marcarProcessando(id, agora) {
      await consultar("UPDATE cadastros.entrada_lote SET estado = 'processando', processado_em = $2 WHERE id = $1", [id, agora.toISOString()]);
    },

    async concluir(id, r, agora) {
      await consultar(
        `UPDATE cadastros.entrada_lote
            SET estado = $2, com_erro = $3, contagens = $4::jsonb, erros = $5::jsonb, corpo = NULL, concluido_em = $6,
                cursor_alterado_em = $7, cursor_external_id = $8,
                inativacao_resumo = COALESCE($9::jsonb, inativacao_resumo),
                inativadas = COALESCE($10::int, inativadas)
          WHERE id = $1`,
        [
          id, r.estado, r.com_erro,
          JSON.stringify({ ...r.contagens, ...(r.avisos && r.avisos.length > 0 ? { avisos: r.avisos } : {}) }),
          JSON.stringify(r.erros), agora.toISOString(),
          r.cursor?.alterado_em ?? null, r.cursor?.external_id ?? null,
          r.inativacao_resumo ? JSON.stringify(r.inativacao_resumo) : null,
          r.inativadas ?? null,
        ],
      );
    },

    async aguardarConfirmacao(id, r, _agora) {
      await consultar(
        `UPDATE cadastros.entrada_lote
            SET estado = 'aguardando_confirmacao',
                com_erro = $2,
                contagens = $3::jsonb,
                erros = $4::jsonb,
                corpo = NULL,
                concluido_em = NULL,
                cursor_alterado_em = NULL,
                cursor_external_id = NULL,
                confirmacao_token_hash = $5,
                confirmacao_expira_em = $6,
                inativacao_resumo = $7::jsonb
          WHERE id = $1`,
        [
          id, r.com_erro,
          JSON.stringify({ ...r.contagens, ...(r.avisos && r.avisos.length > 0 ? { avisos: r.avisos } : {}) }),
          JSON.stringify(r.erros),
          r.confirmacao_token_hash,
          r.confirmacao_expira_em.toISOString(),
          JSON.stringify(r.inativacao_resumo),
        ],
      );
    },

    async concluirConfirmacao(id, r, agora) {
      await consultar(
        `UPDATE cadastros.entrada_lote
            SET estado = $2,
                concluido_em = $3,
                cursor_alterado_em = $4,
                cursor_external_id = $5,
                inativacao_resumo = $6::jsonb,
                inativadas = $7
          WHERE id = $1`,
        [
          id, r.estado, agora.toISOString(),
          r.cursor?.alterado_em ?? null, r.cursor?.external_id ?? null,
          JSON.stringify(r.inativacao_resumo), r.inativadas,
        ],
      );
    },

    async falhar(id, codigo, agora) {
      await consultar(
        `UPDATE cadastros.entrada_lote SET estado = 'falhou', erro_codigo = $2, corpo = NULL, concluido_em = $3, cursor_alterado_em = NULL, cursor_external_id = NULL
          WHERE id = $1 AND estado IN ('recebido', 'processando')`,
        [id, codigo, agora.toISOString()],
      );
    },

    async expurgarCorpos(corte, codigo, agora) {
      // SKIP LOCKED: o lote que o worker está processando agora (travado) fica para a próxima rodada.
      const r = await consultar(
        `UPDATE cadastros.entrada_lote SET estado = 'falhou', erro_codigo = $2, corpo = NULL, concluido_em = $3, cursor_alterado_em = NULL, cursor_external_id = NULL
          WHERE id IN (SELECT id FROM cadastros.entrada_lote
                        WHERE estado IN ('recebido', 'processando') AND created_at < $1 AND deleted_at IS NULL FOR UPDATE SKIP LOCKED)
          RETURNING id`,
        [corte.toISOString(), codigo, agora.toISOString()],
      );
      return r.length;
    },

    async avancarCursor(conectorId, entidade, cursor, loteId) {
      await consultar(
        `INSERT INTO cadastros.entrada_cursor (tenant_id, conector_id, entidade, cursor_alterado_em, cursor_external_id, ultimo_lote_id)
         VALUES (plataforma.tenant_atual(), $1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, conector_id, entidade) DO UPDATE
           SET cursor_alterado_em = EXCLUDED.cursor_alterado_em, cursor_external_id = EXCLUDED.cursor_external_id, ultimo_lote_id = EXCLUDED.ultimo_lote_id
         WHERE entrada_cursor.cursor_alterado_em IS NULL
            OR (entrada_cursor.cursor_alterado_em, entrada_cursor.cursor_external_id) < (EXCLUDED.cursor_alterado_em, EXCLUDED.cursor_external_id)`,
        [conectorId, entidade, cursor.alterado_em, cursor.external_id, loteId],
      );
    },

    async vistosDaSessao(conectorId, entidade, sessaoId) {
      const r = await consultar<{ inativacao_resumo: Record<string, unknown> | null }>(
        `SELECT inativacao_resumo FROM cadastros.entrada_lote
          WHERE conector_id = $1 AND entidade = $2 AND sessao_id = $3 AND deleted_at IS NULL AND inativacao_resumo IS NOT NULL`,
        [conectorId, entidade, sessaoId],
      );
      const vistos = new Set<string>();
      for (const row of r) {
        const lista = row.inativacao_resumo?.vistos_external_ids;
        if (Array.isArray(lista)) {
          for (const item of lista) {
            if (typeof item === 'string') vistos.add(item);
          }
        }
      }
      return vistos;
    },

    async ativosDaEntidade(entidade) {
      const cfg = TABELA_ENTIDADE_INATIVACAO[entidade];
      if (!cfg) return [];
      return consultar<{ id: string; external_id: string | null }>(
        `SELECT id, external_id FROM ${cfg.tabela} WHERE ${cfg.ondeAtivo} ORDER BY id`,
      );
    },

    async inativarCandidatosEntidade(entidade, ids) {
      const cfg = TABELA_ENTIDADE_INATIVACAO[entidade];
      if (!cfg || ids.length === 0) return [];
      const setClause = cfg.temAtivo ? 'deleted_at = now(), ativo = false' : 'deleted_at = now()';
      const r = await consultar<{ id: string }>(
        `UPDATE ${cfg.tabela} SET ${setClause} WHERE id = ANY($1::uuid[]) AND ${cfg.ondeAtivo} RETURNING id`,
        [[...ids]],
      );
      return r.map((x) => x.id);
    },
  };
}
