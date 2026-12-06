/**
 * Adaptador PostgreSQL dedicado à API REST Central (`/v1/titulos` e `/v1/notas-fiscais`, T-0168 Fase 3B, ADR 0027).
 * Roda exclusivamente na transação do tenant (`app.tenant_id` / RLS) com o papel `macuxierp_app`.
 *
 * - Paginação delta determinística sobre `(date_trunc('milliseconds', updated_at), id)` aproveitando os índices
 *   `titulo_delta_idx` e `nota_delta_idx` da migração 0122;
 * - Dinheiro lido via `bigint::text` e convertido em inteiro seguro (`RN-INF-20` / Regra 4);
 * - Resolução determinística de `:id` (UUID → `id`; `ext:<external_id>` → `external_id`, sem fallback, `RN-INF-24`);
 * - Nenhuma exclusão física em `faturamento.titulo` nem qualquer escrita em `faturamento.nota*` (`RN-INF-18`/`RN-INF-19`).
 */
import type { CursorDeltaDados, IdentificadorRest, Transacao } from '@macuxierp/platform-sdk';
import type {
  Ambiente,
  BaixaTituloRest,
  NotaFiscalRestEvento,
  NotaFiscalRestItem,
  NotaFiscalRestItemDetalhe,
  QueryNotasFiscaisRest,
  QueryTitulosRest,
  StatusEvento,
  StatusNota,
  StatusTitulo,
  TipoEmissao,
  TituloRestItem,
} from '../contracts';
import { dataExclusaoLogicaTitulo, tituloEstaAtivo } from '../domain';

