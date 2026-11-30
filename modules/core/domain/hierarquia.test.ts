import { describe, expect, it } from 'vitest';
import {
  avaliarAcesso,
  avaliarSuperior,
  avaliarTrocaComSubordinados,
  escopoDaEquipe,
  gerenteHerdado,
  superioresAceitos,
  supervisorDoMomento,
} from './hierarquia';

const U = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const G = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const vivo = { ativo: true, excluido: false };

describe('RN-CORE-43: superior com o perfil certo (ADR 0025)', () => {
  it('RN-CORE-43: superior é opcional', () => {
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'vendedor' }, superior: null, abaixo: [] })).toEqual({ ok: true });
  });

  it('RN-CORE-43: vendedor aceita supervisor ou gerente', () => {
    for (const perfil of ['supervisor', 'gerente'] as const) {
      expect(avaliarSuperior({ usuario: { id: U, perfil: 'vendedor' }, superior: { id: S, perfil, ...vivo }, abaixo: [] })).toEqual({ ok: true });
    }
  });

  it('RN-CORE-43: administrativo, faturista, fiscal e leitura aceitam supervisor ou gerente', () => {
    for (const perfil of ['administrativo', 'faturista', 'fiscal', 'leitura'] as const) {
      expect(avaliarSuperior({ usuario: { id: U, perfil }, superior: { id: S, perfil: 'gerente', ...vivo }, abaixo: [] }).ok).toBe(true);
    }
  });

  it('RN-CORE-43: supervisor aceita só gerente, com a mensagem exata', () => {
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'supervisor' }, superior: { id: S, perfil: 'gerente', ...vivo }, abaixo: [] }).ok).toBe(true);
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'supervisor' }, superior: { id: S, perfil: 'supervisor', ...vivo }, abaixo: [] })).toMatchObject({
      ok: false,
      status: 422,
      mensagem: 'Escolha um superior com perfil gerente.',
    });
  });

  it('RN-CORE-43: vendedor com superior vendedor é recusado com a mensagem exata', () => {
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'vendedor' }, superior: { id: S, perfil: 'vendedor', ...vivo }, abaixo: [] })).toEqual({
      ok: false,
      status: 422,
      mensagem: 'Escolha um superior com perfil supervisor ou gerente.',
    });
  });

  it('RN-CORE-43: gerente, administrador e analista de implantação não têm superior', () => {
    for (const perfil of ['gerente', 'administrador', 'analista_implantacao'] as const) {
      expect(superioresAceitos(perfil)).toEqual([]);
      expect(avaliarSuperior({ usuario: { id: U, perfil }, superior: { id: S, perfil: 'gerente', ...vivo }, abaixo: [] }).ok).toBe(false);
    }
  });

  it('RN-CORE-43: superior inativo ou excluído é recusado', () => {
    const u = { id: U, perfil: 'vendedor' } as const;
    expect(avaliarSuperior({ usuario: u, superior: { id: S, perfil: 'gerente', ativo: false, excluido: false }, abaixo: [] }).ok).toBe(false);
    expect(avaliarSuperior({ usuario: u, superior: { id: S, perfil: 'gerente', ativo: true, excluido: true }, abaixo: [] }).ok).toBe(false);
  });

  it('RN-CORE-43: a lista de aceitos segue o nível do perfil', () => {
    expect(superioresAceitos('vendedor')).toEqual(['supervisor', 'gerente']);
    expect(superioresAceitos('supervisor')).toEqual(['gerente']);
  });

  it('RN-CORE-43: trocar perfil, inativar ou excluir quem tem subordinados vivos é recusado', () => {
    expect(avaliarTrocaComSubordinados({ subordinados_vivos: 3, muda_perfil: true, inativa_ou_exclui: false })).toEqual({
      ok: false,
      status: 422,
      mensagem: 'Troque o superior dos 3 subordinados antes.',
    });
    expect(avaliarTrocaComSubordinados({ subordinados_vivos: 2, muda_perfil: false, inativa_ou_exclui: true }).ok).toBe(false);
    expect(avaliarTrocaComSubordinados({ subordinados_vivos: 2, muda_perfil: false, inativa_ou_exclui: false }).ok).toBe(true);
    expect(avaliarTrocaComSubordinados({ subordinados_vivos: 0, muda_perfil: true, inativa_ou_exclui: true }).ok).toBe(true);
  });
});

