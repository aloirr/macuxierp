/**
 * Constantes puras da `Idempotency-Key` (RN-CORE-05), sem `node:crypto`.
 * Re-exportadas por `./idempotencia` e importadas por contratos compartilhados com o navegador (`./api-v1`, `./entrada`).
 */

export const CABECALHO_IDEMPOTENCIA = 'idempotency-key';
/** Cabeçalho da resposta repetida (devolvida da guarda, sem executar a rota). */
export const CABECALHO_REPETIDA = 'idempotency-replayed';
export const VALIDADE_IDEMPOTENCIA_MS = 24 * 60 * 60 * 1000;
/** 8 a 128 caracteres (CHECK da `plataforma.idempotencia`), sem espaço: UUID, hex de SHA-256 e afins. */
export const PADRAO_CHAVE_IDEMPOTENCIA = /^[A-Za-z0-9_.:-]{8,128}$/;
