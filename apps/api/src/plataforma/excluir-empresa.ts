/**
 * Exclusão permanente de empresa de teste/homologação pelo portal `/config` (migração 0160, paridade FDV ADR 0052 +
 * trava fiscal Regra 7):
 * - `GET  /v1/plataforma/empresas/:id/excluir/previa` (`plataforma.empresa.ver`, `no-store`):
 *   chama `plataforma.empresa_excluir_previa(p_tenant)` e devolve contagens + se está liberada ou bloqueada.
 * - `POST /v1/plataforma/empresas/:id/excluir` (`plataforma.empresa.excluir`, `confirmarSenha: true`, `no-store`):
 *   confirma a senha atual do superadmin (ADR 0024 §3, com limite de tentativas e auditoria 0105), valida o código da
 *   empresa e chama `plataforma.empresa_excluir(p_tenant, p_codigo_confirmacao, p_request_id)`.
 *
 * Nunca loga senha, e-mail ou texto bruto do banco; os `HINT`s da 0160 são traduzidos em `erros.ts`.
 */
import {
  CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA,
  definirPluginPlataforma,
  definirRotaPlataforma,
  ExcluirEmpresaEntrada,
  ExcluirEmpresaResposta,
  PREFIXO_PLATAFORMA,
  PreviaExcluirEmpresaResposta,
  uuidDaRota,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { noContrato } from './equipe';

const SQL_PREVIA = 'SELECT plataforma.empresa_excluir_previa($1::uuid) AS r';
const SQL_EXCLUIR = 'SELECT plataforma.empresa_excluir($1::uuid, $2, $3) AS r';

const noStore = <T>(corpo: T) => ({ status: 200, corpo, cabecalhos: { 'cache-control': 'no-store' } });

export function pluginExcluirEmpresaPlataforma(): PluginPlataforma {
  const C = CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.previa,
      acao: 'plataforma.empresa.ver',
      async executar(c, { params }) {
        const id = uuidDaRota(params);
        const [linha] = await c.tx.consultar<{ r: unknown }>(SQL_PREVIA, [id]);
        return noStore(
          noContrato(`GET ${PREFIXO_PLATAFORMA}${C.previa}`, PreviaExcluirEmpresaResposta, linha?.r),
        );
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.excluir,
      acao: 'plataforma.empresa.excluir',
      confirmarSenha: true,
      corpo: ExcluirEmpresaEntrada,
      async executar(c, { params, corpo }) {
        const id = uuidDaRota(params);
        const [linha] = await c.tx.consultar<{ r: unknown }>(SQL_EXCLUIR, [
          id,
          corpo.codigo_confirmacao,
          c.request_id,
        ]);
        return noStore(
          noContrato(`POST ${PREFIXO_PLATAFORMA}${C.excluir}`, ExcluirEmpresaResposta, linha?.r),
        );
      },
    }),
  ]);
}
