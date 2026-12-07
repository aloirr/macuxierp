import type { StatusBancoResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assinaturaDestino, formatarBackupCurto, formatarBytes, formatarDataManaus, formatarDuracao, formatarInteiro } from './formatar';
import { TelaBancoDados } from './tela-banco-dados';

const { redirecionar, lerEu, lerStatus } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  lerEu: vi.fn(),
  lerStatus: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirecionar,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: async () => 'token-teste',
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: lerEu,
  lerStatusBanco: lerStatus,
}));

import BancoDadosPagina from './page';

const STATUS_SAUDAVEL: StatusBancoResposta = {
  conexao: { conectado: true, latencia_ms: 4, pool_app: 10, pool_worker: 5 },
  servidor: {
    origem: 'superadmin',
    host: '10.42.0.18',
    porta: 5432,
    banco: 'macuxierp',
    versao_pg: '16.4',
    tls_ativo: true,
    tls_modo: 'verify-full',
    tls_versao: 'TLSv1.3',
  },
  uso: {
    tamanho_bytes: 6_871_947_674,
    volume_gib: 20,
    percentual_uso: 32,
    conexoes_ativas: 4,
    conexoes_totais: 18,
    conexoes_maximas: 100,
  },
  migracoes: {
    ultima_migracao: '0130_plataforma_banco_dados.sql',
    aplicada_em_utc: '2026-12-05T18:00:00.000Z',
  },
  backup: {
    ultimo_em_utc: '2026-12-05T07:00:00.000Z',
    situacao: 'ok',
  },
  maiores_tabelas: [
    { schema: 'fiscal', tabela: 'nfe_xml', tamanho_bytes: 2_340_757_504, linhas_estimadas: 148920 },
    { schema: 'pedido', tabela: 'pedido_item', tamanho_bytes: 1_524_713_390, linhas_estimadas: 1940310 },
  ],
  papeis: [
    { papel: 'macuxierp_app', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
    { papel: 'macuxierp_worker', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
    { papel: 'macuxierp_leitura', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
    { papel: 'macuxierp_config', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
  ],
  pg_auth_members_ok: true,
  controlador_disponivel: true,
  reversao_disponivel: true,
  banco_anterior: { host: '10.42.0.10', porta: 5432, banco: 'macuxierp', salvo_em_utc: '2026-12-05T17:00:00.000Z' },
  atualizado_em_utc: '2026-12-05T22:02:00.000Z',
};

describe('Plataforma › Banco de Dados (Frente D, ADR 0028)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formatadores puros formatam bytes, números pt-BR, fuso de Manaus e assinatura de destino sem senha', () => {
    expect(formatarBytes(2_340_757_504)).toBe('2,18 GB');
    expect(formatarBytes(6_871_947_674, 1)).toBe('6,4 GB');
    expect(formatarBytes(890 * 1024 * 1024)).toBe('890 MB');
    expect(formatarInteiro(148920)).toBe('148.920');
    expect(formatarDataManaus('2026-12-05T22:02:00.000Z')).toBe('05/12/2026 às 18:02 (Manaus)');
    expect(formatarBackupCurto('2026-12-05T07:00:00.000Z')).toBe('Backup 05/12 às 03:00');
    expect(formatarBackupCurto(null)).toBe('Sem backup registrado');
    expect(formatarDuracao(102_000)).toBe('1m 42s');

    const a1 = assinaturaDestino({ host: '10.0.0.1', porta: '5432', banco: 'macuxierp', volume_gib: '40', admin_usuario: 'adm', admin_senha: 'S1', ca_pem: '' });
    const a2 = assinaturaDestino({ host: '10.0.0.1', porta: '5432', banco: 'macuxierp', volume_gib: '40', admin_usuario: 'adm', admin_senha: 'S2', ca_pem: '' });
    expect(a1).toBe(a2);
    expect(a1).not.toContain('S1');
  });

  it('RN-BD-01: redireciona Administrador e Analista para Usuários; Master renderiza a tela', async () => {
    lerEu.mockResolvedValueOnce({ superadmin: { id: '1', nome: 'Adm', perfil: 'administrador' } });
    await expect(BancoDadosPagina()).rejects.toThrow('REDIRECT:/plataforma/acesso');

    lerEu.mockResolvedValueOnce({ superadmin: { id: '2', nome: 'Master', perfil: 'superadmin' } });
    lerStatus.mockResolvedValueOnce(STATUS_SAUDAVEL);
    const html = renderToStaticMarkup((await BancoDadosPagina()) as never);
    expect(html).toContain('<h1>Banco de Dados</h1>');
    expect(html).toContain('Monitoramento');
    expect(html).toContain('Configurar e trocar servidor');
  });

  it('renderiza 4 KPIs, Maiores tabelas, Papéis, 5 botões juntos, Ativar desabilitado antes do teste e ZERO badge verde', () => {
    const html = renderToStaticMarkup(<TelaBancoDados statusInicial={STATUS_SAUDAVEL} />);

    // Título sem trilha duplicada (TrilhaTela já vem do layout do portal)
    expect(html).not.toContain('bd-trilha');
    expect(html).not.toContain('aria-label="Caminho"');
    expect(html).toContain('Banco de Dados');
    expect(html).toContain('Atualizado em 05/12/2026 às 18:02 (Manaus)');

    // 4 KPIs (MENOS É MAIS)
    expect(html).toContain('Conectado · 4 ms');
    expect(html).toContain('10.42.0.18:5432');
    expect(html).toContain('6,4 GB / 20 GiB (32%)');
    expect(html).toContain('18 / 100 conexões');
    expect(html).toContain('0130_plataforma_banco_dados.sql');

    // Tabelas Modelo 1
    expect(html).toContain('Maiores tabelas / schemas');
    expect(html).toContain('nfe_xml');
    expect(html).toContain('148.920');
    expect(html).toContain('Papéis do PostgreSQL');
    expect(html).toContain('pg_auth_members sem filiação cruzada');
    expect(html).toContain('macuxierp_app');
    expect(html).toContain('macuxierp_config');

    // Aba Configurar e trocar servidor (montada no DOM pelo componente Abas) — sem aviso fixo de bastidores
    expect(html).not.toContain('prevalece sobre os Secrets');
    expect(html).not.toContain('role="note"');
    expect(html).toContain('Testar conexão');
    expect(html).toContain('Preparar novo banco');
    expect(html).toContain('Copiar banco atual → novo banco');
    expect(html).toContain('Ativar novo banco');
    expect(html).toContain('Reverter para banco anterior');

    // Ativar novo banco nasce desabilitado antes de testar/copiar
    expect(html).toMatch(/disabled=""[^>]*>Ativar novo banco</);

    // ZERO badge verde (em estado saudável não há Chip de exceção)
    expect(html).not.toContain('Filiação cruzada detectada');
    expect(html).not.toContain('Sem conexão');
  });

  it('Selo só na exceção: exibe selo de erro quando há desvio de papel ou filiação cruzada', () => {
    const degradado: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      pg_auth_members_ok: false,
      papeis: [
        { ...STATUS_SAUDAVEL.papeis[0]!, membro_cruzado: true, integro: false },
        ...STATUS_SAUDAVEL.papeis.slice(1),
      ],
    };
    const html = renderToStaticMarkup(<TelaBancoDados statusInicial={degradado} />);
    expect(html).toContain('Filiação cruzada detectada');
    expect(html).toContain('Filiação cruzada');
  });
});
