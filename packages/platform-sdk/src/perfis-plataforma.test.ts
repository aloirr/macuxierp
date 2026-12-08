import { describe, expect, it } from 'vitest';
import {
  ACOES_PLATAFORMA,
  ASSUNTO_DA_ACAO_PLATAFORMA,
  definirPluginPlataforma,
  definirRotaPlataforma,
  parDaRotaPlataforma,
  permiteAcaoPlataforma,
  permiteRotaPlataforma,
  PluginInvalido,
} from './index';
import {
  ASSUNTOS_PLATAFORMA,
  CAMINHOS_PERFIS_PLATAFORMA,
  EditarPerfilPlataformaEntrada,
  MATRIZ_PADRAO_PLATAFORMA,
  MatrizPermissoesPlataforma,
  montarMatrizPlataforma,
  NIVEL_PERFIL_PLATAFORMA,
  paresTravadosPlataforma,
  parTravadoPlataforma,
  PERFIS_PLATAFORMA_DA_TELA,
  PerfilPlataforma,
  PerfisPlataformaResposta,
  podeAgirSobrePlataforma,
  ROTULO_PERFIL_PLATAFORMA,
  VERBOS_PLATAFORMA,
} from './perfis-plataforma';

const MASTER = { id: '11111111-1111-4111-8111-111111111111', perfil: 'superadmin' as const };
const ADMIN = { id: '22222222-2222-4222-8222-222222222222', perfil: 'administrador' as const };
const ADMIN2 = { id: '33333333-3333-4333-8333-333333333333', perfil: 'administrador' as const };
const ANALISTA = { id: '44444444-4444-4444-8444-444444444444', perfil: 'consulta_equipe' as const };

describe('RN-CORE-53: perfis Master, Administrador e Analista (T-0165)', () => {
  it('três códigos (os da 0093 mais administrador), rótulos novos e níveis 3 > 2 > 1', () => {
    expect(PerfilPlataforma.options).toEqual(['superadmin', 'administrador', 'consulta_equipe']);
    expect(ROTULO_PERFIL_PLATAFORMA).toEqual({ superadmin: 'Master', administrador: 'Administrador', consulta_equipe: 'Analista' });
    expect(NIVEL_PERFIL_PLATAFORMA).toEqual({ superadmin: 3, administrador: 2, consulta_equipe: 1 });
  });

  it('o Master nunca aparece no "+ Novo" nem no seletor de perfil', () => {
    expect([...PERFIS_PLATAFORMA_DA_TELA]).toEqual(['administrador', 'consulta_equipe']);
  });

  it('o Master tem tudo, sempre, mesmo com uma matriz toda desligada', () => {
    const nada = montarMatrizPlataforma(() => false);
    for (const acao of ACOES_PLATAFORMA) expect(permiteAcaoPlataforma('superadmin', acao, nada)).toBe(true);
  });
});

describe('RN-CORE-54: hierarquia e travas fixas (podeAgirSobrePlataforma)', () => {
  it('ninguém age sobre o Master pela tela, nem o próprio Master', () => {
    for (const ator of [MASTER, ADMIN]) {
      for (const acao of ['editar', 'inativar', 'trocar_email', 'enviar_senha_temporaria', 'conceder', 'criar'] as const) {
        expect(podeAgirSobrePlataforma(ator, { id: '55555555-5555-4555-8555-555555555555', perfil: 'superadmin' }, acao)).toEqual({ ok: false, motivo: 'alvo_master' });
      }
    }
  });

  it('D3: o Analista nunca age sobre conta da plataforma (nem sobre outro Analista)', () => {
    expect(podeAgirSobrePlataforma(ANALISTA, { id: ADMIN.id, perfil: 'consulta_equipe' }, 'enviar_senha_temporaria')).toEqual({ ok: false, motivo: 'analista' });
    expect(podeAgirSobrePlataforma(ANALISTA, { perfil: 'consulta_equipe' }, 'criar')).toEqual({ ok: false, motivo: 'analista' });
  });

  it('o Administrador age sobre Administrador e Analista, menos sobre si mesmo; o Master age sobre os dois', () => {
    expect(podeAgirSobrePlataforma(ADMIN, ADMIN2, 'inativar')).toEqual({ ok: true });
    expect(podeAgirSobrePlataforma(ADMIN, ANALISTA, 'trocar_email')).toEqual({ ok: true });
    expect(podeAgirSobrePlataforma(ADMIN, { perfil: 'administrador' }, 'criar')).toEqual({ ok: true });
    expect(podeAgirSobrePlataforma(ADMIN, { id: ADMIN.id.toUpperCase(), perfil: 'administrador' }, 'editar')).toEqual({ ok: false, motivo: 'propria_conta' });
    expect(podeAgirSobrePlataforma(MASTER, ADMIN, 'enviar_senha_temporaria')).toEqual({ ok: true });
    expect(podeAgirSobrePlataforma(MASTER, ANALISTA, 'inativar')).toEqual({ ok: true });
  });

  it('ninguém concede perfil acima do seu nem age sobre nível acima (o Master fica de fora pela trava 1)', () => {
    // o único nível acima do Administrador é o Master, que já cai na trava 1; a regra do nível fica para o caso geral
    expect(podeAgirSobrePlataforma(ADMIN, { id: ADMIN2.id, perfil: 'superadmin' }, 'conceder')).toEqual({ ok: false, motivo: 'alvo_master' });
    expect(podeAgirSobrePlataforma({ id: ANALISTA.id, perfil: 'consulta_equipe' }, { perfil: 'administrador' }, 'conceder').ok).toBe(false);
  });
});

