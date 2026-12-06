import { describe, expect, it } from 'vitest';
import {
  CorpoLote,
  EXTERNAL_ID_MAX,
  ExternalId,
  FormaPagamentoHub,
  LIMITE_CODIGO_FORMA_PAGAMENTO,
  CorpoSinal,
  CursorEntidade,
  ENTIDADES_HUB,
  LIMITE_REGISTROS_LOTE,
  LinhaInvalidaHub,
  LoteAceito,
  LoteResultado,
  PAYLOADS_HUB,
  PrazoPagamentoHub,
  RespostaSinal,
} from './hub-v1';
import { ENTIDADES_ENVIO_FDV } from './portal-integracao';

const UUID = '11111111-1111-4111-8111-111111111111';
const EM = '2026-11-23T14:00:00.000Z';

/** Um registro válido e um inválido típico por entidade da F2 (ADR 0014 §2). */
const CASOS: Record<keyof typeof PAYLOADS_HUB, { valido: Record<string, unknown>; invalido: Record<string, unknown> }> = {
  filial: {
    valido: { external_id: 'F1', ativo: true, codigo: '01', nome: 'Matriz', cnpj: '11222333000181', cep: '69000000', uf: 'AM' },
    invalido: { external_id: 'F1', ativo: true, codigo: '01', nome: 'Matriz', cep: '69000-000' },
  },
  vendedor: {
    valido: { external_id: 'V1', ativo: true, nome: 'Vendedor 1', filial_external_id: 'F1' },
    invalido: { external_id: '', ativo: true, nome: 'Vendedor 1' },
  },
  catalogo_no: {
    valido: { external_id: 'N1', ativo: true, codigo: 'MOTOR', nome: 'Motor', nivel: 1 },
    invalido: { external_id: 'N1', ativo: true, codigo: 'MOTOR', nome: 'Motor', nivel: 9 },
  },
  forma_pagamento: {
    valido: { external_id: 'FP1', ativo: true, codigo: 'BOL', nome: 'Boleto' },
    invalido: { external_id: 'FP1', ativo: true, codigo: 'BOL' },
  },
  prazo_pagamento: {
    valido: { external_id: 'PZ1', ativo: true, forma_external_id: 'FP1', codigo: '28/56', parcelas_dias: '28/56' },
    invalido: { external_id: 'PZ1', ativo: true, forma_external_id: 'FP1', codigo: '28/56', parcelas_dias: '28,56' },
  },
  produto: {
    valido: { external_id: 'P1', ativo: true, sku: 'SKU1', nome: 'Produto 1', unidade: 'UN' },
    invalido: { external_id: 'P1', ativo: true, sku: 'SKU1', nome: 'Produto 1', unidade: 'un' },
  },
  produto_unidade: {
    valido: { external_id: 'PU1', ativo: true, produto_external_id: 'P1', unidade: 'CX', fator: 12.5, padrao: false },
    invalido: { external_id: 'PU1', ativo: true, produto_external_id: 'P1', unidade: 'CX', fator: '12', padrao: false },
  },
  preco: {
    valido: {
      external_id: 'PR1', ativo: true, tabela_external_id: 'T1', tabela_nome: 'Tabela', vigencia_inicio: '2026-11-01',
      produto_external_id: 'P1', preco_cents: 1990,
    },
    invalido: {
      external_id: 'PR1', ativo: true, tabela_external_id: 'T1', tabela_nome: 'Tabela', vigencia_inicio: '2026-11-01',
      produto_external_id: 'P1', preco_cents: 19.9,
    },
  },
  estoque: {
    valido: { external_id: 'E1', ativo: true, deposito_external_id: 'D1', produto_external_id: 'P1', saldo: 3.25, filial_external_id: 'F1' },
    invalido: { external_id: 'E1', ativo: true, deposito_external_id: 'D1', produto_external_id: 'P1', saldo: 3.25 },
  },
  cliente: {
    valido: {
      external_id: 'C1', ativo: true, razao_social: 'Cliente Ltda', filial_external_id: 'F1', limite_credito_cents: 500000,
      endereco: { cidade: 'Manaus', uf: 'AM' }, formas_pagamento: ['BOL'],
    },
    invalido: { external_id: 'C1', ativo: true, razao_social: 'Cliente Ltda', filial_external_id: 'F1', limite_credito_cents: -1 },
  },
  cliente_endereco: {
    valido: {
      external_id: 'CE1', ativo: true, cliente_external_id: 'C1', logradouro: 'Rua A', cidade: 'Manaus', uf: 'AM', tipo: 'entrega',
      principal: false,
    },
    invalido: {
      external_id: 'CE1', ativo: true, cliente_external_id: 'C1', logradouro: 'Rua A', cidade: 'Manaus', uf: 'AM', tipo: 'outro',
      principal: false,
    },
  },
};

