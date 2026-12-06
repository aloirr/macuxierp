import { describe, expect, it } from 'vitest';
import { agruparMenu } from '../grupos-menu';
import { ativoDoMenu } from '../menu';
import { compararTexto } from '../ordem';
import { entradasPlataforma, mostraAcesso, mostraAuditoria, mostraBancoDados, mostraEmail, mostraEmpresas, mostraIa, mostraIntegracoes, mostraPerfis } from './menu-config';

const rotulos = (e: readonly { rotulo: string }[]) => e.map((x) => x.rotulo);

describe('grupo Plataforma, fonte única (T-0159)', () => {
  it('sem filtro (menu do BKO): Auditoria, Empresas, Integração, Notificações, Repositórios de programas, Usuários (um nível só), em ordem alfabética e sem nível "Macuxi FDV"', () => {
    const e = entradasPlataforma();
    expect(rotulos(e)).toEqual(['Auditoria', 'Empresas', 'Integração', 'Notificações', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(e)).toEqual([...rotulos(e)].sort(compararTexto));
    expect(JSON.stringify(e)).not.toContain('Equipe Macuxi');
    expect(JSON.stringify(e)).not.toMatch(/Macuxi FDV|Macuxi ERP|Integrações/);
  });
  it('todo href do menu tem tela (sem item órfão)', () => {
    expect(entradasPlataforma().map((f) => f.href)).toEqual([
      '/plataforma/acesso/auditoria', '/plataforma', '/plataforma/integracoes', '/plataforma/notificacoes', '/plataforma/programas', '/plataforma/acesso',
    ]);
  });
  it('o Analista vê Usuários e Repositórios de programas; o Master vê tudo, com Assistente IA, Banco de Dados, E-mail e Perfis (só ele); sem permissões (API anterior) valem as do perfil pela matriz', () => {
    const consulta = entradasPlataforma({ permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' });
    expect(rotulos(consulta)).toEqual(['Repositórios de programas', 'Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: 'superadmin' }))).toEqual(['Assistente IA', 'Auditoria', 'Banco de Dados', 'E-mail', 'Empresas', 'Integração', 'Notificações', 'Perfis', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: 'superadmin' }, { semIntegracao: true }))).toEqual(['Assistente IA', 'Auditoria', 'Banco de Dados', 'E-mail', 'Empresas', 'Notificações', 'Perfis', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: 'administrador' }))).toEqual(['Auditoria', 'Empresas', 'Integração', 'Notificações', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: undefined }))).toEqual(['Empresas', 'Integração', 'Repositórios de programas', 'Usuários']);
  });
  it('permissões: Empresas, Integração e Acesso pela permissão; Auditoria, Notificações, Assistente IA, Banco de Dados, E-mail e Perfis pela permissão (Master only)', () => {
    expect([mostraEmpresas(['plataforma.acesso']), mostraIntegracoes(['plataforma.acesso']), mostraAcesso(['plataforma.acesso'])]).toEqual([false, false, true]);
    expect([mostraEmpresas(undefined), mostraIntegracoes(undefined), mostraAcesso(undefined)]).toEqual([true, true, true]);
    expect(mostraAuditoria(['plataforma.auditoria'])).toBe(true);
    expect(mostraPerfis(['plataforma.acesso', 'plataforma.auditoria'])).toBe(false);
    expect(mostraPerfis(['plataforma.perfis'])).toBe(true);
    expect(mostraPerfis(undefined)).toBe(false);
    expect(mostraBancoDados(['plataforma.acesso', 'plataforma.perfis'])).toBe(false);
    expect(mostraBancoDados(['plataforma.banco_dados'])).toBe(true);
    expect(mostraBancoDados(undefined)).toBe(false);
    expect(mostraEmail(['plataforma.acesso', 'plataforma.perfis'])).toBe(false);
    expect(mostraEmail(['plataforma.email'])).toBe(true);
    expect(mostraEmail(undefined)).toBe(false);
    expect(mostraIa(['plataforma.acesso', 'plataforma.perfis'])).toBe(false);
    expect(mostraIa(['plataforma.ia'])).toBe(true);
    expect(mostraIa(undefined)).toBe(false);
    expect(mostraAuditoria(['plataforma.acesso'])).toBe(false);
  });
  it('sem acesso_config não há grupo Plataforma; com ele, o grupo entra em ordem alfabética (entre Parâmetros e Vendas) e o filtro do portal vale no lugar do true', () => {
    expect(agruparMenu([], 'administrador').map((g) => g.id)).not.toContain('plataforma');
    expect(agruparMenu([], 'administrador', undefined, false).map((g) => g.id)).not.toContain('plataforma');
    expect(agruparMenu([], 'administrador', undefined, true).map((g) => g.nome)).toContain('Plataforma');
    const filtrado = agruparMenu([], 'administrador', undefined, { permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' }).filter((g) => g.id === 'plataforma');
    expect(filtrado[0]?.itens.map((i) => i.rotulo)).toEqual(['Repositórios de programas', 'Usuários']);
  });
});

describe('item ativo único (T-0159)', () => {
  const hrefs = ['/', ...entradasPlataforma().map((f) => f.href), '/cadastros/produtos'];
  it('Empresas (lista, ficha e nova) marca "Empresas"; os demais itens marcam o próprio; Meu perfil não marca nenhum', () => {
    expect(ativoDoMenu('/plataforma', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas/abc', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas/nova', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/integracoes', hrefs)).toBe('/plataforma/integracoes');
    expect(ativoDoMenu('/plataforma/acesso', hrefs)).toBe('/plataforma/acesso');
    expect(ativoDoMenu('/plataforma/acesso/novo', hrefs)).toBe('/plataforma/acesso'); // cadastro e edição pertencem a "Usuários"
    expect(ativoDoMenu('/plataforma/acesso/auditoria', hrefs)).toBe('/plataforma/acesso/auditoria');
    expect(ativoDoMenu('/plataforma/notificacoes', hrefs)).toBe('/plataforma/notificacoes');
    expect(ativoDoMenu('/plataforma/programas', hrefs)).toBe('/plataforma/programas');
    expect(ativoDoMenu('/plataforma/perfil', hrefs)).toBeUndefined();
    expect(ativoDoMenu('/cadastros/produtos', hrefs)).toBe('/cadastros/produtos');
  });
});
