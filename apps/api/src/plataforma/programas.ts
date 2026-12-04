/**
 * Plataforma › Repositórios de programas (REP aprovado, 03/12/2026; migração 0119).
 * Lista e gerencia programas paralelos (ex.: Simulador Macuxi em Python) pelas funções SECURITY DEFINER da 0119.
 */
import {
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  CriarProgramaRepositorioEntrada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  EditarProgramaRepositorioEntrada,
  PREFIXO_PLATAFORMA,
  ProgramaRepositorio,
  ProgramasRepositorioResposta,
  uuidDaRota,
  type PluginPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { noContrato } from './equipe';

/** Normaliza `timestamptz` serializado pelo PostgreSQL (`+00:00`) para ISO UTC (`Z`) exigido por `Instante`. */
const isoUtc = (v: unknown): unknown =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : v;

const normalizarPrograma = (x: unknown): unknown =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? {
        ...x,
        created_at: isoUtc((x as Record<string, unknown>).created_at),
        updated_at: isoUtc((x as Record<string, unknown>).updated_at),
      }
    : x;

const normalizarLista = (r: unknown): unknown =>
  r && typeof r === 'object' && !Array.isArray(r) && Array.isArray((r as { itens?: unknown }).itens)
    ? { ...r, itens: (r as { itens: unknown[] }).itens.map(normalizarPrograma) }
    : r;

/** Leitura aberta a qualquer membro autenticado da equipe (igual à `0119`, montada em `rotas.ts`). */
export async function listarProgramasPlataforma(tx: Transacao): Promise<ProgramasRepositorioResposta> {
  const [l] = await tx.consultar<{ r: unknown }>('SELECT plataforma.programas_listar() AS r');
  return noContrato(
    `GET ${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.listar}`,
    ProgramasRepositorioResposta,
    normalizarLista(l?.r),
  );
}

/** Escritas de `Plataforma › Repositórios de programas` (`integracao × editar`, sem `no-store` para preservar Idempotency-Key). */
export function pluginProgramasPlataforma(): PluginPlataforma {
  const C = CAMINHOS_PROGRAMAS_PLATAFORMA;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.criar,
      acao: 'plataforma.programa.gerir',
      idempotencia: 'opcional',
      corpo: CriarProgramaRepositorioEntrada,
      async executar(c, { corpo }) {
        const [l] = await c.tx.consultar<{ r: unknown }>(
          'SELECT plataforma.programa_criar($1, $2, $3, $4, $5, $6, $7) AS r',
          [corpo.nome, corpo.descricao, corpo.plataforma, corpo.versao, corpo.url_download, corpo.ordem ?? 100, c.request_id],
        );
        // Sem no-store: programa não contém segredo nem dado pessoal, e o reenvio da mesma Idempotency-Key repete a resposta.
        return { status: 201, corpo: noContrato(`POST ${PREFIXO_PLATAFORMA}${C.criar}`, ProgramaRepositorio, normalizarPrograma(l?.r)) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.item,
      acao: 'plataforma.programa.gerir',
      idempotencia: 'opcional',
      corpo: EditarProgramaRepositorioEntrada,
      async executar(c, { params, corpo }) {
        const id = uuidDaRota(params);
        const [l] = await c.tx.consultar<{ r: unknown }>(
          'SELECT plataforma.programa_editar($1::uuid, $2, $3, $4, $5, $6, $7, $8) AS r',
          [id, corpo.nome, corpo.descricao, corpo.plataforma, corpo.versao, corpo.url_download, corpo.ordem ?? null, c.request_id],
        );
        return { status: 200, corpo: noContrato(`PUT ${PREFIXO_PLATAFORMA}${C.item}`, ProgramaRepositorio, normalizarPrograma(l?.r)) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'DELETE',
      caminho: C.item,
      acao: 'plataforma.programa.gerir',
      async executar(c, { params }) {
        const id = uuidDaRota(params);
        await c.tx.consultar('SELECT plataforma.programa_excluir($1::uuid, $2)', [id, c.request_id]);
        return { status: 204 };
      },
    }),
  ]);
}
