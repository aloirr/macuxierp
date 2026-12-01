import { describe, expect, it } from 'vitest';
import { agruparMenu } from '../grupos-menu';
import { ativoDoMenu } from '../menu';
import { compararTexto } from '../ordem';
import { entradasPlataforma, folhasPlataforma, mostraAcesso, mostraAuditoria, mostraEmpresas, mostraIntegracoes } from './menu-config';

const rotulos = (e: readonly { rotulo: string }[]) => e.map((x) => x.rotulo);

describe('grupo Plataforma, fonte única (T-0159)', () => {
  it('sem filtro (menu do BKO): Empresas, Equipe Macuxi (Auditoria, Usuários), Integração, Notificações, em ordem alfabética e sem nível "Macuxi FDV"', () => {
    const e = entradasPlataforma();
    expect(rotulos(e)).toEqual(['Empresas', 'Equipe Macuxi', 'Integração', 'Notificações']);
    expect(rotulos(e)).toEqual([...rotulos(e)].sort(compararTexto));
    const equipe = e.find((x) => x.tipo === 'sub');
    expect(equipe?.tipo === 'sub' && rotulos(equipe.itens)).toEqual(['Auditoria', 'Usuários']);
    expect(JSON.stringify(e)).not.toMatch(/Macuxi FDV|Macuxi ERP|Integrações/);
  });
  it('todo href do menu tem tela (sem item órfão)', () => {
    expect(folhasPlataforma(entradasPlataforma()).map((f) => f.href)).toEqual([
      '/plataforma', '/plataforma/acesso/auditoria', '/plataforma/acesso', '/plataforma/integracoes/fdv', '/plataforma/notificacoes',
    ]);
  });
  it('a Consulta de equipe só vê Equipe Macuxi > Usuários; o superadmin vê tudo; sem permissões (API anterior) vê o que tem tela, sem Auditoria e Notificações', () => {
    const consulta = entradasPlataforma({ permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' });
    expect(rotulos(consulta)).toEqual(['Equipe Macuxi']);
    expect(consulta[0]?.tipo === 'sub' && rotulos(consulta[0].itens)).toEqual(['Usuários']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: 'superadmin' }))).toEqual(['Empresas', 'Equipe Macuxi', 'Integração', 'Notificações']);
    expect(rotulos(entradasPlataforma({ permissoes: undefined, perfil: undefined }))).toEqual(['Empresas', 'Equipe Macuxi', 'Integração']);
  });
  it('permissões: Empresas, Integração e Acesso pela permissão; Auditoria e Notificações só para o Administrador', () => {
    expect([mostraEmpresas(['plataforma.acesso']), mostraIntegracoes(['plataforma.acesso']), mostraAcesso(['plataforma.acesso'])]).toEqual([false, false, true]);
    expect([mostraEmpresas(undefined), mostraIntegracoes(undefined), mostraAcesso(undefined)]).toEqual([true, true, true]);
    expect(mostraAuditoria('superadmin')).toBe(true);
    expect(mostraAuditoria('consulta_equipe')).toBe(false);
    expect(mostraAuditoria(undefined)).toBe(false);
  });
  it('sem acesso_config não há grupo Plataforma; com ele, o grupo entra em ordem alfabética (entre Parâmetros e Vendas) e o filtro do portal vale no lugar do true', () => {
    expect(agruparMenu([], 'administrador').map((g) => g.id)).not.toContain('plataforma');
    expect(agruparMenu([], 'administrador', undefined, false).map((g) => g.id)).not.toContain('plataforma');
    expect(agruparMenu([], 'administrador', undefined, true).map((g) => g.nome)).toContain('Plataforma');
    const filtrado = agruparMenu([], 'administrador', undefined, { permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' }).filter((g) => g.id === 'plataforma');
    expect(filtrado[0]?.itens.map((i) => i.rotulo)).toEqual(['Usuários']);
  });
});

describe('item ativo único (T-0159)', () => {
  const hrefs = ['/', ...folhasPlataforma(entradasPlataforma()).map((f) => f.href), '/cadastros/produtos'];
  it('Empresas (lista, ficha e nova) marca "Empresas"; os demais itens marcam o próprio; Meu perfil não marca nenhum', () => {
    expect(ativoDoMenu('/plataforma', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas/abc', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas/nova', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/integracoes/fdv', hrefs)).toBe('/plataforma/integracoes/fdv');
    expect(ativoDoMenu('/plataforma/acesso', hrefs)).toBe('/plataforma/acesso');
    expect(ativoDoMenu('/plataforma/acesso/novo', hrefs)).toBe('/plataforma/acesso'); // cadastro e edição pertencem a "Usuários"
    expect(ativoDoMenu('/plataforma/acesso/auditoria', hrefs)).toBe('/plataforma/acesso/auditoria');
    expect(ativoDoMenu('/plataforma/notificacoes', hrefs)).toBe('/plataforma/notificacoes');
    expect(ativoDoMenu('/plataforma/perfil', hrefs)).toBeUndefined();
    expect(ativoDoMenu('/cadastros/produtos', hrefs)).toBe('/cadastros/produtos');
  });
});
