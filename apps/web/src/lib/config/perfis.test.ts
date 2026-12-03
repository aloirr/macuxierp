import { MATRIZ_PADRAO_PLATAFORMA, paresTravadosPlataforma, type PerfilPlataformaMatriz } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { assuntoComFixo, diferencaMatriz, LINHAS_MATRIZ, parFixo, verboSeAplica } from './perfis';

const analista: PerfilPlataformaMatriz = {
  perfil: 'consulta_equipe',
  permissoes: structuredClone(MATRIZ_PADRAO_PLATAFORMA.consulta_equipe),
  travados: paresTravadosPlataforma('consulta_equipe'),
};
const admin: PerfilPlataformaMatriz = { perfil: 'administrador', permissoes: structuredClone(MATRIZ_PADRAO_PLATAFORMA.administrador), travados: [] };

describe('tela Perfis (T-0165, RN-CORE-55)', () => {
  it('as linhas seguem a ordem alfabética do menu, com "Perfis" no meio', () => {
    expect(LINHAS_MATRIZ.map((l) => l.rotulo)).toEqual(['Auditoria', 'Empresas', 'Integração', 'Notificações', 'Perfis', 'Usuários da plataforma', 'Usuários dos clientes']);
  });
  it('"—" onde o verbo não se aplica (Auditoria só ver; Integração sem criar e inativar; Notificações só sem inativar, porque publicar mapeia para criar no SDK)', () => {
    expect(['ver', 'criar', 'editar', 'inativar'].map((v) => verboSeAplica('auditoria', v as 'ver'))).toEqual([true, false, false, false]);
    expect(['ver', 'criar', 'editar', 'inativar'].map((v) => verboSeAplica('integracao', v as 'ver'))).toEqual([true, false, true, false]);
    expect(['ver', 'criar', 'editar', 'inativar'].map((v) => verboSeAplica('notificacoes', v as 'ver'))).toEqual([true, true, true, false]);
    expect(['ver', 'criar', 'editar', 'inativar'].map((v) => verboSeAplica('empresas', v as 'ver'))).toEqual([true, true, true, true]);
  });
  it('pares fixos: os travados do Analista (D3) e o "ver" de Usuários da plataforma; só essa linha leva o selo "Fixo"', () => {
    expect(parFixo(analista, 'usuarios_plataforma', 'criar')).toBe(true);
    expect(parFixo(analista, 'usuarios_plataforma', 'ver')).toBe(true);
    expect(parFixo(admin, 'usuarios_plataforma', 'ver')).toBe(true);
    expect(parFixo(admin, 'usuarios_plataforma', 'criar')).toBe(false);
    expect(parFixo(analista, 'empresas', 'criar')).toBe(false);
    expect(assuntoComFixo(analista, 'usuarios_plataforma')).toBe(true);
    expect(assuntoComFixo(analista, 'usuarios_clientes')).toBe(false);
  });
  it('a diferença manda só os pares que mudaram; sem mudança, nada; par fixo e que não se aplica nunca vão', () => {
    expect(diferencaMatriz(analista, analista.permissoes)).toBeNull();
    const nova = structuredClone(analista.permissoes);
    nova.empresas.criar = true;
    nova.usuarios_clientes.inativar = false;
    nova.usuarios_plataforma.criar = true; // travado: ignorado
    nova.auditoria.editar = true; // não se aplica: ignorado
    expect(diferencaMatriz(analista, nova)).toEqual({ perfil: 'consulta_equipe', permissoes: { empresas: { criar: true }, usuarios_clientes: { inativar: false } } });
  });
  it('Notificações × Criar (publicar) é par comum: o SDK não o trava e o Master pode restringir, então vai no PUT (decisão do gerente sênior)', () => {
    expect(parFixo(analista, 'notificacoes', 'criar')).toBe(false);
    expect(parFixo(admin, 'notificacoes', 'criar')).toBe(false);
    const nova = structuredClone(admin.permissoes);
    nova.notificacoes.criar = false;
    expect(diferencaMatriz(admin, nova)).toEqual({ perfil: 'administrador', permissoes: { notificacoes: { criar: false } } });
  });
});
