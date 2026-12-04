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
  uuidDaRota,
  PREFIXO_PLATAFORMA,
  ProgramaRepositorio,
  ProgramasRepositorioResposta,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { noContrato } from './equipe';

const noStore = <T>(status: number, corpo: T) => ({ status, corpo, cabecalhos: { 'cache-control': 'no-store' } });

export function pluginProgramasPlataforma(): PluginPlataforma {
  const C = CAMINHOS_PROGRAMAS_PLATAFORMA;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.listar,
      acao: 'plataforma.programa.ver',
      async executar(c) {
        const [l] = await c.tx.consultar<{ r: unknown }>('SELECT plataforma.programas_listar() AS r');
        return noStore(200, noContrato(`GET ${PREFIXO_PLATAFORMA}${C.listar}`, ProgramasRepositorioResposta, l?.r));
      },
    }),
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
        return noStore(201, noContrato(`POST ${PREFIXO_PLATAFORMA}${C.criar}`, ProgramaRepositorio, l?.r));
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
        return noStore(200, noContrato(`PUT ${PREFIXO_PLATAFORMA}${C.item}`, ProgramaRepositorio, l?.r));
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