const ISO_MS = (c: string): string =>
  `to_char(date_trunc('milliseconds', ${c}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

function inteiroSeguro(texto: string | number): number {
  const n = typeof texto === 'number' ? texto : Number(texto);
  if (!Number.isSafeInteger(n)) {
    throw new Error('Valor inteiro em centavos/quantidade fora da faixa segura.');
  }
  return n;
}

export interface NotaParaTituloRest {
  readonly id: string;
  readonly pedido_id: string | null;
  readonly filial_id: string;
  readonly cliente_id: string;
  readonly ambiente: Ambiente;
  readonly serie: number;
  readonly numero: number | null;
  readonly total_centavos: number;
  readonly emitida_em: string;
  readonly status: StatusNota;
  readonly conta_como_real: boolean;
}

export interface NotaParaDanfeRest {
  readonly id: string;
  readonly filial_id: string;
  readonly chave: string | null;
  readonly status: StatusNota;
  readonly tipo_emissao: TipoEmissao;
  readonly epec_protocolo: string | null;
  readonly epec_autorizada_em: string | null;
}

export interface DadosInserirTituloRest {
  readonly nota_id: string;
  readonly filial_id: string;
  readonly cliente_id: string;
  readonly ambiente: Ambiente;
  readonly conta_como_real: boolean;
  readonly parcela: number;
  readonly total_parcelas: number;
  readonly vencimento: string;
  readonly valor_centavos: number;
  readonly external_id: string | null;
}

export interface DadosInserirBaixaRest {
  readonly valor_centavos: number;
  readonly forma: string;
  readonly baixado_em: Date;
  readonly external_id: string | null;
}

export interface RepositorioApiRestFaturamento {
  // ---- Títulos ----
  listarTitulosDelta(tx: Transacao, filtro: QueryTitulosRest, cursor: CursorDeltaDados | null): Promise<TituloRestItem[]>;
  obterTitulo(tx: Transacao, id: IdentificadorRest, opcoes?: { readonly travar?: boolean }): Promise<TituloRestItem | null>;
  obterTituloPorNotaEParcela(tx: Transacao, notaId: string, parcela: number): Promise<TituloRestItem | null>;
  baixasDoTitulo(tx: Transacao, tituloId: string): Promise<BaixaTituloRest[]>;
  obterBaixaPorExternalId(tx: Transacao, externalId: string): Promise<BaixaTituloRest | null>;
  inserirTitulo(tx: Transacao, dados: DadosInserirTituloRest): Promise<TituloRestItem>;
  atualizarVencimentoTitulo(tx: Transacao, tituloId: string, vencimento: string): Promise<TituloRestItem>;
  cancelarTitulo(tx: Transacao, tituloId: string): Promise<TituloRestItem>;
  registrarBaixa(tx: Transacao, tituloId: string, dados: DadosInserirBaixaRest): Promise<BaixaTituloRest>;
  lerNotaParaTitulo(tx: Transacao, notaId: string): Promise<NotaParaTituloRest | null>;

  // ---- Notas Fiscais (ESTRITAMENTE SOMENTE LEITURA, RN-INF-19) ----
  listarNotasDelta(tx: Transacao, filtro: QueryNotasFiscaisRest, cursor: CursorDeltaDados | null): Promise<NotaFiscalRestItem[]>;
  obterNota(tx: Transacao, id: IdentificadorRest): Promise<NotaFiscalRestItem | null>;
  obterNotaParaDanfe(tx: Transacao, id: IdentificadorRest): Promise<NotaParaDanfeRest | null>;
  itensDaNota(tx: Transacao, notaId: string): Promise<NotaFiscalRestItemDetalhe[]>;
  itensDasNotas(tx: Transacao, notaIds: readonly string[]): Promise<Map<string, NotaFiscalRestItemDetalhe[]>>;
  eventosDaNota(tx: Transacao, notaId: string): Promise<NotaFiscalRestEvento[]>;
  lerXmlAutorizado(tx: Transacao, notaId: string): Promise<{ readonly xml: string; readonly chave_acesso: string } | null>;
  lerUltimoXmlAssinado(tx: Transacao, notaId: string): Promise<{ readonly xml: string } | null>;
}

interface LinhaTituloCrua {
  id: string;
  external_id: string | null;
  nota_id: string;
  filial_id: string;
  cliente_id: string;
  ambiente: Ambiente;
  conta_como_real: boolean;
  parcela: number;
  total_parcelas: number;
  vencimento: string;
  valor_centavos: string;
  saldo_centavos: string;
  status: StatusTitulo;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const COLUNAS_TITULO_REST = `
  t.id,
  t.external_id,
  t.nota_id,
  t.filial_id,
  t.cliente_id,
  t.ambiente,
  t.conta_como_real,
  t.parcela::int AS parcela,
  t.total_parcelas::int AS total_parcelas,
  to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
  t.valor_centavos::text AS valor_centavos,
  t.saldo_centavos::text AS saldo_centavos,
  t.status,
  ${ISO_MS('t.created_at')} AS created_at,
  ${ISO_MS('t.updated_at')} AS updated_at,
  ${ISO_MS('t.deleted_at')} AS deleted_at
`;

function mapearTitulo(l: LinhaTituloCrua): TituloRestItem {
  return {
    id: l.id,
    external_id: l.external_id,
    ativo: tituloEstaAtivo({ status: l.status, deleted_at: l.deleted_at }),
    nota_id: l.nota_id,
    filial_id: l.filial_id,
    cliente_id: l.cliente_id,
    ambiente: l.ambiente,
    conta_como_real: l.conta_como_real,
    parcela: l.parcela,
    total_parcelas: l.total_parcelas,
    vencimento: l.vencimento,
    valor_cents: inteiroSeguro(l.valor_centavos),
    saldo_cents: inteiroSeguro(l.saldo_centavos),
    status: l.status,
    created_at: l.created_at,
    updated_at: l.updated_at,
    deleted_at: dataExclusaoLogicaTitulo({ status: l.status, deleted_at: l.deleted_at, updated_at: l.updated_at }),
  };
}

interface LinhaBaixaCrua {
  id: string;
  external_id: string | null;
  titulo_id: string;
  valor_centavos: string;
  forma: string;
  baixado_em: string;
  estornada_em: string | null;
  created_at: string;
  updated_at: string;
}

const COLUNAS_BAIXA_REST = `
  b.id,
  b.external_id,
  b.titulo_id,
  b.valor_centavos::text AS valor_centavos,
  b.forma,
  ${ISO_MS('b.baixado_em')} AS baixado_em,
  ${ISO_MS('b.estornada_em')} AS estornada_em,
  ${ISO_MS('b.created_at')} AS created_at,
  ${ISO_MS('b.updated_at')} AS updated_at