const corpo = {
  versao_contrato: 'v1', entidade: 'produto', modo: 'delta', enviado_em: EM, cursor: null, linhas_invalidas: [],
  linhas_invalidas_omitidas: 0,
} as const;
const registro = (i: number) => ({ external_id: `P${i}`, alterado_em: EM, ativo: true, sku: `S${i}` });

describe('hub-v1: envelope e payloads (ADR 0014 §2)', () => {
  it('PAYLOADS_HUB tem as 11 entidades do ENTIDADES_ENVIO_FDV, na mesma ordem', () => {
    expect(Object.keys(PAYLOADS_HUB)).toEqual([...ENTIDADES_ENVIO_FDV]);
    expect(ENTIDADES_HUB).toEqual([...ENTIDADES_ENVIO_FDV, 'titulo', 'nota']);
  });

  for (const entidade of ENTIDADES_ENVIO_FDV) {
    it(`${entidade}: aceita o válido e recusa o inválido típico`, () => {
      const schema = PAYLOADS_HUB[entidade];
      expect(schema.safeParse(CASOS[entidade].valido).success).toBe(true);
      expect(schema.safeParse(CASOS[entidade].invalido).success).toBe(false);
    });
  }

  it('T-0218: cliente aceita razao_social 160 chars, contato, coordenadas, crédito/NCC e descarta campo fora do contrato', () => {
    const lido = PAYLOADS_HUB.cliente.parse({
      ...CASOS.cliente.valido,
      razao_social: 'R'.repeat(160),
      nome_fantasia: 'F'.repeat(160),
      telefone: '+55 (92) 99999-0000',
      email: 'compras@exemplo-ficticio.test',
      contatos: [{ nome: 'Contato Fictício', cargo: 'Compras', telefone: '92999990000', email: 'c@exemplo.test' }],
      latitude: -3.119028,
      longitude: -60.021731,
      observacao: 'Entrega em horário comercial',
      tabela_preco_external_id: 'TAB-01',
      credito_disponivel_cents: 250000,
      credito_devolucao_cents: 15000,
      campo_desconhecido_futuro: 'ignorar',
    });
    expect(lido.razao_social).toHaveLength(160);
    expect(lido.credito_disponivel_cents).toBe(250000);
    expect(lido.credito_devolucao_cents).toBe(15000);
    expect(lido.tabela_preco_external_id).toBe('TAB-01');
    expect(lido).not.toHaveProperty('campo_desconhecido_futuro');
  });

  it('T-0218: produto aceita nome 200 chars, marca 80 chars, desconto_maximo_pct e etiquetas', () => {
    const lido = PAYLOADS_HUB.produto.parse({
      ...CASOS.produto.valido,
      nome: 'P'.repeat(200),
      marca: 'M'.repeat(80),
      desconto_maximo_pct: 12.5,
      etiquetas: ['linha-leve', 'promocao'],
    });
    expect(lido.nome).toHaveLength(200);
    expect(lido.marca).toHaveLength(80);
    expect(lido.desconto_maximo_pct).toBe(12.5);
    expect(lido.etiquetas).toEqual(['linha-leve', 'promocao']);
  });

  it('CorpoLote aceita 5.000 registros e recusa 5.001', () => {
    const cheio = Array.from({ length: LIMITE_REGISTROS_LOTE }, (_, i) => registro(i));
    expect(CorpoLote.safeParse({ ...corpo, registros: cheio }).success).toBe(true);
    expect(CorpoLote.safeParse({ ...corpo, registros: [...cheio, registro(LIMITE_REGISTROS_LOTE)] }).success).toBe(false);
  });

  it('CorpoLote: completo exige sessão, delta não tem; data sem Z é recusada', () => {
    const sessao = { id: UUID, parte: 1, ultimo: true };
    expect(CorpoLote.safeParse({ ...corpo, registros: [], modo: 'completo' }).success).toBe(false);
    expect(CorpoLote.safeParse({ ...corpo, registros: [], modo: 'completo', sessao }).success).toBe(true);
    expect(CorpoLote.safeParse({ ...corpo, registros: [], sessao }).success).toBe(false);
    expect(CorpoLote.safeParse({ ...corpo, registros: [], enviado_em: '2026-11-23T10:00:00-04:00' }).success).toBe(false);
  });

  it('LinhaInvalidaHub exige mensagem e código do conjunto do Hub', () => {
    expect(LinhaInvalidaHub.safeParse({ external_id: 'P1', codigo: 'campo_obrigatorio', campo: 'sku', mensagem: 'SKU obrigatório' }).success).toBe(true);
    expect(LinhaInvalidaHub.safeParse({ external_id: 'P1', codigo: 'campo_obrigatorio', campo: 'sku' }).success).toBe(false);
    expect(LinhaInvalidaHub.safeParse({ external_id: 'P1', codigo: 'outro', mensagem: 'x' }).success).toBe(false);
  });
});

