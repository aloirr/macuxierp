import type { EstadoSetup } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calcularEtapasBancoSetup,
  contarEtapasProntas,
  criarFormularioBancoSetupInicial,
  rotuloProgressoSetup,
  validarDestinoBancoSetup,
  validarPrimeiroSuperadmin,
} from './setup-logica';
import { AvisoManutencaoBanco, TelaPrimeiraConfiguracao } from './tela-primeira-configuracao';

const { redirecionar, consultarEstadoMock, lerTokenMock, concluirApiMock, cookieDeleteMock, cookieSetMock } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  consultarEstadoMock: vi.fn(),
  lerTokenMock: vi.fn(),
  concluirApiMock: vi.fn(),
  cookieDeleteMock: vi.fn(),
  cookieSetMock: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirecionar,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => ({ value: 'sessao-setup-ok' }),
    set: cookieSetMock,
    delete: cookieDeleteMock,
  }),
}));
vi.mock('@/lib/setup/api', async (orig) => {
  const real = await orig<typeof import('@/lib/setup/api')>();
  return {
    ...real,
    consultarEstadoSetup: consultarEstadoMock,
    lerTokenSetup: lerTokenMock,
    concluirSetup: concluirApiMock,
  };
});

import { concluirSetupAcao } from './acoes';
import PrimeiraConfiguracaoPagina from './page';

const ESTADO_NAO_AUTENTICADO: EstadoSetup = {
  modo: 'primeira_configuracao',
  sessao_autenticada: false,
  produto: 'erp',
  etapas: { banco: 'pendente', smtp: 'pendente', superadmin: 'pendente' },
};

const ESTADO_AUTENTICADO_PENDENTE: EstadoSetup = {
  modo: 'primeira_configuracao',
  sessao_autenticada: true,
  produto: 'erp',
  etapas: { banco: 'pendente', smtp: 'pendente', superadmin: 'pendente' },
  smtp_resumo: { status: 'pendente', tem_senha: false, escopo: 'produto' },
};

const ESTADO_BANCO_ATIVO: EstadoSetup = {
  modo: 'primeira_configuracao',
  sessao_autenticada: true,
  produto: 'erp',
  etapas: { banco: 'ativo', smtp: 'pendente', superadmin: 'pendente' },
  banco_resumo: { host: '10.42.0.18', porta: 5432, banco: 'macuxierp', tls_modo: 'verify-full' },
  smtp_resumo: { status: 'pendente', tem_senha: false, escopo: 'produto' },
};

beforeEach(() => {
  redirecionar.mockClear();
  consultarEstadoMock.mockReset();
  lerTokenMock.mockReset();
  concluirApiMock.mockReset();
  cookieDeleteMock.mockClear();
  cookieSetMock.mockClear();
  lerTokenMock.mockResolvedValue(null);
});

describe('Primeira configuração — Etapa 1 (acesso por código temporário local)', () => {
  it('exibe comando local da VM, campo de código temporário e barra única no rodapé (Regra F12)', () => {
    const html = renderToStaticMarkup(<TelaPrimeiraConfiguracao estadoInicial={ESTADO_NAO_AUTENTICADO} />);
    expect(html).toContain('Autorização da instalação');
    expect(html).toContain('sudo macuxi-setup codigo --produto erp');
    expect(html).toContain('2. Código temporário');
    expect(html).toContain('Validar código e continuar');
    expect(html).toContain('rodape-pagina setup-barra-botoes');
    expect(html).toContain('class="mx-botao"');
    expect(html).not.toContain('class="botao"');
    expect(html).not.toContain('Pré-condição verificada');
    expect(html).not.toContain('Primeira configuração do servidor');
  });
});

