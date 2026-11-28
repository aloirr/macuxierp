import { describe, expect, it } from 'vitest';
import { abertosDoAtivo, alternarGrupo, ativoConfig, GRUPOS_CONFIG, hrefsConfig, ITEM_ACESSO, mostraAcesso } from './menu-config';

describe('alternarGrupo (RD-2450: um grupo aberto por vez, como no BKO)', () => {
  it('abrir um segundo grupo fecha o primeiro: só o último fica aberto', () => {
    expect(alternarGrupo(alternarGrupo([], 'a'), 'b')).toEqual(['b']);
  });
  it('clicar no grupo aberto fecha', () => {
    expect(alternarGrupo(['a'], 'a')).toEqual([]);
  });
  it('subgrupo abre dentro do pai; fechar o subgrupo mantém o pai', () => {
    expect(alternarGrupo(['integracoes'], 'fdv', 'integracoes')).toEqual(['integracoes', 'fdv']);
    expect(alternarGrupo(['integracoes', 'fdv'], 'fdv', 'integracoes')).toEqual(['integracoes']);
  });
  it('abrir outro grupo fecha o subgrupo do anterior', () => {
    expect(alternarGrupo(['integracoes', 'fdv'], 'outro')).toEqual(['outro']);
  });
});

describe('menu da Config (T-0140)', () => {
  it('Empresas (lista, ficha e nova) marca "Empresas"; a Integração do FDV e o Acesso marcam o próprio item', () => {
    expect(ativoConfig('/config')).toBe('/config');
    expect(ativoConfig('/config/empresas/abc')).toBe('/config');
    expect(ativoConfig('/config/empresas/nova')).toBe('/config');
    expect(ativoConfig('/config/integracoes/fdv')).toBe('/config/integracoes/fdv');
    expect(ativoConfig('/config/acesso')).toBe('/config/acesso');
    expect(ativoConfig('/config/perfil')).toBeUndefined(); // Meu perfil não marca nenhum item
  });
  it('só o grupo da tela atual abre sozinho: Integrações e o subgrupo Macuxi FDV; Acesso não tem grupo', () => {
    expect(abertosDoAtivo('/config')).toEqual([]);
    expect(abertosDoAtivo('/config/integracoes/fdv')).toEqual(['integracoes', 'fdv']);
    expect(abertosDoAtivo('/config/acesso')).toEqual([]);
  });
  it('todo href do menu tem tela (sem item órfão), com Acesso depois de Empresas e Integrações', () => {
    expect(hrefsConfig()).toEqual(['/config', '/config/integracoes/fdv', '/config/acesso']);
    expect(GRUPOS_CONFIG[0]!.subgrupos[0]!.rotulo).toBe('Macuxi FDV');
    expect(ITEM_ACESSO).toEqual({ rotulo: 'Acesso', href: '/config/acesso' });
  });
  it('Acesso aparece pela permissão plataforma.acesso; sem o campo permissoes, aparece para todo superadmin', () => {
    expect(mostraAcesso(undefined)).toBe(true);
    expect(mostraAcesso(['plataforma.empresas', 'plataforma.acesso'])).toBe(true);
    expect(mostraAcesso(['plataforma.empresas'])).toBe(false);
    expect(mostraAcesso([])).toBe(false);
  });
});
