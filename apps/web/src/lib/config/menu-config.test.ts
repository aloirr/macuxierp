import { describe, expect, it } from 'vitest';
import { agruparMenu } from '../grupos-menu';
import { ativoDoMenu } from '../menu';
import { compararTexto } from '../ordem';
import { entradasPlataforma, mostraAcesso, mostraAuditoria, mostraAutenticador, mostraBancoDados, mostraEmail, mostraEmpresas, mostraIa, mostraIntegracoes, mostraPerfis, mostraSmtp } from './menu-config';

const rotulos = (e: readonly { rotulo: string }[]) => e.map((x) => x.rotulo);

describe('grupo Plataforma, fonte única (T-0159 + Fase ERP-1D)', () => {
  it('sem filtro (menu do BKO): Auditoria, Contas, Empresas, Notificações, Repositórios de programas, Usuários (um nível só), em ordem alfabética e sem nível "Macuxi FDV"', () => {
    const e = entradasPlataforma();
    expect(rotulos(e)).toEqual(['Auditoria', 'Contas', 'Empresas', 'Notificações', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(e)).toEqual([...rotulos(e)].sort(compararTexto));
    expect(JSON.stringify(e)).not.toContain('Equipe Macuxi');
    expect(JSON.stringify(e)).not.toMatch(/Macuxi FDV|Macuxi ERP|Integrações|\/plataforma\/integracoes/);
  });
  it('todo href do menu tem tela exclusiva de Plataforma (sem item órfão nem duplicado de Empresa)', () => {
    expect(entradasPlataforma().map((f) => f.href)).toEqual([
      '/plataforma/acesso/auditoria', '/plataforma/contas', '/plataforma', '/plataforma/notificacoes', '/plataforma/programas', '/plataforma/acesso',
    ]);
  });
  it('o Analista vê Contas, Usuários e Repositórios de programas; o Master vê todas as exclusivas de Plataforma (com E-mail unificado e sem item duplicado E-mail (SMTP)); sem permissões (API anterior) valem as do perfil pela matriz', () => {
    const consulta = entradasPlataforma({ permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' });
    expect(rotulos(consulta)).toEqual(['Contas', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: 'superadmin' }))).toEqual([
      'Assistente IA',
      'Auditoria',
      'Banco de Dados',
      'Contas',
      'E-mail',
      'Empresas',
      'Meu autenticador (2FA)',
      'Notificações',
      'Perfis',
      'Repositórios de programas',
      'Usuários',
    ]);
    expect(rotulos(entradasPlataforma({ permissoes: ['plataforma.smtp.ver'], perfil: 'administrador' }))).toContain('E-mail');
    expect(rotulos(entradasPlataforma({ permissoes: ['plataforma.smtp.ver'], perfil: 'administrador' }))).not.toContain('E-mail (SMTP)');
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: 'administrador' }))).toEqual(['Auditoria', 'Contas', 'Empresas', 'Notificações', 'Repositórios de programas', 'Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: undefined }))).toEqual(['Contas', 'Empresas', 'Repositórios de programas', 'Usuários']);
  });
  it('permissões: Empresas, Integração e Acesso pela permissão; Auditoria, Notificações, Assistente IA, Banco de Dados, E-mail, E-mail (SMTP), Perfis e Meu autenticador (2FA) pela permissão (Master only)', () => {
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
    expect(mostraSmtp(undefined)).toBe(false);
    expect(mostraSmtp({ perfil: 'administrador', permissoes: ['plataforma.acesso'] })).toBe(false);
    expect(mostraSmtp({ perfil: 'superadmin' })).toBe(true);
    expect(mostraSmtp({ permissoes: ['plataforma.smtp.ver'] })).toBe(true);
    expect(mostraSmtp({ permissoes: ['plataforma.banco_dados'] })).toBe(true);
    expect(mostraAutenticador(undefined)).toBe(false);
    expect(mostraAutenticador({ perfil: 'administrador', permissoes: ['plataforma.acesso'] })).toBe(false);
    expect(mostraAutenticador({ perfil: 'superadmin' })).toBe(true);
    expect(mostraAutenticador({ permissoes: ['plataforma.banco_dados'] })).toBe(true);
    expect(mostraAuditoria(['plataforma.acesso'])).toBe(false);
  });
  it('sem acesso_config não há grupo Plataforma; com ele, o grupo entra em ordem alfabética (entre Parâmetros e Vendas) e o filtro do portal vale no lugar do true', () => {
    expect(agruparMenu([], 'administrador').map((g) => g.id)).not.toContain('plataforma');
    expect(agruparMenu([], 'administrador', undefined, false).map((g) => g.id)).not.toContain('plataforma');
    expect(agruparMenu([], 'administrador', undefined, true).map((g) => g.nome)).toContain('Plataforma');
    const filtrado = agruparMenu([], 'administrador', undefined, { permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' }).filter((g) => g.id === 'plataforma');
    expect(filtrado[0]?.itens.map((i) => i.rotulo)).toEqual(['Contas', 'Repositórios de programas', 'Usuários']);
  });
});

describe('item ativo único (T-0159 + Fase ERP-1D)', () => {
  const hrefs = ['/', ...entradasPlataforma().map((f) => f.href), '/empresa/dados-cadastrais', '/empresa/integracao', '/empresa/licencas', '/cadastros/produtos'];
  it('Empresas (lista e nova) marca "Empresas"; Empresa/* marca o item canônico; Meu perfil não marca nenhum', () => {
    expect(ativoDoMenu('/plataforma', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas/nova', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/empresa/dados-cadastrais', hrefs)).toBe('/empresa/dados-cadastrais');
    expect(ativoDoMenu('/empresa/integracao', hrefs)).toBe('/empresa/integracao');
    expect(ativoDoMenu('/empresa/licencas', hrefs)).toBe('/empresa/licencas');
    expect(ativoDoMenu('/plataforma/acesso', hrefs)).toBe('/plataforma/acesso');
    expect(ativoDoMenu('/plataforma/acesso/novo', hrefs)).toBe('/plataforma/acesso'); // cadastro e edição pertencem a "Usuários"
    expect(ativoDoMenu('/plataforma/acesso/auditoria', hrefs)).toBe('/plataforma/acesso/auditoria');
    expect(ativoDoMenu('/plataforma/notificacoes', hrefs)).toBe('/plataforma/notificacoes');
    expect(ativoDoMenu('/plataforma/programas', hrefs)).toBe('/plataforma/programas');
    expect(ativoDoMenu('/perfil', hrefs)).toBeUndefined();
    expect(ativoDoMenu('/cadastros/produtos', hrefs)).toBe('/cadastros/produtos');
  });
});
