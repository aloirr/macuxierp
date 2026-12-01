/**
 * T-0161: `GET /v1/plataforma/empresas/:id/entrada/lotes/:lote/erros` (ação `plataforma.cadastros.entrada`), o "Ver erros" da janela
 * "Visualizar log" da aba Integrações. Só leitura. Empresa pelo `:id` (tenant da `comTenant`, RLS), licença do módulo conferida
 * (regra 6) e lote de outra empresa, excluído ou inexistente = 404 sem dizer qual. O `registro` sai mascarado (RD-2800) e nunca
 * há nome nem valor de campo: o banco só guarda `external_id`, campo e código.
 */
import { definirRotaPlataforma, erros } from '@macuxierp/platform-sdk';
import { CAMINHO_ERROS_LOTE_ENTRADA, ErrosLoteEntradaPlataforma, LIMITE_ERROS_LOTE_ENTRADA, Uuid } from '../contracts';
import { mascararRegistroEntrada } from '../domain';

export interface LinhaLoteErros {
  id: string; entidade: string; em: string; recebidos: number; com_erro: number;
  contagens: { erros_total?: number } | null;
  erros: { external_id: string | null; campo: string | null; codigo: string }[];
}

/** Monta a resposta a partir da linha do lote (função pura, testada sem banco). */
export function respostaErrosLote(l: LinhaLoteErros): ErrosLoteEntradaPlataforma {
  const todos = l.erros ?? [];
  const total = Math.max(Number(l.contagens?.erros_total ?? 0), todos.length);
  return ErrosLoteEntradaPlataforma.parse({
    lote_id: l.id, entidade: l.entidade, em: l.em, registros: l.recebidos, com_erro: l.com_erro, total_erros: total,
    erros: todos.slice(0, LIMITE_ERROS_LOTE_ENTRADA).map((e) => ({ registro: mascararRegistroEntrada(e.external_id), codigo: e.codigo, campo: e.campo })),
  });
}

export function rotaErrosLoteEntrada() {
  return definirRotaPlataforma({
    transacoes: 'por_etapa', metodo: 'GET', caminho: CAMINHO_ERROS_LOTE_ENTRADA, acao: 'plataforma.cadastros.entrada',
    async executar(c, e) {
      const id = Uuid.safeParse(e.params.id);
      if (!id.success) throw erros.validacao({ id: 'UUID inválido' });
      const lote = Uuid.safeParse(e.params.lote);
      if (!lote.success) throw erros.validacao({ lote: 'UUID inválido' });
      const [situacao] = await c.comPlataforma((tx) => tx.consultar<{ ok: boolean }>("SELECT (cadastros.portal_carga_situacao($1)->>'modulo_licenciado')::boolean AS ok", [id.data]));
      if (!situacao?.ok) throw erros.regra('RN-CORE-02', 'O módulo cadastros não está licenciado para esta empresa.', undefined, { codigo: 'modulo_desligado' });
      const [linha] = await c.comTenant(id.data, (tx) =>
        tx.consultar<LinhaLoteErros>(
          `SELECT id, entidade::text AS entidade, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS em, recebidos, com_erro, contagens, erros
             FROM cadastros.entrada_lote WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
          [lote.data, id.data],
        ),
      );
      if (!linha) throw erros.naoEncontrado('Lote');
      return { corpo: respostaErrosLote(linha) };
    },
  });
}
