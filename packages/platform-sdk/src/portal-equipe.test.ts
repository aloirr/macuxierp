import { describe, expect, it } from 'vitest';
import * as sdk from './index';
import { ACOES_PLATAFORMA, permiteAcaoPlataforma } from './plataforma-rotas';
import { EuPlataforma, PERMISSOES_PLATAFORMA, PERMISSOES_SUPERADMIN, permissoesDoPerfilPlataforma } from './portal-config';
import {
  AuditoriaEquipe,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CriarUsuarioEquipeEntrada,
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

  it('RN-CORE-53 (T-0165): os três perfis veem o e-mail; Master e Administrador veem o perfil dos membros', () => {
    expect(sdk.veEmailDaEquipe).toBe(veEmailDaEquipe);
    for (const p of ['superadmin', 'administrador', 'consulta_equipe']) expect(veEmailDaEquipe(p)).toBe(true);
    expect(veEmailDaEquipe('administrador_tenant')).toBe(false);
    expect(sdk.vePerfilDaEquipe('superadmin')).toBe(true);
    expect(sdk.vePerfilDaEquipe('administrador')).toBe(true);
    expect(sdk.vePerfilDaEquipe('consulta_equipe')).toBe(false);
  });

  it('RD-2459: "é Administrador" e "vê auditoria" derivam de permiteAcaoPlataforma (fonte única da API e da web)', () => {
    for (const perfil of ['superadmin', 'administrador', 'consulta_equipe'] as const) {
      const todasEscritas = sdk.ACOES_MUTACAO_EQUIPE.every((a) => permiteAcaoPlataforma(perfil, a));
      expect(sdk.gereEquipePlataforma(perfil)).toBe(todasEscritas);
      expect(sdk.veAuditoriaEquipe(perfil)).toBe(permiteAcaoPlataforma(perfil, 'plataforma.equipe.auditoria'));
    }
    expect([sdk.gereEquipePlataforma('superadmin'), sdk.veAuditoriaEquipe('superadmin')]).toEqual([true, true]);
    expect([sdk.gereEquipePlataforma('administrador'), sdk.veAuditoriaEquipe('administrador')]).toEqual([true, true]);
    // D3 (trava fixa): o Analista nunca gere a equipe, nem com a matriz toda ligada; a auditoria ele vê no padrão
    const tudo = sdk.montarMatrizPlataforma(() => true);
    expect([sdk.gereEquipePlataforma('consulta_equipe', tudo), sdk.veAuditoriaEquipe('consulta_equipe')]).toEqual([false, true]);
    const semAuditoria = { ...sdk.MATRIZ_PADRAO_PLATAFORMA.administrador, auditoria: { ver: false, criar: false, editar: false, inativar: false } };
    expect(sdk.veAuditoriaEquipe('administrador', semAuditoria)).toBe(false);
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
      senhaTemporaria: '/equipe/:id/senha-temporaria',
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
    expect(Object.keys(UsuarioEquipe.shape).sort()).toEqual([
      'data_nascimento',
      'email',
      'email_recuperacao',
      'id',
      'nome',
      'perfil',
      'permanente',
      'situacao',
      'ultimo_acesso_em',
    ]);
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

  it('EuPlataforma.permissoes e matriz: opcionais (API anterior); o Master tem todas as do portal', () => {
    const eu = { superadmin: { id: usuario.id, nome: 'Operação' }, deve_trocar_senha: false, sessao_expira_em: AGORA.toISOString() };
    expect(EuPlataforma.parse(eu)).not.toHaveProperty('permissoes');
    expect(EuPlataforma.parse(eu)).not.toHaveProperty('matriz');
    expect(EuPlataforma.parse({ ...eu, matriz: sdk.MATRIZ_PADRAO_PLATAFORMA.consulta_equipe }).matriz).toEqual(sdk.MATRIZ_PADRAO_PLATAFORMA.consulta_equipe);
    expect(EuPlataforma.parse({ ...eu, permissoes: PERMISSOES_SUPERADMIN }).permissoes).toEqual([
      'plataforma.empresas',
      'plataforma.integracoes',
      'plataforma.acesso',
      'plataforma.auditoria',
      'plataforma.notificacoes',
      'plataforma.perfis',
      'plataforma.banco_dados',
      'plataforma.email',
      'plataforma.ia',
    ]);
    expect(() => EuPlataforma.parse({ ...eu, permissoes: ['plataforma.tudo'] })).toThrow();
    expect(PERMISSOES_SUPERADMIN).toEqual([...PERMISSOES_PLATAFORMA]);
    expect(Object.isFrozen(PERMISSOES_SUPERADMIN)).toBe(true);
  });
});

describe('T-0140-B — gestão da equipe de plataforma', () => {
  it('RN-CORE-55: o Analista, no padrão, vê tudo e gere só os usuários dos clientes; o menu segue a matriz; Perfis só o Master', () => {
    const doAnalista = ACOES_PLATAFORMA.filter((acao) => permiteAcaoPlataforma('consulta_equipe', acao));
    for (const a of doAnalista) {
      const par = sdk.ASSUNTO_DA_ACAO_PLATAFORMA[a];
      expect(par !== null && (par.verbo === 'ver' || par.assunto === 'usuarios_clientes')).toBe(true);
    }
    expect(doAnalista).toContain('plataforma.usuario.criar');
    expect(doAnalista).not.toContain('plataforma.equipe.criar');
    expect(ACOES_PLATAFORMA.every((acao) => permiteAcaoPlataforma('superadmin', acao))).toBe(true);
    expect(permiteAcaoPlataforma('administrador', 'plataforma.perfil.ver')).toBe(false);
    expect(permiteAcaoPlataforma('administrador', 'plataforma.banco.status')).toBe(false);
    expect(permiteAcaoPlataforma('administrador', 'plataforma.email.ver')).toBe(false);
    expect(permiteAcaoPlataforma('administrador', 'plataforma.ia.ver')).toBe(false);
    expect(permissoesDoPerfilPlataforma('consulta_equipe')).toEqual(['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso', 'plataforma.auditoria', 'plataforma.notificacoes']);
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.perfis');
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.banco_dados');
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.email');
    expect(permissoesDoPerfilPlataforma('administrador')).not.toContain('plataforma.ia');
    const semEmpresas = { ...sdk.MATRIZ_PADRAO_PLATAFORMA.consulta_equipe, empresas: { ver: false, criar: false, editar: false, inativar: false } };
    expect(permissoesDoPerfilPlataforma('consulta_equipe', semEmpresas)).not.toContain('plataforma.empresas');
    expect(permissoesDoPerfilPlataforma('superadmin')).toEqual(PERMISSOES_SUPERADMIN);
    const eu = { superadmin: { id: usuario.id, nome: usuario.nome, perfil: 'consulta_equipe' }, deve_trocar_senha: false, sessao_expira_em: AGORA.toISOString() };
    expect(EuPlataforma.parse(eu).superadmin.perfil).toBe('consulta_equipe');
  });

  it('cadastro aceita só os perfis da tela (nunca o Master) e a edição pede a senha de quem edita ao trocar o e-mail', () => {
    const cadastro = { nome: ' Operação ', email: ' Ops@Exemplo.com ', perfil: 'consulta_equipe' };
    expect(CriarUsuarioEquipeEntrada.parse(cadastro)).toEqual({ nome: 'Operação', email: 'ops@exemplo.com', perfil: 'consulta_equipe' });
    expect(CriarUsuarioEquipeEntrada.safeParse({ ...cadastro, perfil: 'administrador_tenant' }).success).toBe(false);
    expect(CriarUsuarioEquipeEntrada.safeParse({ ...cadastro, senha: 'informada' }).success).toBe(false);
    expect(CriarUsuarioEquipeEntrada.safeParse({ ...cadastro, perfil: 'superadmin' }).success).toBe(false);
    expect(EditarUsuarioEquipeEntrada.parse({ perfil: 'administrador' })).toEqual({ perfil: 'administrador' });
    expect(EditarUsuarioEquipeEntrada.parse({ nome: ' Novo nome ' })).toEqual({ nome: 'Novo nome' });
    expect(EditarUsuarioEquipeEntrada.parse({ email: ' Novo@Exemplo.com ', senha_confirmacao: 'minha senha' })).toEqual({ email: 'novo@exemplo.com', senha_confirmacao: 'minha senha' });
    expect(sdk.EditarUsuarioEquipeCorpo.parse({ email: 'novo@exemplo.com' })).toEqual({ email: 'novo@exemplo.com' });
    expect(sdk.EditarUsuarioEquipeCorpo.safeParse({ email: 'novo@exemplo.com', senha_confirmacao: 'x' }).success).toBe(false);
    for (const invalido of [{}, { perfil: 'admin' }, { perfil: 'superadmin' }, { nome: 'Novo nome', email: usuario.email }, { perfil: 'administrador', senha_hash: 'h' }]) {
      expect(EditarUsuarioEquipeEntrada.safeParse(invalido).success).toBe(false);
    }
    expect(SituacaoUsuarioEquipeEntrada.parse({ ativo: false })).toEqual({ ativo: false });
    expect(SituacaoUsuarioEquipeEntrada.safeParse({ ativo: 'false' }).success).toBe(false);
  });

  it('RN-CORE-58: a criação responde email_enviado, sem senha; a auditoria projeta somente dados permitidos', () => {
    const membro = { ...usuario, perfil: 'consulta_equipe' };
    const criacao = sdk.CriarUsuarioEquipeEnviada.parse({ usuario: { ...membro, senha_hash: 'h' }, email_enviado: true, senha_provisoria: 'x'.repeat(16) });
    expect(criacao).toEqual({ usuario: membro, email_enviado: true });
    expect(sdk.EmailEnviadoResposta.safeParse({ email_enviado: false }).success).toBe(false);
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
    const troca = { ...evento, acao: 'plataforma.equipe.trocar_email', antes: null, depois: null };
    expect(AuditoriaEquipe.parse({ eventos: [troca] })).toEqual({ eventos: [troca] });
    const migracao = { ...evento, acao: 'plataforma.equipe.migrar_perfil', antes: { perfil: 'superadmin', ativo: null }, depois: { perfil: 'administrador', ativo: null } };
    expect(AuditoriaEquipe.parse({ eventos: [migracao] }).eventos[0]!.depois).toEqual({ perfil: 'administrador', ativo: null });
    expect(AuditoriaEquipe.safeParse({ eventos: Array.from({ length: LIMITE_AUDITORIA_EQUIPE + 1 }, () => evento) }).success).toBe(false);
  });
});
