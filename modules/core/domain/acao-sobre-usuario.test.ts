import { describe, expect, it } from 'vitest';
import { nivelDoPerfilCliente, podeAgirSobreUsuarioCliente } from './acao-sobre-usuario';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('RN-CORE-54: hierarquia dos usuários do cliente', () => {
  it('RN-CORE-54: níveis administrador 4 > gerente 3 > supervisor 2 > demais 1', () => {
    expect(nivelDoPerfilCliente('administrador')).toBe(4);
    expect(nivelDoPerfilCliente('gerente')).toBe(3);
    expect(nivelDoPerfilCliente('supervisor')).toBe(2);
    for (const p of ['vendedor', 'faturista', 'fiscal', 'administrativo', 'leitura', 'analista_implantacao'] as const) expect(nivelDoPerfilCliente(p), p).toBe(1);
  });

  it('RN-CORE-54: ninguém age sobre quem está acima', () => {
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { id: B, perfil: 'administrador' }, 'editar')).toEqual({ ok: false, motivo: 'nivel_acima' });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'supervisor' }, { id: B, perfil: 'gerente' }, 'trocar_email')).toEqual({ ok: false, motivo: 'nivel_acima' });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'vendedor' }, { id: B, perfil: 'supervisor' }, 'enviar_senha_temporaria')).toEqual({ ok: false, motivo: 'nivel_acima' });
  });

  it('RN-CORE-54: age sobre o mesmo nível e sobre os abaixo', () => {
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { id: B, perfil: 'gerente' }, 'editar')).toEqual({ ok: true });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { id: B, perfil: 'vendedor' }, 'inativar')).toEqual({ ok: true });
  });

  it('RN-CORE-54: o administrador age sobre outro administrador', () => {
    for (const acao of ['editar', 'inativar', 'excluir', 'trocar_email', 'enviar_senha_temporaria'] as const) {
      expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, { id: B, perfil: 'administrador' }, acao), acao).toEqual({ ok: true });
    }
  });

  it('RN-CORE-54: ninguém concede (nem cria com) perfil acima do seu', () => {
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { perfil: 'administrador' }, 'criar')).toEqual({ ok: false, motivo: 'perfil_acima' });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { id: B, perfil: 'administrador', perfil_atual: 'vendedor' }, 'conceder')).toEqual({ ok: false, motivo: 'perfil_acima' });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { perfil: 'gerente' }, 'criar')).toEqual({ ok: true });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, { id: B, perfil: 'administrador', perfil_atual: 'gerente' }, 'conceder')).toEqual({ ok: true });
  });

  it('RN-CORE-54: conceder a quem está acima do ator também é recusado', () => {
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { id: B, perfil: 'vendedor', perfil_atual: 'administrador' }, 'conceder')).toEqual({ ok: false, motivo: 'nivel_acima' });
  });

  it('RN-CORE-54 e RN-CORE-01: o último administrador ativo não é inativado, excluído nem rebaixado', () => {
    const ultimo = { id: B, perfil: 'administrador' as const, ultimo_administrador_ativo: true };
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, ultimo, 'inativar')).toEqual({ ok: false, motivo: 'ultimo_administrador' });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, ultimo, 'excluir')).toEqual({ ok: false, motivo: 'ultimo_administrador' });
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, { ...ultimo, perfil: 'gerente', perfil_atual: 'administrador' }, 'conceder')).toEqual({ ok: false, motivo: 'ultimo_administrador' });
    // editar, trocar o e-mail e enviar a temporária não tiram o administrador.
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, ultimo, 'trocar_email')).toEqual({ ok: true });
  });

  it('RN-CORE-54: ninguém muda o próprio perfil nem a própria situação, nem troca o próprio e-mail (D7)', () => {
    for (const acao of ['inativar', 'excluir', 'trocar_email', 'enviar_senha_temporaria'] as const) {
      expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, { id: A, perfil: 'administrador' }, acao), acao).toEqual({ ok: false, motivo: 'propria_conta' });
    }
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'administrador' }, { id: A, perfil: 'gerente', perfil_atual: 'administrador' }, 'conceder')).toEqual({ ok: false, motivo: 'propria_conta' });
    // editar o nome ou as filiais de si mesmo segue permitido.
    expect(podeAgirSobreUsuarioCliente({ id: A, perfil: 'gerente' }, { id: A, perfil: 'gerente' }, 'editar')).toEqual({ ok: true });
  });

  it('RN-CORE-54: o id é comparado sem diferenciar maiúsculas', () => {
    expect(podeAgirSobreUsuarioCliente({ id: A.toUpperCase(), perfil: 'gerente' }, { id: A, perfil: 'gerente' }, 'inativar')).toEqual({ ok: false, motivo: 'propria_conta' });
  });
});
