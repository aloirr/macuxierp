import { describe, expect, it } from 'vitest';
import * as sdk from './index';
import { EuPlataforma, PERMISSOES_PLATAFORMA, PERMISSOES_SUPERADMIN } from './portal-config';
import { CAMINHOS_EQUIPE_PLATAFORMA, EquipeMacuxi, LIMITE_EQUIPE, ROTULO_SITUACAO_EQUIPE, SITUACOES_EQUIPE, usuarioEquipeDaLinha, UsuarioEquipe, veEmailDaEquipe } from './portal-equipe';

const AGORA = new Date('2026-11-28T15:00:00.000Z'); // sessao_expira_em do EuPlataforma
const usuario = {
  id: '44444444-4444-4444-8444-444444444444',
  nome: 'Operação',
  email: 'ops@exemplo.com',
  situacao: 'ativo',
  ultimo_acesso_em: '2026-11-28T14:00:00.000Z',
};

describe('equipe Macuxi ERP no /config (T-0140, v0.3.33)', () => {
  it('caminho relativo a /v1/plataforma e exportado pelo índice do SDK', () => {
    expect(CAMINHOS_EQUIPE_PLATAFORMA.listar).toBe('/equipe');
    expect(Object.isFrozen(CAMINHOS_EQUIPE_PLATAFORMA) && Object.isFrozen(ROTULO_SITUACAO_EQUIPE)).toBe(true);
    expect(sdk.EquipeMacuxi).toBe(EquipeMacuxi);
    expect(Object.keys(ROTULO_SITUACAO_EQUIPE)).toEqual([...SITUACOES_EQUIPE]);
  });

  it('UsuarioEquipe: e-mail normalizado, último acesso nulo = nunca entrou, campo a mais (hash) não passa', () => {
    expect(UsuarioEquipe.parse({ ...usuario, email: ' Ops@Exemplo.com ' }).email).toBe('ops@exemplo.com');
    expect(UsuarioEquipe.parse({ ...usuario, ultimo_acesso_em: null }).ultimo_acesso_em).toBeNull();
    expect(UsuarioEquipe.parse({ ...usuario, senha_hash: 'x' })).not.toHaveProperty('senha_hash');
    expect(() => UsuarioEquipe.parse({ ...usuario, situacao: 'travado' })).toThrow();
    expect(() => UsuarioEquipe.parse({ ...usuario, ultimo_acesso_em: '28/11/2026' })).toThrow();
    expect(() => UsuarioEquipe.parse({ ...usuario, id: 'x' })).toThrow();
  });

  it('nunca senha, hash, temporária, segredo nem MFA; e-mail só para o perfil superadmin; sem flag de "em breve"', () => {
    const linha = { id: usuario.id, nome: 'Operação', email: 'ops@exemplo.com', situacao: 'ativo', ultimo_acesso: null };
    const comSegredos = { ...linha, senha_hash: 'h', senha_temporaria_hash: 't', totp_segredo: 's', mfa: true };
    const parsed = UsuarioEquipe.parse({ ...usuarioEquipeDaLinha(comSegredos, { verEmail: true }), ...comSegredos, email: 'ops@exemplo.com', situacao: 'ativo' });
    expect(Object.keys(parsed).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso_em']);
    expect(Object.keys(UsuarioEquipe.shape).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso_em']);
    expect(usuarioEquipeDaLinha(comSegredos, { verEmail: true })).toEqual({ id: usuario.id, nome: 'Operação', email: 'ops@exemplo.com', situacao: 'ativo', ultimo_acesso_em: null });
    expect(usuarioEquipeDaLinha(comSegredos, { verEmail: false })).not.toHaveProperty('email');
    expect(UsuarioEquipe.parse(usuarioEquipeDaLinha(linha, { verEmail: false }))).not.toHaveProperty('email');
    expect(veEmailDaEquipe('superadmin')).toBe(true);
    for (const outro of ['suporte', 'implantacao', 'financeiro', '']) expect(veEmailDaEquipe(outro)).toBe(false);
    expect(Object.keys(EquipeMacuxi.shape)).toEqual(['usuarios']);
  });

  it('revisão v0.3.33: e-mail antigo fora do EmailUsuario sai omitido só naquela linha, e a lista segue válida', () => {
    const boa = { id: usuario.id, nome: 'Operação', email: 'Ops@Exemplo.com', situacao: 'ativo', ultimo_acesso: null };
    const antiga = { ...boa, id: '55555555-5555-4555-8555-555555555555', email: 'sem-arroba' };
    const lista = EquipeMacuxi.parse({ usuarios: [boa, antiga].map((l) => usuarioEquipeDaLinha(l, { verEmail: true })) });
    expect(lista.usuarios[0]!.email).toBe('ops@exemplo.com');
    expect(lista.usuarios[1]).not.toHaveProperty('email');
    expect(lista.usuarios[1]!.id).toBe(antiga.id);
  });

  it(`EquipeMacuxi: até ${LIMITE_EQUIPE} usuários`, () => {
    expect(EquipeMacuxi.parse({ usuarios: [] }).usuarios).toEqual([]);
    expect(() => EquipeMacuxi.parse({ usuarios: Array.from({ length: LIMITE_EQUIPE + 1 }, () => usuario) })).toThrow();
  });

  it('situação no vocabulário da 0092 (o da 0078 mais troca_de_senha); último acesso vira ISO UTC', () => {
    expect([...SITUACOES_EQUIPE]).toEqual(['ativo', 'troca_de_senha', 'bloqueado', 'inativo']);
    for (const situacao of SITUACOES_EQUIPE) expect(UsuarioEquipe.parse({ ...usuario, situacao }).situacao).toBe(situacao);
    expect(ROTULO_SITUACAO_EQUIPE.troca_de_senha).toBe('Troca de senha pendente');
    const linha = { id: usuario.id, nome: 'Operação', email: 'ops@exemplo.com', situacao: 'bloqueado', ultimo_acesso: new Date('2026-11-28T14:00:00Z') };
    expect(usuarioEquipeDaLinha(linha, { verEmail: true }).ultimo_acesso_em).toBe('2026-11-28T14:00:00.000Z');
    expect(usuarioEquipeDaLinha({ ...linha, ultimo_acesso: '2026-11-28T14:00:00+00:00' }, { verEmail: true }).ultimo_acesso_em).toBe('2026-11-28T14:00:00.000Z');
    expect(() => EquipeMacuxi.parse({ usuarios: [usuarioEquipeDaLinha({ ...linha, situacao: 'excluido' }, { verEmail: true })] })).toThrow();
  });

  it('EuPlataforma.permissoes: opcional (API anterior), só as três do portal; todo superadmin tem as três', () => {
    const eu = { superadmin: { id: usuario.id, nome: 'Operação' }, deve_trocar_senha: false, sessao_expira_em: AGORA.toISOString() };
    expect(EuPlataforma.parse(eu)).not.toHaveProperty('permissoes');
    expect(EuPlataforma.parse({ ...eu, permissoes: PERMISSOES_SUPERADMIN }).permissoes).toEqual(['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso']);
    expect(() => EuPlataforma.parse({ ...eu, permissoes: ['plataforma.tudo'] })).toThrow();
    expect(PERMISSOES_SUPERADMIN).toEqual([...PERMISSOES_PLATAFORMA]);
    expect(Object.isFrozen(PERMISSOES_SUPERADMIN)).toBe(true);
  });
});
