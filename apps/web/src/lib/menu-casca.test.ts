import { describe, expect, it } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import { EU_FALSO_TODOS } from './falso';
import { SLUG_EMPRESA_EQUIPE, ehEmpresaEquipe, montarMenuCasca } from './menu-casca';
import { montarTrilha } from './trilha';

const PERFIS: Perfil[] = ['administrador', 'gerente', 'faturista', 'vendedor'];
const monta = (slug: string, acessoConfig: boolean, perfil: Perfil = 'administrador', filtroPlataforma?: Parameters<typeof montarMenuCasca>[0]['filtroPlataforma']) =>
  montarMenuCasca({ perfil, empresa: { slug }, modulos: EU_FALSO_TODOS.modulos, acessoConfig, filtroPlataforma });
const ids = (slug: string, acessoConfig: boolean, perfil?: Perfil, filtro?: Parameters<typeof monta>[3]) => monta(slug, acessoConfig, perfil, filtro).grupos.map((g) => g.id);

describe('montarMenuCasca: perfil × empresa (ADR 0012 §2-B.2, TST-0016)', () => {
  it('a constante da empresa da equipe é macuxifdv', () => expect(SLUG_EMPRESA_EQUIPE).toBe('macuxifdv'));

  it('equipe com acesso_config: SÓ o grupo Plataforma, em todo perfil do BKO', () => {
    for (const perfil of PERFIS) expect(ids('macuxifdv', true, perfil), perfil).toEqual(['plataforma']);
  });
  it('equipe no portal: só Plataforma, filtrada pelo EuPlataforma (consulta_equipe vê Usuários e Repositórios de programas)', () => {
    const { grupos } = monta('macuxifdv', true, 'administrador', { permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' });
    expect(grupos.map((g) => g.id)).toEqual(['plataforma']);
    expect((grupos[0]!.entradas ?? []).map((f) => f.rotulo)).toEqual(['Repositórios de programas', 'Usuários']);
  });
  it('equipe sem acesso_config: menu do perfil, sem Plataforma', () => {
    const g = ids('macuxifdv', false);
    expect(g).not.toContain('plataforma');
    expect(g).toContain('cadastros');
  });
  it('cliente, com e sem acesso_config: nunca o grupo Plataforma (e o menu do perfil segue inteiro)', () => {
    for (const acesso of [false, true]) for (const perfil of PERFIS) {
      const g = ids('demo', acesso, perfil);
      expect(g, `${perfil}/${acesso}`).not.toContain('plataforma');
    }
    expect(ids('demo', true)).toEqual(ids('demo', false));
    expect(ids('demo', true)).toContain('cadastros');
  });
  it('cliente com filtro de plataforma também não vê Plataforma', () => {
    expect(ids('demo', true, 'administrador', { permissoes: [], perfil: 'superadmin' })).not.toContain('plataforma');
  });
  it('slug com espaços e maiúsculas conta como equipe', () => {
    expect(ehEmpresaEquipe({ slug: ' MacuxiFDV ' })).toBe(true);
    expect(ids(' MacuxiFDV ', true)).toEqual(['plataforma']);
    expect(ehEmpresaEquipe({ slug: 'macuxifdv2' })).toBe(false);
  });
  it('as telas fora do menu seguem as do perfil no BKO e incluem o detalhe de Empresas na Plataforma', () => {
    expect(monta('macuxifdv', false).fora).toEqual(monta('demo', false).fora);
    expect(monta('demo', true).fora).toEqual(monta('demo', false).fora);
    const { grupos, fora } = monta('macuxifdv', true);
    expect(montarTrilha('/plataforma/empresas/11111111-1111-4111-8111-111111111111', grupos, fora)).toEqual([
      { rotulo: 'Plataforma', href: '/plataforma/acesso/auditoria' },
      { rotulo: 'Empresas', href: '/plataforma' },
      { rotulo: 'Dados cadastrais' },
    ]);
    expect(montarTrilha('/plataforma/empresas/nova', grupos, fora)).toEqual([
      { rotulo: 'Plataforma', href: '/plataforma/acesso/auditoria' },
      { rotulo: 'Empresas', href: '/plataforma' },
      { rotulo: 'Criar empresa' },
    ]);
  });

  it('portal com empresa ativa: exibe grupo Empresa (Dados cadastrais, Integração, Licenças) acima de Plataforma, sem duplicar Integração', async () => {
    const { ativoDoMenu } = await import('./menu');
    const empId = '11111111-1111-4111-8111-111111111111';
    const { grupos, fora } = montarMenuCasca({
      perfil: 'administrador',
      empresa: { slug: 'macuxifdv' },
      modulos: EU_FALSO_TODOS.modulos,
      acessoConfig: true,
      filtroPlataforma: { permissoes: undefined, perfil: 'superadmin' },
      empresaAtivaPlataforma: { id: empId },
    });
    expect(grupos.map((g) => g.id)).toEqual(['empresa', 'plataforma']);
    expect(grupos[0]!.nome).toBe('Empresa');
    expect(grupos[0]!.itens).toEqual([
      { rotulo: 'Dados cadastrais', href: `/plataforma/empresas/${empId}` },
      { rotulo: 'Integração', href: '/plataforma/integracoes' },
      { rotulo: 'Licenças', href: '/plataforma/licencas' },
    ]);
    const rotulosPlataforma = (grupos[1]!.entradas ?? []).map((f) => f.rotulo);
    expect(rotulosPlataforma).toEqual([
      'Assistente IA',
      'Auditoria',
      'Banco de Dados',
      'E-mail',
      'Empresas',
      'Notificações',
      'Perfis',
      'Repositórios de programas',
      'Usuários',
    ]);
    expect(rotulosPlataforma).not.toContain('Integração');

    const hrefs = ['/', ...grupos.flatMap((g) => g.itens.map((i) => i.href))];
    expect(ativoDoMenu(`/plataforma/empresas/${empId}`, hrefs)).toBe(`/plataforma/empresas/${empId}`);
    expect(ativoDoMenu('/plataforma/licencas', hrefs)).toBe('/plataforma/licencas');
    expect(ativoDoMenu('/plataforma/integracoes', hrefs)).toBe('/plataforma/integracoes');
    expect(ativoDoMenu('/plataforma', hrefs)).toBe('/plataforma');
    expect(ativoDoMenu('/plataforma/empresas/22222222-2222-4222-8222-222222222222', hrefs)).toBe('/plataforma');

    expect(montarTrilha('/plataforma/licencas', grupos, fora)).toEqual([
      { rotulo: 'Empresa', href: `/plataforma/empresas/${empId}` },
      { rotulo: 'Licenças' },
    ]);
    expect(montarTrilha(`/plataforma/empresas/${empId}`, grupos, fora)).toEqual([
      { rotulo: 'Empresa' },
      { rotulo: 'Dados cadastrais' },
    ]);
  });

  it('portal com consulta_equipe (sem permissão de empresas/integrações) não exibe grupo Empresa mesmo com empresa ativa', () => {
    const { grupos } = montarMenuCasca({
      perfil: 'administrador',
      empresa: { slug: 'macuxifdv' },
      modulos: EU_FALSO_TODOS.modulos,
      acessoConfig: true,
      filtroPlataforma: { permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' },
      empresaAtivaPlataforma: { id: '11111111-1111-4111-8111-111111111111' },
    });
    expect(grupos.map((g) => g.id)).toEqual(['plataforma']);
  });
});
