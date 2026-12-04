/** Fundação da API REST Central (`/v1/...`, T-0168 Fase 1D, ADR 0027). */
export { AutenticadorApiRest, LIMITE_FALHAS_API_REST } from './autenticacao';
export {
  autorizarRequisicaoApiRest,
  executarComIdempotenciaRest,
  exigirEmpresaAtiva,
  exigirEscopoRest,
  exigirLicencaModulo,
} from './autorizacao';
export { montarApiRest, type DependenciasApiRest, type InfraestruturaApiRest } from './montar';
export { CACHE_CONTROL_OPENAPI_V1, CAMINHO_OPENAPI_V1, montarOpenApiRest } from './openapi';
export { PortaCredencialApiRestPg } from './porta-pg';
