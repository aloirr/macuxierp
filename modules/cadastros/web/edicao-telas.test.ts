import { describe, expect, it } from 'vitest';
import { manifest } from '../manifest';
import { paginaEditavel } from '@macuxierp/platform-sdk';
import { PAGINAS_EDICAO, PAGINAS } from './paginas';
import { camposDoCliente, corpoAlterarCliente, corpoCriarCliente, indicadorSugerido, paginaClientes, valoresDoCliente, validarCliente, type ClienteResumo } from './clientes';
import { camposDoProduto, corpoAlterarProduto, corpoCriarProduto, paginaProdutos, valoresDoProduto, validarProduto } from './produtos';
import { camposDaTabelaPreco, corpoAlterarTabelaPreco, corpoCriarTabelaPreco, paginaTabelasPreco, validarTabelaPreco, valoresDaTabelaPreco, type TabelaPrecoResumo } from './precos';
import { IdExternoValor } from '../contracts';
import { CAMPOS_FILIAL, camposDaFilial, corpoAlterarFilial, corpoCriarFilial, paginaFiliais, validarFilialTela, valoresDaFilial, type FilialResumo } from './filiais';
import { avisosEnderecoTela, localizacaoDoFormulario, errosDaApi, soOQueMudou } from './edicao';

const UUID = (n: number) => `3f1d5a07-7b0e-4a52-9d3c-${String(n).padStart(12, '0')}`;
const cliente: ClienteResumo = {
  id: UUID(1), tipo_pessoa: 'PJ', documento: '11222333000181', ie: null, ind_ie_dest: '9', razao_social: 'Mercado Fictício Ltda', nome_fantasia: null, email_nfe: null,
  limite_credito_centavos: 150000, condicao_pagamento_id: null, tabela_preco_id: null, filial_id: UUID(2), vendedor_id: null, external_id: null, inativo: false,
};
const novoCliente = {
  tipo_pessoa: 'PJ', documento: '11.222.333/0001-81', razao_social: 'Mercado Fictício Ltda', nome_fantasia: '', ind_ie_dest: '9', ie: '', email_nfe: '', filial_id: UUID(2), vendedor_id: '',
  condicao_pagamento_id: '', tabela_preco_id: '', limite_credito_centavos: '', end_cep: '69.000-000', end_logradouro: 'Rua A', end_numero: '10', end_complemento: '', end_bairro: 'Centro', end_municipio_ibge: '1302603', end_uf: 'am',
};