describe('Primeira configuração — Etapa 2 (painel 3 etapas em qualquer ordem)', () => {
  it('renderiza os 3 cartões horizontais enxutos e bloqueia o 1º Superadmin enquanto banco está pendente', () => {
    const html = renderToStaticMarkup(<TelaPrimeiraConfiguracao estadoInicial={ESTADO_AUTENTICADO_PENDENTE} />);
    expect(html).toContain('Primeira configuração do servidor');
    expect(html).toContain('1. Banco de Dados');
    expect(html).toContain('2. E-mail (SMTP)');
    expect(html).toContain('3. 1º Superadmin');
    expect(html).toContain('0 de 3 etapas prontas');
    expect(html).toContain('Aguardando banco');

    // Régua de 4 etapas do banco não polui o painel principal quando banco está fechado
    expect(html).not.toContain('2. Criar/preparar banco');

    // Botão Criar Superadmin e encerrar desabilitado enquanto banco está pendente
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Criar Superadmin e encerrar<\/button>/);

    // Ordem F12 dos botões juntos no rodapé
    const idxBanco = html.indexOf('Configurar Banco de Dados');
    const idxSmtp = html.indexOf('Configurar E-mail (SMTP)');
    const idxAdmin = html.indexOf('Criar Superadmin e encerrar');
    expect(idxBanco).toBeGreaterThan(-1);
    expect(idxSmtp).toBeGreaterThan(idxBanco);
    expect(idxAdmin).toBeGreaterThan(idxSmtp);
  });

  it('permite configurar E-mail (SMTP) ANTES do banco reutilizando <TelaSmtp modo="setup" />', () => {
    const html = renderToStaticMarkup(
      <TelaPrimeiraConfiguracao estadoInicial={ESTADO_AUTENTICADO_PENDENTE} painelAbertoInicial="smtp" />,
    );
    expect(html).toContain('data-tela-smtp="setup"');
    expect(html).toContain('>Salvar</button>');
    expect(html).toContain('>Testar conexão</button>');
    expect(html).toContain('>Enviar teste</button>');
    expect(html).toContain('>Deixar pendente</button>');
    expect(html).not.toContain('class="botao"');
  });

  it('painel de Banco de Dados inicia sem presets não autorizados e exibe as 4 etapas quando aberto', () => {
    const formInicial = criarFormularioBancoSetupInicial(ESTADO_AUTENTICADO_PENDENTE);
    expect(formInicial.host).toBe('');
    expect(formInicial.admin_usuario).toBe('');
    expect(formInicial.admin_senha).toBe('');

    const html = renderToStaticMarkup(
      <TelaPrimeiraConfiguracao estadoInicial={ESTADO_AUTENTICADO_PENDENTE} painelAbertoInicial="banco" />,
    );
    expect(html).toContain('Banco de Dados (PostgreSQL)');
    expect(html).toContain('1. Conectar e testar');
    expect(html).toContain('2. Criar/preparar banco');
    expect(html).toContain('3. Validar tabelas + RLS');
    expect(html).toContain('4. Ativar');
    expect(html).toContain('1. Testar conexão');
    expect(html).toContain('2. Preparar banco');
    expect(html).toContain('3. Ativar banco');

    // Validação bloqueia localhost (anti-SSRF do SDK)
    const inv = validarDestinoBancoSetup({ ...formInicial, host: '127.0.0.1', banco: 'macuxierp', admin_usuario: 'pg', admin_senha: 'abc' });
    expect(inv.ok).toBe(false);

    // Progressão das 4 etapas
    expect(
      calcularEtapasBancoSetup({ bancoAtivo: true, testeOk: false, preparoOk: false, validacaoOk: false, executando: null, erroEtapa: null }),
    ).toEqual({ conectar: 'feita', preparar: 'feita', validar: 'feita', ativar: 'feita' });
  });

  it('libera criação do 1º Superadmin como ação principal assim que banco fica ativo e exige senha >= 8 caracteres com letras e especial', () => {
    expect(contarEtapasProntas(ESTADO_BANCO_ATIVO)).toBe(1);
    expect(rotuloProgressoSetup(ESTADO_BANCO_ATIVO)).toBe('1 de 3 etapas prontas (SMTP opcional)');

    const html = renderToStaticMarkup(<TelaPrimeiraConfiguracao estadoInicial={ESTADO_BANCO_ATIVO} />);
    expect(html).toContain('macuxierp');
    expect(html).toContain('10.42.0.18:5432');
    expect(html).toContain('Falta criar');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Criar Superadmin e encerrar<\/button>/);
    expect(html).toMatch(/class="mx-botao"[^>]*>Criar Superadmin e encerrar<\/button>/);

    // Senhas inválidas (< 8, sem especial ou sem letra) são rejeitadas
    for (const invalida of ['curta', 'abcdefgh', '1234567!']) {
      const r = validarPrimeiroSuperadmin({ nome: 'Maria Silva', email: 'maria@empresa.com.br', senha: invalida });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.campos.senha).toBeDefined();
    }

    // Dados válidos passam (inclusive 8 chars com letras e caractere especial)
    const valida = validarPrimeiroSuperadmin({
      nome: 'Maria Silva',
      email: 'maria@empresa.com.br',
      senha: 'Macuxi!@',
    });
    expect(valida.ok).toBe(true);
  });

  it('concluirSetupAcao cria 1º Superadmin, limpa o cookie mx_setup_sessao e encerra o assistente', async () => {
    concluirApiMock.mockResolvedValue({
      ok: true,
      modo: 'operacao',
      superadmin_id: '11111111-1111-4111-8111-111111111111',
      concluido_em: '2026-12-08T03:00:00.000Z',
    });
    lerTokenMock.mockResolvedValue('sessao-setup-ok');

    const r = await concluirSetupAcao({
      nome: 'Maria Silva',
      email: 'maria@empresa.com.br',
      senha: 'SenhaForteSuperadmin#2026',
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.valor.modo).toBe('operacao');
    expect(cookieDeleteMock).toHaveBeenCalledWith({ name: 'mx_setup_sessao', path: '/' });
  });
});

describe('Guarda da rota /primeira-configuracao — bloqueio pós-setup e manutenção do banco', () => {
  it('quando modo === operacao: redireciona para "/" e nunca exibe o assistente', async () => {
    consultarEstadoMock.mockResolvedValue({
      modo: 'operacao',
      sessao_autenticada: false,
      produto: 'erp',
      etapas: { banco: 'ativo', smtp: 'ativo', superadmin: 'concluido' },
    });
    await expect(PrimeiraConfiguracaoPagina()).rejects.toThrow('REDIRECT:/');
  });

  it('quando modo === manutencao_banco: exibe aviso limpo de manutenção sem reabrir o assistente', async () => {
    consultarEstadoMock.mockResolvedValue({
      modo: 'manutencao_banco',
      sessao_autenticada: false,
      produto: 'erp',
      etapas: { banco: 'pendente', smtp: 'ativo', superadmin: 'concluido' },
    });
    const el = await PrimeiraConfiguracaoPagina();
    const html = renderToStaticMarkup(el);
    expect(html).toContain('Banco de dados temporariamente indisponível');
    expect(html).toContain('Manutenção de banco');
    expect(html).not.toContain('sudo macuxi-setup');
    expect(html).not.toContain('Código temporário da instalação');
    expect(html).not.toContain('Criar Superadmin e encerrar');

    // Guarda defensiva no componente client também
    const htmlDireto = renderToStaticMarkup(<AvisoManutencaoBanco />);
    expect(htmlDireto).toContain('Ir para o login');
  });
});
