import { describe, expect, it } from 'vitest';
import { VendedorHub } from '../contracts';
import {
  quantidade4,
  filiaisComCodigoRepetido,
  inativarRegistro,
  mapearCliente,
  mapearCondicaoOpcional as mapearCondicao,
  mapearCondicao as mapearCondicaoEstrita,
  mapearEstoque,
  mapearFilial,
  mapearPreco,
  mapearProduto,
  mapearTabelaPreco,
  mapearVendedor,
  validarRegistro,
  type EventoCliente,
  type EventoFilial,
  type EventoProduto,
} from './mapeamento';
import { externalIdForma } from './canonico';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EM = '2026-11-21T20:00:00.123Z';
const end = { logradouro: 'Rua A', numero: '10', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000', pais_bacen: '1058', municipio_nome: 'Manaus' };

/** CNPJ com dígito verificador válido (módulo 11), de teste. */
const CNPJ_OK = '11222333000181';
const filial = (o: Partial<EventoFilial> = {}): EventoFilial => ({
  id: U(1), cnpj: CNPJ_OK, ie: null, razao_social: 'Empresa LTDA', nome_fantasia: null, crt: '3', endereco: end, padrao: true, emissora: true, nfe_serie: 1, nfe_numero_inicial: 1, inativo: false, ...o,
});

describe('RF-INF-01 filial', () => {
  it('codigo = ordem do CNPJ, nome cai na razão social, cidade do C-1, sem dado fiscal', () => {
    const { registro, referencia } = mapearFilial(filial(), EM);
    expect(registro.payload).toEqual({
      external_id: U(1), ativo: true, codigo: '0001', nome: 'Empresa LTDA', cidade: 'Manaus', uf: 'AM',
      cnpj: CNPJ_OK, logradouro: 'Rua A', numero: '10', bairro: 'Centro', cep: '69000000',
    });
    expect(registro.alterado_em).toBe(EM);
    expect(referencia).toMatchObject({ tipo: 'filial_padrao', erp_id: U(1) });
    expect(JSON.stringify(registro.payload)).not.toMatch(/crt|ie|nfe/);
  });

  it('RN-CAD-08: inativa vai com ativo false; sem municipio_nome vai sem cidade; não padrão sem referência', () => {
    const { registro, referencia } = mapearFilial(filial({ inativo: true, padrao: false, nome_fantasia: 'Fantasia', endereco: { ...end, municipio_nome: undefined } }), EM);
    expect(registro.ativo).toBe(false);
    expect(registro.payload.nome).toBe('Fantasia');
    expect('cidade' in registro.payload).toBe(false);
    expect(referencia).toBeNull();
  });

  it('A-01 (RN-CORE-39 do FDV): CNPJ sem máscara, endereço e CEP só com dígitos; complemento só quando existe', () => {
    const p = mapearFilial(filial({ cnpj: '11.222.333/0001-81', endereco: { ...end, cep: '69.000-000', complemento: 'Sala 2' } } as Partial<EventoFilial>), EM).registro.payload;
    expect(p).toMatchObject({ cnpj: '11222333000181', cep: '69000000', complemento: 'Sala 2', logradouro: 'Rua A', numero: '10', bairro: 'Centro' });
    expect('telefone' in p).toBe(false);
  });

  it('A-01: CNPJ de dígito válido passa; dígito inválido vira campo_invalido em cnpj sem ecoar o valor', () => {
    const ok = mapearFilial(filial(), EM).registro;
    expect(validarRegistro(ok, () => true)).toBeNull();
    const ruim = mapearFilial(filial({ cnpj: '11222333000182' }), EM).registro;
    const l = validarRegistro(ruim, () => true);
    expect(l).toEqual({ external_id: U(1), codigo: 'campo_invalido', campo: 'cnpj' });
    expect(JSON.stringify(l)).not.toContain('11222333000182');
  });

  it('A-01: filial sem logradouro, número, bairro, CEP, cidade ou UF é campo_obrigatorio no campo certo', () => {
    for (const [campo, endereco] of [
      ['logradouro', { ...end, logradouro: '' }],
      ['numero', { ...end, numero: '' }],
      ['bairro', { ...end, bairro: '' }],
      ['cep', { ...end, cep: '' }],
      ['cidade', { ...end, municipio_nome: undefined }],
      ['uf', { ...end, uf: '' }],
    ] as const) {
      const r = mapearFilial(filial({ endereco } as Partial<EventoFilial>), EM).registro;
      expect(validarRegistro(r, () => true)).toEqual({ external_id: U(1), codigo: 'campo_obrigatorio', campo });
    }
  });

  it('P-5: duas filiais com a mesma ordem de CNPJ viram linha inválida', () => {
    const a = mapearFilial(filial({ id: U(1) }), EM).registro;
    const b = mapearFilial(filial({ id: U(2), cnpj: '99999999000100' }), EM).registro;
    const c = mapearFilial(filial({ id: U(3), cnpj: '11111111000200' }), EM).registro;
    expect(filiaisComCodigoRepetido([a, b, c]).map((l) => l.external_id)).toEqual([U(1), U(2)]);
  });
});

describe('A-04 sigla da medida (RN-CORE-19 do FDV)', () => {
  const prod = (unidade: string, unidades: EventoProduto['unidades'] = []): EventoProduto =>
    ({ id: U(2), codigo: 'SKU1', descricao: 'Arroz', ncm: '10063021', cest: null, unidade_comercial: unidade, unidade_tributavel: 'UN', fator_tributavel: 10_000, ean: null, marca: null, origem: '0', grupo_tributacao: 'G', custo_centavos: 1, external_id: null, inativo: false, unidades }) as EventoProduto;

  it('sobe em maiúsculas e sem espaços; 1 a 4 letras passa', () => {
    const { produto, unidades } = mapearProduto(prod(' cx ', [{ id: U(3), unidade: 'pct', fator: 120_000, ean: null }]), EM);
    expect(produto.payload.unidade).toBe('CX');
    expect(unidades[0]!.payload).toMatchObject({ unidade: 'PCT', padrao: false });
    expect(validarRegistro(produto, () => true)).toBeNull();
  });

  it('sigla com número, símbolo ou mais de 4 letras vira campo_invalido em unidade, sem o valor', () => {
    for (const ruim of ['C1', 'CAIXA', 'KG.', 'M²']) {
      const { produto, unidades } = mapearProduto(prod(ruim, [{ id: U(3), unidade: ruim, fator: 10_000, ean: null }]), EM);
      expect(validarRegistro(produto, () => true)).toEqual({ external_id: produto.external_id, codigo: 'campo_invalido', campo: 'unidade' });
      expect(validarRegistro(unidades[0]!, () => true)).toEqual({ external_id: U(3), codigo: 'campo_invalido', campo: 'unidade' });
    }
  });
});

describe('T-0151 ADR 0025 §5.5: supervisor e gerente do vendedor no Hub (bandeira desligada por padrão)', () => {
  const base = { id: U(5), codigo: 'V1', nome: 'Ana', filial_id: U(1), usuario_id: U(9), inativo: false };
  const hier = { supervisor: { id: U(30), nome: 'Sol', external_id: 'SUP-1' }, gerente: { id: U(31), nome: 'Gil', external_id: null } };
  const ligada = { hierarquia: true };

  it('RN-CAD-21: desligada, a linha é idêntica à de hoje (com ou sem hierarquia no evento)', () => {
    const hoje = { external_id: U(5), ativo: true, nome: 'Ana', filial_external_id: U(1) };
    expect(mapearVendedor({ ...base, ...hier }, EM).payload).toEqual(hoje);
    expect(mapearVendedor({ ...base, ...hier }, EM, { hierarquia: false }).hash).toBe(mapearVendedor(base, EM).hash);
  });

  it('RN-CAD-21: ligada, leva a chave do Hub do usuário (external_id ?? id) e o nome', () => {
    const r = mapearVendedor({ ...base, ...hier }, EM, ligada);
    expect(r.payload).toMatchObject({ supervisor: { external_id: 'SUP-1', nome: 'Sol' }, gerente: { external_id: U(31), nome: 'Gil' } });
    expect(validarRegistro(r, () => true)).toBeNull();
  });

  it('RN-CAD-21: ligada e sem superior, os campos saem omitidos', () => {
    const r = mapearVendedor({ ...base, supervisor: null, gerente: null }, EM, ligada);
    expect(r.payload).toEqual({ external_id: U(5), ativo: true, nome: 'Ana', filial_external_id: U(1) });
  });

  it('o contrato VendedorHub aceita os campos como opcionais e a linha antiga continua válida', () => {
    expect(VendedorHub.safeParse({ external_id: 'V', ativo: true, nome: 'Ana' }).success).toBe(true);
    expect(VendedorHub.safeParse({ external_id: 'V', ativo: true, nome: 'Ana', supervisor: { external_id: 'S', nome: 'Sol' } }).success).toBe(true);
  });
});

describe('RF-INF-01 vendedor, condição, estoque', () => {
  it('vendedor: nome, filial e referência; sem código nem usuário', () => {
    const r = mapearVendedor({ id: U(5), codigo: 'V1', nome: 'Ana', filial_id: U(1), usuario_id: U(9), inativo: false }, EM);
    expect(r.payload).toEqual({ external_id: U(5), ativo: true, nome: 'Ana', filial_external_id: U(1) });
    expect(r.erp_id).toBe(U(5));
    expect(r.fonte_refs).toEqual({ filial_id: U(1) });
  });

  it('M2: a condição vira forma (UUID v5 do tPag) e prazo (id do ERP), parcelas_dias [28, 56]', () => {
    const { forma, prazo } = mapearCondicao({ id: U(6), codigo: '28-56', descricao: '28 e 56 dias', forma_tpag: '15', prazos_dias: [28, 56], prazo_medio_dias: 42, inativo: false, forma_codigo: null, forma_nome: null }, EM, { tenantId: U(100), formaAtiva: true });
    expect(forma.external_id).toBe(externalIdForma(U(100), '15'));
    expect(forma.payload).toMatchObject({ codigo: 'BOLETO', nome: 'Boleto bancário', ativo: true });
    expect(prazo!.payload).toMatchObject({ external_id: U(6), forma_external_id: forma.external_id, parcelas_dias: [28, 56], descricao: '28 e 56 dias', prazo_medio_dias: 42 });
    expect(mapearCondicao({ id: U(7), codigo: 'AV', descricao: 'À vista', forma_tpag: '01', prazos_dias: [0], prazo_medio_dias: 0, inativo: false, forma_codigo: null, forma_nome: null }, EM, { tenantId: U(100), formaAtiva: false }).prazo!.payload.parcelas_dias).toEqual([0]);
  });

  it('RN-CAD-15: prazo incompleto (prazo médio nulo, descrição vazia ou sem parcela) não sai; a forma sai assim mesmo', () => {
    const base = { id: U(6), codigo: '28-56', descricao: '28 e 56 dias', forma_tpag: '15', prazos_dias: [28, 56], prazo_medio_dias: 42 as number | null, inativo: false, forma_codigo: null, forma_nome: null };
    for (const ruim of [{ prazo_medio_dias: null }, { descricao: ' ' }, { prazos_dias: [] }]) {
      const r = mapearCondicao({ ...base, ...ruim }, EM, { tenantId: U(100), formaAtiva: true });
      expect(r.prazo).toBeNull();
      expect(r.forma.payload).toMatchObject({ ativo: true });
    }
    expect(mapearCondicao(base, EM, { tenantId: U(100), formaAtiva: true }).prazo).not.toBeNull();
  });

  it('RN-CAD-15: a variante estrita devolve o prazo e lança com prazo incompleto', () => {
    const base = { id: U(6), codigo: '28-56', descricao: '28 e 56 dias', forma_tpag: '15', prazos_dias: [28, 56], prazo_medio_dias: 42 as number | null, inativo: false, forma_codigo: null, forma_nome: null };
    expect(mapearCondicaoEstrita(base, EM, { tenantId: U(100), formaAtiva: true }).prazo.payload.parcelas_dias).toEqual([28, 56]);
    expect(() => mapearCondicaoEstrita({ ...base, prazo_medio_dias: null }, EM, { tenantId: U(100), formaAtiva: true })).toThrow(/RN-CAD-15/);
  });

  it('contrato v2 do prazo (opção): valida os limites da v2 e aponta o campo, sem o valor', () => {
    const ev = { id: U(6), codigo: '28-56', descricao: '28 e 56 dias', forma_tpag: '15', prazos_dias: [28, 56], prazo_medio_dias: 42, inativo: false, forma_codigo: null, forma_nome: null };
    const { prazo } = mapearCondicao(ev, EM, { tenantId: U(100), formaAtiva: true });
    expect(validarRegistro(prazo!, () => true, { prazoV2: true })).toBeNull();
    expect(validarRegistro(prazo!, () => true)).toBeNull(); // v1
    const decrescente = mapearCondicao({ ...ev, prazos_dias: [56, 28] }, EM, { tenantId: U(100), formaAtiva: true }).prazo!;
    expect(validarRegistro(decrescente, () => true, { prazoV2: true })).toEqual({ external_id: decrescente.external_id, codigo: 'campo_invalido', campo: 'parcelas_dias' }); // v2: sem decrescer
    expect(validarRegistro(decrescente, () => true)).toBeNull(); // v1 aceita
    const longo = mapearCondicao({ ...ev, prazos_dias: [400], prazo_medio_dias: 400 }, EM, { tenantId: U(100), formaAtiva: true }).prazo!;
    expect(validarRegistro(longo, () => true)).toEqual({ external_id: longo.external_id, codigo: 'campo_invalido', campo: 'parcelas_dias' }); // o Hub v1 real já limita a 365
  });

  it('D11: estoque com saldo numérico, um depósito por filial, negativo como está', () => {
    const r = mapearEstoque(U(8), { filial_id: U(1), produto_id: U(2), quantidade: -15_000 }, EM, { depositoNome: 'Matriz' });
    expect(r.payload).toEqual({ external_id: U(8), ativo: true, deposito_external_id: U(1), deposito_nome: 'Matriz', produto_external_id: U(2), saldo: -1.5, filial_external_id: U(1) });
    expect(quantidade4(10_000)).toBe(1);
    expect(quantidade4(1)).toBe(0.0001);
    expect(quantidade4(0)).toBe(0);
    expect(JSON.stringify(quantidade4(125))).toBe('0.0125');
  });
});

describe('RF-INF-01 produto e produto_unidade', () => {
  const ev: EventoProduto = {
    id: U(2), codigo: 'SKU1', descricao: 'Arroz', ncm: '10063021', cest: null, unidade_comercial: 'CX', unidade_tributavel: 'UN', fator_tributavel: 120_000, ean: 'SEM GTIN', marca: 'Marca',
    origem: '0', grupo_tributacao: 'G', custo_centavos: 7771777, external_id: null, inativo: false,
    unidades: [{ id: U(3), unidade: 'CX', fator: 10_000, ean: null }, { id: U(4), unidade: 'UN', fator: 125, ean: '7891234567895' }],
  };

  it('M8: nunca leva custo nem campos fiscais; SEM GTIN fica sem ean', () => {
    const { produto } = mapearProduto(ev, EM);
    expect(produto.payload).toEqual({ external_id: U(2), ativo: true, sku: 'SKU1', nome: 'Arroz', unidade: 'CX', marca: 'Marca' });
    const texto = JSON.stringify(mapearProduto(ev, EM));
    expect(texto).not.toMatch(/custo|7771777|ncm|10063021|preco_venda/);
  });

  it('unidades: fator decimal, padrão = unidade comercial, produto inativo inativa as unidades', () => {
    const { unidades } = mapearProduto(ev, EM);
    expect(unidades.map((u) => u.payload.fator)).toEqual([1, 0.0125]);
    expect(unidades.map((u) => u.payload.padrao)).toEqual([true, false]);
    expect(unidades[1]!.payload.ean).toBe('7891234567895');
    expect(unidades[0]!.erp_id).toBe(U(3));
    expect(unidades[0]!.fonte_refs).toEqual({ produto_id: U(2) });
    expect(mapearProduto({ ...ev, inativo: true }, EM).unidades.every((u) => !u.ativo)).toBe(true);
  });

  it('RN-CAD-08: unidade retirada vira ativo false com hash novo', () => {
    const u = mapearProduto(ev, EM).unidades[0]!;
    const i = inativarRegistro(u, '2026-11-22T10:00:00Z');
    expect(i.ativo).toBe(false);
    expect(i.payload.ativo).toBe(false);
    expect(i.hash).not.toBe(u.hash);
    expect(i.alterado_em).toBe('2026-11-22T10:00:00.000Z');
  });
});

describe('RF-INF-01 preço', () => {
  const ev = { tabela_preco_id: U(10), filial_id: U(1), produto_id: U(2), preco_centavos: 1990, desconto_maximo_bp: 500, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null };

  it('sem a referência da tabela o preço entra sem tabela_nome e vira referencia_ausente (C-2)', () => {
    const r = mapearPreco(U(11), ev, EM, { tabela: null, filialPadraoId: U(1) });
    expect(r.payload.tabela_nome).toBeUndefined();
    // RD-0318: sem a referência não há chave da tabela; o UUID cru do evento nunca vira tabela_external_id
    expect(r.payload.tabela_external_id).toBeUndefined();
    expect(validarRegistro(r, () => true)).toMatchObject({ codigo: 'referencia_ausente', campo: 'tabela_external_id' });
  });

  it('RD-0318: tabela_external_id é a chave do Hub da referência (external_id da carga), não o UUID da tabela', () => {
    const r = mapearPreco(U(11), ev, EM, { tabela: { chave: 'TAB-KIT', nome: 'Varejo' }, filialPadraoId: U(1) });
    expect(r.payload.tabela_external_id).toBe('TAB-KIT');
    expect(r.payload.tabela_external_id).not.toBe(ev.tabela_preco_id);
    expect(r.fonte_refs.tabela_preco_id).toBe(ev.tabela_preco_id);
  });

  it('preço em centavos, tabela com nome, sem desconto máximo; filial padrão sai sem filial (P-1)', () => {
    const r = mapearPreco(U(11), ev, EM, { tabela: { chave: U(10), nome: 'Varejo' }, filialPadraoId: U(1) });
    expect(r.payload).toEqual({ external_id: U(11), ativo: true, tabela_external_id: U(10), tabela_nome: 'Varejo', vigencia_inicio: '2026-01-01', produto_external_id: U(2), preco_cents: 1990 });
    const outra = mapearPreco(U(12), { ...ev, filial_id: U(9) }, EM, { tabela: { chave: U(10), nome: 'Varejo' }, filialPadraoId: U(1) });
    expect(outra.payload.filial_external_id).toBe(U(9));
    expect(JSON.stringify(r.payload)).not.toMatch(/desconto/);
  });

  it('tabela inativa = preço ativo false', () => {
    expect(mapearPreco(U(11), { ...ev, inativo: true }, EM, { tabela: { chave: U(10), nome: 'V' }, filialPadraoId: null }).ativo).toBe(false);
  });
});

describe('RF-INF-01 cliente com carteira (D7) e LGPD (M9)', () => {
  const ev: EventoCliente = {
    id: U(20), tipo_pessoa: 'PJ', documento: '12345678000195', ie: '123', ind_ie_dest: '1', razao_social: 'Mercado LTDA', nome_fantasia: 'Mercadinho',
    email_nfe: 'a@b.com', limite_credito_centavos: 500_000, condicao_pagamento_id: U(6), tabela_preco_id: U(10), filial_id: U(1), vendedor_id: U(5), external_id: null, inativo: false,
    enderecos: [
      { id: U(21), tipo: 'principal', ...end },
      { id: U(22), tipo: 'entrega', ...end, logradouro: 'Rua B', municipio_nome: 'Parintins' },
    ],
  };

  it('carteira = vendedor_external_id; endereço principal embutido; RN-CAD-16: prazo_medio_max_dias é o do cliente e formas_pagamento não sai', () => {
    const { cliente } = mapearCliente({ ...ev, prazo_medio_dias: 57 }, EM);
    expect(cliente.payload).toMatchObject({ vendedor_external_id: U(5), filial_external_id: U(1), documento: '12345678000195', limite_credito_cents: 500_000, prazo_medio_max_dias: 57 });
    expect(cliente.payload).not.toHaveProperty('formas_pagamento');
    expect((cliente.payload.endereco as Record<string, unknown>).cidade).toBe('Manaus');
    expect(cliente.erp_id).toBe(U(20));
    expect(cliente.fonte_refs).toEqual({ vendedor_id: U(5), filial_id: U(1), tabela_preco_id: U(10) });
  });

  it('CICLO-01: tabela_preco_id resolvido vai em tabela_preco_external_id; sem referência aguarda recomposição; desvinculado vai null', () => {
    const resolvido = mapearCliente(ev, EM, { tabela: { chave: 'TAB-ATACADO' } }).cliente;
    expect(resolvido.payload.tabela_preco_external_id).toBe('TAB-ATACADO');
    expect(resolvido.fonte_refs.tabela_preco_id).toBe(U(10));
    expect(validarRegistro(resolvido, () => true)).toBeNull();

    const pendente = mapearCliente(ev, EM, { tabela: null }).cliente;
    expect(pendente.payload.tabela_preco_external_id).toBeUndefined();
    expect(pendente.fonte_refs.tabela_preco_id).toBe(U(10));
    expect(validarRegistro(pendente, () => true)).toBeNull();

    const desvinculado = mapearCliente({ ...ev, tabela_preco_id: null }, EM).cliente;
    expect(desvinculado.payload.tabela_preco_external_id).toBeNull();
    expect('tabela_preco_external_id' in desvinculado.payload).toBe(true);
    expect(desvinculado.fonte_refs).toEqual({ vendedor_id: U(5), filial_id: U(1) });
    expect(validarRegistro(desvinculado, () => true)).toBeNull();
  });

  it('M9: evento legado sem posição preserva a omissão e os demais dados pessoais continuam excluídos', () => {
    const texto = JSON.stringify(mapearCliente(ev, EM));
    expect(texto).not.toMatch(/a@b\.com|email|latitude|longitude|observacao|contatos|ind_ie_dest|tipo_pessoa/);
    expect(mapearCliente(ev, EM).cliente.payload).not.toHaveProperty('prazo_medio_max_dias'); // RN-CAD-16: sem prazo médio no cliente, o campo é omitido
  });

  it('mudança apenas na posição altera o hash do próprio registro e passa pela validação do lote', () => {
    const pos = { latitude: 0, longitude: -60 };
    const evento = { ...ev, ...pos, enderecos: ev.enderecos.map((e) => ({ ...e, ...pos })) };
    const antes = mapearCliente(evento, EM);
    const depois = mapearCliente({ ...evento, enderecos: evento.enderecos.map((e) =>
      e.tipo === 'entrega' ? { ...e, longitude: -61 } : e) }, EM);
    expect(depois.cliente.hash).toBe(antes.cliente.hash);
    expect(depois.enderecos[0]!.hash).toBe(antes.enderecos[0]!.hash);
    expect(depois.enderecos[1]!.hash).not.toBe(antes.enderecos[1]!.hash);
    expect(depois.enderecos[1]!.payload).toMatchObject({ latitude: 0, longitude: -61 });
    expect(validarRegistro(depois.enderecos[1]!, () => true)).toBeNull();
    const clienteMovido = mapearCliente({ ...evento, latitude: 1 }, EM).cliente;
    expect(clienteMovido.hash).not.toBe(antes.cliente.hash);
    expect(clienteMovido.payload).toMatchObject({ latitude: 1, longitude: -60 });
  });

  it('remove o par inválido, incompleto ou apagado; posição de cobrança nunca sai', () => {
    const endereco = ev.enderecos[0]!;
    for (const posicao of [
      { latitude: null, longitude: null }, { latitude: -3, longitude: null }, { latitude: 91, longitude: 0 },
      { latitude: Number.NaN, longitude: 0 }, { latitude: 0, longitude: -181 },
    ]) {
      const r = mapearCliente({ ...ev, ...posicao, enderecos: [{ ...endereco, ...posicao }] }, EM);
      for (const item of [r.cliente, r.enderecos[0]!]) {
        expect(item.payload).toMatchObject({ latitude: null, longitude: null });
        expect(validarRegistro(item, () => true)).toBeNull();
      }
    }
    const cobranca = mapearCliente({ ...ev, enderecos: [{ ...endereco, tipo: 'cobranca', latitude: 1, longitude: 2 }] }, EM);
    expect(cobranca.enderecos[0]!.payload).toMatchObject({ latitude: null, longitude: null });
  });

  it('C-3: um cliente_endereco por endereço com id; sem id não vai; inativo propaga', () => {
    const { enderecos } = mapearCliente(ev, EM);
    expect(enderecos.map((e) => [e.external_id, e.payload.tipo, e.payload.principal, e.payload.cidade])).toEqual([
      [U(21), 'principal', true, 'Manaus'],
      [U(22), 'entrega', false, 'Parintins'],
    ]);
    expect(mapearCliente({ ...ev, enderecos: [{ ...ev.enderecos[0]!, id: undefined }] }, EM).enderecos).toEqual([]);
    const semCidade = mapearCliente({ ...ev, enderecos: [{ ...ev.enderecos[0]!, municipio_nome: undefined }] }, EM).enderecos;
    expect(semCidade).toHaveLength(1);
    expect(validarRegistro(semCidade[0]!, () => true)).toEqual({ external_id: U(21), codigo: 'campo_obrigatorio', campo: 'cidade' });
    expect(mapearCliente({ ...ev, inativo: true }, EM).enderecos.every((e) => !e.ativo)).toBe(true);
  });

  it('RN-INF-03: o hash não muda com outro ocorrido_em, muda com o conteúdo', () => {
    const a = mapearCliente(ev, EM).cliente;
    const b = mapearCliente(ev, '2027-01-01T00:00:00Z').cliente;
    expect(a.hash).toBe(b.hash);
    expect(mapearCliente({ ...ev, razao_social: 'Outro' }, EM).cliente.hash).not.toBe(a.hash);
  });
});

describe('M5 validação local sem o valor (RN-INF-04)', () => {
  const confirmadoTodos = () => true;
  const vendedor = mapearVendedor({ id: U(5), codigo: 'V1', nome: 'Ana', filial_id: U(1), usuario_id: null, inativo: false }, EM);

  it('campo obrigatório vazio vira campo_obrigatorio com o nome do campo', () => {
    const v = { ...vendedor, payload: { ...vendedor.payload, nome: '' } };
    expect(validarRegistro(v, confirmadoTodos)).toEqual({ external_id: U(5), codigo: 'campo_obrigatorio', campo: 'nome' });
  });

  it('referência não confirmada no Hub vira referencia_ausente, sem o valor', () => {
    const r = validarRegistro(vendedor, () => false);
    expect(r).toEqual({ external_id: U(5), codigo: 'referencia_ausente', campo: 'filial_external_id' });
    expect(JSON.stringify(r)).not.toContain(U(1));
    expect(validarRegistro(vendedor, confirmadoTodos)).toBeNull();
    const extra = { ...vendedor, payload: { ...vendedor.payload, cpf_do_vendedor: 'x' } };
    expect(validarRegistro(extra, confirmadoTodos)).toEqual({ external_id: U(5), codigo: 'campo_invalido', campo: 'cpf_do_vendedor' });
  });

  it('formato inválido vira campo_invalido; o valor não aparece', () => {
    const f = mapearFilial(filial({ endereco: { ...end, uf: 'amazonas' as never } }), EM).registro;
    const r = validarRegistro(f, confirmadoTodos);
    expect(r).toMatchObject({ codigo: 'campo_invalido', campo: 'uf' });
    expect(JSON.stringify(r)).not.toContain('amazonas');
  });
});

describe('RN-INF-02: chave do Hub = external_id da carga, senão o UUID (23h22)', () => {
  it('filial, produto, cliente e vendedor usam o external_id quando existe', () => {
    expect(mapearFilial(filial({ external_id: 'FIL-01' }), EM).registro.external_id).toBe('FIL-01');
    expect(mapearFilial(filial(), EM).registro.external_id).toBe(U(1));
    expect(mapearVendedor({ id: U(5), codigo: 'V1', nome: 'Ana', filial_id: U(1), usuario_id: null, external_id: ' VEN-5 ', inativo: false }, EM).external_id).toBe('VEN-5');
    expect(mapearFilial(filial({ external_id: 'FIL-01' }), EM).registro.erp_id).toBe(U(1));
  });

  it('D12 (T-0026): a forma da carga viaja na condição; sem ela, UUID v5 do tPag e nome do MOC', () => {
    const ev = { id: U(6), codigo: 'AV', descricao: 'À vista', forma_tpag: '01', prazos_dias: [0], prazo_medio_dias: 0, inativo: false, forma_external_id: 'FP-DIN', forma_codigo: 'DIN', forma_nome: 'Dinheiro da loja', external_id: 'PZ-1' };
    const { forma, prazo } = mapearCondicao(ev, EM, { tenantId: U(100), formaAtiva: true });
    expect(forma.external_id).toBe('FP-DIN');
    expect(forma.payload).toMatchObject({ codigo: 'DIN', nome: 'Dinheiro da loja' });
    expect(prazo!.external_id).toBe('PZ-1');
    expect(prazo!.payload.forma_external_id).toBe('FP-DIN');
  });

  it('RD-0318: a tabela de preço vira referência com a chave do Hub em dados.chave e sem vigencia_fim nula', () => {
    const r = mapearTabelaPreco({ id: U(10), nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: true, external_id: 'TAB-A', inativo: false }, EM);
    expect(r).toEqual({ tipo: 'tabela_preco', erp_id: U(10), dados: { chave: 'TAB-A', nome: 'Varejo', vigencia_inicio: '2026-01-01', inativo: false }, fonte_ocorrido_em: EM });
    expect(r).not.toHaveProperty('external_id');
    // sem external_id (cadastro sem carga) a chave do Hub é o próprio id
    expect(mapearTabelaPreco({ id: U(10), nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: true, external_id: null, inativo: false }, EM).dados.chave).toBe(U(10));
  });
});

describe('ADR 0010: chave do Hub de unidade, endereço e preço (RN-INF-02)', () => {
  const prod = (unidades: unknown[], o: Record<string, unknown> = {}) =>
    ({ id: U(2), codigo: 'SKU1', descricao: 'Arroz', ncm: '10063021', cest: null, unidade_comercial: 'CX', unidade_tributavel: 'UN', fator_tributavel: 10_000, ean: null, marca: null, origem: '0', grupo_tributacao: 'G', custo_centavos: 1, external_id: 'P-KIT', inativo: false, unidades, ...o }) as unknown as EventoProduto;

  it('a unidade usa o external_id do kit e guarda o UUID como erp_id; sem external_id fica o UUID; o pai vai pela chave do pai', () => {
    const { unidades } = mapearProduto(prod([{ id: U(3), unidade: 'CX', fator: 10_000, ean: null, external_id: 'UN-KIT' }, { id: U(4), unidade: 'UN', fator: 1_000, ean: null, external_id: null }, { id: U(5), unidade: 'PCT', fator: 500, ean: null }]), EM);
    expect(unidades.map((u) => [u.external_id, u.erp_id, u.payload.external_id])).toEqual([['UN-KIT', U(3), 'UN-KIT'], [U(4), U(4), U(4)], [U(5), U(5), U(5)]]);
    expect(unidades[0]!.payload.produto_external_id).toBe('P-KIT');
  });

  it('o endereço usa o external_id do kit (erp_id = id); sem external_id fica o UUID', () => {
    const ev = { id: U(20), razao_social: 'Cliente', documento: '12345678000195', filial_id: U(1), vendedor_id: U(5), condicao_pagamento_id: U(6), external_id: 'CLI-KIT', inativo: false, enderecos: [{ ...end, id: U(21), tipo: 'principal', external_id: 'END-KIT' }, { ...end, id: U(22), tipo: 'entrega' }] } as unknown as EventoCliente;
    const { enderecos } = mapearCliente(ev, EM);
    expect(enderecos.map((e) => [e.external_id, e.erp_id])).toEqual([['END-KIT', U(21)], [U(22), U(22)]]);
    expect(enderecos[0]!.payload.cliente_external_id).toBe('CLI-KIT');
  });

  it('o preço usa o external_id do evento; o agregado_id segue como erp_id; sem external_id fica o agregado_id', () => {
    const ev = { tabela_preco_id: U(10), filial_id: U(1), produto_id: U(2), preco_centavos: 1990, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null };
    const ctx = { tabela: { chave: 'TAB', nome: 'V' }, filialPadraoId: U(1) };
    const com = mapearPreco(U(11), { ...ev, external_id: 'PR-KIT' } as never, EM, ctx);
    expect([com.external_id, com.erp_id, com.payload.external_id]).toEqual(['PR-KIT', U(11), 'PR-KIT']);
    expect(mapearPreco(U(11), { ...ev, external_id: null } as never, EM, ctx).external_id).toBe(U(11));
    expect(mapearPreco(U(11), ev as never, EM, ctx).external_id).toBe(U(11));
  });
});

describe('T-0097: fator fracionário só em KG e M, até 4 casas; acima do limite do Hub é recusado por registro', () => {
  const unidade = (fator: number, sigla = 'CX') => {
    const ev = { id: U(2), codigo: 'SKU1', descricao: 'Arroz', ncm: '10063021', cest: null, unidade_comercial: 'UN', unidade_tributavel: 'UN', fator_tributavel: 10_000, ean: null, marca: null, origem: '0', grupo_tributacao: 'G', custo_centavos: 1, external_id: null, inativo: false, unidades: [{ id: U(3), unidade: sigla, fator, ean: null }] } as EventoProduto;
    return mapearProduto(ev, EM).unidades[0]!;
  };

  it('RN-CAD-17: fator fracionário em unidade que não é KG/M vira quantidade_fracionaria no campo fator, sem ecoar o valor', () => {
    const l = validarRegistro(unidade(15_000), () => true);
    expect(l).toEqual({ external_id: U(3), codigo: 'quantidade_fracionaria', campo: 'fator' });
    expect(JSON.stringify(l)).not.toContain('1.5');
  });

  it('RN-INF-07: fator fracionário em KG e M (até 4 casas) segue no lote', () => {
    expect(validarRegistro(unidade(15_000, 'KG'), () => true)).toBeNull();
    expect(validarRegistro(unidade(1, 'M'), () => true)).toBeNull();
    expect(validarRegistro(unidade(12_345, 'KG'), () => true)).toBeNull();
    expect(unidade(12_345, 'KG').payload.fator).toBe(1.2345);
  });

  it('RN-INF-04: fator inteiro até 9999 passa; acima de 9999 é campo_invalido no fator', () => {
    expect(validarRegistro(unidade(120_000), () => true)).toBeNull();
    expect(validarRegistro(unidade(9999 * 10_000), () => true)).toBeNull();
    expect(validarRegistro(unidade(10_000 * 10_000), () => true)).toEqual({ external_id: U(3), codigo: 'campo_invalido', campo: 'fator' });
  });

  it('RN-CAD-15 e ADR 0072 do FDV: prazo médio fora da faixa das parcelas é linha inválida local, em v1 e v2; à vista só aceita 0', () => {
    const ev = { id: U(6), codigo: '28-56', descricao: '28 e 56 dias', forma_tpag: '15', prazos_dias: [28, 56], prazo_medio_dias: 42, inativo: false, forma_codigo: null, forma_nome: null };
    const { prazo } = mapearCondicao(ev, EM, { tenantId: U(100), formaAtiva: true });
    const com = (payload: Record<string, unknown>) => ({ ...prazo!, payload: { ...prazo!.payload, ...payload } });
    const esperado = { external_id: prazo!.external_id, codigo: 'prazo_medio_fora_da_faixa', campo: 'prazo_medio_dias' };
    for (const opcoes of [{}, { prazoV2: true }]) {
      expect(validarRegistro(com({ prazo_medio_dias: 90 }), () => true, opcoes)).toEqual(esperado);
      expect(validarRegistro(com({ prazo_medio_dias: 10 }), () => true, opcoes)).toEqual(esperado);
      expect(validarRegistro(com({ prazo_medio_dias: 28 }), () => true, opcoes)).toBeNull();
      expect(validarRegistro(com({ prazo_medio_dias: 56 }), () => true, opcoes)).toBeNull();
      expect(validarRegistro(com({ parcelas_dias: [0], prazo_medio_dias: 5 }), () => true, opcoes)).toEqual(esperado);
      expect(validarRegistro(com({ parcelas_dias: [0], prazo_medio_dias: 0 }), () => true, opcoes)).toBeNull();
      expect(validarRegistro(com({ parcelas_dias: '28/56', prazo_medio_dias: 90 }), () => true, opcoes)).toEqual(esperado); // texto legado
    }
  });

  it('T-0112: parcelas_dias legado em texto é normalizado e validado; ilegível segue campo_invalido', () => {
    const { prazo } = mapearCondicao({ id: U(6), codigo: '28-56', descricao: '28 e 56 dias', forma_tpag: '15', prazos_dias: [28, 56], prazo_medio_dias: 42, inativo: false, forma_codigo: null, forma_nome: null }, EM, { tenantId: U(100), formaAtiva: true });
    for (const opcoes of [{}, { prazoV2: true }]) {
      expect(validarRegistro({ ...prazo!, payload: { ...prazo!.payload, parcelas_dias: '28/56' } }, () => true, opcoes)).toBeNull();
      expect(validarRegistro({ ...prazo!, payload: { ...prazo!.payload, parcelas_dias: 'abc' } }, () => true, opcoes)).toEqual({ external_id: prazo!.external_id, codigo: 'campo_invalido', campo: 'parcelas_dias' });
    }
  });
});

describe('T-0158 RN-VEN-45: percentual_ajuste do prazo', () => {
  const ev = { id: U(6), codigo: '28', descricao: '28 dias', forma_tpag: '15', prazos_dias: [28], prazo_medio_dias: 28, inativo: false, forma_codigo: null, forma_nome: null };
  it('ajuste_pct_bp / 100 com sinal; omitido quando 0 ou ausente', () => {
    const p = (a?: number) => mapearCondicao({ ...ev, ...(a === undefined ? {} : { ajuste_pct_bp: a }) }, EM, { tenantId: U(100), formaAtiva: true }).prazo!.payload;
    expect(p(250).percentual_ajuste).toBe(2.5);
    expect(p(-300).percentual_ajuste).toBe(-3);
    expect('percentual_ajuste' in p(0)).toBe(false);
    expect('percentual_ajuste' in p()).toBe(false);
  });
});

describe('T-0223 e T-0225: previsão de chegada no estoque e regras CIF da filial preservam hash legado', () => {
  it('T-0225: mapearFilial propaga regras CIF só quando configuradas e mantém o mesmo hash quando zero/ausentes', () => {
    const legada = mapearFilial(filial(), EM).registro;
    const comZero = mapearFilial(filial({ minimo_cif_cents: 0, minimo_faturamento_cents: 0, modalidade_frete_padrao: null }), EM).registro;
    expect(comZero.hash).toBe(legada.hash);
    expect('minimo_cif_cents' in comZero.payload).toBe(false);

    const comCif = mapearFilial(
      filial({ minimo_cif_cents: 300_000, minimo_faturamento_cents: 80_000, modalidade_frete_padrao: 'cif' }),
      EM,
    ).registro;
    expect(comCif.payload).toMatchObject({
      minimo_cif_cents: 300_000,
      minimo_faturamento_cents: 80_000,
      modalidade_frete_padrao: 'cif',
    });
    expect(validarRegistro(comCif, () => true)).toBeNull();
  });

  it('T-0223: mapearEstoque propaga previsão de chegada e OC quando presentes e mantém hash legado sem eles', () => {
    const base = { filial_id: U(1), produto_id: U(2), quantidade: 0 };
    const legado = mapearEstoque(U(30), base, EM, { depositoNome: 'CD Manaus' });
    const comNulos = mapearEstoque(U(30), { ...base, previsao_chegada_em: null, oc_numero: null, oc_quantidade_escala4: null }, EM, { depositoNome: 'CD Manaus' });
    expect(comNulos.hash).toBe(legado.hash);
    expect('previsao_chegada_em' in comNulos.payload).toBe(false);

    const comPrevisao = mapearEstoque(
      U(30),
      { ...base, previsao_chegada_em: '2026-12-22', oc_numero: 'OC-4410', oc_quantidade_escala4: 250_000 },
      EM,
      { depositoNome: 'CD Manaus' },
    );
    expect(comPrevisao.payload).toMatchObject({
      saldo: 0,
      previsao_chegada_em: '2026-12-22',
      oc_numero: 'OC-4410',
      oc_quantidade: 25,
    });
    expect(validarRegistro(comPrevisao, () => true)).toBeNull();
  });
});

describe('CICLO-01 / ERP-01: carga delta, desvinculação/revinculação e cenário THA-CLI-000001 / THA-TAB-AM1 / AUDSUP1 / AUDSUP2', () => {
  const tabAm1Id = U(301);
  const tabAm2Id = U(302);
  const filialId = U(1);
  const prodAudsup1Id = U(311);
  const prodAudsup2Id = U(312);
  const clienteId = U(320);

  const clienteBase: EventoCliente = {
    id: clienteId,
    tipo_pessoa: 'PJ',
    documento: CNPJ_OK,
    ie: '123456',
    ind_ie_dest: '1',
    razao_social: 'Auto Pecas Modelo LTDA',
    nome_fantasia: 'Modelo Pecas',
    email_nfe: null,
    limite_credito_centavos: 1_000_000,
    condicao_pagamento_id: null,
    tabela_preco_id: tabAm1Id,
    filial_id: filialId,
    vendedor_id: U(5),
    external_id: 'THA-CLI-000001',
    inativo: false,
    enderecos: [{ id: U(321), tipo: 'principal', ...end }],
  };

  it('RN-INF-02 / RN-INF-03 (CICLO-01): delta de tabela_preco_id (troca -> null -> revinculação) preserva tabela_preco_external_id e idempotência de hash', () => {
    const inicial = mapearCliente(clienteBase, '2026-12-07T10:00:00.000Z', { tabela: { chave: 'THA-TAB-AM1' } }).cliente;
    expect(inicial.external_id).toBe('THA-CLI-000001');
    expect(inicial.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
    expect(inicial.fonte_refs.tabela_preco_id).toBe(tabAm1Id);
    expect(validarRegistro(inicial, () => true)).toBeNull();

    // Delta 1: troca de tabela de preço
    const trocado = mapearCliente(
      { ...clienteBase, tabela_preco_id: tabAm2Id },
      '2026-12-07T10:05:00.000Z',
      { tabela: { chave: 'THA-TAB-AM2' } },
    ).cliente;
    expect(trocado.payload.tabela_preco_external_id).toBe('THA-TAB-AM2');
    expect(trocado.fonte_refs.tabela_preco_id).toBe(tabAm2Id);
    expect(trocado.hash).not.toBe(inicial.hash);
    expect(validarRegistro(trocado, () => true)).toBeNull();

    // Delta 2: desvinculação (null explícito vai ao Hub para limpar o vínculo no FDV)
    const desvinculado = mapearCliente({ ...clienteBase, tabela_preco_id: null }, '2026-12-07T10:10:00.000Z').cliente;
    expect(desvinculado.payload.tabela_preco_external_id).toBeNull();
    expect('tabela_preco_external_id' in desvinculado.payload).toBe(true);
    expect('tabela_preco_id' in desvinculado.fonte_refs).toBe(false);
    expect(desvinculado.hash).not.toBe(trocado.hash);
    expect(validarRegistro(desvinculado, () => true)).toBeNull();

    // Delta 3: revinculação volta exatamente ao mesmo hash inicial (idempotente independente de ocorrido_em)
    const revinculado = mapearCliente(clienteBase, '2026-12-07T10:15:00.000Z', { tabela: { chave: 'THA-TAB-AM1' } }).cliente;
    expect(revinculado.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
    expect(revinculado.fonte_refs.tabela_preco_id).toBe(tabAm1Id);
    expect(revinculado.hash).toBe(inicial.hash);
    expect(validarRegistro(revinculado, () => true)).toBeNull();
  });

  it('RN-INF-02 (CICLO-01): THA-TAB-AM1 com preços de AUDSUP1 (R$ 102,49 = 10249) e AUDSUP2 (R$ 386,12 = 38612) mapeiam sem perda', () => {
    const refTab = mapearTabelaPreco(
      { id: tabAm1Id, nome: 'Tabela AM 1', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: false, external_id: 'THA-TAB-AM1', inativo: false },
      EM,
    );
    expect(refTab.dados).toMatchObject({ chave: 'THA-TAB-AM1', nome: 'Tabela AM 1' });

    const ctxPreco = { tabela: { chave: String(refTab.dados.chave), nome: String(refTab.dados.nome) }, filialPadraoId: filialId };
    const pAudsup1 = mapearPreco(
      U(331),
      { tabela_preco_id: tabAm1Id, filial_id: filialId, produto_id: prodAudsup1Id, preco_centavos: 10_249, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null, external_id: 'THA-PRC-AUDSUP1-AM1' },
      EM,
      ctxPreco,
    );
    const pAudsup2 = mapearPreco(
      U(332),
      { tabela_preco_id: tabAm1Id, filial_id: filialId, produto_id: prodAudsup2Id, preco_centavos: 38_612, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null, external_id: 'THA-PRC-AUDSUP2-AM1' },
      EM,
      ctxPreco,
    );

    expect(pAudsup1.payload).toMatchObject({ external_id: 'THA-PRC-AUDSUP1-AM1', tabela_external_id: 'THA-TAB-AM1', preco_cents: 10_249 });
    expect(pAudsup2.payload).toMatchObject({ external_id: 'THA-PRC-AUDSUP2-AM1', tabela_external_id: 'THA-TAB-AM1', preco_cents: 38_612 });
    expect(validarRegistro(pAudsup1, () => true)).toBeNull();
    expect(validarRegistro(pAudsup2, () => true)).toBeNull();
  });
});
