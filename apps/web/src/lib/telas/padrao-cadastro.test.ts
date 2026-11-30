/** T-0147, lote 2: cada lista de cadastro declara Editar e Excluir; Duplicar só nas telas aprovadas; Produtos não muda; campos únicos não se copiam. */
import { describe, expect, it } from 'vitest';
import { acoesDoCadastro, valoresDaCopia } from '../descritor/cadastro';
import type { TelaLista } from '../descritor/tipos';
import { telaFormulario } from '../telas';
import { LISTA_CLIENTES, LISTA_FILIAIS, LISTA_PRODUTOS, LISTA_TABELAS_PRECO, ROTA_CLIENTE_NOVO, ROTA_FILIAL_NOVA, ROTA_TABELA_PRECO_NOVA } from './cadastros';
import { LISTA_CONDICOES, LISTA_EQUIPE, ROTA_CONDICAO_NOVA, ROTA_TRANSFERIR_CARTEIRA, TRANSFERIR_CARTEIRA } from './cadastros-outros/condicoes-equipe';
import { LISTA_USUARIOS } from './core';
import { LISTA_REGRAS, ROTA_REGRA_NOVA, valoresDaCopiaDaRegra } from './fiscal';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const linha = { id: ID, updated_at: '2026-11-30T12:00:00.000Z', razao_social: 'Bar do Zé Ltda', nome: 'Tabela A', descricao: 'Boleto 30', tributo: 'icms', ncm_prefixo: '2202' };
const ids = (l: TelaLista, perfil: Parameters<typeof acoesDoCadastro>[2] = 'administrador', item = linha) => {
  const { principal, menu } = acoesDoCadastro(l.cadastro!, item, perfil);
  return { principal: principal?.id, menu: menu.map((m) => m.id) };
};