describe('RN-CORE-44: sem ciclo', () => {
  it('RN-CORE-44: ninguém é superior de si mesmo', () => {
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'supervisor' }, superior: { id: U, perfil: 'gerente', ...vivo }, abaixo: [] })).toEqual({
      ok: false,
      status: 422,
      mensagem: 'Esse superior criaria um ciclo na hierarquia.',
    });
  });

  it('RN-CORE-44: recusa quando o usuário já está acima do superior pelos subordinados (superior abaixo dele)', () => {
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'gerente' }, superior: { id: S, perfil: 'gerente', ...vivo }, abaixo: [G, S] })).toMatchObject({
      ok: false,
      mensagem: 'Esse superior criaria um ciclo na hierarquia.',
    });
  });

  it('RN-CORE-44: superior fora dos subordinados não é ciclo', () => {
    expect(avaliarSuperior({ usuario: { id: U, perfil: 'vendedor' }, superior: { id: S, perfil: 'supervisor', ...vivo }, abaixo: [G] }).ok).toBe(true);
  });
});

describe('RN-CORE-45: gerente herdado', () => {
  it('RN-CORE-45: o gerente é o superior, se for gerente', () => {
    expect(gerenteHerdado([{ id: G, perfil: 'gerente' }])).toBe(G);
  });

  it('RN-CORE-45: senão, o superior do superior, se for gerente', () => {
    expect(gerenteHerdado([{ id: S, perfil: 'supervisor' }, { id: G, perfil: 'gerente' }])).toBe(G);
  });

  it('RN-CORE-45: sem gerente na cadeia, nenhum', () => {
    expect(gerenteHerdado([])).toBeNull();
    expect(gerenteHerdado([{ id: S, perfil: 'supervisor' }])).toBeNull();
    expect(gerenteHerdado([{ id: S, perfil: 'supervisor' }, { id: U, perfil: 'supervisor' }])).toBeNull();
  });

  it('RN-CORE-45: o supervisor do momento segue a mesma regra com o perfil supervisor', () => {
    expect(supervisorDoMomento([{ id: S, perfil: 'supervisor' }, { id: G, perfil: 'gerente' }])).toBe(S);
    expect(supervisorDoMomento([{ id: G, perfil: 'gerente' }])).toBeNull();
    expect(supervisorDoMomento([])).toBeNull();
  });
});

describe('RN-CORE-46: usuário sem acesso', () => {
  it('RN-CORE-46: só vendedor, supervisor, gerente e administrativo podem ficar sem acesso', () => {
    for (const perfil of ['vendedor', 'supervisor', 'gerente', 'administrativo'] as const) {
      expect(avaliarAcesso({ perfil, acessa_sistema: false, email: null })).toEqual({ ok: true });
    }
    for (const perfil of ['administrador', 'faturista', 'fiscal', 'leitura', 'analista_implantacao'] as const) {
      expect(avaliarAcesso({ perfil, acessa_sistema: false, email: null })).toMatchObject({ ok: false, status: 422 });
    }
  });

  it('RN-CORE-46: ligar o acesso exige e-mail', () => {
    expect(avaliarAcesso({ perfil: 'vendedor', acessa_sistema: true, email: null })).toEqual({
      ok: false,
      status: 422,
      mensagem: 'Informe o e-mail para dar acesso ao sistema.',
    });
    expect(avaliarAcesso({ perfil: 'vendedor', acessa_sistema: true, email: '  ' }).ok).toBe(false);
    expect(avaliarAcesso({ perfil: 'vendedor', acessa_sistema: true, email: 'a@x.test' })).toEqual({ ok: true });
  });
});

describe('RN-CORE-47: escopo da equipe', () => {
  const sub = [S, G];
  it('RN-CORE-47: gerente e supervisor veem só a equipe (subordinados diretos e indiretos)', () => {
    for (const perfil of ['gerente', 'supervisor'] as const) {
      expect(escopoDaEquipe({ id: U, perfil }, sub)).toEqual({ tipo: 'equipe', ids: sub });
    }
  });

  it('RN-CORE-47: gerente sem subordinados vê uma equipe vazia, nunca tudo', () => {
    expect(escopoDaEquipe({ id: U, perfil: 'gerente' }, [])).toEqual({ tipo: 'equipe', ids: [] });
  });

  it('RN-CORE-47: vendedor vê só a própria carteira', () => {
    expect(escopoDaEquipe({ id: U, perfil: 'vendedor' }, sub)).toEqual({ tipo: 'propria', id: U });
  });

  it('RN-CORE-47: administrador, faturista, fiscal, administrativo, leitura e analista veem tudo', () => {
    for (const perfil of ['administrador', 'faturista', 'fiscal', 'administrativo', 'leitura', 'analista_implantacao'] as const) {
      expect(escopoDaEquipe({ id: U, perfil }, sub)).toEqual({ tipo: 'tudo' });
    }
  });
});