describe('RN-CORE-55: matriz de permissões (T-0165)', () => {
  it('padrão da ADR 0012 §1-C §2: o Administrador com tudo; o Analista vê tudo e gere só os usuários dos clientes', () => {
    expect(MatrizPermissoesPlataforma.parse(MATRIZ_PADRAO_PLATAFORMA.administrador)).toEqual(montarMatrizPlataforma(() => true));
    const a = MATRIZ_PADRAO_PLATAFORMA.consulta_equipe;
    for (const assunto of ASSUNTOS_PLATAFORMA) {
      expect(a[assunto].ver).toBe(true);
      for (const verbo of ['criar', 'editar', 'inativar'] as const) expect(a[assunto][verbo]).toBe(assunto === 'usuarios_clientes');
    }
  });

  it('D3: o par travado do Analista fica desligado mesmo que a matriz o ligue', () => {
    expect(paresTravadosPlataforma('consulta_equipe')).toEqual([
      { assunto: 'usuarios_plataforma', verbo: 'criar' },
      { assunto: 'usuarios_plataforma', verbo: 'editar' },
      { assunto: 'usuarios_plataforma', verbo: 'inativar' },
    ]);
    expect(paresTravadosPlataforma('administrador')).toEqual([]);
    const tudo = montarMatrizPlataforma(() => true);
    expect(permiteAcaoPlataforma('consulta_equipe', 'plataforma.equipe.criar', tudo)).toBe(false);
    expect(permiteAcaoPlataforma('consulta_equipe', 'plataforma.equipe.enviar_senha_temporaria', tudo)).toBe(false);
    expect(permiteAcaoPlataforma('consulta_equipe', 'plataforma.empresa.criar', tudo)).toBe(true);
    expect(parTravadoPlataforma('superadmin', { assunto: 'usuarios_plataforma', verbo: 'criar' })).toBe(false);
  });

  it('a matriz vigente manda: o Master desliga o que o padrão dá e liga o "✖ (padrão)"', () => {
    const semUsuarios = { ...MATRIZ_PADRAO_PLATAFORMA.administrador, usuarios_clientes: { ver: true, criar: false, editar: false, inativar: false } };
    expect(permiteAcaoPlataforma('administrador', 'plataforma.usuario.criar', semUsuarios)).toBe(false);
    expect(permiteAcaoPlataforma('administrador', 'plataforma.usuario.ver', semUsuarios)).toBe(true);
    const analistaEmpresas = { ...MATRIZ_PADRAO_PLATAFORMA.consulta_equipe, empresas: { ver: true, criar: true, editar: false, inativar: false } };
    expect(permiteAcaoPlataforma('consulta_equipe', 'plataforma.empresa.criar', analistaEmpresas)).toBe(true);
    expect(permiteAcaoPlataforma('consulta_equipe', 'plataforma.empresa.criar')).toBe(false);
  });

  it('toda ação tem exatamente um par na lista fechada (ou null = só o Master: Perfis)', () => {
    expect(Object.keys(ASSUNTO_DA_ACAO_PLATAFORMA).sort()).toEqual([...ACOES_PLATAFORMA].sort());
    for (const acao of ACOES_PLATAFORMA) {
      const par = ASSUNTO_DA_ACAO_PLATAFORMA[acao];
      if (par === null) {
        expect(
          acao.startsWith('plataforma.perfil.') ||
            acao.startsWith('plataforma.banco.') ||
            acao.startsWith('plataforma.email.') ||
            acao.startsWith('plataforma.ia.') ||
            acao.startsWith('plataforma.smtp.'),
        ).toBe(true);
        continue;
      }
      expect(ASSUNTOS_PLATAFORMA).toContain(par.assunto);
      expect(VERBOS_PLATAFORMA).toContain(par.verbo);
    }
    expect(ASSUNTO_DA_ACAO_PLATAFORMA['plataforma.empresa.trocar_cnpj']).toEqual({ assunto: 'empresas', verbo: 'editar' });
    expect(ASSUNTO_DA_ACAO_PLATAFORMA['plataforma.cadastros.zerar']).toEqual({ assunto: 'empresas', verbo: 'inativar' });
    expect(ASSUNTO_DA_ACAO_PLATAFORMA['plataforma.integracao_fdv.operar']).toEqual({ assunto: 'integracao', verbo: 'editar' });
    expect(ASSUNTO_DA_ACAO_PLATAFORMA['plataforma.equipe.trocar_email']).toEqual({ assunto: 'usuarios_plataforma', verbo: 'editar' });
    expect(ASSUNTO_DA_ACAO_PLATAFORMA['plataforma.usuario.enviar_senha_temporaria']).toEqual({ assunto: 'usuarios_clientes', verbo: 'editar' });
  });

  it('a leitura (GET) de uma ação de escrita pede só o ver do mesmo assunto', () => {
    expect(parDaRotaPlataforma('plataforma.cadastros.carga', 'GET')).toEqual({ assunto: 'empresas', verbo: 'ver' });
    expect(parDaRotaPlataforma('plataforma.cadastros.carga', 'POST')).toEqual({ assunto: 'empresas', verbo: 'editar' });
    expect(parDaRotaPlataforma('plataforma.perfil.ver', 'GET')).toBeNull();
    expect(permiteRotaPlataforma('consulta_equipe', { acao: 'plataforma.cadastros.carga', metodo: 'GET' })).toBe(true);
    expect(permiteRotaPlataforma('consulta_equipe', { acao: 'plataforma.cadastros.carga', metodo: 'POST' })).toBe(false);
    expect(permiteRotaPlataforma('administrador', { acao: 'plataforma.perfil.ver', metodo: 'GET' })).toBe(false);
    expect(permiteRotaPlataforma('superadmin', { acao: 'plataforma.perfil.editar', metodo: 'PUT' })).toBe(true);
  });

  it('contratos da tela Perfis: matriz completa, PUT parcial só dos perfis da tela', () => {
    expect({ ...CAMINHOS_PERFIS_PLATAFORMA }).toEqual({ ler: '/perfis', editar: '/perfis' });
    expect(MatrizPermissoesPlataforma.safeParse({ ...MATRIZ_PADRAO_PLATAFORMA.administrador, perfis: {} }).success).toBe(false);
    expect(EditarPerfilPlataformaEntrada.parse({ perfil: 'consulta_equipe', permissoes: { empresas: { criar: true } } })).toEqual({ perfil: 'consulta_equipe', permissoes: { empresas: { criar: true } } });
    for (const invalido of [
      { perfil: 'superadmin', permissoes: {} },
      { perfil: 'administrador', permissoes: { perfis: { ver: true } } },
      { perfil: 'administrador', permissoes: { empresas: { apagar: true } } },
      { perfil: 'administrador', permissoes: { empresas: { ver: 'sim' } } },
    ]) {
      expect(EditarPerfilPlataformaEntrada.safeParse(invalido).success).toBe(false);
    }
    const r = PerfisPlataformaResposta.parse({
      perfis: PERFIS_PLATAFORMA_DA_TELA.map((perfil) => ({ perfil, permissoes: MATRIZ_PADRAO_PLATAFORMA[perfil], travados: paresTravadosPlataforma(perfil) })),
    });
    expect(r.perfis.map((p) => p.perfil)).toEqual(['administrador', 'consulta_equipe']);
  });
});