describe('hub-v1: respostas no formato do FDV (Conector 1.5.0)', () => {
  it('LoteAceito (202 de POST /lotes)', () => {
    const r = { lote_id: UUID, status: 'recebido', entidade: 'produto', modo: 'delta', recebidos: 2, repetido: false, consulta: `/integracao/v1/lotes/${UUID}` };
    expect(LoteAceito.safeParse(r).success).toBe(true);
    expect(LoteAceito.safeParse({ ...r, recebidos: 0 }).success).toBe(false);
    expect(LoteAceito.safeParse({ ...r, status: 'concluido' }).success).toBe(false);
  });

  it('LoteResultado (GET /lotes/{id}) com erro, aviso e inativação', () => {
    const r = {
      lote_id: UUID, entidade: 'cliente', modo: 'completo', status: 'concluido_com_erros',
      contagens: { recebidas: 3, duplicadas_no_lote: 0, com_erro: 1, novas: 1, atualizadas: 1, inalteradas: 0 },
      erros: [{ indice: 2, external_id: 'C3', codigo: 'referencia_ausente', campo: 'filial_external_id', mensagem: 'Filial não encontrada', reprocessavel: true, origem: 'hub' }],
      avisos: [{ indice: 0, external_id: 'C1', codigo: 'cadastro_incompleto', mensagem: 'Cadastro incompleto' }],
      cursor: { alterado_em: EM, external_id: 'C2' },
      inativacao: { situacao: 'aguardando_confirmacao', motivo: 'excede_limite_inativacao', candidatos: 40, percentual: 12.5 },
      recebido_em: EM, concluido_em: EM,
    };
    const lido = LoteResultado.parse(r);
    expect(lido.contagens.obsoletas).toBe(0);
    expect(lido.inativadas).toBe(0);
    expect(LoteResultado.safeParse({ ...r, status: 'cancelado' }).success).toBe(false);
    expect(LoteResultado.safeParse({ ...r, erros: [{ ...r.erros[0], codigo: 'qualquer' }] }).success).toBe(false);
  });

  it('CursorEntidade (GET /cursores/{entidade})', () => {
    expect(CursorEntidade.safeParse({ entidade: 'estoque', cursor: { alterado_em: EM, external_id: 'E1' }, atualizado_em: EM }).success).toBe(true);
    expect(CursorEntidade.safeParse({ entidade: 'estoque', cursor: null, atualizado_em: null }).success).toBe(true);
    expect(CursorEntidade.safeParse({ entidade: 'rota', cursor: null, atualizado_em: null }).success).toBe(false);
  });

  it('CorpoSinal (POST /sinal) aceita o SinalConector do 1.5.0 e descarta `atualizacao`', () => {
    const s = {
      conector_id: 'conector-1', versao_conector: '1.5.0', versao_contrato: 'v1', em: EM,
      fila: [{ estado: 'pendente', lotes: 1, linhas: 10, maisAntigo: EM }],
      entidades: [{ entidade: 'produto', fase: 'delta', ultimo_sucesso: null, bloqueada: false, lotes_na_fila: 1 }],
      parado_por_versao: false,
      atualizacao: { resultado: 'mantido', versao_de: '1.5.0', versao_para: '1.5.0', em: EM, mensagem: 'Sem atualização' },
    };
    const lido = CorpoSinal.parse(s);
    expect(lido).not.toHaveProperty('atualizacao');
    expect(CorpoSinal.safeParse({ ...s, versao_contrato: 'v2' }).success).toBe(false);
  });

  it('RespostaSinal (200 de POST /sinal) com e sem política de versão', () => {
    const politica = {
      versao_minima: '1.4.0', versao_recomendada: '1.5.0', mensagem: 'Atualize o Conector',
      pacote: { versao: '1.5.0', url: 'https://exemplo.invalid/conector-1.5.0.zip', sha256: 'a'.repeat(64) },
    };
    expect(RespostaSinal.safeParse({ politica_versao: politica, conector_id: 'conector-1', recebido_em: EM }).success).toBe(true);
    expect(RespostaSinal.safeParse({}).success).toBe(true);
    expect(RespostaSinal.safeParse({ politica_versao: { ...politica, versao_minima: '1.4' } }).success).toBe(false);
    expect(RespostaSinal.safeParse({ politica_versao: { ...politica, pacote: { ...politica.pacote, sha256: 'A'.repeat(64) } } }).success).toBe(false);
  });
});

