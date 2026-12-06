import { describe, expect, it } from 'vitest';
import {
  mapearCliente,
  mapearCondicaoOpcional,
  mapearProduto,
  type EventoCliente,
  type EventoCondicao,
  type EventoProduto,
} from './mapeamento';
import { mapearEstornoReversivelParaHub } from './mercos';

const EM = '2026-12-06T12:00:00.000Z';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SHA = 'a'.repeat(64);

describe('Benchmark Mercos — mapeamento aditivo ERP ↔ FDV', () => {
  it('Item 1: mapearCondicaoOpcional inclui valor_minimo_cents > 0 e omite quando 0/ausente (preserva hash)', () => {
    const base: EventoCondicao = {
      id: U(1),
      external_id: 'PRZ-30',
      codigo: '30',
      descricao: 'Boleto 30 dias',
      forma_tpag: '15',
      prazos_dias: [30],
      prazo_medio_dias: 30,
      forma_external_id: 'BOL',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto',
      inativo: false,
    };
    const semMinimo = mapearCondicaoOpcional(base, EM, { tenantId: U(9), formaAtiva: true }).prazo!;
    const zero = mapearCondicaoOpcional({ ...base, valor_minimo_cents: 0 }, EM, { tenantId: U(9), formaAtiva: true }).prazo!;
    expect(zero.hash).toBe(semMinimo.hash);
    expect('valor_minimo_cents' in zero.payload).toBe(false);

    const comMinimo = mapearCondicaoOpcional({ ...base, valor_minimo_cents: 150_000 }, EM, { tenantId: U(9), formaAtiva: true }).prazo!;
    expect(comMinimo.payload.valor_minimo_cents).toBe(150_000);
    expect(comMinimo.hash).not.toBe(semMinimo.hash);
  });

  it('Item 2: mapearProduto inclui fotos por hash SHA-256 normalizadas sem alterar hash de produto sem fotos', () => {
    const base: EventoProduto = {
      id: U(2),
      external_id: 'PROD-01',
      codigo: 'P001',
      descricao: 'Pastilha de Freio',
      ncm: '87083019',
      cest: null,
      unidade_comercial: 'UN',
      unidade_tributavel: 'UN',
      fator_tributavel: 10_000,
      ean: null,
      marca: 'BAP',
      origem: '0',
      grupo_tributacao: 'padrao',
      custo_centavos: 1_500,
      unidades: [],
      inativo: false,
    };
    const semFotos = mapearProduto(base, EM).produto;
    expect('fotos' in semFotos.payload).toBe(false);

    const comFotos = mapearProduto(
      { ...base, fotos: [{ sha256: SHA.toUpperCase(), url: 'https://cdn.exemplo.teste/p1.webp', mime_type: 'image/webp', tamanho_bytes: 12000 }] },
      EM,
    ).produto;
    expect(comFotos.payload.fotos).toEqual([
      { sha256: SHA, url: 'https://cdn.exemplo.teste/p1.webp', ordem: 1, mime_type: 'image/webp', tamanho_bytes: 12000, principal: true },
    ]);
    expect(JSON.stringify(comFotos.payload)).not.toContain('custo');
  });

  it('Item 3: mapearCliente omite restrição quando false/ausente e envia categorias_liberadas quando ativa', () => {
    const base: EventoCliente = {
      id: U(3),
      external_id: 'CLI-01',
      tipo_pessoa: 'PJ',
      documento: '11222333000181',
      ie: null,
      ind_ie_dest: '9',
      razao_social: 'Oficina Exemplo Ltda',
      nome_fantasia: 'Oficina Exemplo',
      email_nfe: null,
      limite_credito_centavos: 300_000,
      condicao_pagamento_id: null,
      tabela_preco_id: null,
      filial_id: U(4),
      vendedor_id: U(5),
      enderecos: [],
      inativo: false,
    };
    const aberto = mapearCliente({ ...base, restringir_categorias: false }, EM).cliente;
    const padrao = mapearCliente(base, EM).cliente;
    expect(aberto.hash).toBe(padrao.hash);
    expect('restringir_categorias' in aberto.payload).toBe(false);

    const restrito = mapearCliente(
      { ...base, restringir_categorias: true, categorias_liberadas: [U(10), U(11), U(10)] },
      EM,
    ).cliente;
    expect(restrito.payload.restringir_categorias).toBe(true);
    expect(restrito.payload.categorias_liberadas).toEqual([U(10), U(11)]);
  });

  it('Item 4 (RN-INF-26): mapearEstornoReversivelParaHub traduz retorno de NF cancelada e ignora pedido sem pedido_uuid', () => {
    expect(
      mapearEstornoReversivelParaHub({
        pedido_uuid: null,
        nota_id: U(20),
        cancelada_em: EM,
        status_pedido_resultante: 'aprovado',
        valor_faturado_restante_cents: 0,
        itens_estornados: [{ sequencia: 1, quantidade_estornada_escala4: 10_000, quantidade_faturada_restante_escala4: 0, valor_estornado_cents: 10_000 }],
      }),
    ).toBeNull();

    const hub = mapearEstornoReversivelParaHub({
      pedido_uuid: U(30),
      nota_id: U(20),
      nota_numero: 88,
      nota_serie: 1,
      nota_chave: '1'.repeat(44),
      cancelada_em: EM,
      motivo_cancelamento: 'Cancelamento autorizado SEFAZ',
      status_pedido_resultante: 'faturado_parcial',
      valor_faturado_restante_cents: 25_000,
      chavesProdutosHub: new Map([[U(2), 'PROD-01']]),
      itens_estornados: [
        { sequencia: 2, produto_id: U(2), quantidade_estornada_escala4: 10_000, quantidade_faturada_restante_escala4: 10_000, valor_estornado_cents: 25_000 },
      ],
    });
    expect(hub).toEqual({
      pedido_external_id: U(30),
      nota_id: U(20),
      nota_numero: 88,
      nota_serie: 1,
      nota_chave: '1'.repeat(44),
      cancelada_em: EM,
      motivo_cancelamento: 'Cancelamento autorizado SEFAZ',
      status_pedido_resultante: 'faturado_parcial',
      valor_faturado_restante_cents: 25_000,
      itens_estornados: [
        { sequencia: 2, produto_external_id: 'PROD-01', quantidade_estornada_escala4: 10_000, quantidade_faturada_restante_escala4: 10_000, valor_estornado_cents: 25_000 },
      ],
    });
  });
});
