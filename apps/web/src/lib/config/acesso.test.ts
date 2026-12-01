import { describe, expect, it } from 'vitest';
import { EquipeMacuxi } from '@macuxierp/platform-sdk';
import { avisoEquipe, ehAdministrador, ehMaster, emailMascarado, permissoesEquipe, PERFIS_EQUIPE, ROTULO_PERFIL_PLATAFORMA, SITUACOES_EQUIPE, ROTULO_SITUACAO_EQUIPE, textoAcaoAuditoria, TOM_SITUACAO_EQUIPE, ultimoAcessoTexto } from './acesso';

const u = { id: '11111111-1111-4111-8111-111111111111', nome: 'Ana Souza', email: 'ana@exemplo.test', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T14:05:00.000Z' };

describe('Acesso: equipe da Macuxi ERP (decisão 144 B, só leitura)', () => {
  it('lê só nome, e-mail, perfil, situação e último acesso; o que vier a mais (senha, MFA) é descartado', () => {
    const r = EquipeMacuxi.parse({ usuarios: [{ ...u, perfil: 'superadmin', senha_hash: 'x', mfa_segredo: 'y' }] });
    expect(Object.keys(r.usuarios[0]!).sort()).toEqual(['email', 'id', 'nome', 'perfil', 'situacao', 'ultimo_acesso_em']);
  });
  it('e-mail é opcional (só o superadmin recebe) e situação fora do vocabulário falha', () => {
    const { email: _e, ...semEmail } = u;
    expect(EquipeMacuxi.safeParse({ usuarios: [semEmail] }).success).toBe(true);
    expect(EquipeMacuxi.safeParse({ usuarios: [{ ...u, situacao: 'outra' }] }).success).toBe(false);
  });
  it('rótulo e tom por situação, texto sempre junto do selo', () => {
    expect(SITUACOES_EQUIPE.map((s) => ROTULO_SITUACAO_EQUIPE[s])).toEqual(['Ativo', 'Troca de senha pendente', 'Bloqueado', 'Inativo']);
    expect(TOM_SITUACAO_EQUIPE).toEqual({ ativo: 'selo-ativo', troca_de_senha: 'selo-aviso', bloqueado: 'selo-erro', inativo: 'selo-inativo' });
  });
  it('último acesso no fuso America/Manaus; nulo vira travessão', () => {
    expect(ultimoAcessoTexto('2026-11-28T14:05:00.000Z')).toBe('28/11/2026 10:05');
    expect(ultimoAcessoTexto('2026-11-28T02:30:00.000Z')).toBe('27/11/2026 22:30');
    expect(ultimoAcessoTexto(null)).toBe('—');
  });
  it('só o Administrador da plataforma gere; sem perfil (API anterior) a tela é só leitura; Administrador e Analista no seletor, sem Master', () => {
    expect(ehAdministrador('superadmin')).toBe(true);
    expect(ehAdministrador('administrador')).toBe(true);
    expect(ehAdministrador('consulta_equipe')).toBe(false);
    expect(ehAdministrador(undefined)).toBe(false);
    expect(PERFIS_EQUIPE.map((p) => ROTULO_PERFIL_PLATAFORMA[p])).toEqual(['Administrador', 'Analista']);
  });
  it('aviso depois de voltar à lista: só as chaves conhecidas valem', () => {
    expect(avisoEquipe('criado')).toBe('Usuário criado. Senha temporária enviada.');
    expect(avisoEquipe('inativado')).toBe('Usuário desativado.');
    expect(avisoEquipe('promovido')).toBe('Perfil alterado. O usuário precisa entrar novamente.');
    expect(avisoEquipe('perfil')).toBeNull(); // o rebaixamento usa só "Usuário atualizado."
    expect(avisoEquipe('<script>')).toBeNull();
    expect(avisoEquipe('toString')).toBeNull();
    expect(avisoEquipe(undefined)).toBeNull();
  });
  it('texto da ação na auditoria (depois nulo na migração)', () => {
    const e = { perfil: 'consulta_equipe', ativo: true };
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.criar', antes: null, depois: e })).toBe('Criou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.situacao', antes: e, depois: { ...e, ativo: false } })).toBe('Desativou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.situacao', antes: { ...e, ativo: false }, depois: e })).toBe('Reativou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.editar', antes: e, depois: { ...e, perfil: 'administrador' } })).toBe('Alterou perfil');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.editar', antes: e, depois: e })).toBe('Editou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.trocar_email', antes: e, depois: e })).toBe('Alterou e-mail');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.enviar_senha_temporaria', antes: null, depois: null })).toBe('Enviou senha temporária');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.migrar_perfil', antes: { perfil: 'consulta_equipe', ativo: null }, depois: null })).toBe('Migrou perfil');
  });
  it('permissões da lista pela matriz: Master e Administrador gerem; o Analista não (D3, trava fixa)', () => {
    expect(permissoesEquipe('superadmin')).toEqual({ criar: true, editar: true, situacao: true, senha: true });
    expect(permissoesEquipe('administrador')).toEqual({ criar: true, editar: true, situacao: true, senha: true });
    expect(permissoesEquipe('consulta_equipe')).toEqual({ criar: false, editar: false, situacao: false, senha: false });
    expect(permissoesEquipe(undefined)).toEqual({ criar: false, editar: false, situacao: false, senha: false });
  });
  it('e-mail mascarado na confirmação do envio; a linha do Master é só leitura', () => {
    expect(emailMascarado('carla.dias@exemplo.com.br')).toBe('c***@exemplo.com.br');
    expect(emailMascarado('sem-arroba')).toBe('***');
    expect(ehMaster({ perfil: 'superadmin' })).toBe(true);
    expect(ehMaster({ perfil: 'administrador' })).toBe(false);
  });
});
