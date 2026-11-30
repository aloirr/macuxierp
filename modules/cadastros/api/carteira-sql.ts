/**
 * Adaptador PostgreSQL da carteira (ADR 0025 §1.4 e §5.3.1; RN-CAD-21). Roda na transação do tenant (RLS): nenhum SQL
 * repete `tenant_id`. O histórico (`cadastros.carteira_movimento`) é gravado só pelo gatilho da 0098, que lê
 * `app.carteira_lote`, `app.usuario_id` e `app.carteira_origem` postos por `posicionar`. O CPF nunca sai (LGPD).
 */
import { paginar, type ConsultaPaginada, type Pagina, type Transacao } from '@macuxierp/platform-sdk';
import type { CarteiraConsulta, CarteiraResumo, ClienteDaCarteira } from '../contracts';
import type { LinhaMovimentoCarteira, RepoCarteira } from './portas';

type Dict = Record<string, unknown>;

/** Escapa `%`, `_` e `\` para o LIKE (a busca é por prefixo ou trecho literal). */
const literal = (t: string): string => t.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Filtros da carteira: vendedor, vivos (salvo `inativos`), filial e busca por nome, código ou CNPJ (prefixo de dígitos). */
function filtros(vendedorId: string, q: CarteiraConsulta): { onde: string[]; p: unknown[] } {
  const p: unknown[] = [vendedorId];
  const par = (v: unknown) => `$${p.push(v)}`;
  const onde = ['c.vendedor_id = $1'];
  if (!q.inativos) onde.push('c.deleted_at IS NULL');
  if (q.filial_id) onde.push(`c.filial_id = ${par(q.filial_id)}`);
  const busca = q.busca?.trim();
  if (busca) {
    const partes = [`c.razao_social ILIKE ${par(`%${literal(busca)}%`)}`, `c.nome_fantasia ILIKE ${par(`%${literal(busca)}%`)}`, `c.external_id ILIKE ${par(`${literal(busca)}%`)}`];
    const digitos = busca.replace(/\D/g, '');
    if (digitos !== '' && /^[\d\s.\-/]+$/.test(busca)) partes.push(`(c.tipo_pessoa = 'PJ' AND c.documento LIKE ${par(`${digitos}%`)})`);
    onde.push(`(${partes.join(' OR ')})`);
  }
  return { onde, p };
}

