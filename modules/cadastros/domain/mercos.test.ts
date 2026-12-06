import { describe, expect, it } from 'vitest';
import {
  planejarSincronizacaoFotosPorHash,
  resolverCategoriasLiberadasCliente,
  validarCategoriasLiberadasCliente,
  validarCondicaoPagamento,
  validarValorMinimoCondicao,
} from './index';

const SHA_1 = '1'.repeat(64);
const SHA_2 = '2'.repeat(64);
const SHA_3 = '3'.repeat(64);

describe('RN-CAD-26 — valor_minimo_cents em condição de pagamento', () => {
  it('aceita ausente, zero ou inteiro positivo em centavos', () => {
    expect(validarValorMinimoCondicao(undefined)).toEqual([]);
    expect(validarValorMinimoCondicao(null)).toEqual([]);
    expect(validarValorMinimoCondicao(0)).toEqual([]);
    expect(validarValorMinimoCondicao(150_000)).toEqual([]);
    expect(
      validarCondicaoPagamento({
        forma_tpag: '15',
        prazos_dias: [30, 60],
        prazo_medio_dias: 45,
        valor_minimo_cents: 150_000,
      }),
    ).toEqual([]);
  });

  it('recusa valor negativo ou fracionário (sem float)', () => {
    expect(validarValorMinimoCondicao(-1)[0]?.rn).toBe('RN-CAD-26');
    expect(validarValorMinimoCondicao(10.5)[0]?.rn).toBe('RN-CAD-26');
    const violacoes = validarCondicaoPagamento({
      forma_tpag: '15',
      prazos_dias: [30],
      valor_minimo_cents: -100,
    });
    expect(violacoes.some((v) => v.rn === 'RN-CAD-26' && v.campo === 'valor_minimo_cents')).toBe(true);
  });
});

describe('RN-CAD-27 — restrição/liberação de categorias por cliente', () => {
  it('padrão (restringir_categorias = false ou ausente) libera todas as categorias', () => {
    const res = resolverCategoriasLiberadasCliente({ restringir_categorias: false }, ['cat-a', 'cat-b']);
    expect(res.todas_liberadas).toBe(true);
    expect(res.restringir_categorias).toBe(false);
    expect(res.categoriaPermitida('cat-a')).toBe(true);
    expect(res.categoriaPermitida('cat-qualquer')).toBe(true);
  });

  it('quando restringir_categorias = true, libera apenas as categorias explicitamente configuradas', () => {
    const res = resolverCategoriasLiberadasCliente({
      restringir_categorias: true,
      categorias_liberadas: ['cat-a', 'cat-b', 'cat-a'],
    });
    expect(res.todas_liberadas).toBe(false);
    expect(res.categorias_liberadas).toEqual(['cat-a', 'cat-b']);
    expect(res.categoriaPermitida('cat-a')).toBe(true);
    expect(res.categoriaPermitida('cat-c')).toBe(false);
  });

  it('valida limite máximo de categorias liberadas por cliente', () => {
    const excesso = Array.from({ length: 201 }, (_, i) => `cat-${i}`);
    const v = validarCategoriasLiberadasCliente({ restringir_categorias: true, categorias_liberadas: excesso });
    expect(v[0]?.rn).toBe('RN-CAD-27');
  });
});

describe('RN-CAD-28 — sincronização incremental de fotos por hash SHA-256 (sem reenvio S3)', () => {
  it('reaproveita hashes existentes, envia apenas novos ao S3 e marca removidos', () => {
    const plano = planejarSincronizacaoFotosPorHash(
      [
        { id: 'f1', sha256: SHA_1, url: 'https://cdn.exemplo.teste/1.jpg', ordem: 1, principal: true },
        { id: 'f2', sha256: SHA_2, url: 'https://cdn.exemplo.teste/2.jpg', ordem: 2, principal: false },
      ],
      [
        { sha256: SHA_1.toUpperCase(), ordem: 1, principal: true },
        { sha256: SHA_3, ordem: 2, principal: false, mime_type: 'image/webp', tamanho_bytes: 14000 },
      ],
    );

    expect(plano.violacoes).toEqual([]);
    expect(plano.hashes_existentes).toEqual([SHA_1, SHA_2]);
    expect(plano.reaproveitar).toEqual([
      {
        sha256: SHA_1,
        url_existente: 'https://cdn.exemplo.teste/1.jpg',
        ordem_nova: 1,
        principal_novo: true,
        metadados_alterados: false,
      },
    ]);
    expect(plano.enviar_s3).toHaveLength(1);
    expect(plano.enviar_s3[0]?.sha256).toBe(SHA_3);
    expect(plano.remover_sha256).toEqual([SHA_2]);
  });

  it('detecta alteração de metadados (ordem/principal) mantendo o binário sem reupload', () => {
    const plano = planejarSincronizacaoFotosPorHash(
      [{ sha256: SHA_1, url: 'https://cdn.exemplo.teste/1.jpg', ordem: 1, principal: true }],
      [{ sha256: SHA_1, ordem: 2, principal: false }],
    );
    expect(plano.enviar_s3).toEqual([]);
    expect(plano.reaproveitar[0]?.metadados_alterados).toBe(true);
  });

  it('recusa hash SHA-256 fora do formato 64 hex', () => {
    const plano = planejarSincronizacaoFotosPorHash([], [{ sha256: 'hash-invalido' }]);
    expect(plano.violacoes[0]?.rn).toBe('RN-CAD-28');
    expect(plano.enviar_s3).toEqual([]);
  });
});
