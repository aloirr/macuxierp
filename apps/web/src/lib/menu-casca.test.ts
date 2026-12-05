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
});
