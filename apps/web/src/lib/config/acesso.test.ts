import { describe, expect, it } from 'vitest';
import { EquipeMacuxi } from '@macuxierp/platform-sdk';
import { avisoEquipe, ehAdministrador, filtrarEquipe, PERFIS_EQUIPE, ROTULO_PERFIL_PLATAFORMA, SITUACOES_EQUIPE, ROTULO_SITUACAO_EQUIPE, textoAcaoAuditoria, TOM_SITUACAO_EQUIPE, ultimoAcessoTexto } from './acesso';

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
  it('só o Administrador da plataforma gere; sem perfil (API anterior) a tela é só leitura; dois perfis predefinidos', () => {
    expect(ehAdministrador('superadmin')).toBe(true);
    expect(ehAdministrador('consulta_equipe')).toBe(false);
    expect(ehAdministrador(undefined)).toBe(false);
    expect(PERFIS_EQUIPE.map((p) => ROTULO_PERFIL_PLATAFORMA[p])).toEqual(['Administrador da plataforma', 'Consulta de equipe']);
  });
  it('busca por nome ou e-mail, sem acento nem caixa', () => {
    const lista = [
      { ...u, nome: 'Márcia Exemplo', email: 'marcia@example.com' },
      { ...u, id: '22222222-2222-4222-8222-222222222222', nome: 'Luana Exemplo', email: 'luana@example.com' },
    ] as Parameters<typeof filtrarEquipe>[0];
    expect(filtrarEquipe(lista, 'MARCIA').map((x) => x.nome)).toEqual(['Márcia Exemplo']);
    expect(filtrarEquipe(lista, ' luana@').map((x) => x.nome)).toEqual(['Luana Exemplo']);
    expect(filtrarEquipe(lista, '')).toHaveLength(2);
    expect(filtrarEquipe(lista, 'zzz')).toHaveLength(0);
  });
  it('aviso depois de voltar à lista: só as chaves conhecidas valem', () => {
    expect(avisoEquipe('criado')).toBe('Usuário criado.');
    expect(avisoEquipe('inativado')).toBe('Usuário inativado.');
    expect(avisoEquipe('promovido')).toBe('Perfil alterado. O usuário precisa entrar novamente.');
    expect(avisoEquipe('perfil')).toBeNull(); // o rebaixamento usa só "Usuário atualizado."
    expect(avisoEquipe('<script>')).toBeNull();
    expect(avisoEquipe('toString')).toBeNull();
    expect(avisoEquipe(undefined)).toBeNull();
  });
  it('texto da ação na auditoria', () => {
    const e = { perfil: 'consulta_equipe', ativo: true };
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.criar', antes: null, depois: e })).toBe('Criou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.situacao', antes: e, depois: { ...e, ativo: false } })).toBe('Inativou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.situacao', antes: { ...e, ativo: false }, depois: e })).toBe('Reativou usuário');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.editar', antes: e, depois: { ...e, perfil: 'superadmin' } })).toBe('Alterou perfil');
    expect(textoAcaoAuditoria({ acao: 'plataforma.equipe.editar', antes: e, depois: e })).toBe('Editou usuário');
  });
});
