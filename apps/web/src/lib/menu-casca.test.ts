import { describe, expect, it } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import { EU_FALSO_TODOS } from './falso';
import { SLUG_EMPRESA_EQUIPE, ehEmpresaEquipe, montarMenuCasca } from './menu-casca';
import { montarTrilha } from './trilha';

const PERFIS: Perfil[] = ['administrador', 'gerente', 'faturista', 'vendedor'];
const monta = (slug: string, acessoConfig: boolean, perfil: Perfil = 'administrador', filtroPlataforma?: Parameters<typeof montarMenuCasca>[0]['filtroPlataforma']) =>
  montarMenuCasca({ perfil, empresa: { slug }, modulos: EU_FALSO_TODOS.modulos, acessoConfig, filtroPlataforma });
const ids = (slug: string, acessoConfig: boolean, perfil?: Perfil, filtro?: Parameters<typeof monta>[3]) => monta(slug, acessoConfig, perfil, filtro).grupos.map((g) => g.id);

describe('montarMenuCasca: menu modular unificado por perfil × empresa (Fase ERP-1C)', () => {
  it('a constante da empresa da equipe é macuxifdv', () => expect(SLUG_EMPRESA_EQUIPE).toBe('macuxifdv'));

  it('equipe com acesso_config no BKO mantém os módulos licenciados do perfil + grupo Plataforma (sem suprimir módulos)', () => {
    for (const perfil of PERFIS) {
      const g = ids('macuxifdv', true, perfil);
      expect(g, perfil).toContain('plataforma');
      expect(g, perfil).toContain('cadastros');
    }
    expect(ids('macuxifdv', true, 'administrador')).toEqual(['acesso', 'cadastros', 'empresa', 'faturamento', 'parametros', 'plataforma', 'vendas']);
  });
  it('Superadmin com empresa cliente ativa (filtroPlataforma): mostra TODOS os módulos licenciados da empresa ativa + grupo Plataforma filtrado', () => {
    const { grupos } = montarMenuCasca({
      perfil: 'administrador',
      empresa: { slug: 'acme-cliente' },
      modulos: EU_FALSO_TODOS.modulos,
      acessoConfig: true,
      filtroPlataforma: { permissoes: undefined, perfil: 'superadmin' },
      empresaAtivaPlataforma: { id: '11111111-1111-4111-8111-111111111111' },
    });
    expect(grupos.map((g) => g.id)).toEqual(['acesso', 'cadastros', 'empresa', 'faturamento', 'parametros', 'plataforma', 'vendas']);
    const empresa = grupos.find((g) => g.id === 'empresa')!;
    expect(empresa.itens).toEqual([
      { rotulo: 'Dados cadastrais', href: '/empresa/dados-cadastrais' },
      { rotulo: 'Integração', href: '/empresa/integracao' },
      { rotulo: 'Licenças', href: '/empresa/licencas' },
    ]);
    const plat = grupos.find((g) => g.id === 'plataforma')!;
    expect((plat.entradas ?? []).map((f) => f.rotulo)).toEqual([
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
    expect((plat.entradas ?? []).map((f) => f.rotulo)).not.toContain('E-mail (SMTP)');
    expect(JSON.stringify(grupos)).not.toMatch(/\/plataforma\/(empresas\/|licencas|integracoes)/);
  });
  it('Superadmin com permissão plataforma.integracoes vê Empresa › Integração mesmo quando o módulo integracao-fdv não está licenciado', () => {
    const semFdv = EU_FALSO_TODOS.modulos.filter((m) => m.id !== 'integracao-fdv');
    const { grupos } = montarMenuCasca({
      perfil: 'administrador',
      empresa: { slug: 'acme-cliente' },
      modulos: semFdv,
      acessoConfig: true,
      filtroPlataforma: { permissoes: ['plataforma.empresas', 'plataforma.integracoes'], perfil: 'superadmin' },
    });
    expect(grupos.find((g) => g.id === 'empresa')?.itens).toEqual([
      { rotulo: 'Dados cadastrais', href: '/empresa/dados-cadastrais' },
      { rotulo: 'Integração', href: '/empresa/integracao' },
      { rotulo: 'Licenças', href: '/empresa/licencas' },
    ]);
  });
  it('Superadmin com consulta_equipe (perfil leitura + permissão plataforma.acesso): vê módulos de leitura da empresa ativa + Plataforma filtrada', () => {
    const { grupos } = monta('acme-cliente', true, 'leitura', { permissoes: ['plataforma.acesso'], perfil: 'consulta_equipe' });
    expect(grupos.map((g) => g.id)).toContain('plataforma');
    expect(grupos.map((g) => g.id)).toContain('cadastros');
    expect(grupos.map((g) => g.id)).not.toContain('acesso');
    const plat = grupos.find((g) => g.id === 'plataforma')!;
    expect((plat.entradas ?? []).map((f) => f.rotulo)).toEqual(['Contas', 'Repositórios de programas', 'Usuários']);
  });
  it('Superadmin sem nenhuma empresa cadastrada (semEmpresaAtiva: true): exibe apenas o grupo Plataforma', () => {
    const { grupos } = montarMenuCasca({
      perfil: 'leitura',
      empresa: { slug: SLUG_EMPRESA_EQUIPE },
      modulos: [],
      acessoConfig: true,
      filtroPlataforma: { permissoes: ['plataforma.empresas', 'plataforma.acesso'], perfil: 'administrador' },
      empresaAtivaPlataforma: null,
      semEmpresaAtiva: true,
    });
    expect(grupos.map((g) => g.id)).toEqual(['plataforma']);
  });
  it('equipe sem acesso_config: menu do perfil, sem Plataforma', () => {
    const g = ids('macuxifdv', false);
    expect(g).not.toContain('plataforma');
    expect(g).toContain('cadastros');
  });
  it('usuário comum de cliente (sem mx_config / filtroPlataforma): nunca vê o grupo Plataforma (e o menu do perfil segue inteiro)', () => {
    for (const acesso of [false, true]) for (const perfil of PERFIS) {
      const g = ids('demo', acesso, perfil);
      expect(g, `${perfil}/${acesso}`).not.toContain('plataforma');
    }
    expect(ids('demo', true)).toEqual(ids('demo', false));
    expect(ids('demo', true)).toContain('cadastros');
  });
  it('sem acesso_config, mesmo com filtroPlataforma presente, nunca exibe Plataforma', () => {
    expect(ids('demo', false, 'administrador', { permissoes: ['plataforma.empresas'], perfil: 'superadmin' })).not.toContain('plataforma');
  });
  it('slug com espaços e maiúsculas conta como equipe', () => {
    expect(ehEmpresaEquipe({ slug: ' MacuxiFDV ' })).toBe(true);
    expect(ids(' MacuxiFDV ', true)).toContain('plataforma');
    expect(ehEmpresaEquipe({ slug: 'macuxifdv2' })).toBe(false);
  });
  it('as telas fora do menu seguem as do perfil no BKO e incluem Criar empresa na Plataforma; Dados cadastrais/Licenças/Integração usam trilha de Empresa', () => {
    expect(monta('macuxifdv', false).fora).toEqual(monta('demo', false).fora);
    expect(monta('demo', true).fora).toEqual(monta('demo', false).fora);
    const { grupos, fora } = monta('macuxifdv', true);
    expect(montarTrilha('/empresa/dados-cadastrais', grupos, fora)).toEqual([
      { rotulo: 'Empresa' },
      { rotulo: 'Dados cadastrais' },
    ]);
    expect(montarTrilha('/empresa/licencas', grupos, fora)).toEqual([
      { rotulo: 'Empresa', href: '/empresa/dados-cadastrais' },
      { rotulo: 'Licenças' },
    ]);
    expect(montarTrilha('/empresa/integracao', grupos, fora)).toEqual([
      { rotulo: 'Empresa', href: '/empresa/dados-cadastrais' },
      { rotulo: 'Integração' },
    ]);
    expect(montarTrilha('/plataforma/empresas/nova', grupos, fora)).toEqual([
      { rotulo: 'Plataforma', href: '/plataforma/acesso/auditoria' },
      { rotulo: 'Empresas', href: '/plataforma' },
      { rotulo: 'Criar empresa' },
    ]);
  });
});
