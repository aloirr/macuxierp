import { describe, expect, it } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import { EU_FALSO_TODOS } from './falso';
import { ROTULO_CODIGOS_FISCAIS, agruparMenu } from './grupos-menu';
import { MANIFESTOS } from './manifestos';
import { montarMenu } from './menu';
import { compararTexto } from './ordem';

const PERFIS: Perfil[] = ['administrador', 'gerente', 'faturista', 'vendedor'];
const grupos = (perfil: Perfil, acessoConfig = false) => agruparMenu(montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, perfil), perfil, undefined, acessoConfig);
const alfabetica = (nomes: readonly string[]) => [...nomes].sort(compararTexto);

describe('TST-0013: menu lateral em ordem alfabética (pt-BR)', () => {
  it('grupos e itens saem em ordem alfabética, em todo perfil (falha se o menu sair do alfabético)', () => {
    for (const perfil of PERFIS) {
      for (const acessoConfig of [false, true]) {
        const g = grupos(perfil, acessoConfig);
        expect(g.map((x) => x.nome), `${perfil} grupos`).toEqual(alfabetica(g.map((x) => x.nome)));
        for (const x of g) {
          // Plataforma: a ordem alfabética vale para as entradas (itens e o subgrupo "Equipe Macuxi") e, dentro do subgrupo, para os itens.
          const nomes = x.entradas ? x.entradas.map((e) => e.rotulo) : x.itens.map((i) => i.rotulo);
          expect(nomes, `${perfil} ${x.nome}`).toEqual(alfabetica(nomes));
          for (const e of x.entradas ?? []) if (e.tipo === 'sub') expect(e.itens.map((i) => i.rotulo)).toEqual(alfabetica(e.itens.map((i) => i.rotulo)));
        }
      }
    }
  });
  it('a ordem ignora acento e caixa: "Códigos fiscais" vem entre "Carteira" e "Faturamento e NF-e"', () => {
    const itens = grupos('administrador').find((g) => g.nome === 'Parâmetros')?.itens.map((i) => i.rotulo) ?? [];
    expect(itens.indexOf('Carteira')).toBeLessThan(itens.indexOf(ROTULO_CODIGOS_FISCAIS));
    expect(itens.indexOf(ROTULO_CODIGOS_FISCAIS)).toBeLessThan(itens.indexOf('Faturamento e NF-e'));
  });
});

describe('TST-0014: Códigos fiscais em Parâmetros', () => {
  it('"Tabelas oficiais" sai de Cadastros e entra em Parâmetros como Códigos fiscais, na rota nova', () => {
    const g = grupos('administrador');
    expect(g.find((x) => x.nome === 'Cadastros')?.itens.map((i) => i.rotulo)).not.toContain('Tabelas oficiais');
    expect(g.flatMap((x) => x.itens.map((i) => i.rotulo))).not.toContain('Tabelas oficiais');
    expect(g.find((x) => x.nome === 'Parâmetros')?.itens).toContainEqual({ rotulo: 'Códigos fiscais', href: '/parametros/codigos-fiscais' });
  });
  it('todo perfil que vê o cadastros (cadastros.ver) tem o item; o resto de Parâmetros é só do administrador', () => {
    for (const perfil of PERFIS) {
      const veCadastros = montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, perfil).some((m) => m.modulo === 'cadastros' && m.itens.some((i) => i.rotulo === 'Tabelas oficiais'));
      const parametros = grupos(perfil).find((x) => x.nome === 'Parâmetros')?.itens.map((i) => i.rotulo) ?? [];
      expect(parametros.includes('Códigos fiscais'), perfil).toBe(veCadastros);
      if (perfil !== 'administrador') expect(parametros.filter((r) => r !== 'Códigos fiscais'), perfil).toEqual([]);
    }
  });
});