`;

function mapearBaixa(l: LinhaBaixaCrua): BaixaTituloRest {
  return {
    id: l.id,
    external_id: l.external_id,
    titulo_id: l.titulo_id,
    valor_cents: inteiroSeguro(l.valor_centavos),
    forma: l.forma,
    baixado_em: l.baixado_em,
    estornada_em: l.estornada_em,
    created_at: l.created_at,
    updated_at: l.updated_at,
  };
}

interface LinhaNotaCrua {
  id: string;
  external_id: string | null;
  pedido_id: string | null;
  filial_id: string;
  cliente_id: string;
  modelo: number;
  serie: number;
  numero: number | null;
  chave_acesso: string | null;
  status: StatusNota;
  ambiente: Ambiente;
  conta_como_real: boolean;
  tipo_emissao: TipoEmissao;
  natureza_operacao: string;
  protocolo: string | null;
  c_stat: number | null;
  x_motivo: string | null;
  total_nota_centavos: string;
  produtos_centavos: string;
  desconto_centavos: string;
  frete_centavos: string;
  seguro_centavos: string;
  outras_centavos: string;
  icms_centavos: string;
  icms_st_centavos: string;
  ipi_centavos: string;
  pis_centavos: string;
  cofins_centavos: string;
  emitida_em: string;
  autorizada_em: string | null;
  cancelada_em: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const EXPR_CONTA_COMO_REAL = `(n.ambiente = 'homologacao' AND COALESCE((n.pagamento->>'conta_como_real')::boolean, false))`;

const COLUNAS_NOTA_REST = `
  n.id,
  n.external_id,
  n.pedido_id,
  n.filial_id,
  n.cliente_id,
  n.modelo::int AS modelo,
  n.serie::int AS serie,
  n.numero,
  n.chave_acesso,
  n.status,
  n.ambiente,
  ${EXPR_CONTA_COMO_REAL} AS conta_como_real,
  n.tipo_emissao::int AS tipo_emissao,
  n.natureza_operacao,
  n.protocolo,
  n.c_stat::int AS c_stat,
  n.x_motivo,
  n.total_nota_centavos::text AS total_nota_centavos,
  n.produtos_centavos::text AS produtos_centavos,
  n.desconto_centavos::text AS desconto_centavos,
  n.frete_centavos::text AS frete_centavos,
  n.seguro_centavos::text AS seguro_centavos,
  n.outras_centavos::text AS outras_centavos,
  n.icms_centavos::text AS icms_centavos,
  n.icms_st_centavos::text AS icms_st_centavos,
  n.ipi_centavos::text AS ipi_centavos,
  n.pis_centavos::text AS pis_centavos,
  n.cofins_centavos::text AS cofins_centavos,
  ${ISO_MS('n.emitida_em')} AS emitida_em,
  ${ISO_MS('n.autorizada_em')} AS autorizada_em,
  ${ISO_MS('n.cancelada_em')} AS cancelada_em,
  ${ISO_MS('n.created_at')} AS created_at,
  ${ISO_MS('n.updated_at')} AS updated_at,
  ${ISO_MS('n.deleted_at')} AS deleted_at