describe('confirmarSenhaAoTrocarEmail (RN-CORE-56) no definirPluginPlataforma', () => {
  const executar = async () => ({ status: 200 });
  it('aceita PATCH sem Idempotency-Key e recusa GET, idempotência e confirmarSenha juntos', () => {
    expect(() => definirPluginPlataforma([definirRotaPlataforma({ metodo: 'PATCH', caminho: '/x/:id', acao: 'plataforma.equipe.editar', confirmarSenhaAoTrocarEmail: true, executar })])).not.toThrow();
    expect(() => definirPluginPlataforma([definirRotaPlataforma({ metodo: 'GET', caminho: '/x', acao: 'plataforma.equipe.editar', confirmarSenhaAoTrocarEmail: true, executar })])).toThrow(PluginInvalido);
    expect(() =>
      definirPluginPlataforma([definirRotaPlataforma({ metodo: 'PATCH', caminho: '/x', acao: 'plataforma.equipe.editar', idempotencia: 'obrigatoria', confirmarSenhaAoTrocarEmail: true, executar })]),
    ).toThrow(PluginInvalido);
    expect(() =>
      definirPluginPlataforma([definirRotaPlataforma({ metodo: 'POST', caminho: '/x', acao: 'plataforma.equipe.editar', confirmarSenha: true, confirmarSenhaAoTrocarEmail: true, executar })]),
    ).toThrow(PluginInvalido);
  });
});
