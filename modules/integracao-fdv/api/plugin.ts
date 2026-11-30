import { definirPlugin, type PluginModulo } from '@macuxierp/platform-sdk';
import { manifest } from '../manifest';
import { criarRotas } from './rotas';

/** Plugin de rotas do módulo (leitura no BKO e os parâmetros por seção, T-0152). A API monta em `/v1/integracao-fdv` (`apps/api/src/modulos.ts`). */
export function criarPluginIntegracaoFdv(): PluginModulo {
  return definirPlugin(manifest, criarRotas());
}