`;

function mapearNota(l: LinhaNotaCrua): NotaFiscalRestItem {
  return {
    id: l.id,
    external_id: l.external_id,
    ativo: l.deleted_at === null,
    pedido_id: l.pedido_id,
    filial_id: l.filial_id,
    cliente_id: l.cliente_id,
    modelo: l.modelo,
    serie: l.serie,
    numero: l.numero,
    chave: l.chave_acesso,
    status: l.status,
    ambiente: l.ambiente,
    conta_como_real: l.conta_como_real,
    tipo_emissao: l.tipo_emissao,
    natureza_operacao: l.natureza_operacao,
    protocolo: l.protocolo,
    c_stat: l.c_stat,
    x_motivo: l.x_motivo,
    valor_total_cents: inteiroSeguro(l.total_nota_centavos),
    produtos_cents: inteiroSeguro(l.produtos_centavos),
    desconto_cents: inteiroSeguro(l.desconto_centavos),
    frete_cents: inteiroSeguro(l.frete_centavos),
    seguro_cents: inteiroSeguro(l.seguro_centavos),
    outras_cents: inteiroSeguro(l.outras_centavos),
    icms_cents: inteiroSeguro(l.icms_centavos),
    icms_st_cents: inteiroSeguro(l.icms_st_centavos),
    ipi_cents: inteiroSeguro(l.ipi_centavos),
    pis_cents: inteiroSeguro(l.pis_centavos),
    cofins_cents: inteiroSeguro(l.cofins_centavos),
    emitida_em: l.emitida_em,
    autorizada_em: l.autorizada_em,
    cancelada_em: l.cancelada_em,
    created_at: l.created_at,
    updated_at: l.updated_at,
    deleted_at: l.deleted_at,
  };
}

interface LinhaItemNotaCrua {
  nota_id?: string;
  sequencia: number;
  produto_id: string;
  codigo: string | null;
  descricao: string | null;
  ncm: string | null;
  unidade: string | null;
  cfop: string;
  cst: string | null;
  quantidade: string;
  valor_unitario_centavos: string;
  valor_produto_centavos: string;
  desconto_centavos: string;
  frete_centavos: string;
  outras_centavos: string;
  valor_total_centavos: string;
}

interface LinhaEventoNotaCrua {
  id: string;
  nota_id: string;
  tipo: 'cancelamento' | 'cce';
  n_seq_evento: number;
  texto: string;
  status: StatusEvento;
  protocolo: string | null;
  c_stat: number | null;
  x_motivo: string | null;
  registrado_em: string | null;
  created_at: string;
  updated_at: string;
}

function clausulaIdentificador(alias: string, id: IdentificadorRest, indiceParam: number): { sql: string; valor: string } {
  if (id.tipo === 'uuid') {
    return { sql: `${alias}.id = $${indiceParam}::uuid`, valor: id.id };
  }
  return { sql: `${alias}.external_id = $${indiceParam}::text`, valor: id.externalId };
}

export const repositorioApiRestFaturamentoSql: RepositorioApiRestFaturamento = {
  async listarTitulosDelta(tx, f, cursor) {
    const incluirInativos = f.incluir_inativos || f.status === 'cancelado';
    const alteradoDesde = cursor ? null : (f.alterado_desde ?? null);
    const linhas = await tx.consultar<LinhaTituloCrua>(
      `SELECT ${COLUNAS_TITULO_REST}
         FROM faturamento.titulo t
        WHERE ($1::boolean = true OR (t.deleted_at IS NULL AND t.status <> 'cancelado'))
          AND ($2::timestamptz IS NULL OR t.updated_at >= $2::timestamptz)
          AND (
            $3::timestamptz IS NULL
            OR (
              t.updated_at >= $3::timestamptz
              AND (
                date_trunc('milliseconds', t.updated_at) > $3::timestamptz
                OR (date_trunc('milliseconds', t.updated_at) = $3::timestamptz AND t.id > $4::uuid)
              )
            )
          )
          AND ($5::uuid IS NULL OR t.cliente_id = $5::uuid)
          AND ($6::uuid IS NULL OR t.nota_id = $6::uuid)
          AND ($7::uuid IS NULL OR t.filial_id = $7::uuid)
          AND ($8::text IS NULL OR t.status = $8::text)
          AND ($9::text IS NULL OR t.ambiente = $9::text)
          AND ($10::date IS NULL OR t.vencimento >= $10::date)
          AND ($11::date IS NULL OR t.vencimento <= $11::date)
        ORDER BY date_trunc('milliseconds', t.updated_at) ASC, t.id ASC
        LIMIT $12`,
      [
        incluirInativos,
        alteradoDesde,
        cursor?.updated_at ?? null,
        cursor?.id ?? null,
        f.cliente_id ?? null,
        f.nota_id ?? null,
        f.filial_id ?? null,
        f.status ?? null,
        f.ambiente ?? null,
        f.vencimento_de ?? null,
        f.vencimento_ate ?? null,
        f.limite + 1,
      ],
    );
    return linhas.map(mapearTitulo);
  },

  async obterTitulo(tx, id, opcoes) {
    const { sql, valor } = clausulaIdentificador('t', id, 1);
    const [l] = await tx.consultar<LinhaTituloCrua>(
      `SELECT ${COLUNAS_TITULO_REST}
         FROM faturamento.titulo t
        WHERE ${sql}
        ${opcoes?.travar ? 'FOR UPDATE OF t' : ''}`,
      [valor],
    );
    return l ? mapearTitulo(l) : null;
  },

  async obterTituloPorNotaEParcela(tx, notaId, parcela) {
    const [l] = await tx.consultar<LinhaTituloCrua>(
      `SELECT ${COLUNAS_TITULO_REST}
         FROM faturamento.titulo t
        WHERE t.nota_id = $1::uuid AND t.parcela = $2::smallint`,
      [notaId, parcela],
    );
    return l ? mapearTitulo(l) : null;
  },

  async baixasDoTitulo(tx, tituloId) {
    const linhas = await tx.consultar<LinhaBaixaCrua>(
      `SELECT ${COLUNAS_BAIXA_REST}
         FROM faturamento.titulo_baixa b
        WHERE b.titulo_id = $1::uuid
        ORDER BY b.created_at ASC, b.id ASC`,
      [tituloId],
    );
    return linhas.map(mapearBaixa);
  },

  async obterBaixaPorExternalId(tx, externalId) {
    const [l] = await tx.consultar<LinhaBaixaCrua>(
      `SELECT ${COLUNAS_BAIXA_REST}
         FROM faturamento.titulo_baixa b
        WHERE b.external_id = $1::text`,
      [externalId],
    );
    return l ? mapearBaixa(l) : null;
  },

  async inserirTitulo(tx, d) {
    const [l] = await tx.consultar<LinhaTituloCrua>(
      `INSERT INTO faturamento.titulo AS t (
          tenant_id, nota_id, filial_id, cliente_id, ambiente, conta_como_real,
          parcela, total_parcelas, vencimento, valor_centavos, saldo_centavos, status, external_id
        )
        VALUES (
          plataforma.tenant_atual(), $1::uuid, $2::uuid, $3::uuid, $4::text, $5::boolean,
          $6::smallint, $7::smallint, $8::date, $9::bigint, $9::bigint, 'aberto', $10::text
        )
        RETURNING ${COLUNAS_TITULO_REST}`,
      [
        d.nota_id,
        d.filial_id,
        d.cliente_id,
        d.ambiente,
        d.conta_como_real,
        d.parcela,
        d.total_parcelas,
        d.vencimento,
        d.valor_centavos,
        d.external_id,
      ],
    );
    if (!l) throw new Error('RN-FAT-06: criação de título não devolveu linha.');
    return mapearTitulo(l);
  },

  async atualizarVencimentoTitulo(tx, tituloId, vencimento) {
    const [l] = await tx.consultar<LinhaTituloCrua>(
      `UPDATE faturamento.titulo AS t
          SET vencimento = $2::date, updated_at = now()
        WHERE t.id = $1::uuid AND t.status = 'aberto'
        RETURNING ${COLUNAS_TITULO_REST}`,
      [tituloId, vencimento],
    );
    if (!l) throw new Error('RN-FAT-06: título não está aberto para alterar vencimento.');
    return mapearTitulo(l);
  },

  async cancelarTitulo(tx, tituloId) {
    const [l] = await tx.consultar<LinhaTituloCrua>(
      `UPDATE faturamento.titulo AS t
          SET status = 'cancelado', updated_at = now()
        WHERE t.id = $1::uuid AND t.status = 'aberto'
        RETURNING ${COLUNAS_TITULO_REST}`,
      [tituloId],
    );
    if (!l) throw new Error('RN-FAT-06: título não está aberto para cancelamento.');
    return mapearTitulo(l);
  },

  async registrarBaixa(tx, tituloId, b) {
    const [l] = await tx.consultar<LinhaBaixaCrua>(
      `INSERT INTO faturamento.titulo_baixa AS b (
          tenant_id, titulo_id, valor_centavos, baixado_em, usuario_id, forma, external_id
        )
        VALUES (plataforma.tenant_atual(), $1::uuid, $2::bigint, $3::timestamptz, NULL, $4::text, $5::text)
        RETURNING ${COLUNAS_BAIXA_REST}`,
      [tituloId, b.valor_centavos, b.baixado_em.toISOString(), b.forma, b.external_id],
    );
    if (!l) throw new Error('RN-FAT-06: registro de baixa não devolveu linha.');
    return mapearBaixa(l);
  },

  async lerNotaParaTitulo(tx, notaId) {
    const [l] = await tx.consultar<Omit<NotaParaTituloRest, 'total_centavos'> & { total_nota_centavos: string }>(
      `SELECT n.id, n.pedido_id, n.filial_id, n.cliente_id, n.ambiente, n.serie::int AS serie, n.numero,
              n.total_nota_centavos::text AS total_nota_centavos, ${ISO_MS('n.emitida_em')} AS emitida_em,
              n.status, ${EXPR_CONTA_COMO_REAL} AS conta_como_real
         FROM faturamento.nota n
        WHERE n.id = $1::uuid AND n.deleted_at IS NULL`,
      [notaId],
    );
    if (!l) return null;
    return {
      id: l.id,
      pedido_id: l.pedido_id,
      filial_id: l.filial_id,
      cliente_id: l.cliente_id,
      ambiente: l.ambiente,
      serie: l.serie,
      numero: l.numero,
      total_centavos: inteiroSeguro(l.total_nota_centavos),
      emitida_em: l.emitida_em,
      status: l.status,
      conta_como_real: l.conta_como_real,
    };
  },

  async listarNotasDelta(tx, f, cursor) {
    const alteradoDesde = cursor ? null : (f.alterado_desde ?? null);
    const linhas = await tx.consultar<LinhaNotaCrua>(
      `SELECT ${COLUNAS_NOTA_REST}
         FROM faturamento.nota n
        WHERE ($1::boolean = true OR n.deleted_at IS NULL)
          AND ($2::timestamptz IS NULL OR n.updated_at >= $2::timestamptz)
          AND (
            $3::timestamptz IS NULL
            OR (
              n.updated_at >= $3::timestamptz
              AND (
                date_trunc('milliseconds', n.updated_at) > $3::timestamptz
                OR (date_trunc('milliseconds', n.updated_at) = $3::timestamptz AND n.id > $4::uuid)
              )
            )
          )
          AND (
            $5::text = 'todos'
            OR ($5::text = 'producao' AND n.ambiente = 'producao')
            OR ($5::text = 'homologacao' AND n.ambiente = 'homologacao')
            OR ($5::text = 'producao_e_simuladas_reais' AND (n.ambiente = 'producao' OR ${EXPR_CONTA_COMO_REAL}))
          )
          AND ($6::uuid IS NULL OR n.filial_id = $6::uuid)
          AND ($7::uuid IS NULL OR n.cliente_id = $7::uuid)
          AND ($8::uuid IS NULL OR n.pedido_id = $8::uuid)
          AND ($9::text IS NULL OR n.status = $9::text)
          AND ($10::int IS NULL OR n.serie = $10::int)
          AND ($11::int IS NULL OR n.numero = $11::int)
          AND ($12::timestamptz IS NULL OR n.emitida_em >= $12::timestamptz)
        ORDER BY date_trunc('milliseconds', n.updated_at) ASC, n.id ASC
        LIMIT $13`,
      [
        f.incluir_inativos,
        alteradoDesde,
        cursor?.updated_at ?? null,
        cursor?.id ?? null,
        f.ambiente,
        f.filial_id ?? null,
        f.cliente_id ?? null,
        f.pedido_id ?? null,
        f.status ?? null,
        f.serie ?? null,
        f.numero ?? null,
        f.emitida_desde ?? null,
        f.limite + 1,
      ],
    );
    return linhas.map(mapearNota);
  },

  async obterNota(tx, id) {
    const { sql, valor } = clausulaIdentificador('n', id, 1);
    const [l] = await tx.consultar<LinhaNotaCrua>(
      `SELECT ${COLUNAS_NOTA_REST}
         FROM faturamento.nota n
        WHERE ${sql}`,
      [valor],
    );
    return l ? mapearNota(l) : null;
  },

  async obterNotaParaDanfe(tx, id) {
    const { sql, valor } = clausulaIdentificador('n', id, 1);
    const [l] = await tx.consultar<NotaParaDanfeRest>(
      `SELECT n.id, n.filial_id, n.chave_acesso AS chave, n.status, n.tipo_emissao::int AS tipo_emissao,
              n.epec_protocolo, ${ISO_MS('n.epec_autorizada_em')} AS epec_autorizada_em
         FROM faturamento.nota n
        WHERE ${sql}`,
      [valor],
    );
    return l ?? null;
  },

  async itensDaNota(tx, notaId) {
    const linhas = await tx.consultar<LinhaItemNotaCrua>(
      `SELECT i.n_item::int AS sequencia,
              i.produto_id,
              i.produto_retrato->>'codigo' AS codigo,
              i.produto_retrato->>'descricao' AS descricao,
              i.produto_retrato->>'ncm' AS ncm,
              i.produto_retrato->>'unidade' AS unidade,
              i.cfop,
              COALESCE(i.tributos->'icms'->>'cst', i.tributos->'icms'->>'csosn') AS cst,
              i.quantidade::text AS quantidade,
              i.valor_unitario_centavos::text AS valor_unitario_centavos,
              i.valor_produto_centavos::text AS valor_produto_centavos,
              i.desconto_centavos::text AS desconto_centavos,
              i.frete_centavos::text AS frete_centavos,
              i.outras_centavos::text AS outras_centavos,
              i.valor_total_centavos::text AS valor_total_centavos
         FROM faturamento.nota_item i
        WHERE i.nota_id = $1::uuid AND i.deleted_at IS NULL
        ORDER BY i.n_item ASC`,
      [notaId],
    );
    return linhas.map((l) => {
      const qtd = inteiroSeguro(l.quantidade);
      const totalCents = inteiroSeguro(l.valor_total_centavos);
      return {
        sequencia: l.sequencia,
        produto_id: l.produto_id,
        codigo: l.codigo,
        descricao: l.descricao,
        ncm: l.ncm,
        unidade: l.unidade,
        cfop: l.cfop,
        cst: l.cst ?? null,
        quantidade: qtd,
        quantidade_escala4: qtd,
        valor_unitario_cents: inteiroSeguro(l.valor_unitario_centavos),
        valor_produto_cents: inteiroSeguro(l.valor_produto_centavos),
        subtotal_cents: totalCents,
        desconto_cents: inteiroSeguro(l.desconto_centavos),
        frete_cents: inteiroSeguro(l.frete_centavos),
        outras_cents: inteiroSeguro(l.outras_centavos),
        valor_total_cents: totalCents,
      };
    });
  },

  async itensDasNotas(tx, notaIds) {
    const mapa = new Map<string, NotaFiscalRestItemDetalhe[]>();
    if (notaIds.length === 0) return mapa;
    const linhas = await tx.consultar<LinhaItemNotaCrua>(
      `SELECT i.nota_id,
              i.n_item::int AS sequencia,
              i.produto_id,
              i.produto_retrato->>'codigo' AS codigo,
              i.produto_retrato->>'descricao' AS descricao,
              i.produto_retrato->>'ncm' AS ncm,
              i.produto_retrato->>'unidade' AS unidade,
              i.cfop,
              COALESCE(i.tributos->'icms'->>'cst', i.tributos->'icms'->>'csosn') AS cst,
              i.quantidade::text AS quantidade,
              i.valor_unitario_centavos::text AS valor_unitario_centavos,
              i.valor_produto_centavos::text AS valor_produto_centavos,
              i.desconto_centavos::text AS desconto_centavos,
              i.frete_centavos::text AS frete_centavos,
              i.outras_centavos::text AS outras_centavos,
              i.valor_total_centavos::text AS valor_total_centavos
         FROM faturamento.nota_item i
        WHERE i.nota_id = ANY($1::uuid[]) AND i.deleted_at IS NULL
        ORDER BY i.nota_id ASC, i.n_item ASC`,
      [[...notaIds]],
    );
    for (const l of linhas) {
      const notaId = l.nota_id;
      if (!notaId) continue;
      const qtd = inteiroSeguro(l.quantidade);
      const totalCents = inteiroSeguro(l.valor_total_centavos);
      const lista = mapa.get(notaId) ?? [];
      lista.push({
        sequencia: l.sequencia,
        produto_id: l.produto_id,
        codigo: l.codigo,
        descricao: l.descricao,
        ncm: l.ncm,
        unidade: l.unidade,
        cfop: l.cfop,
        cst: l.cst ?? null,
        quantidade: qtd,
        quantidade_escala4: qtd,
        valor_unitario_cents: inteiroSeguro(l.valor_unitario_centavos),
        valor_produto_cents: inteiroSeguro(l.valor_produto_centavos),
        subtotal_cents: totalCents,
        desconto_cents: inteiroSeguro(l.desconto_centavos),
        frete_cents: inteiroSeguro(l.frete_centavos),
        outras_cents: inteiroSeguro(l.outras_centavos),
        valor_total_cents: totalCents,
      });
      mapa.set(notaId, lista);
    }
    return mapa;
  },

  async eventosDaNota(tx, notaId) {
    const linhas = await tx.consultar<LinhaEventoNotaCrua>(
      `SELECT e.id,
              e.nota_id,
              e.tipo,
              e.n_seq_evento::int AS n_seq_evento,
              e.texto,
              e.status,
              e.protocolo,
              e.c_stat::int AS c_stat,
              e.x_motivo,
              ${ISO_MS('e.registrado_em')} AS registrado_em,
              ${ISO_MS('e.created_at')} AS created_at,
              ${ISO_MS('e.updated_at')} AS updated_at
         FROM faturamento.nota_evento e
        WHERE e.nota_id = $1::uuid
        ORDER BY e.tipo ASC, e.n_seq_evento ASC`,
      [notaId],
    );
    return linhas;
  },

  async lerXmlAutorizado(tx, notaId) {
    const [l] = await tx.consultar<{ xml: string; chave_acesso: string }>(
      `SELECT xml, chave_acesso
         FROM faturamento.nota_xml
        WHERE nota_id = $1::uuid AND tipo = 'nfe_autorizada' AND deleted_at IS NULL`,
      [notaId],
    );
    return l ?? null;
  },

  async lerUltimoXmlAssinado(tx, notaId) {
    const [l] = await tx.consultar<{ xml: string }>(
      `SELECT xml
         FROM faturamento.nota_xml
        WHERE nota_id = $1::uuid AND tipo = 'nfe_assinada' AND deleted_at IS NULL
        ORDER BY versao DESC
        LIMIT 1`,
      [notaId],
    );
    return l ?? null;
  },
};
