import { describe, expect, it } from 'vitest';
import {
  aplicarPadroesClienteNovo, validarLinhaFilialFaturamento, validarObrigatoriedade, validarPadraoDoTenant,
} from './parametros';

describe('padrão por tenant (RN-CAD-06, RN-CAD-08 e RN-CAD-11)', () => {
  it('RN-CAD-06: a tabela padrão precisa existir', () => {
    expect(validarPadraoDoTenant(undefined, 'tabela_preco_padrao_id')).toEqual([
      { rn: 'REF', campo: 'tabela_preco_padrao_id', mensagem: 'Cadastro inexistente' },
    ]);
  });
  it('RN-CAD-08: cadastro inativo não pode ser o padrão', () => {
    expect(validarPadraoDoTenant({ inativo: true }, 'filial_padrao_id')[0]).toMatchObject({ rn: 'RN-CAD-08', campo: 'filial_padrao_id' });
  });
  it('RN-CAD-11: cadastro ativo pode ser o padrão', () => {
    expect(validarPadraoDoTenant({ inativo: false }, 'filial_padrao_id')).toEqual([]);
  });
});

describe('linha de filial da seção Faturamento e NF-e (D8 e RN-FIS-02)', () => {
  const filial = { uf: 'AM', municipio_ibge: '1302603', ie: '012345679', crt: '1' as const };
  const linha = { filial_id: 'f1', emissora: true, nfe_serie: 1, nfe_numero_inicial: 1, regime_pis_cofins: null, estabelecimento_industrial: false };

  it('D8: filial emissora sem série e número inicial é recusada, no campo da linha', () => {
    const v = validarLinhaFilialFaturamento(filial, { ...linha, nfe_serie: null, nfe_numero_inicial: null }, 2);
    expect(v[0]).toMatchObject({ rn: 'D8', campo: 'filiais.2.nfe_serie' });
  });
  it('D8: série sem número inicial é recusada', () => {
    expect(validarLinhaFilialFaturamento(filial, { ...linha, nfe_numero_inicial: null }, 0)[0]).toMatchObject({ rn: 'D8', campo: 'filiais.0.nfe_numero_inicial' });
  });
  it('D8: filial que não emite NF-e pode ficar sem série', () => {
    expect(validarLinhaFilialFaturamento(filial, { ...linha, emissora: false, nfe_serie: null, nfe_numero_inicial: null }, 0)).toEqual([]);
  });
  it('RN-FIS-02: CRT 3 sem regime de PIS/COFINS é recusado', () => {
    expect(validarLinhaFilialFaturamento({ ...filial, crt: '3' }, linha, 1)[0]).toMatchObject({ rn: 'RN-FIS-02', campo: 'filiais.1.regime_pis_cofins' });
  });
  it('RN-FIS-02: CRT 3 com regime passa; CRT 1 com regime é recusado', () => {
    expect(validarLinhaFilialFaturamento({ ...filial, crt: '3' }, { ...linha, regime_pis_cofins: 'cumulativo' }, 0)).toEqual([]);
    expect(validarLinhaFilialFaturamento(filial, { ...linha, regime_pis_cofins: 'cumulativo' }, 0)[0]).toMatchObject({ rn: 'RN-FIS-02' });
  });
  it('RN-CAD-02: IE da filial com dígito errado continua recusada pela linha', () => {
    expect(validarLinhaFilialFaturamento({ ...filial, ie: '012345678' }, linha, 0)[0]).toMatchObject({ rn: 'RN-CAD-02' });
  });
});

describe('obrigatoriedade parametrizada (RN-CAD-14)', () => {
  const cliente = { nome_fantasia: null, email_nfe: 'a@b.com', condicao_pagamento_id: null, vendedor_id: undefined, prazo_medio_dias: 0 };

  it('RN-CAD-14: sem parâmetro (padrão {}) nada além do que já é obrigatório', () => {
    expect(validarObrigatoriedade('cliente', cliente, {})).toEqual([]);
  });
  it('RN-CAD-14: campo marcado e vazio (null, ausente, texto em branco) é recusado, com o código RN', () => {
    const v = validarObrigatoriedade('cliente', { ...cliente, email_nfe: '  ' }, { cliente: ['nome_fantasia', 'vendedor_id', 'email_nfe', 'condicao_pagamento_id'] });
    expect(v.map((x) => x.campo)).toEqual(['nome_fantasia', 'vendedor_id', 'email_nfe', 'condicao_pagamento_id']);
    expect(v.every((x) => x.rn === 'RN-CAD-14')).toBe(true);
  });
  it('RN-CAD-14: zero é valor preenchido (prazo médio 0 = à vista)', () => {
    expect(validarObrigatoriedade('cliente', cliente, { cliente: ['prazo_medio_dias'] })).toEqual([]);
  });
  it('RN-CAD-14: a lista do produto não vale para o cliente (e vice-versa)', () => {
    expect(validarObrigatoriedade('cliente', cliente, { produto: ['marca'] })).toEqual([]);
    expect(validarObrigatoriedade('produto', { marca: null }, { produto: ['marca'] })).toHaveLength(1);
  });
  it('RN-CAD-14: na alteração só os campos tocados são cobrados (o cadastro antigo incompleto continua editável)', () => {
    const obrig = { cliente: ['nome_fantasia', 'email_nfe'] as ('nome_fantasia' | 'email_nfe')[] };
    expect(validarObrigatoriedade('cliente', { ...cliente, email_nfe: null }, obrig, ['razao_social'])).toEqual([]);
    expect(validarObrigatoriedade('cliente', { ...cliente, email_nfe: null }, obrig, ['email_nfe']).map((x) => x.campo)).toEqual(['email_nfe']);
  });
  it('RN-CAD-14: lista vazia de um produto (array) conta como vazio', () => {
    expect(validarObrigatoriedade('produto', { aplicacao: '' }, { produto: ['aplicacao'] })).toHaveLength(1);
  });
});

describe('cliente novo com padrão do tenant (T-0152, parâmetro a confirmar)', () => {
  it('padrão null = como hoje: o corpo não muda', () => {
    const corpo = { condicao_pagamento_id: null, limite_credito_centavos: 0 };
    expect(aplicarPadroesClienteNovo(corpo, { condicao_cliente_novo: null, limite_credito_cliente_novo: null }, true)).toEqual(corpo);
  });
  it('preenche a condição e o limite só onde o cliente veio sem eles', () => {
    expect(aplicarPadroesClienteNovo({ condicao_pagamento_id: null, limite_credito_centavos: 0 }, { condicao_cliente_novo: 'c1', limite_credito_cliente_novo: 50_000 }, true))
      .toEqual({ condicao_pagamento_id: 'c1', limite_credito_centavos: 50_000 });
    expect(aplicarPadroesClienteNovo({ condicao_pagamento_id: 'c9', limite_credito_centavos: 10 }, { condicao_cliente_novo: 'c1', limite_credito_cliente_novo: 50_000 }, true))
      .toEqual({ condicao_pagamento_id: 'c9', limite_credito_centavos: 10 });
  });
  it('condição padrão inativa ou apagada não é aplicada (o cliente novo não trava)', () => {
    expect(aplicarPadroesClienteNovo({ condicao_pagamento_id: null, limite_credito_centavos: 0 }, { condicao_cliente_novo: 'c1', limite_credito_cliente_novo: null }, false))
      .toEqual({ condicao_pagamento_id: null, limite_credito_centavos: 0 });
  });
});
