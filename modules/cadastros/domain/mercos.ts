/**
 * Regras puras do Benchmark Mercos no módulo cadastros:
 * - RN-CAD-26: valor mínimo em centavos por condição/prazo de pagamento (>= 0, inteiro seguro);
 * - RN-CAD-27: restrição/liberação de categorias por cliente (padrão = todas liberadas quando restringir_categorias = false);
 * - RN-CAD-28: sincronização incremental de fotos de produto por hash SHA-256 (sem reenvio ao S3 para hashes já existentes).
 */
import { violacao, type Violacao } from './violacao';

export const REGEX_SHA256_HEX = /^[0-9a-f]{64}$/;
export const MAX_FOTOS_PRODUTO = 50;
export const MAX_CATEGORIAS_LIBERADAS_CLIENTE = 200;

export const MOTIVO_VALOR_MINIMO_CONDICAO =
  'O valor mínimo do prazo deve ser inteiro não negativo em centavos.';

/** RN-CAD-26: valida o valor mínimo (em centavos) exigido na condição/prazo de pagamento. */
export function validarValorMinimoCondicao(valor_minimo_cents?: number | null): Violacao[] {
  if (valor_minimo_cents === undefined || valor_minimo_cents === null) return [];
  if (!Number.isSafeInteger(valor_minimo_cents) || valor_minimo_cents < 0) {
    return [violacao('RN-CAD-26', 'valor_minimo_cents', MOTIVO_VALOR_MINIMO_CONDICAO)];
  }
  return [];
}

export interface PoliticaCategoriasCliente {
  readonly restringir_categorias?: boolean | null;
  readonly categorias_liberadas?: readonly string[] | null;
}

export interface ResolucaoCategoriasCliente {
  readonly restringir_categorias: boolean;
  readonly todas_liberadas: boolean;
  readonly categorias_liberadas: readonly string[];
  categoriaPermitida(categoriaId: string): boolean;
}

/**
 * RN-CAD-27: resolve as categorias permitidas para um cliente.
 * - Padrão (`restringir_categorias` ausente/false): todas as categorias estão liberadas (`todas_liberadas = true`).
 * - Quando `restringir_categorias = true`: apenas os IDs presentes em `categorias_liberadas` (normalizados e
 *   deduplicados) são liberados. Lista vazia com restrição ativa significa nenhuma categoria liberada.
 */
export function resolverCategoriasLiberadasCliente(
  politica: PoliticaCategoriasCliente,
  todasCategoriasCatalogo?: readonly string[],
): ResolucaoCategoriasCliente {
  const restringir = politica.restringir_categorias === true;
  if (!restringir) {
    const todas = todasCategoriasCatalogo ? [...new Set(todasCategoriasCatalogo)] : [];
    return {
      restringir_categorias: false,
      todas_liberadas: true,
      categorias_liberadas: todas,
      categoriaPermitida: () => true,
    };
  }
  const limpas = [...new Set((politica.categorias_liberadas ?? []).map((id) => id.trim()).filter(Boolean))];
  const conjunto = new Set(limpas);
  return {
    restringir_categorias: true,
    todas_liberadas: false,
    categorias_liberadas: limpas,
    categoriaPermitida: (categoriaId: string) => conjunto.has(categoriaId.trim()),
  };
}

/** RN-CAD-27: valida consistência da lista de categorias liberadas por cliente. */
export function validarCategoriasLiberadasCliente(politica: PoliticaCategoriasCliente): Violacao[] {
  const lista = politica.categorias_liberadas;
  if (!lista) return [];
  if (lista.length > MAX_CATEGORIAS_LIBERADAS_CLIENTE) {
    return [
      violacao(
        'RN-CAD-27',
        'categorias_liberadas',
        `Máximo de ${MAX_CATEGORIAS_LIBERADAS_CLIENTE} categorias liberadas por cliente.`,
      ),
    ];
  }
  return [];
}

export interface FotoHashExistente {
  readonly id?: string;
  readonly sha256: string;
  readonly url: string;
  readonly ordem: number;
  readonly principal: boolean;
}

export interface FotoHashDesejada {
  readonly sha256: string;
  readonly url?: string;
  readonly ordem?: number;
  readonly mime_type?: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly tamanho_bytes?: number;
  readonly principal?: boolean;
}

export interface PlanoSincronizacaoFotosHash {
  readonly hashes_existentes: readonly string[];
  readonly enviar_s3: readonly FotoHashDesejada[];
  readonly reaproveitar: readonly {
    readonly sha256: string;
    readonly url_existente: string;
    readonly ordem_nova: number;
    readonly principal_novo: boolean;
    readonly metadados_alterados: boolean;
  }[];
  readonly remover_sha256: readonly string[];
  readonly violacoes: readonly Violacao[];
}

/**
 * RN-CAD-28: compara o conjunto de fotos desejadas de um produto contra os hashes SHA-256 já armazenados no ERP/S3,
 * evitando reenvio binário para imagens idênticas (deduplicação por conteúdo).
 */
export function planejarSincronizacaoFotosPorHash(
  existentes: readonly FotoHashExistente[],
  desejadas: readonly FotoHashDesejada[],
): PlanoSincronizacaoFotosHash {
  const violacoes: Violacao[] = [];
  const porHashExistente = new Map<string, FotoHashExistente>();
  for (const foto of existentes) {
    const hash = foto.sha256.trim().toLowerCase();
    if (REGEX_SHA256_HEX.test(hash) && !porHashExistente.has(hash)) {
      porHashExistente.set(hash, { ...foto, sha256: hash });
    }
  }

  if (desejadas.length > MAX_FOTOS_PRODUTO) {
    violacoes.push(
      violacao('RN-CAD-28', 'fotos', `Máximo de ${MAX_FOTOS_PRODUTO} fotos por produto.`),
    );
  }

  const enviarS3: FotoHashDesejada[] = [];
  const reaproveitar: PlanoSincronizacaoFotosHash['reaproveitar'][number][] = [];
  const vistos = new Set<string>();

  for (let i = 0; i < Math.min(desejadas.length, MAX_FOTOS_PRODUTO); i += 1) {
    const item = desejadas[i]!;
    const hash = item.sha256.trim().toLowerCase();
    if (!REGEX_SHA256_HEX.test(hash)) {
      violacoes.push(
        violacao('RN-CAD-28', `fotos[${i}].sha256`, 'Hash SHA-256 deve conter 64 caracteres hexadecimais minúsculos.'),
      );
      continue;
    }
    if (vistos.has(hash)) continue; // deduplica envio repetido no mesmo lote
    vistos.add(hash);

    const ordemNova = item.ordem ?? i + 1;
    const principalNovo = item.principal ?? i === 0;
    const atual = porHashExistente.get(hash);
    if (atual) {
      reaproveitar.push({
        sha256: hash,
        url_existente: atual.url,
        ordem_nova: ordemNova,
        principal_novo: principalNovo,
        metadados_alterados: atual.ordem !== ordemNova || atual.principal !== principalNovo,
      });
    } else {
      enviarS3.push({
        ...item,
        sha256: hash,
        ordem: ordemNova,
        principal: principalNovo,
      });
    }
  }

  const removerSha256: string[] = [];
  for (const hash of porHashExistente.keys()) {
    if (!vistos.has(hash)) removerSha256.push(hash);
  }

  return {
    hashes_existentes: [...porHashExistente.keys()],
    enviar_s3: enviarS3,
    reaproveitar,
    remover_sha256: removerSha256,
    violacoes,
  };
}