export function carteiraSql(tx: Transacao): RepoCarteira {
  return {
    async listar(vendedorId, q): Promise<Pagina<ClienteDaCarteira>> {
      const { onde, p } = filtros(vendedorId, q);
      if (q.cursor) onde.push(`c.id > $${p.push(q.cursor)}`);
      const linhas = await tx.consultar<Dict>(
        `SELECT c.id, c.razao_social AS nome, c.external_id AS codigo,
                CASE WHEN c.tipo_pessoa = 'PJ' THEN c.documento END AS documento,
                m.nome AS cidade, e.uf, false AS bloqueado, (c.deleted_at IS NOT NULL) AS inativo
           FROM cadastros.cliente c
           LEFT JOIN cadastros.cliente_endereco e ON e.cliente_id = c.id AND e.tipo = 'principal' AND e.deleted_at IS NULL
           LEFT JOIN LATERAL (SELECT mu.nome FROM cadastros.municipio mu WHERE mu.codigo = e.municipio_ibge
                               ORDER BY mu.vigencia_inicio DESC NULLS LAST LIMIT 1) m ON true
          WHERE ${onde.join(' AND ')} ORDER BY c.id LIMIT $${p.push(q.limite + 1)}`,
        p,
      );
      return paginar(linhas as unknown as ClienteDaCarteira[], q.limite);
    },

    async resumo(vendedorId, q): Promise<CarteiraResumo> {
      const { onde, p } = filtros(vendedorId, q);
      const [achados] = await tx.consultar<{ n: number }>(`SELECT count(*)::int AS n FROM cadastros.cliente c WHERE ${onde.join(' AND ')}`, p);
      const [todos] = await tx.consultar<{ n: number }>('SELECT count(*)::int AS n FROM cadastros.cliente WHERE vendedor_id = $1 AND deleted_at IS NULL', [vendedorId]);
      // O cliente ainda não tem bloqueio no cadastro (sem coluna): nenhum bloqueado.
      return { total: todos?.n ?? 0, encontrados: achados?.n ?? 0, bloqueados: 0 };
    },

    async historico(vendedorId, q: ConsultaPaginada): Promise<Pagina<LinhaMovimentoCarteira>> {
      const p: unknown[] = [vendedorId];
      const depois = q.cursor ? `WHERE (g.ocorrido_em, g.id) < (SELECT x.ocorrido_em, x.id FROM g x WHERE x.id = $${p.push(q.cursor)})` : '';
      // Uma ação do BKO = um lote = uma linha (`id` = lote); sem lote (carga, integração, edição do cliente), cada troca é uma linha.
      const linhas = await tx.consultar<LinhaMovimentoCarteira>(
        `WITH g AS (
           SELECT coalesce(m.lote_id, m.id) AS id, m.lote_id, max(m.ocorrido_em) AS ocorrido_em, m.movimento,
                  CASE WHEN count(DISTINCT m.vendedor_de) = 1 AND count(m.vendedor_de) = count(*) THEN min(m.vendedor_de::text)::uuid END AS vendedor_de,
                  m.vendedor_para, count(*)::int AS quantidade, m.autor_id, m.origem
             FROM cadastros.carteira_movimento m
            WHERE m.deleted_at IS NULL AND (m.vendedor_de = $1 OR m.vendedor_para = $1)
            GROUP BY coalesce(m.lote_id, m.id), m.lote_id, m.movimento, m.vendedor_para, m.autor_id, m.origem)
         SELECT g.id, g.lote_id, to_char(g.ocorrido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ocorrido_em, g.movimento,
                g.vendedor_de, g.vendedor_para, g.quantidade, g.autor_id, g.origem
           FROM g ${depois} ORDER BY g.ocorrido_em DESC, g.id DESC LIMIT $${p.push(q.limite + 1)}`,
        p,
      );
      return paginar(linhas, q.limite);
    },

    async vendedoresAtuais(clienteIds) {
      if (clienteIds.length === 0) return new Map();
      const l = await tx.consultar<{ id: string; vendedor_id: string | null }>('SELECT id, vendedor_id FROM cadastros.cliente WHERE id = ANY($1::uuid[])', [[...clienteIds]]);
      return new Map(l.map((x) => [x.id, x.vendedor_id]));
    },

    async carteiraViva(vendedorId) {
      return (await tx.consultar<{ id: string }>('SELECT id FROM cadastros.cliente WHERE vendedor_id = $1 AND deleted_at IS NULL ORDER BY id', [vendedorId])).map((r) => r.id);
    },

    async mover(para, clienteIds) {
      if (clienteIds.length === 0) return [];
      const l = await tx.consultar<{ id: string }>(
        'UPDATE cadastros.cliente SET vendedor_id = $1 WHERE id = ANY($2::uuid[]) AND vendedor_id IS DISTINCT FROM $1 RETURNING id',
        [para, [...clienteIds]],
      );
      return l.map((r) => r.id);
    },

    async posicionar({ lote, autor, origem }) {
      const ajustes: [string, string][] = [['app.carteira_origem', origem]];
      if (lote) ajustes.push(['app.carteira_lote', lote]);
      if (autor) ajustes.push(['app.usuario_id', autor]);
      await tx.consultar(`SELECT ${ajustes.map((_, i) => `set_config($${2 * i + 1}, $${2 * i + 2}, true)`).join(', ')}`, ajustes.flat());
    },
  };
}