describe('telas de edição do cadastros (T-0088)', () => {
  it('páginas de formulário: rotas únicas, fora do menu e com a ação de editar', () => {
    const rotas = [...PAGINAS, ...PAGINAS_EDICAO].map((p) => p.rota);
    expect(new Set(rotas).size).toBe(rotas.length);
    for (const p of PAGINAS_EDICAO) {
      expect(p.ocultaNoMenu).toBe(true);
      expect(manifest.web?.menus).toContain(p.menu);
    }
  });
  it('T-0129: as páginas de edição declaram `editar` e o perfil sem ela abre só leitura', () => {
    for (const id of ['cliente', 'produto', 'tabela-preco', 'filial']) {
      const p = PAGINAS_EDICAO.find((x) => x.id === id)!;
      expect(p.editar, id).toBe(`cadastros.${id === 'tabela-preco' ? 'preco' : id}.editar`);
    }
    expect(paginaEditavel(PAGINAS_EDICAO.find((x) => x.id === 'cliente')!, 'vendedor')).toBe(false);
    expect(paginaEditavel(PAGINAS_EDICAO.find((x) => x.id === 'cliente')!, 'faturista')).toBe(true);
  });
  it('RN-CAD-01: documento inválido para o tipo de pessoa é recusado na tela', () => {
    expect(validarCliente({ ...novoCliente, documento: '11.222.333/0001-82' }, 'criar', 'faturista').documento).toBeTruthy();
    expect(validarCliente({ ...novoCliente, tipo_pessoa: 'PF' }, 'criar', 'faturista').documento).toBeTruthy();
    expect(validarCliente(novoCliente, 'criar', 'faturista')).toEqual({});
  });
  it('RN-CAD-02: contribuinte precisa de IE válida; isento e não contribuinte não levam número', () => {
    expect(validarCliente({ ...novoCliente, ind_ie_dest: '1', ie: '' }, 'criar', 'faturista').ie).toBeTruthy();
    expect(validarCliente({ ...novoCliente, ind_ie_dest: '2', ie: '123456' }, 'criar', 'faturista').ie).toBeTruthy();
    expect(validarCliente({ ...novoCliente, ind_ie_dest: '9', ie: '123456' }, 'criar', 'faturista').ie).toBeTruthy();
    expect(validarCliente({ ...novoCliente, ind_ie_dest: '2', ie: 'isento' }, 'criar', 'faturista').ie).toBeUndefined();
    expect(indicadorSugerido('')).toBe('9');
    expect(indicadorSugerido('ISENTO')).toBe('2');
  });
  it('RN-CAD-02: na edição a IE de contribuinte usa a UF do endereço principal gravado', () => {
    const v = { ...valoresDoCliente(cliente), ind_ie_dest: '1', ie: '123' };
    expect(validarCliente(v, 'editar', 'faturista', 'AM').ie).toBeTruthy();
  });
  it('limite de crédito: só o perfil com cadastros.cliente.credito vê o campo e o envia', () => {
    expect(camposDoCliente('gerente', 'editar').some((c) => c.nome === 'limite_credito_centavos')).toBe(true);
    expect(camposDoCliente('faturista', 'editar').some((c) => c.nome === 'limite_credito_centavos')).toBe(false);
    // Sem a permissão a chave nem vai no corpo (a API aplica o padrão 0 na criação).
    expect(corpoCriarCliente(novoCliente, 'faturista')).not.toHaveProperty('limite_credito_centavos');
    expect(corpoCriarCliente({ ...novoCliente, limite_credito_centavos: '9,00' }, 'faturista')).not.toHaveProperty('limite_credito_centavos');
    expect(corpoCriarCliente({ ...novoCliente, limite_credito_centavos: '9,00' }, 'gerente')).toHaveProperty('limite_credito_centavos', 900);
    // No PATCH, mandar 0 zeraria o limite gravado por outro perfil: o faturista nunca envia a chave.
    const comLimite = { ...cliente, limite_credito_centavos: 500_000 };
    const editado = { ...valoresDoCliente(comLimite), razao_social: 'Outra', limite_credito_centavos: '1,00' };
    expect(corpoAlterarCliente(editado, comLimite, 'faturista')).toEqual({ razao_social: 'Outra' });
    expect(corpoAlterarCliente(editado, comLimite, 'faturista')).not.toHaveProperty('limite_credito_centavos');
    const v = { ...valoresDoCliente(cliente), limite_credito_centavos: '2.000,00' };
    expect(corpoAlterarCliente(v, cliente, 'gerente')).toEqual({ limite_credito_centavos: 200000 });
    expect(corpoAlterarCliente(v, cliente, 'faturista')).toBeNull();
  });
  it('criação do cliente leva o endereço principal normalizado (CEP em números, UF maiúscula) e o documento só em dígitos', () => {
    const c = corpoCriarCliente(novoCliente, 'gerente');
    expect(c?.documento).toBe('11222333000181');
    expect(c?.enderecos[0]).toMatchObject({ tipo: 'principal', cep: '69000000', uf: 'AM', municipio_ibge: '1302603' });
  });
  it('edição manda só o que mudou (PATCH) e nada quando não mudou; o endereço fica de fora na edição', () => {
    const v = valoresDoCliente(cliente);
    expect(corpoAlterarCliente(v, cliente, 'gerente')).toBeNull();
    expect(corpoAlterarCliente({ ...v, razao_social: ' Novo Nome ' }, cliente, 'gerente')).toEqual({ razao_social: 'Novo Nome' });
    expect(camposDoCliente('gerente', 'editar').some((c) => c.nome.startsWith('end_'))).toBe(false);
  });
  it('produto: formato de NCM, CEST e EAN conferido na tela; vigência e ST ficam com a API (RN-CAD-04)', () => {
    const v = { codigo: 'P1', descricao: 'Café 500 g', ncm: '0901.21.00', cest: '', unidade_comercial: 'UN', ean: '', marca: '', origem: '0', grupo_tributacao: 'G1', producao_propria: 'false', custo_centavos: '12,50' };
    expect(validarProduto(v, 'criar', 'gerente')).toEqual({});
    expect(validarProduto({ ...v, ncm: '2106.90.30', cest: '21.069.00' }, 'criar', 'gerente')).toEqual({});
    expect(corpoCriarProduto({ ...v, ncm: '2106.90.30', cest: '21.069.00' }, 'gerente')).toMatchObject({ ncm: '21069030', cest: '2106900' });
    expect(validarProduto({ ...v, ncm: '2106/90/30' }, 'criar', 'gerente').ncm).toBeTruthy();
    expect(validarProduto({ ...v, cest: '21/069/00' }, 'criar', 'gerente').cest).toBeTruthy();
    expect(validarProduto({ ...v, ncm: '123' }, 'criar', 'gerente').ncm).toBeTruthy();
    expect(validarProduto({ ...v, cest: '12' }, 'criar', 'gerente').cest).toBeTruthy();
    expect(validarProduto({ ...v, ean: '12' }, 'criar', 'gerente').ean).toBeTruthy();
    expect(validarProduto({ ...v, custo_centavos: 'abc' }, 'criar', 'gerente').custo_centavos).toBeTruthy();
    const c = corpoCriarProduto(v, 'gerente');
    expect(c).toMatchObject({ ncm: '09012100', cest: null, unidade_tributavel: 'UN', custo_centavos: 1250, producao_propria: false });
  });
  it('produto: o custo só aparece e só vai a quem edita produto; a edição manda só o que mudou', () => {
    expect(camposDoProduto('vendedor', 'editar').some((c) => c.nome === 'custo_centavos')).toBe(false);
    const original = corpoCriarProduto({ codigo: 'P1', descricao: 'Café', ncm: '09012100', cest: '', unidade_comercial: 'UN', ean: '', marca: '', origem: '0', grupo_tributacao: 'G1', producao_propria: 'false', custo_centavos: '12,50' }, 'gerente')!;
    const p = { ...original, id: UUID(9), inativo: false };
    const v = valoresDoProduto(p);
    expect(corpoAlterarProduto(v, p, 'gerente')).toBeNull();
    expect(corpoAlterarProduto({ ...v, descricao: 'Café torrado', producao_propria: 'true' }, p, 'gerente')).toEqual({ descricao: 'Café torrado', producao_propria: true });
  });
  it('422 da API vira erro de campo (endereço principal vira end_*) e soOQueMudou ignora diferença só de null/ausente', () => {
    expect(errosDaApi([{ campo: 'enderecos.0.uf', mensagem: 'UF inválida' }, { campo: 'endereco.cep', mensagem: 'CEP inválido' }, { campo: 'ncm', mensagem: 'NCM vencido' }])).toEqual({ end_uf: 'UF inválida', end_cep: 'CEP inválido', ncm: 'NCM vencido' });
    expect(soOQueMudou({ a: null, b: 1 }, { b: 1 })).toEqual({});
  });
  it('lista única: o PAGINAS do shell vem do descritor do SDK (api, filtros, títulos e formatação iguais)', () => {
    for (const [id, d] of [['clientes', paginaClientes], ['produtos', paginaProdutos], ['tabelas-preco', paginaTabelasPreco], ['filiais', paginaFiliais]] as const) {
      const p = PAGINAS.find((x) => x.id === id)!;
      expect(p.api, id).toBe(d.api);
      expect(p.filtros, id).toEqual(Object.keys(d.filtros));
      expect(p.colunas.map((c) => [c.chave, c.rotulo]), id).toEqual(d.colunas.map((c) => [c.id, c.titulo]));
    }
    const col = (id: string, chave: string) => PAGINAS.find((p) => p.id === id)!.colunas.find((c) => c.chave === chave)!;
    expect(col('clientes', 'ind_ie_dest').formatar!('9')).toBe('Não contribuinte');
    expect(col('filiais', 'regime_pis_cofins').formatar!(null)).toBe('');
    expect(col('produtos', 'ncm').formatar!('09012100')).toBe(paginaProdutos.colunas.find((c) => c.id === 'ncm')!.valor({ ncm: '09012100' } as never));
  });

  const tabela: TabelaPrecoResumo = { id: UUID(5), nome: 'Atacado', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: false, external_id: null, inativo: false };
  it('RN-CAD-06: o fim da vigência da tabela não pode ser anterior ao início', () => {
    const v = valoresDaTabelaPreco(tabela);
    expect(validarTabelaPreco(v, 'editar', 'gerente')).toEqual({});
    expect(validarTabelaPreco({ ...v, vigencia_fim: '2025-12-31' }, 'editar', 'gerente').vigencia_fim).toBeTruthy();
    expect(validarTabelaPreco({ ...v, vigencia_inicio: '01/01/2026' }, 'criar', 'gerente').vigencia_inicio).toBeTruthy();
    expect(validarTabelaPreco({ ...v, nome: ' ' }, 'criar', 'gerente').nome).toBeTruthy();
  });
  it('tabela de preço: criação pelo contrato e PATCH só com o que mudou', () => {
    const v = valoresDaTabelaPreco(tabela);
    expect(corpoCriarTabelaPreco(v)).toMatchObject({ nome: 'Atacado', vigencia_fim: null, padrao: false });
    expect(corpoAlterarTabelaPreco(v, tabela)).toBeNull();
    expect(corpoAlterarTabelaPreco({ ...v, vigencia_fim: '2026-12-31' }, tabela)).toEqual({ vigencia_fim: '2026-12-31' });
    // T-0152: a tabela padrão sai do formulário (Parâmetros › Vendas e pedido): editar a tabela nunca troca a flag
    expect(camposDaTabelaPreco('gerente', 'editar').map((c) => c.nome)).not.toContain('padrao');
    expect(corpoAlterarTabelaPreco({ ...v, padrao: 'true', nome: 'Outra' }, { ...tabela, padrao: true })).toEqual({ nome: 'Outra' });
  });

  const filial: FilialResumo = {
    id: UUID(7), cnpj: '11222333000181', ie: null, razao_social: 'Matriz Manaus Ltda', nome_fantasia: null, crt: '1', padrao: true, emissora: false, nfe_serie: null, nfe_numero_inicial: null,
    industrial_ipi: false, regime_pis_cofins: null, external_id: null, inativo: false,
    endereco: { logradouro: 'Rua A', numero: '10', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000', pais_bacen: '1058' },
  };
  it('filial: regras do domain chegam ao campo do formulário', () => {
    const v = valoresDaFilial(filial);
    const tela = (x: Record<string, string>) => validarFilialTela({ ...v, ...x }, 'editar', 'administrador');
    expect(tela({})).toEqual({});
    // RN-FIS-02: CRT 3 pede o regime de PIS/COFINS; o campo só aparece nele.
    expect(tela({ crt: '3' }).regime_pis_cofins).toBeTruthy();
    expect(tela({ crt: '3', regime_pis_cofins: 'cumulativo' })).toEqual({});
    const regime = CAMPOS_FILIAL.find((c) => c.nome === 'regime_pis_cofins')!;
    expect(regime.mostrarSe!({ crt: '3' })).toBe(true);
    expect(regime.mostrarSe!({ crt: '1' })).toBe(false);
    // T-0152: emissão, série, número inicial, padrão e industrial saíram do formulário (Parâmetros › Faturamento e NF-e)
    const nomes = camposDaFilial('administrador', 'editar').map((c) => c.nome);
    for (const saiu of ['padrao', 'emissora', 'nfe_serie', 'nfe_numero_inicial', 'industrial_ipi']) expect(nomes).not.toContain(saiu);
    for (const fica of ['razao_social', 'ie', 'crt', 'regime_pis_cofins', 'end_cep']) expect(nomes).toContain(fica);
    // RN-CAD-03: município coerente com a UF.
    expect(tela({ end_uf: 'SP' }).end_municipio_ibge).toBeTruthy();
  });
  it('filial: Código na lista (external_id ou ordem do CNPJ), CNPJ só na criação e PATCH só com o que mudou', () => {
    const colCodigo = paginaFiliais.colunas.find((c) => c.id === 'external_id')!;
    expect(colCodigo.titulo).toBe('Código');
    expect(colCodigo.valor(filial)).toBe('0001');
    expect(colCodigo.valor({ ...filial, external_id: '0101001' })).toBe('0101001');
    const v = valoresDaFilial(filial);
    expect(camposDaFilial('administrador', 'criar').some((c) => c.nome === 'external_id')).toBe(true);
    expect(camposDaFilial('administrador', 'editar').some((c) => c.nome === 'external_id')).toBe(true);
    expect(camposDaFilial('administrador', 'editar').some((c) => c.nome === 'cnpj')).toBe(false);
    expect(validarFilialTela({ ...v, cnpj: '11.222.333/0001-82' }, 'criar', 'administrador').cnpj).toBeTruthy();
    expect(validarFilialTela({ ...v, external_id: 'X'.repeat((IdExternoValor.maxLength ?? 255) + 1) }, 'criar', 'administrador').external_id).toBeTruthy();
    expect(corpoCriarFilial(v)).toMatchObject({ cnpj: '11222333000181', crt: '1', external_id: null, endereco: { uf: 'AM', cep: '69000000' } });
    expect(corpoCriarFilial({ ...v, external_id: ' 0101001 ' })).toMatchObject({ cnpj: '11222333000181', external_id: '0101001' });
    expect(corpoAlterarFilial(v, filial)).toBeNull();
    expect(corpoAlterarFilial({ ...v, external_id: '0101001' }, filial)).toEqual({ external_id: '0101001' });
    expect(corpoAlterarFilial({ ...v, razao_social: 'Outra Ltda' }, filial)).toEqual({ razao_social: 'Outra Ltda' });
    // T-0152: editar o cadastro legal nunca troca a padrão, a emissão nem a série (o corpo não leva esses campos)
    const emissora = { ...filial, padrao: true, emissora: true, nfe_serie: 2, nfe_numero_inicial: 90, industrial_ipi: true };
    expect(corpoAlterarFilial({ ...valoresDaFilial(emissora), razao_social: 'Outra Ltda' }, emissora)).toEqual({ razao_social: 'Outra Ltda' });
    expect(corpoCriarFilial(v)).toMatchObject({ padrao: false, emissora: false, nfe_serie: null, nfe_numero_inicial: null });
    expect(corpoAlterarFilial({ ...v, end_numero: '20' }, filial)).toEqual({ endereco: { ...filial.endereco, numero: '20' } });
  });
  it('T-0096: o endereço do cliente tem Latitude e Longitude opcionais, só na criação, e a criação sem elas segue válida', () => {
    const nomes = camposDoCliente('faturista', 'criar').map((c) => c.nome);
    expect(nomes).toContain('end_latitude');
    expect(nomes).toContain('end_longitude');
    expect(camposDoCliente('faturista', 'editar').map((c) => c.nome)).not.toContain('end_latitude');
    expect(validarCliente(novoCliente, 'criar', 'faturista')).toEqual({});
  });
  it('T-0096: a latitude e a longitude digitadas vão no endereço do corpo (vírgula aceita); fora da faixa, só uma ou vazias vão nulas', () => {
    expect(localizacaoDoFormulario({ ...novoCliente, end_latitude: '-3,119', end_longitude: '-60.0217' })).toMatchObject({ latitude: -3.119, longitude: -60.0217 });
    for (const [la, lo] of [['-3', ''], ['', '-60'], ['abc', '-60'], ['', '']] as [string, string][]) {
      expect(localizacaoDoFormulario({ ...novoCliente, end_latitude: la, end_longitude: lo }), `${la}/${lo}`).toMatchObject({ latitude: null, longitude: null });
    }
    const corpo = corpoCriarCliente({ ...novoCliente, end_latitude: '-3.1', end_longitude: '-60.02' }, 'faturista');
    expect((corpo?.enderecos as Record<string, unknown>[])[0]).toMatchObject({ latitude: -3.1, longitude: -60.02 });
  });
  it('T-0096: aviso (sem bloquear) "será gravado vazio" para fora da faixa ou par incompleto, sem o valor digitado', () => {
    expect(avisosEnderecoTela({ ...novoCliente, end_latitude: '-3.1', end_longitude: '-60.02' })).toEqual({});
    expect(avisosEnderecoTela(novoCliente)).toEqual({});
    const fora = avisosEnderecoTela({ ...novoCliente, end_latitude: '195.5', end_longitude: '-60.1' });
    expect(fora.end_latitude).toBe('Fora da faixa: será gravado vazio');
    expect(fora.end_latitude).not.toContain('195');
    expect(avisosEnderecoTela({ ...novoCliente, end_latitude: '-3.1', end_longitude: '' }).end_longitude).toMatch(/juntas/);
    expect(validarCliente({ ...novoCliente, end_latitude: '195', end_longitude: '-60.1' }, 'criar', 'faturista')).toEqual({});
  });
  it('T-0177: Tipo de empresa (Porte) aparece só para PJ, fecha 12 colunas com IE e Indicador IE (NF-e), persiste na criação/edição e zera em PF', () => {
    const campos = camposDoCliente('gerente', 'editar');
    const ie = campos.find((c) => c.nome === 'ie')!;
    const porte = campos.find((c) => c.nome === 'porte')!;
    const ind = campos.find((c) => c.nome === 'ind_ie_dest')!;
    expect(porte.rotulo).toBe('Tipo de empresa (Porte)');
    expect(porte.mostrarSe!({ tipo_pessoa: 'PJ' })).toBe(true);
    expect(porte.mostrarSe!({ tipo_pessoa: 'PF' })).toBe(false);
    expect(ie.colunasSe!({ tipo_pessoa: 'PJ' }) + porte.colunas! + ind.colunasSe!({ tipo_pessoa: 'PJ' })).toBe(12);
    expect(ie.colunasSe!({ tipo_pessoa: 'PF' }) + ind.colunasSe!({ tipo_pessoa: 'PF' })).toBe(12);
    expect(corpoCriarCliente({ ...novoCliente, porte: 'EPP' }, 'gerente')?.porte).toBe('EPP');
    expect(corpoCriarCliente({ ...novoCliente, tipo_pessoa: 'PF', documento: '529.982.247-25', porte: 'EPP' }, 'gerente')?.porte).toBeNull();
    const comPorte: ClienteResumo = { ...cliente, porte: 'ME' };
    expect(valoresDoCliente(comPorte).porte).toBe('ME');
    expect(corpoAlterarCliente({ ...valoresDoCliente(comPorte), porte: 'DEMAIS' }, comPorte, 'gerente')).toEqual({ porte: 'DEMAIS' });
    expect(corpoAlterarCliente({ ...valoresDoCliente(comPorte), porte: '' }, comPorte, 'gerente')).toEqual({ porte: null });
  });
});
