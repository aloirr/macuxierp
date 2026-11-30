import { describe, expect, it } from 'vitest';
import * as sdk from './index';
import { ACOES_PLATAFORMA, permiteAcaoPlataforma } from './plataforma-rotas';
import { EuPlataforma, PERMISSOES_PLATAFORMA, PERMISSOES_SUPERADMIN, permissoesDoPerfilPlataforma } from './portal-config';
import {
  AuditoriaEquipe,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CriarUsuarioEquipeEntrada,
  CriarUsuarioEquipeResposta,
  EditarUsuarioEquipeEntrada,
  EquipeMacuxi,
  LIMITE_AUDITORIA_EQUIPE,
  ROTULO_SITUACAO_EQUIPE,
  SITUACOES_EQUIPE,
  SituacaoUsuarioEquipeEntrada,
  usuarioEquipeDaLinha,
  UsuarioEquipe,
  veEmailDaEquipe,
} from './portal-equipe';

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

  it('matriz da T-0140-B: os dois perfis veem o e-mail; só o superadmin vê o perfil dos membros', () => {
    expect(sdk.veEmailDaEquipe).toBe(veEmailDaEquipe);
    expect(veEmailDaEquipe('superadmin')).toBe(true);
    expect(veEmailDaEquipe('consulta_equipe')).toBe(true);
    expect(veEmailDaEquipe('administrador')).toBe(false);
    expect(sdk.vePerfilDaEquipe('superadmin')).toBe(true);
    expect(sdk.vePerfilDaEquipe('consulta_equipe')).toBe(false);
  });

  it('RD-2459: "é Administrador" e "vê auditoria" derivam de permiteAcaoPlataforma (fonte única da API e da web)', () => {
    for (const perfil of ['superadmin', 'consulta_equipe'] as const) {
      const todasEscritas = sdk.ACOES_MUTACAO_EQUIPE.every((a) => permiteAcaoPlataforma(perfil, a));
      expect(sdk.gereEquipePlataforma(perfil)).toBe(todasEscritas);
      expect(sdk.vePerfilDaEquipe(perfil)).toBe(todasEscritas);
      expect(sdk.veAuditoriaEquipe(perfil)).toBe(permiteAcaoPlataforma(perfil, 'plataforma.equipe.auditoria'));
    }
    expect([sdk.gereEquipePlataforma('superadmin'), sdk.veAuditoriaEquipe('superadmin')]).toEqual([true, true]);
    expect([sdk.gereEquipePlataforma('consulta_equipe'), sdk.veAuditoriaEquipe('consulta_equipe')]).toEqual([false, false]);
  });

  it('W2: e-mail em uso na equipe e reenvio da Idempotency-Key têm códigos próprios (detalhes.codigo), exportados pelo SDK', () => {
    expect(sdk.CODIGO_EMAIL_EQUIPE_EM_USO).toBe('email_equipe_em_uso');
    expect(new Set([sdk.CODIGO_EMAIL_EQUIPE_EM_USO, sdk.CODIGO_EMAIL_EM_USO, ...Object.values(sdk.CODIGOS_IDEMPOTENCIA)]).size).toBe(5);
    expect(sdk.corpoErroApi(sdk.erroIdempotencia('jaAtendido'))).toEqual({
      codigo: 'CONFLITO',
      mensagem: sdk.MENSAGENS_IDEMPOTENCIA.jaAtendido,
      detalhes: { codigo: sdk.CODIGOS_IDEMPOTENCIA.jaAtendido },
    });
    expect(sdk.ehConflitoIdempotencia(409, { codigo: sdk.CODIGOS_IDEMPOTENCIA.jaAtendido })).toBe(true);
    expect(sdk.ehConflitoIdempotencia(409, { codigo: sdk.CODIGO_EMAIL_EQUIPE_EM_USO })).toBe(false);
    expect(sdk.ehEmailEquipeEmUso(409, { codigo: sdk.CODIGO_EMAIL_EQUIPE_EM_USO })).toBe(true);
    expect(sdk.ehEmailEquipeEmUso(409, { codigo: sdk.CODIGOS_IDEMPOTENCIA.jaAtendido })).toBe(false);
    expect(sdk.ehEmailEquipeEmUso(422, { codigo: sdk.CODIGO_EMAIL_EQUIPE_EM_USO })).toBe(false);
  });

  it('caminhos da gestão (T-0140-B) relativos a /v1/plataforma, com o :id preenchido', () => {
    expect({ ...CAMINHOS_EQUIPE_PLATAFORMA }).toEqual({
      listar: '/equipe',
      criar: '/equipe',
      editar: '/equipe/:id',
      situacao: '/equipe/:id/situacao',
      auditoria: '/equipe/auditoria',
    });
    const id = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
    expect(sdk.caminhoEquipeComId(CAMINHOS_EQUIPE_PLATAFORMA.situacao, id)).toBe(`/equipe/${id}/situacao`);
  });

  it('UsuarioEquipe: e-mail normalizado, último acesso nulo = nunca entrou, campo a mais (hash) não passa', () => {
    expect(UsuarioEquipe.parse({ ...usuario, email: ' Ops@Exemplo.com ' }).email).toBe('ops@exemplo.com');
    expect(UsuarioEquipe.parse({ ...usuario, ultimo_acesso_em: null }).ultimo_acesso_em).toBeNull();
    expect(UsuarioEquipe.parse({ ...usuario, senha_hash: 'x' })).not.toHaveProperty('senha_hash');
    expect(() => UsuarioEquipe.parse({ ...usuario, situacao: 'travado' })).toThrow();
    expect(() => UsuarioEquipe.parse({ ...usuario, ultimo_acesso_em: '28/11/2026' })).toThrow();
    expect(() => UsuarioEquipe.parse({ ...usuario, id: 'x' })).toThrow();
  });

  it('lista sem credenciais, e-mail para os dois perfis e dados de gestão apenas quando solicitados', () => {
    const linha = { id: usuario.id, nome: 'Operação', email: 'ops@exemplo.com', situacao: 'ativo', ultimo_acesso: null };
    const comSegredos = { ...linha, senha_hash: 'h', senha_temporaria_hash: 't', totp_segredo: 's', mfa: true };
    const parsed = UsuarioEquipe.parse({ ...usuarioEquipeDaLinha(comSegredos, { verEmail: true }), ...comSegredos, email: 'ops@exemplo.com', situacao: 'ativo' });
    expect(Object.keys(parsed).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso_em']);
    expect(Object.keys(UsuarioEquipe.shape).sort()).toEqual(['email', 'id', 'nome', 'perfil', 'situacao', 'ultimo_acesso_em']);
    expect(usuarioEquipeDaLinha(comSegredos, { verEmail: true })).toEqual({ id: usuario.id, nome: 'Operação', email: 'ops@exemplo.com', situacao: 'ativo', ultimo_acesso_em: null });
    expect(usuarioEquipeDaLinha(comSegredos, { verEmail: false })).not.toHaveProperty('email');
    expect(UsuarioEquipe.parse(usuarioEquipeDaLinha(linha, { verEmail: false }))).not.toHaveProperty('email');
    const membro = { ...linha, perfil: 'consulta_equipe' as const };
    expect(usuarioEquipeDaLinha(membro, { verEmail: true })).not.toHaveProperty('perfil');
    expect(usuarioEquipeDaLinha(membro, { verEmail: true, verPerfil: true })).toHaveProperty('perfil', 'consulta_equipe');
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

  it('EquipeMacuxi preserva todos os 501 membros da equipe', () => {
    expect(EquipeMacuxi.parse({ usuarios: [] }).usuarios).toEqual([]);
    const usuarios = Array.from({ length: 501 }, (_, i) => ({
      ...usuario,
      id: `11111111-1111-4111-8111-${String(i + 1).padStart(12, '0')}`,
    }));
    expect(EquipeMacuxi.parse({ usuarios }).usuarios).toEqual(usuarios);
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

describe('T-0140-B — gestão da equipe de plataforma', () => {
  it('Consulta só lista equipe e só navega ao Acesso', () => {
    expect(ACOES_PLATAFORMA.filter((acao) => permiteAcaoPlataforma('consulta_equipe', acao))).toEqual(['plataforma.equipe.ver']);
    expect(ACOES_PLATAFORMA.every((acao) => permiteAcaoPlataforma('superadmin', acao))).toBe(true);
    expect(permissoesDoPerfilPlataforma('consulta_equipe')).toEqual(['plataforma.acesso']);
    expect(permissoesDoPerfilPlataforma('superadmin')).toEqual(PERMISSOES_SUPERADMIN);
    const eu = { superadmin: { id: usuario.id, nome: usuario.nome, perfil: 'consulta_equipe' }, deve_trocar_senha: false, sessao_expira_em: AGORA.toISOString() };
    expect(EuPlataforma.parse(eu).superadmin.perfil).toBe('consulta_equipe');
  });

  it('cadastro aceita só os dois perfis e edição fecha e-mail, credenciais e alterações vazias', () => {
    const cadastro = { nome: ' Operação ', email: ' Ops@Exemplo.com ', perfil: 'consulta_equipe' };
    expect(CriarUsuarioEquipeEntrada.parse(cadastro)).toEqual({ nome: 'Operação', email: 'ops@exemplo.com', perfil: 'consulta_equipe' });
    expect(CriarUsuarioEquipeEntrada.safeParse({ ...cadastro, perfil: 'administrador_tenant' }).success).toBe(false);
    expect(CriarUsuarioEquipeEntrada.safeParse({ ...cadastro, senha: 'informada' }).success).toBe(false);
    expect(EditarUsuarioEquipeEntrada.parse({ perfil: 'superadmin' })).toEqual({ perfil: 'superadmin' });
    expect(EditarUsuarioEquipeEntrada.parse({ nome: ' Novo nome ' })).toEqual({ nome: 'Novo nome' });
    for (const invalido of [{}, { perfil: 'admin' }, { nome: 'Novo nome', email: usuario.email }, { perfil: 'superadmin', senha_hash: 'h' }]) {
      expect(EditarUsuarioEquipeEntrada.safeParse(invalido).success).toBe(false);
    }
    expect(SituacaoUsuarioEquipeEntrada.parse({ ativo: false })).toEqual({ ativo: false });
    expect(SituacaoUsuarioEquipeEntrada.safeParse({ ativo: 'false' }).success).toBe(false);
  });

  it('provisória só integra a resposta de criação e a auditoria projeta somente dados permitidos', () => {
    const membro = { ...usuario, perfil: 'consulta_equipe' };
    const criacao = CriarUsuarioEquipeResposta.parse({ usuario: { ...membro, senha_hash: 'h' }, senha_provisoria: 'x'.repeat(16) });
    expect(criacao).toEqual({ usuario: membro, senha_provisoria: 'x'.repeat(16) });
    expect(UsuarioEquipe.parse({ ...membro, senha_provisoria: 'x'.repeat(16) })).not.toHaveProperty('senha_provisoria');
    const evento = {
      id: usuario.id,
      acao: 'plataforma.equipe.criar',
      ator_id: null,
      alvo_id: usuario.id,
      request_id: 'req-1',
      ocorrido_em: AGORA.toISOString(),
      antes: null,
      depois: { perfil: 'consulta_equipe', ativo: true },
    };
    expect(AuditoriaEquipe.parse({ eventos: [{ ...evento, email: usuario.email, depois: { ...evento.depois, senha_hash: 'h' } }] })).toEqual({ eventos: [evento] });
    expect(AuditoriaEquipe.safeParse({ eventos: Array.from({ length: LIMITE_AUDITORIA_EQUIPE + 1 }, () => evento) }).success).toBe(false);
  });
});
