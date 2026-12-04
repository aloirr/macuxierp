import { describe, expect, it } from 'vitest';
import {
  avaliarEdicaoPerfilAcesso,
  avaliarExclusaoPerfilAcesso,
  avaliarSituacaoPerfilAcesso,
  gerarCodigoPerfil,
  MATRIZ_PADRAO_POR_BASE,
  normalizarMatrizPerfil,
  origemAposEdicaoPerfil,
} from './perfis-acesso';

describe('RN-CORE-60: perfis de acesso editáveis por empresa (P2)', () => {
  it('RN-CORE-60: normaliza matriz zerando verbos não aplicáveis e ligando ver quando há escrita', () => {
    const entrada = structuredClone(MATRIZ_PADRAO_POR_BASE.leitura);
    entrada.precos_credito = { ver: false, criar: true, editar: true, inativar: true };
    entrada.integracao_fdv = { ver: false, criar: true, editar: false, inativar: true };
    entrada.pedidos = { ver: false, criar: true, editar: false, inativar: false };

    const norm = normalizarMatrizPerfil(entrada);
    expect(norm.precos_credito).toEqual({ ver: true, criar: false, editar: true, inativar: false });
    expect(norm.integracao_fdv).toEqual({ ver: false, criar: false, editar: false, inativar: false });
    expect(norm.pedidos).toEqual({ ver: true, criar: true, editar: false, inativar: false });
  });

  it('RN-CORE-60: perfil padrão alterado passa para origem personalizado e volta a padrao quando restaurado', () => {
    const alterada = structuredClone(MATRIZ_PADRAO_POR_BASE.faturista);
    alterada.precos_credito.editar = true;
    expect(origemAposEdicaoPerfil('faturista', 'Faturista', 'faturista', alterada)).toBe('personalizado');
    expect(origemAposEdicaoPerfil('faturista', 'Faturista', 'faturista', MATRIZ_PADRAO_POR_BASE.faturista)).toBe('padrao');
    expect(origemAposEdicaoPerfil('faturista_senior', 'Faturista sênior', 'faturista', MATRIZ_PADRAO_POR_BASE.faturista)).toBe('personalizado');
  });

  it('RN-CORE-60: trava o perfil Administrador sempre ativo, com base administrador e acesso total', () => {
    expect(avaliarSituacaoPerfilAcesso({ codigo: 'administrador' }, false)).toMatchObject({ ok: false, status: 422 });
    expect(avaliarSituacaoPerfilAcesso({ codigo: 'administrador' }, true)).toEqual({ ok: true });
    expect(avaliarSituacaoPerfilAcesso({ codigo: 'faturista' }, false)).toEqual({ ok: true });

    const reduzida = structuredClone(MATRIZ_PADRAO_POR_BASE.administrador);
    reduzida.fiscal.inativar = false;
    expect(avaliarEdicaoPerfilAcesso({ codigo: 'administrador' }, { base_perfil: 'administrador', permissoes: reduzida })).toMatchObject({ ok: false, status: 422 });
    expect(avaliarEdicaoPerfilAcesso({ codigo: 'administrador' }, { base_perfil: 'gerente', permissoes: MATRIZ_PADRAO_POR_BASE.administrador })).toMatchObject({ ok: false, status: 422 });
    expect(avaliarEdicaoPerfilAcesso({ codigo: 'administrador' }, { base_perfil: 'administrador', permissoes: MATRIZ_PADRAO_POR_BASE.administrador })).toEqual({ ok: true });
  });

  it('RN-CORE-60: recusa exclusão de perfil padrão ou personalizado com usuários vinculados', () => {
    expect(avaliarExclusaoPerfilAcesso({ codigo: 'administrador', usuarios: 0 })).toMatchObject({ ok: false, status: 422 });
    expect(avaliarExclusaoPerfilAcesso({ codigo: 'faturista', usuarios: 0 })).toMatchObject({ ok: false, status: 422 });
    expect(avaliarExclusaoPerfilAcesso({ codigo: 'faturista_senior', usuarios: 2 })).toMatchObject({ ok: false, status: 409 });
    expect(avaliarExclusaoPerfilAcesso({ codigo: 'faturista_senior', usuarios: 0 })).toEqual({ ok: true });
  });

  it('RN-CORE-60: gera slug de código válido a partir de nomes acentuados', () => {
    expect(gerarCodigoPerfil('Faturista Sênior (Filial 1)')).toBe('faturista_senior_filial_1');
    expect(gerarCodigoPerfil('A')).toMatch(/^[a-z0-9][a-z0-9_-]{1,59}$/);
  });
});
