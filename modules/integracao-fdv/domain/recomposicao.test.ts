import { describe, expect, it } from 'vitest';
import { mapearCliente, mapearEstoque, mapearFilial, mapearPreco, mapearVendedor, validarRegistro, type EventoCliente } from './mapeamento';
import { ALVO_DA_CHAVE_REFS, CHAVE_FONTE_REFS, assinaturaDaReferenciaTabela, assinaturaDaTabela, assinaturaDeDerivados, recomporRegistro, tabelaDaReferencia, type FontesRecomposicao } from './recomposicao';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EM = '2026-11-21T20:00:00.123Z';
const end = { logradouro: 'Rua A', numero: '10', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000', pais_bacen: '1058', municipio_nome: 'Manaus' };

const semFontes: FontesRecomposicao = { chave: () => null, tabela: () => null, filialPadraoId: null, nomeFilial: () => null };
const comFontes = (o: Partial<FontesRecomposicao>): FontesRecomposicao => ({ ...semFontes, ...o });

describe('RN-INF-02: chaves cruzadas pelo external_id da carga (23h22)', () => {
  it('vendedor aponta para a filial pela chave do Hub; sem a filial no espelho vale o UUID do ERP', () => {
    const v = mapearVendedor({ id: U(5), codigo: 'V1', nome: 'Ana', filial_id: U(1), usuario_id: null, external_id: 'VEN-5', inativo: false }, EM);
    expect(v.external_id).toBe('VEN-5');
    expect(recomporRegistro(v, semFontes).payload.filial_external_id).toBe(U(1));
    const r = recomporRegistro(v, comFontes({ chave: (e, id) => (e === 'filial' && id === U(1) ? 'FIL-01' : null) }));
    expect(r.payload.filial_external_id).toBe('FIL-01');
    expect(r.hash).not.toBe(recomporRegistro(v, semFontes).hash);
  });

  it('é idempotente: recompor de novo com as mesmas fontes não muda o hash', () => {
    const f = comFontes({ chave: () => 'X-1', nomeFilial: () => 'Matriz' });
    const e = mapearEstoque(U(8), { filial_id: U(1), produto_id: U(2), quantidade: 15_000 }, EM, { depositoNome: null });
    const a = recomporRegistro(e, f);
    expect(recomporRegistro(a, f).hash).toBe(a.hash);
    expect(a.payload).toMatchObject({ deposito_external_id: 'X-1', filial_external_id: 'X-1', produto_external_id: 'X-1', deposito_nome: 'Matriz' });
  });

  it('cliente: filial e carteira (M10; RN-CAD-16: o prazo médio é do cliente, sem forma) e cliente_endereco aponta para a chave do cliente', () => {
    const ev: EventoCliente = {
      id: U(20), tipo_pessoa: 'PJ', documento: '12345678000195', ie: null, ind_ie_dest: '1', razao_social: 'Mercado', nome_fantasia: null, email_nfe: null,
      limite_credito_centavos: 0, condicao_pagamento_id: U(6), prazo_medio_dias: 30, tabela_preco_id: null, filial_id: U(1), vendedor_id: U(5), external_id: 'CLI-20', inativo: false,
      enderecos: [{ id: U(21), tipo: 'principal', ...end }],
    };
    const { cliente, enderecos } = mapearCliente(ev, EM);
    const f = comFontes({
      chave: (e, id) => ({ filial: 'FIL-01', vendedor: 'VEN-5', cliente: 'CLI-20' } as Record<string, string>)[e] ?? id,
    });
    const c = recomporRegistro(cliente, f);
    expect(c.payload).toMatchObject({ external_id: 'CLI-20', filial_external_id: 'FIL-01', vendedor_external_id: 'VEN-5', prazo_medio_max_dias: 30, tabela_preco_external_id: null });
    expect(c.payload).not.toHaveProperty('formas_pagamento');
    expect(recomporRegistro(enderecos[0]!, f).payload.cliente_external_id).toBe('CLI-20');
    // o prazo médio não depende das fontes: recompor sem elas o mantém; desvinculado mantém tabela_preco_external_id null
    expect(recomporRegistro(c, semFontes).payload.prazo_medio_max_dias).toBe(30);
    expect(recomporRegistro(c, semFontes).payload.tabela_preco_external_id).toBeNull();
  });

  it('CICLO-01: tabela de preço chegando depois do cliente recompõe tabela_preco_external_id automaticamente', () => {
    const ev: EventoCliente = {
      id: U(20), tipo_pessoa: 'PJ', documento: '12345678000195', ie: null, ind_ie_dest: '1', razao_social: 'Mercado', nome_fantasia: null, email_nfe: null,
      limite_credito_centavos: 0, condicao_pagamento_id: null, prazo_medio_dias: null, tabela_preco_id: U(10), filial_id: U(1), vendedor_id: U(5), external_id: 'CLI-20', inativo: false,
      enderecos: [{ id: U(21), tipo: 'principal', ...end }],
    };
    const { cliente } = mapearCliente(ev, EM);
    expect(cliente.fonte_refs.tabela_preco_id).toBe(U(10));

    // antes da tabela chegar, o campo fica ausente (não envia UUID cru nem null)
    const antesDaTabela = recomporRegistro(cliente, semFontes);
    expect(antesDaTabela.payload.tabela_preco_external_id).toBeUndefined();

    // quando a tabela chega, a recomposição resolve a chave do Hub e muda o hash
    const tabelaA = tabelaDaReferencia({ chave: 'TAB-VIP', nome: 'VIP', vigencia_inicio: '2026-01-01' })!;
    const aposTabela = recomporRegistro(antesDaTabela, comFontes({ tabela: (id) => (id === U(10) ? tabelaA : null) }));
    expect(aposTabela.payload.tabela_preco_external_id).toBe('TAB-VIP');
    expect(aposTabela.hash).not.toBe(antesDaTabela.hash);
    expect(validarRegistro(aposTabela, () => true)).toBeNull();
    // idempotência
    expect(recomporRegistro(aposTabela, comFontes({ tabela: (id) => (id === U(10) ? tabelaA : null) })).hash).toBe(aposTabela.hash);

    // troca de chave da tabela recompõe para a chave nova
    const tabelaB = tabelaDaReferencia({ chave: 'TAB-VIP-2', nome: 'VIP', vigencia_inicio: '2026-01-01' })!;
    const aposTroca = recomporRegistro(aposTabela, comFontes({ tabela: (id) => (id === U(10) ? tabelaB : null) }));
    expect(aposTroca.payload.tabela_preco_external_id).toBe('TAB-VIP-2');
    expect(aposTroca.hash).not.toBe(aposTabela.hash);
  });
});

describe('M10: preço compõe tabela, vigência e filial padrão', () => {
  const ev = { tabela_preco_id: U(10), filial_id: U(1), produto_id: U(2), preco_centavos: 1990, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null };
  const tabela = { external_id: 'TAB-A', nome: 'Varejo', vigencia_inicio: '2026-03-01', vigencia_fim: '2026-12-31', inativo: false };

  it('a chegada da tabela recompõe nome, vigência e chave; tabela inativa inativa o preço', () => {
    const p = mapearPreco(U(11), ev, EM, { tabela: null, filialPadraoId: null });
    const r = recomporRegistro(p, comFontes({ tabela: () => tabela }));
    expect(r.payload).toMatchObject({ tabela_external_id: 'TAB-A', tabela_nome: 'Varejo', vigencia_inicio: '2026-03-01', vigencia_fim: '2026-12-31', filial_external_id: U(1) });
    expect(validarRegistro(r, () => true)).toBeNull();
    expect(recomporRegistro(p, comFontes({ tabela: () => ({ ...tabela, inativo: true }) })).ativo).toBe(false);
  });

  it('P-1: o item da filial padrão sai sem filial; trocar a padrão recompõe', () => {
    const p = recomporRegistro(mapearPreco(U(11), ev, EM, { tabela: null, filialPadraoId: null }), comFontes({ tabela: () => tabela }));
    expect(recomporRegistro(p, comFontes({ tabela: () => tabela, filialPadraoId: U(1) })).payload.filial_external_id).toBeUndefined();
    expect(recomporRegistro(recomporRegistro(p, comFontes({ tabela: () => tabela, filialPadraoId: U(1) })), comFontes({ tabela: () => tabela, filialPadraoId: U(9) })).payload.filial_external_id).toBe(U(1));
  });
});

describe('assinatura dos derivados (evita recompor dependentes sem necessidade)', () => {
  it('só muda quando muda a chave ou o nome da filial', () => {
    const f = (nome: string, uf = 'AM') =>
      mapearFilial({ id: U(1), cnpj: '12345678000195', ie: null, razao_social: nome, nome_fantasia: null, crt: '3', endereco: { ...end, uf }, padrao: true, emissora: true, nfe_serie: 1, nfe_numero_inicial: 1, inativo: false, external_id: null }, EM).registro;
    expect(assinaturaDeDerivados(f('A'))).toBe(assinaturaDeDerivados(f('A', 'PA')));
    expect(assinaturaDeDerivados(f('A'))).not.toBe(assinaturaDeDerivados(f('B')));
  });
});

describe('referência da tabela de preço (a mesma leitura no espelho e no consumidor)', () => {
  it('RD-0318: tabelaDaReferencia lê a chave do Hub em dados.chave; faltando vigência fim, nula', () => {
    expect(tabelaDaReferencia({ chave: 'TAB-1', nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: '2026-12-31', inativo: true })).toEqual({
      external_id: 'TAB-1', nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: '2026-12-31', inativo: true,
    });
    expect(tabelaDaReferencia({ chave: U(1) })).toEqual({ external_id: U(1), nome: '', vigencia_inicio: '', vigencia_fim: null, inativo: false });
  });

  it('RD-0318: referência sem dados.chave (anterior à 0018) não vira tabela: o preço fica referencia_ausente', () => {
    expect(tabelaDaReferencia({ nome: 'Varejo', vigencia_inicio: '2026-01-01' })).toBeNull();
    expect(tabelaDaReferencia({ chave: '  ' })).toBeNull();
  });

  it('RD-0318: assinaturaDaReferenciaTabela é nula sem dados.chave e muda com a chave', () => {
    expect(assinaturaDaReferenciaTabela({ nome: 'V' })).toBeNull();
    expect(assinaturaDaReferenciaTabela({ chave: 'A', nome: 'V' })).not.toBe(assinaturaDaReferenciaTabela({ chave: 'B', nome: 'V' }));
  });

  it('RD-0318: trocar a chave da tabela muda a assinatura e recompõe tabela_external_id do preço', () => {
    const ev = { tabela_preco_id: U(10), filial_id: U(1), produto_id: U(2), preco_centavos: 1990, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null };
    const velha = tabelaDaReferencia({ chave: 'TAB-A', nome: 'V', vigencia_inicio: '2026-01-01' })!;
    const nova = tabelaDaReferencia({ chave: 'TAB-B', nome: 'V', vigencia_inicio: '2026-01-01' })!;
    expect(assinaturaDaTabela(velha)).not.toBe(assinaturaDaTabela(nova));
    const p = recomporRegistro(mapearPreco(U(11), ev, EM, { tabela: null, filialPadraoId: null }), comFontes({ tabela: () => velha }));
    const r = recomporRegistro(p, comFontes({ tabela: () => nova }));
    expect(r.payload.tabela_external_id).toBe('TAB-B');
    expect(r.hash).not.toBe(p.hash);
  });

  it('RN-INF-02: o alvo de cada chave de fonte_refs é derivado de CHAVE_FONTE_REFS (mais a tabela de preço)', () => {
    for (const [entidade, chave] of Object.entries(CHAVE_FONTE_REFS)) expect(ALVO_DA_CHAVE_REFS[chave!]).toBe(entidade);
    expect(ALVO_DA_CHAVE_REFS.tabela_preco_id).toBe('tabela');
    expect(Object.keys(ALVO_DA_CHAVE_REFS)).toHaveLength(Object.keys(CHAVE_FONTE_REFS).length + 1);
  });
});

describe('CICLO-01: reenvio isolado, reimportação de cliente antigo e delta via recomposição', () => {
  const filialId = U(1);
  const vendedorId = U(5);
  const tabAm1Id = U(401);
  const tabAm2Id = U(402);
  const prodAudsup1Id = U(411);
  const prodAudsup2Id = U(412);
  const clienteId = U(420);

  const tabAm1 = tabelaDaReferencia({ chave: 'THA-TAB-AM1', nome: 'Tabela AM 1', vigencia_inicio: '2026-01-01' })!;
  const tabAm2 = tabelaDaReferencia({ chave: 'THA-TAB-AM2', nome: 'Tabela AM 2', vigencia_inicio: '2026-01-01' })!;
  const fontesComTabelas = comFontes({
    chave: (e, id) => {
      if (e === 'filial' && id === filialId) return 'THA-FIL-1';
      if (e === 'vendedor' && id === vendedorId) return 'THA-VEN-1';
      if (e === 'produto' && id === prodAudsup1Id) return 'AUDSUP1';
      if (e === 'produto' && id === prodAudsup2Id) return 'AUDSUP2';
      return null;
    },
    tabela: (id) => (id === tabAm1Id ? tabAm1 : id === tabAm2Id ? tabAm2 : null),
    filialPadraoId: filialId,
  });

  const eventoCliente = (tabelaPrecoId: string | null): EventoCliente => ({
    id: clienteId,
    tipo_pessoa: 'PJ',
    documento: '12345678000195',
    ie: null,
    ind_ie_dest: '1',
    razao_social: 'Auto Pecas Modelo LTDA',
    nome_fantasia: 'Modelo Pecas',
    email_nfe: null,
    limite_credito_centavos: 1_000_000,
    condicao_pagamento_id: null,
    prazo_medio_dias: 30,
    tabela_preco_id: tabelaPrecoId,
    filial_id: filialId,
    vendedor_id: vendedorId,
    external_id: 'THA-CLI-000001',
    inativo: false,
    enderecos: [{ id: U(421), tipo: 'principal', ...end }],
  });

  it('RN-INF-02 / RN-INF-03 (CICLO-01): cliente antigo THA-CLI-000001 reenviado isoladamente após THA-TAB-AM1 já cadastrada preenche tabela_preco_external_id de forma idempotente', () => {
    // Estado legado (anterior à CICLO-01): registro no espelho sem tabela_preco_external_id
    const legadoBruto = mapearCliente(eventoCliente(tabAm1Id), '2026-11-20T10:00:00.000Z').cliente;
    const espelhoLegado = recomporRegistro(legadoBruto, semFontes);
    expect('tabela_preco_external_id' in espelhoLegado.payload).toBe(false);

    // Reenvio isolado do cliente quando THA-TAB-AM1 já está na referência
    const reenvio1 = recomporRegistro(
      mapearCliente(eventoCliente(tabAm1Id), '2026-12-07T10:00:00.000Z').cliente,
      fontesComTabelas,
    );
    expect(reenvio1.payload).toMatchObject({
      external_id: 'THA-CLI-000001',
      filial_external_id: 'THA-FIL-1',
      vendedor_external_id: 'THA-VEN-1',
      tabela_preco_external_id: 'THA-TAB-AM1',
    });
    expect(reenvio1.hash).not.toBe(espelhoLegado.hash);
    expect(validarRegistro(reenvio1, () => true)).toBeNull();

    // Reenvio isolado repetido (timestamp posterior): idempotente, mesmo hash
    const reenvio2 = recomporRegistro(
      mapearCliente(eventoCliente(tabAm1Id), '2026-12-07T10:30:00.000Z').cliente,
      fontesComTabelas,
    );
    expect(reenvio2.hash).toBe(reenvio1.hash);
    expect(reenvio2.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
  });

  it('RN-INF-02 / RN-INF-03 (CICLO-01): delta via recomposição (THA-TAB-AM1 -> THA-TAB-AM2 -> null -> THA-TAB-AM1) e preços AUDSUP1 (R$ 102,49) / AUDSUP2 (R$ 386,12)', () => {
    const v1 = recomporRegistro(mapearCliente(eventoCliente(tabAm1Id), EM).cliente, fontesComTabelas);
    const v2 = recomporRegistro(mapearCliente(eventoCliente(tabAm2Id), EM).cliente, fontesComTabelas);
    const vNull = recomporRegistro(mapearCliente(eventoCliente(null), EM).cliente, fontesComTabelas);
    const vVolta = recomporRegistro(mapearCliente(eventoCliente(tabAm1Id), '2026-12-07T12:00:00.000Z').cliente, fontesComTabelas);

    expect(v1.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
    expect(v2.payload.tabela_preco_external_id).toBe('THA-TAB-AM2');
    expect(vNull.payload.tabela_preco_external_id).toBeNull();
    expect('tabela_preco_external_id' in vNull.payload).toBe(true);
    expect(vVolta.payload.tabela_preco_external_id).toBe('THA-TAB-AM1');
    expect(vVolta.hash).toBe(v1.hash);
    expect(new Set([v1.hash, v2.hash, vNull.hash]).size).toBe(3);

    // Preços na tabela THA-TAB-AM1 recompostos com as chaves dos produtos AUDSUP1 e AUDSUP2
    const p1 = recomporRegistro(
      mapearPreco(
        U(431),
        { tabela_preco_id: tabAm1Id, filial_id: filialId, produto_id: prodAudsup1Id, preco_centavos: 10_249, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null, external_id: 'THA-PRC-AUDSUP1-AM1' },
        EM,
        { tabela: null, filialPadraoId: null },
      ),
      fontesComTabelas,
    );
    const p2 = recomporRegistro(
      mapearPreco(
        U(432),
        { tabela_preco_id: tabAm1Id, filial_id: filialId, produto_id: prodAudsup2Id, preco_centavos: 38_612, desconto_maximo_bp: 0, inativo: false, vigencia_inicio: '2026-01-01', vigencia_fim: null, external_id: 'THA-PRC-AUDSUP2-AM1' },
        EM,
        { tabela: null, filialPadraoId: null },
      ),
      fontesComTabelas,
    );

    expect(p1.payload).toMatchObject({ tabela_external_id: 'THA-TAB-AM1', produto_external_id: 'AUDSUP1', preco_cents: 10_249 });
    expect(p2.payload).toMatchObject({ tabela_external_id: 'THA-TAB-AM1', produto_external_id: 'AUDSUP2', preco_cents: 38_612 });
    expect(validarRegistro(p1, () => true)).toBeNull();
    expect(validarRegistro(p2, () => true)).toBeNull();
  });
});