describe('padrão de cadastro nas listas (T-0147, lote 2)', () => {
  it('Clientes, Tabelas de preço, Filiais, Condições e Regras fiscais: Editar, Duplicar e Excluir (nessa ordem, Excluir por último)', () => {
    for (const l of [LISTA_CLIENTES, LISTA_TABELAS_PRECO, LISTA_FILIAIS, LISTA_CONDICOES, LISTA_REGRAS]) {
      expect(l.cadastro, l.pagina.api).toBeDefined();
      expect(ids(l)).toEqual({ principal: 'cadastro-editar', menu: ['cadastro-duplicar', 'cadastro-excluir'] });
    }
  });

  it('Equipe e carteira: Editar e Excluir, sem Duplicar; "Transferir carteira" no menu, antes do Excluir, com a origem já escolhida', () => {
    expect(ids(LISTA_EQUIPE)).toEqual({ principal: 'cadastro-editar', menu: ['cadastro-transferir-carteira', 'cadastro-excluir'] });
    const t = acoesDoCadastro(LISTA_EQUIPE.cadastro!, linha, 'administrador').menu[0];
    expect(t).toMatchObject({ rotulo: 'Transferir carteira', rota: `${ROTA_TRANSFERIR_CARTEIRA}?de=${ID}` });
    expect(LISTA_EQUIPE.cadastro?.duplicar).toBeUndefined();
  });

  it('Usuários (BKO): sem Duplicar; o Editar e o "Ações ▾" são os da própria lista, o "+ Novo" vale como nas demais', () => {
    expect(acoesDoCadastro(LISTA_USUARIOS.cadastro!, linha, 'administrador')).toEqual({ principal: undefined, menu: [] });
  });

  it('Produtos não muda: sem `cadastro` (é da T-0146)', () => {
    expect(LISTA_PRODUTOS.cadastro).toBeUndefined();
    expect(telaFormulario('/cadastros/produtos/novo')?.copia).toBeUndefined();
  });

  it('as rotas: Editar abre o registro, Duplicar abre o "novo" com `?de=<id>`', () => {
    const rotas = (l: TelaLista) => acoesDoCadastro(l.cadastro!, linha, 'administrador');
    expect(rotas(LISTA_CLIENTES).principal?.rota).toBe(`/cadastros/clientes/${ID}`);
    expect(rotas(LISTA_CLIENTES).menu[0]?.rota).toBe(`${ROTA_CLIENTE_NOVO}?de=${ID}`);
    expect(rotas(LISTA_FILIAIS).menu[0]?.rota).toBe(`${ROTA_FILIAL_NOVA}?de=${ID}`);
    expect(rotas(LISTA_TABELAS_PRECO).menu[0]?.rota).toBe(`${ROTA_TABELA_PRECO_NOVA}?de=${ID}`);
    expect(rotas(LISTA_CONDICOES).menu[0]?.rota).toBe(`${ROTA_CONDICAO_NOVA}?de=${ID}`);
    expect(rotas(LISTA_REGRAS).menu[0]?.rota).toBe(`${ROTA_REGRA_NOVA}?de=${ID}`);
    expect(rotas(LISTA_REGRAS).principal?.rota).toBe(`/fiscal/regras-fiscais/${ID}`);
  });

  it('Excluir é o DELETE do registro (a API inativa, RN-CAD-08); o título diz o que é; o botão cobre apagar e inativar', () => {
    const e = acoesDoCadastro(LISTA_CLIENTES.cadastro!, linha, 'administrador').menu.find((m) => m.id === 'cadastro-excluir');
    expect(e).toMatchObject({ metodo: 'DELETE', caminho: `/v1/cadastros/clientes/${ID}`, destrutivo: true, tituloDialogo: 'Excluir o cliente Bar do Zé Ltda?', rotuloConfirmar: 'Excluir ou inativar' });
    expect(e?.versao).toBeUndefined();
  });

  it('tabela de preço padrão não se exclui: o item vem desligado, com o motivo escrito', () => {
    const e = (padrao: boolean) => acoesDoCadastro(LISTA_TABELAS_PRECO.cadastro!, { ...linha, padrao }, 'administrador').menu.find((m) => m.id === 'cadastro-excluir');
    expect(e(true)?.desabilitada).toMatch(/padrão/);
    expect(e(false)?.desabilitada).toBeUndefined();
  });

  it('regra fiscal: Excluir leva o `updated_at` no If-Match e diz que apaga (não inativa); sem dado de "aplicada em nota", é o Excluir comum', () => {
    const e = acoesDoCadastro(LISTA_REGRAS.cadastro!, linha, 'administrador').menu.find((m) => m.id === 'cadastro-excluir');
    expect(e).toMatchObject({ caminho: `/v1/fiscal/regras/${ID}`, versao: linha.updated_at, rotuloConfirmar: 'Excluir', tituloDialogo: 'Excluir a regra ICMS 2202?' });
    expect(e?.aviso).toBe('A regra deixa de valer nas próximas notas.'); // sem prometer o que a API não diz sobre notas já autorizadas
  });

  it('cada ação pede a permissão do "+ Novo" (`...editar`): perfil sem ela não vê Editar, Duplicar nem Excluir', () => {
    for (const l of [LISTA_CLIENTES, LISTA_TABELAS_PRECO, LISTA_FILIAIS, LISTA_CONDICOES, LISTA_REGRAS]) {
      expect(l.cadastro?.permissoes).toEqual({ editar: l.novo?.criar, duplicar: l.novo?.criar, excluir: l.novo?.criar });
      expect(ids(l, 'leitura')).toEqual({ principal: undefined, menu: [] });
    }
    expect(LISTA_EQUIPE.cadastro?.permissoes).toEqual({ editar: LISTA_EQUIPE.novo?.criar, duplicar: LISTA_EQUIPE.novo?.criar, excluir: LISTA_EQUIPE.novo?.criar });
    expect(ids(LISTA_EQUIPE, 'leitura')).toEqual({ principal: undefined, menu: [] });
  });
});

