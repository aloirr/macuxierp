import { describe, expect, it } from 'vitest';
import { EquipeMacuxi } from '@macuxierp/platform-sdk';
import { SITUACOES_EQUIPE, ROTULO_SITUACAO_EQUIPE, TOM_SITUACAO_EQUIPE, ultimoAcessoTexto } from './acesso';

const u = { id: '11111111-1111-4111-8111-111111111111', nome: 'Ana Souza', email: 'ana@exemplo.test', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T14:05:00.000Z' };

describe('Acesso: equipe da Macuxi ERP (decisão 144 B, só leitura)', () => {
  it('lê só nome, e-mail, situação e último acesso; o que vier a mais (senha, MFA) é descartado', () => {
    const r = EquipeMacuxi.parse({ usuarios: [{ ...u, senha_hash: 'x', mfa_segredo: 'y' }] });
    expect(Object.keys(r.usuarios[0]!).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso_em']);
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
});