describe('limites do Hub exportados (ADR 0019 §2)', () => {
  it('external_id até 200 e código da forma até 30, usados no próprio contrato', () => {
    expect(EXTERNAL_ID_MAX).toBe(200);
    expect(LIMITE_CODIGO_FORMA_PAGAMENTO).toBe(30);
    expect(ExternalId.safeParse('x'.repeat(EXTERNAL_ID_MAX)).success).toBe(true);
    expect(ExternalId.safeParse('x'.repeat(EXTERNAL_ID_MAX + 1)).success).toBe(false);
    expect(ExternalId.safeParse('').success).toBe(false);
    const forma = { external_id: 'F1', ativo: true, nome: 'Boleto' };
    expect(FormaPagamentoHub.safeParse({ ...forma, codigo: 'c'.repeat(LIMITE_CODIGO_FORMA_PAGAMENTO) }).success).toBe(true);
    expect(FormaPagamentoHub.safeParse({ ...forma, codigo: 'c'.repeat(LIMITE_CODIGO_FORMA_PAGAMENTO + 1) }).success).toBe(false);
  });
});

describe('prazo: parcelas_dias em texto ou lista (decisão 35 = A, sem @v2)', () => {
  const prazo = (parcelas_dias: unknown) => PrazoPagamentoHub.safeParse({ external_id: 'PZ1', ativo: true, forma_external_id: 'FP1', codigo: '28/56', parcelas_dias });
  it('aceita "28/56" ou [28, 56] e normaliza para o texto canônico, sem zero à esquerda', () => {
    const casos: [unknown, string][] = [['28/56', '28/56'], [[28, 56], '28/56'], ['0', '0'], [[0], '0'], ['028/56', '28/56'], [[28, 56, 84], '28/56/84']];
    for (const [entrada, saida] of casos) {
      const r = prazo(entrada);
      expect(r.success, JSON.stringify(entrada)).toBe(true);
      expect(r.success && r.data.parcelas_dias, JSON.stringify(entrada)).toBe(saida);
    }
  });
  it('recusa lista vazia, dia fora de 0..999, fracionário, texto malformado e texto dentro da lista', () => {
    for (const entrada of [[], [-1], [1000], [28.5], '28//56', 'abc', ['28']]) expect(prazo(entrada).success, JSON.stringify(entrada)).toBe(false);
  });
});