describe('pré-preenchimento da cópia (`?de=<id>`, sem escrita nova)', () => {
  it('nunca copia `id` e `external_id`; os campos únicos nascem em branco', () => {
    expect(valoresDaCopia({ id: ID, external_id: 'x', nome: 'A', cnpj: '1' }, ['cnpj'])).toEqual({ nome: 'A' });
  });

  const copia = (rota: string) => telaFormulario(rota)?.copia;
  it('Cliente: CNPJ/CPF fica em branco; o resto vem do registro', () => {
    const c = copia(ROTA_CLIENTE_NOVO)!;
    const v = valoresDaCopia(c.abrir({ id: ID, tipo_pessoa: 'PJ', documento: '11222333000181', ie: null, ind_ie_dest: '9', razao_social: 'Bar do Zé Ltda', nome_fantasia: null, email_nfe: null, limite_credito_centavos: 1000, condicao_pagamento_id: null, tabela_preco_id: null, filial_id: ID, vendedor_id: null, prazo_medio_dias: 30, external_id: 'FDV-1', inativo: false }), c.emBranco);
    expect(v.razao_social).toBe('Bar do Zé Ltda');
    expect(v).not.toHaveProperty('documento');
    expect(v).not.toHaveProperty('external_id');
    expect(c.ler(ID)).toBe(`/v1/cadastros/clientes/${ID}`);
  });

  it('o Duplicar liga só onde o formulário de novo declara `copia`; e todo campo "em branco" existe no formulário (sem erro de digitação)', () => {
    for (const [rota, l] of [[ROTA_CLIENTE_NOVO, LISTA_CLIENTES], [ROTA_FILIAL_NOVA, LISTA_FILIAIS], [ROTA_TABELA_PRECO_NOVA, LISTA_TABELAS_PRECO], [ROTA_CONDICAO_NOVA, LISTA_CONDICOES]] as const) {
      const f = telaFormulario(rota)!;
      expect(f.copia, rota).toBeDefined();
      expect(l.cadastro?.duplicar, rota).toBeDefined();
      const nomes = new Set(f.campos.map((c) => c.nome));
      for (const c of f.copia!.emBranco) expect(nomes.has(c), `${rota}: ${c}`).toBe(true);
    }
    expect(LISTA_EQUIPE.cadastro?.duplicar).toBeUndefined();
  });

  it('transferência de carteira: o `?de=` vai direto para o campo "de" (sem ler o vendedor); o destino fica para escolher', () => {
    expect(TRANSFERIR_CARTEIRA.deNoCampo).toBe('de');
    expect(TRANSFERIR_CARTEIRA.copia).toBeUndefined();
    expect(TRANSFERIR_CARTEIRA.camposDoPerfil?.('administrador').some((c) => c.nome === 'de')).toBe(true);
  });

  it('regra fiscal copiada: vigência e fonte em branco (a pessoa ajusta), o resto vem da regra', () => {
    const v = valoresDaCopiaDaRegra({ tributo: 'icms', ncm_prefixo: '2202', vigencia_inicio: '2026-01-01', vigencia_fim: '2026-12-31', fonte: { tipo: 'convenio', referencia: '142/2018' }, aliquota_icms: 18 } as never);
    expect(v).toMatchObject({ tributo: 'icms', ncm_prefixo: '2202' });
    for (const c of ['vigencia_inicio', 'vigencia_fim', 'fonte_tipo', 'fonte_referencia']) expect(v, c).not.toHaveProperty(c);
  });
});

describe('nome do registro no menu da linha (RD-2448)', () => {
  it('o menu diz "Ações de <nome do registro>", não o rótulo de abrir', () => {
    expect(LISTA_CLIENTES.nomeDoRegistro?.(linha)).toBe('Bar do Zé Ltda');
    expect(LISTA_TABELAS_PRECO.nomeDoRegistro?.(linha)).toBe('Tabela A');
    expect(LISTA_REGRAS.nomeDoRegistro?.(linha)).toBe('ICMS 2202');
  });
});
