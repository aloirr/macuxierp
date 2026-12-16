import { describe, expect, it } from 'vitest';
import { VALIDADE_SENHA_TEMPORARIA_HORAS } from '@macuxierp/platform-sdk';
import {
  avaliarPedidoSenhaEsquecida,
  avaliarRecuperacaoUnificada,
  converterDataBrParaIso,
  converterDataIsoParaBr,
  expiraEm,
  mascararEmailRecuperacao,
  temporariaValida,
} from './senha-esquecida';

const USUARIO = { ativo: true, excluido: false };
const EMPRESA = { situacao: 'ativo' as const };

describe('RN-CORE-13: senha temporária ("esqueci a senha")', () => {
  it('RN-CORE-13: envia só se o usuário existe, está ativo e não excluído, em empresa ativa', () => {
    expect(avaliarPedidoSenhaEsquecida(USUARIO, EMPRESA)).toEqual({ enviar: true });
    expect(avaliarPedidoSenhaEsquecida(null, EMPRESA)).toEqual({ enviar: false, motivo: 'usuario_inexistente' });
    expect(avaliarPedidoSenhaEsquecida({ ativo: false, excluido: false }, EMPRESA)).toEqual({ enviar: false, motivo: 'usuario_inativo' });
    expect(avaliarPedidoSenhaEsquecida({ ativo: true, excluido: true }, EMPRESA)).toEqual({ enviar: false, motivo: 'usuario_inativo' });
    expect(avaliarPedidoSenhaEsquecida(USUARIO, { situacao: 'suspenso' })).toEqual({ enviar: false, motivo: 'empresa_inativa' });
  });

  it('RN-CORE-13: a validade vem por parâmetro; vale até o instante de expiração (exclusive)', () => {
    const agora = new Date('2026-11-23T12:00:00Z');
    const exp = expiraEm(agora, VALIDADE_SENHA_TEMPORARIA_HORAS);
    expect(exp.toISOString()).toBe('2026-11-26T12:00:00.000Z');
    expect(expiraEm(agora, 1).toISOString()).toBe('2026-11-23T13:00:00.000Z');
    expect(temporariaValida(exp, new Date('2026-11-26T11:59:59Z'))).toBe(true);
    expect(temporariaValida(exp, exp)).toBe(false);
    expect(temporariaValida(null, agora)).toBe(false);
  });

  it('RN-CORE-13: expiraEm recusa horas inválidas', () => {
    expect(() => expiraEm(new Date(), 0)).toThrow(RangeError);
    expect(() => expiraEm(new Date(), Number.NaN)).toThrow(RangeError);
  });

  it('RN-CORE-13: mascara e-mail de recuperação e converte datas DD/MM/AAAA <-> YYYY-MM-DD', () => {
    expect(mascararEmailRecuperacao('joao.ficticio@exemplo.invalid')).toBe('jo***@exemplo.invalid');
    expect(mascararEmailRecuperacao('a@exemplo.invalid')).toBe('a***@exemplo.invalid');
    expect(converterDataBrParaIso('15/05/1990')).toBe('1990-05-15');
    expect(converterDataBrParaIso('31/02/1990')).toBeNull();
    expect(converterDataBrParaIso('1990-05-15')).toBeNull();
    expect(converterDataIsoParaBr('1990-05-15')).toBe('15/05/1990');
    expect(converterDataIsoParaBr(null)).toBe('');
  });

  it('RN-CORE-13: avaliarRecuperacaoUnificada cobre Cenário A, Cenário B e bloqueio brute-force (5 falhas / 15 min)', () => {
    const agora = new Date('2026-12-16T12:00:00Z');
    const base = {
      encontrada: true,
      ativa: true,
      email: 'usuario@empresa.invalid',
      email_recuperacao: 'pessoal@exemplo.invalid',
      data_nascimento: '1990-05-15',
      recuperacao_falhas: 0,
      recuperacao_bloqueado_ate: null as Date | null,
    };

    // Cenário A: confirmação exata
    expect(avaliarRecuperacaoUnificada(base, { email_recuperacao: 'PESSOAL@exemplo.invalid' }, agora)).toEqual({
      status: 'ok',
      cenario: 'confirmar_email',
      email_destino: 'pessoal@exemplo.invalid',
      salvar_email_recuperacao: false,
    });

    // Cenário A: e-mail divergente incrementa falhas e trava na 5ª
    expect(avaliarRecuperacaoUnificada({ ...base, recuperacao_falhas: 4 }, { email_recuperacao: 'errado@exemplo.invalid' }, agora)).toEqual({
      status: 'dados_nao_conferem',
      novas_falhas: 5,
      novo_bloqueado_ate: new Date('2026-12-16T12:15:00Z'),
    });

    // Bloqueio vigente barra mesmo com dados certos
    expect(
      avaliarRecuperacaoUnificada(
        { ...base, recuperacao_falhas: 5, recuperacao_bloqueado_ate: new Date('2026-12-16T12:10:00Z') },
        { email_recuperacao: 'pessoal@exemplo.invalid' },
        agora,
      ),
    ).toEqual({
      status: 'bloqueada',
      bloqueado_ate: new Date('2026-12-16T12:10:00Z'),
    });

    // Cenário B: sem email_recuperacao valida data_nascimento e manda salvar
    const semRec = { ...base, email_recuperacao: null };
    expect(
      avaliarRecuperacaoUnificada(semRec, { email_recuperacao: 'novo@exemplo.invalid', data_nascimento: '15/05/1990' }, agora),
    ).toEqual({
      status: 'ok',
      cenario: 'cadastrar_recuperacao',
      email_destino: 'novo@exemplo.invalid',
      salvar_email_recuperacao: true,
    });

    // E-mail de recuperação igual ao principal é recusado
    expect(
      avaliarRecuperacaoUnificada(semRec, { email_recuperacao: 'usuario@empresa.invalid', data_nascimento: '15/05/1990' }, agora),
    ).toEqual({ status: 'email_recuperacao_invalido' });

    // Sem data_nascimento cadastrada no Cenário B
    expect(
      avaliarRecuperacaoUnificada({ ...semRec, data_nascimento: null }, { email_recuperacao: 'novo@exemplo.invalid', data_nascimento: '15/05/1990' }, agora),
    ).toEqual({ status: 'sem_data_nascimento' });
  });
});