describe('Fase 2 — contratos aditivos Hub v1 (T-0222, T-0223, T-0225)', () => {
  it('T-0222: NotaFiscalHub aceita itens[] (nota_itens) e preserva retrocompatibilidade sem itens', async () => {
    const { NotaFiscalHub } = await import('./hub-v1');
    const base = {
      external_id: 'NF-4812',
      ativo: true,
      filial_external_id: 'FIL-01',
      cliente_external_id: 'CLI-1042',
      pedido_external_id: 'PED-4690',
      numero: 4812,
      serie: 1,
      chave_acesso: '1'.repeat(44),
      status: 'autorizada' as const,
      emitida_em: EM,
      valor_total_cents: 462000,
    };
    expect(NotaFiscalHub.safeParse(base).success).toBe(true);
    const comItens = NotaFiscalHub.parse({
      ...base,
      itens: [
        {
          sequencia: 1,
          produto_external_id: 'PAST-4410',
          codigo: 'PAST-4410',
          descricao: 'Pastilha Freio Diant. Cerâmica',
          unidade: 'JG',
          quantidade_escala4: 120000,
          valor_unitario_cents: 11850,
          subtotal_cents: 142200,
          cfop: '5102',
          cst: '00',
        },
      ],
    });
    expect(comItens.itens).toHaveLength(1);
    expect(comItens.itens?.[0]?.quantidade_escala4).toBe(120000);
  });

  it('T-0223 e T-0225: ProdutoHub.similares, EstoqueHub previsão de chegada e FilialHub regras CIF são aditivos', async () => {
    const { EstoqueHub, FilialHub, ProdutoHub } = await import('./hub-v1');
    const prod = ProdutoHub.parse({
      external_id: 'FIL-0192',
      ativo: true,
      sku: 'FIL-0192',
      nome: 'Filtro Óleo Blindado',
      unidade: 'UN',
      similares: ['FIL-0195', 'FIL-0201'],
    });
    expect(prod.similares).toEqual(['FIL-0195', 'FIL-0201']);

    const est = EstoqueHub.parse({
      external_id: 'EST-01',
      ativo: true,
      deposito_external_id: 'DEP-01',
      produto_external_id: 'FIL-0192',
      saldo: 0,
      filial_external_id: 'FIL-01',
      previsao_chegada_em: '2026-12-12',
      oc_numero: 'OC-918',
      oc_quantidade: 400,
    });
    expect(est.previsao_chegada_em).toBe('2026-12-12');
    expect(est.oc_numero).toBe('OC-918');
    expect(est.oc_quantidade).toBe(400);

    const fil = FilialHub.parse({
      external_id: 'FIL-01',
      ativo: true,
      codigo: '01',
      nome: 'Filial Manaus',
      minimo_cif_cents: 250000,
      minimo_faturamento_cents: 50000,
      modalidade_frete_padrao: 'cif',
    });
    expect(fil.minimo_cif_cents).toBe(250000);
    expect(fil.minimo_faturamento_cents).toBe(50000);
    expect(fil.modalidade_frete_padrao).toBe('cif');
  });
});

describe('Benchmark Mercos — contratos aditivos Hub v1 (valor mínimo, fotos sha256, categorias, estorno reversível)', () => {
  it('aceita valor_minimo_cents em PrazoPagamentoHub, fotos por sha256 em ProdutoHub, categorias em ClienteHub e EstornoFaturamentoNotaHub', async () => {
    const {
      ClienteHub,
      EstornoFaturamentoNotaHub,
      PrazoPagamentoHub,
      ProdutoHub,
    } = await import('./hub-v1');

    const prazo = PrazoPagamentoHub.parse({
      external_id: 'PRZ-30-60',
      ativo: true,
      forma_external_id: 'BOL',
      codigo: '30/60',
      parcelas_dias: [30, 60],
      valor_minimo_cents: 150000,
    });
    expect(prazo.valor_minimo_cents).toBe(150000);

    const sha = 'a'.repeat(64);
    const prod = ProdutoHub.parse({
      external_id: 'PROD-01',
      ativo: true,
      sku: 'SKU-01',
      nome: 'Pastilha de Freio',
      unidade: 'UN',
      fotos: [{ sha256: sha, url: 'https://cdn.exemplo.teste/p1.webp', ordem: 1, mime_type: 'image/webp', tamanho_bytes: 12000, principal: true }],
    });
    expect(prod.fotos?.[0]?.sha256).toBe(sha);
    expect(prod.fotos?.[0]?.principal).toBe(true);

    const cli = ClienteHub.parse({
      external_id: 'CLI-01',
      ativo: true,
      razao_social: 'Oficina Exemplo Ltda',
      filial_external_id: 'FIL-01',
      limite_credito_cents: 500000,
      restringir_categorias: true,
      categorias_liberadas: ['CAT-FREIO', 'CAT-FILTROS'],
    });
    expect(cli.restringir_categorias).toBe(true);
    expect(cli.categorias_liberadas).toEqual(['CAT-FREIO', 'CAT-FILTROS']);

    const estorno = EstornoFaturamentoNotaHub.parse({
      pedido_external_id: 'PED-100',
      nota_id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e99',
      nota_numero: 42,
      nota_serie: 1,
      nota_chave: '1'.repeat(44),
      cancelada_em: '2026-12-06T12:00:00.000Z',
      motivo_cancelamento: 'Cancelamento autorizado SEFAZ',
      status_pedido_resultante: 'faturado_parcial',
      valor_faturado_restante_cents: 25000,
      itens_estornados: [
        {
          sequencia: 1,
          produto_external_id: 'PROD-01',
          quantidade_estornada_escala4: 10000,
          quantidade_faturada_restante_escala4: 10000,
          valor_estornado_cents: 25000,
        },
      ],
    });
    expect(estorno.status_pedido_resultante).toBe('faturado_parcial');
    expect(estorno.itens_estornados).toHaveLength(1);
  });
});


