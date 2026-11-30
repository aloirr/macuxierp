import { describe, expect, it } from 'vitest';
import { abertosDoAtivo, alternarGrupo, ativoConfig, GRUPO_ACESSO, GRUPOS_CONFIG, hrefsConfig, ITEM_AUDITORIA, ITEM_USUARIOS, mostraAcesso, mostraAuditoria, mostraEmpresas, mostraIntegracoes } from './menu-config';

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
    expect(ativoConfig('/plataforma')).toBe('/plataforma');
    expect(ativoConfig('/plataforma/empresas/abc')).toBe('/plataforma');
    expect(ativoConfig('/plataforma/empresas/nova')).toBe('/plataforma');
    expect(ativoConfig('/plataforma/integracoes/fdv')).toBe('/plataforma/integracoes/fdv');
    expect(ativoConfig('/plataforma/acesso')).toBe('/plataforma/acesso');
    expect(ativoConfig('/plataforma/acesso/novo')).toBe('/plataforma/acesso'); // cadastro e edição pertencem a "Usuários"
    expect(ativoConfig('/plataforma/acesso/11111111-1111-4111-8111-111111111111')).toBe('/plataforma/acesso');
    expect(ativoConfig('/plataforma/acesso/auditoria')).toBe('/plataforma/acesso/auditoria');
    expect(ativoConfig('/plataforma/perfil')).toBeUndefined(); // Meu perfil não marca nenhum item
  });
  it('só o grupo da tela atual abre sozinho: Integrações e o subgrupo Macuxi FDV; Acesso abre o próprio grupo', () => {
    expect(abertosDoAtivo('/plataforma')).toEqual([]);
    expect(abertosDoAtivo('/plataforma/integracoes/fdv')).toEqual(['integracoes', 'fdv']);
    expect(abertosDoAtivo('/plataforma/acesso')).toEqual(['acesso']);
    expect(abertosDoAtivo('/plataforma/acesso/auditoria')).toEqual(['acesso']);
  });
  it('todo href do menu tem tela (sem item órfão), com Acesso depois de Empresas e Integrações', () => {
    expect(hrefsConfig()).toEqual(['/plataforma', '/plataforma/notificacoes', '/plataforma/integracoes/fdv', '/plataforma/acesso', '/plataforma/acesso/auditoria']);
    expect(GRUPOS_CONFIG[0]!.subgrupos[0]!.rotulo).toBe('Macuxi FDV');
    expect(GRUPO_ACESSO.itens).toEqual([ITEM_USUARIOS, ITEM_AUDITORIA]);
    expect(ITEM_USUARIOS).toEqual({ rotulo: 'Usuários', href: '/plataforma/acesso' });
  });
  it('Acesso aparece pela permissão plataforma.acesso; sem o campo permissoes, aparece para todo superadmin', () => {
    expect(mostraAcesso(undefined)).toBe(true);
    expect(mostraAcesso(['plataforma.empresas', 'plataforma.acesso'])).toBe(true);
    expect(mostraAcesso(['plataforma.empresas'])).toBe(false);
    expect(mostraAcesso([])).toBe(false);
  });
  it('Empresas e Integrações seguem a permissão (a Consulta de equipe só tem Acesso); Auditoria só para o Administrador', () => {
    const consulta = ['plataforma.acesso'];
    expect([mostraEmpresas(consulta), mostraIntegracoes(consulta), mostraAcesso(consulta)]).toEqual([false, false, true]);
    expect([mostraEmpresas(undefined), mostraIntegracoes(undefined)]).toEqual([true, true]);
    expect(mostraAuditoria('superadmin')).toBe(true);
    expect(mostraAuditoria('consulta_equipe')).toBe(false);
    expect(mostraAuditoria(undefined)).toBe(false);
  });
});
