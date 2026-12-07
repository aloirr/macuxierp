import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DiagnosticoTesteBanco, ProgressoOperacaoBanco, StatusBancoResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigIndisponivel, ErroPlataforma } from '@/lib/config/erros';
import { ativarBancoAcao, atualizarStatusBancoAcao, copiarBancoAcao, prepararBancoAcao, reverterBancoAcao } from './acoes';
import {
  assinaturaDestino,
  calcularPercentualCopia,
  calcularSegundosDecorridos,
  descreverModalCopia,
  erroExigeSobrescrita,
  formatarBackupCurto,
  formatarBytes,
  formatarCronometro,
  formatarDataManaus,
  formatarDuracao,
  formatarFalhaCopia,
  formatarInteiro,
  formatarMigracaoCurta,
  ORIGEM_BANCO_LIMPO,
  resolverAdminUsuarioAtual,
  rotuloBotaoCopia,
  rotuloCertificadoAtual,
  versaoPgCurta,
} from './formatar';
import { TelaBancoDados } from './tela-banco-dados';
import {
  INTERVALO_POLLING_VIRADA_MS,
  MENSAGEM_OPERACAO_VM_EM_ANDAMENTO,
  MENSAGEM_TIMEOUT_VIRADA,
  TIMEOUT_POLLING_VIRADA_MS,
  executarAcaoModalCopia,
  executarSubmissaoVirada,
  iniciarPollingOperacaoVm,
  iniciarPollingVirada,
  mensagemViradaEmAndamento,
  type DesfechoViradaBanco,
} from './virada';

const { redirecionar, lerEu, lerStatus, ativarBancoMock, reverterBancoMock, prepararBancoMock, copiarBancoMock, revalidarCaminho } = vi.hoisted(() => ({
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  lerEu: vi.fn(),
  lerStatus: vi.fn(),
  ativarBancoMock: vi.fn(),
  reverterBancoMock: vi.fn(),
  prepararBancoMock: vi.fn(),
  copiarBancoMock: vi.fn(),
  revalidarCaminho: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: redirecionar,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('next/cache', () => ({
  revalidatePath: revalidarCaminho,
}));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: async () => 'token-teste',
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
  ROTA_SEGUNDO_FATOR: '/plataforma/segundo-fator',
  ROTA_SENHA: '/plataforma/senha',
  encerrarEVoltar: vi.fn(),
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: lerEu,
  lerStatusBanco: lerStatus,
  ativarBanco: ativarBancoMock,
  reverterBanco: reverterBancoMock,
  copiarBanco: copiarBancoMock,
  inspecionarBanco: vi.fn(),
  lerOperacaoBanco: vi.fn(),
  prepararBanco: prepararBancoMock,
  testarBanco: vi.fn(),
}));

import BancoDadosPagina from './page';

const STATUS_SAUDAVEL: StatusBancoResposta = {
  conexao: { conectado: true, latencia_ms: 4, pool_app: 10, pool_worker: 5 },
  servidor: {
    origem: 'superadmin',
    host: '10.42.0.18',
    porta: 5432,
    banco: 'macuxierp',
    versao_pg: '16.14 (Ubuntu 16.14-1.pgdg22.04+1)',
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

const DIAGNOSTICO_DESTINO: DiagnosticoTesteBanco = {
  versao_pg: '16.14 (Ubuntu 16.14-1.pgdg22.04+1)',
  tls: true,
  tls_verificado: true,
  latencia_ms: 8,
  createdb: true,
  createrole: true,
  rota_dev: 'eth0',
  banco_existe: true,
  destino_tem_dados: false,
  tabelas_existentes: 0,
  espaco_livre_bytes: 21_474_836_480,
  tamanho_origem_bytes: 6_871_947_674,
  espaco_suficiente: true,
};

describe('Plataforma › Banco de Dados (Frente D, ADR 0028, Tela Única + Popup Alterar servidor)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formatadores puros: versaoPgCurta, formatarMigracaoCurta, admin_usuario, certificado e helpers de cópia', () => {
    expect(versaoPgCurta('16.14 (Ubuntu 16.14-1.pgdg22.04+1)')).toBe('16.14');
    expect(versaoPgCurta('PostgreSQL 16.4 (Debian 16.4-1.pgdg120+1)')).toBe('16.4');
    expect(versaoPgCurta('16.6')).toBe('16.6');
    expect(versaoPgCurta(null)).toBe('—');

    expect(formatarMigracaoCurta('0130_plataforma_banco_dados.sql')).toBe('0130_plataforma_banco_dados');
    expect(formatarMigracaoCurta('0145_api_rest')).toBe('0145_api_rest');
    expect(formatarMigracaoCurta(null)).toBe('—');

    expect(resolverAdminUsuarioAtual({ admin_usuario: 'macuxiadmin' })).toBe('macuxiadmin');
    expect(resolverAdminUsuarioAtual({})).toBe('Configurado na VM');

    expect(rotuloCertificadoAtual({ tls_ativo: true, tls_modo: 'verify-full' })).toBe('Certificado CA configurado (verify-full)');
    expect(rotuloCertificadoAtual({ tls_ativo: true, tls_modo: 'require' })).toBe('TLS ativo (padrão do servidor)');
    expect(rotuloCertificadoAtual({ tls_ativo: false, tls_modo: 'no-verify' })).toBe('Sem TLS');

    expect(rotuloBotaoCopia('completo')).toBe('Copiar banco');
    expect(rotuloBotaoCopia('limpo')).toBe('Criar banco limpo');

    expect(formatarBytes(2_340_757_504)).toBe('2,18 GB');
    expect(formatarBytes(6_871_947_674, 1)).toBe('6,4 GB');
    expect(formatarBytes(890 * 1024 * 1024)).toBe('890 MB');
    expect(formatarInteiro(148920)).toBe('148.920');
    expect(formatarDataManaus('2026-12-05T22:02:00.000Z')).toBe('05/12/2026 às 18:02 (Manaus)');
    expect(formatarBackupCurto('2026-12-05T07:00:00.000Z')).toBe('Backup 05/12 às 03:00');
    expect(formatarBackupCurto(null)).toBe('Sem backup registrado');
    expect(formatarDuracao(102_000)).toBe('1m 42s');

    const a1 = assinaturaDestino({ host: '10.0.0.1', porta: '5432', banco: 'macuxierp', volume_gib: '20', admin_usuario: 'adm', admin_senha: 'S1', ca_pem: '' });
    const a2 = assinaturaDestino({ host: '10.0.0.1', porta: '5432', banco: 'macuxierp', volume_gib: '20', admin_usuario: 'adm', admin_senha: 'S2', ca_pem: '' });
    expect(a1).toBe(a2);
    expect(a1).not.toContain('S1');

    expect(erroExigeSobrescrita('O banco de destino já contém dados. Confirme explicitamente a sobrescrita.')).toBe(true);
    expect(erroExigeSobrescrita('DESTINO_COM_DADOS')).toBe(true);
    expect(erroExigeSobrescrita('Falha de rede')).toBe(false);
    expect(formatarCronometro(125)).toBe('02:05');
    expect(calcularSegundosDecorridos('2026-12-07T12:00:00.000Z', Date.parse('2026-12-07T12:01:45.000Z'))).toBe(105);
    expect(
      calcularPercentualCopia({
        status: 'em_andamento',
        etapa_atual: 3,
        progresso_pct: 68,
        etapas: [
          { numero: 1, titulo: 'Validar destino', status: 'concluida' },
          { numero: 2, titulo: 'Pausar escrita', status: 'concluida' },
          { numero: 3, titulo: 'Papéis e cópia', status: 'em_andamento' },
          { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente' },
        ],
      }),
    ).toBe(68);
  });

  it('RN-BD-01: redireciona Administrador e Analista para Usuários; Master renderiza tela única sem abas', async () => {
    lerEu.mockResolvedValueOnce({ superadmin: { id: '1', nome: 'Adm', perfil: 'administrador' } });
    await expect(BancoDadosPagina()).rejects.toThrow('REDIRECT:/plataforma/acesso');

    lerEu.mockResolvedValueOnce({ superadmin: { id: '2', nome: 'Master', perfil: 'superadmin' }, totp_ativo: false });
    lerStatus.mockResolvedValueOnce(STATUS_SAUDAVEL);
    const html = renderToStaticMarkup((await BancoDadosPagina()) as never);
    expect(html).toContain('<h1>Banco de Dados</h1>');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('Configurar e trocar servidor');
    expect(html).toContain('>Alterar servidor</button>');
  });

  it('Tela Única: sem <Abas>, 4 cartões com PG 16.14 (sem sufixo Ubuntu), migração sem .sql, tabelas e barra fixa no rodapé', () => {
    const html = renderToStaticMarkup(<TelaBancoDados statusInicial={STATUS_SAUDAVEL} totpAtivo />);

    // Sem abas e sem trilha duplicada
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('Configurar e trocar servidor');
    expect(html).not.toContain('mx-botao-primario');

    // 4 KPIs horizontais
    expect(html).toContain('Conectado · 4 ms');
    expect(html).toContain('Pool app (10) · worker (5)');
    expect(html).toContain('10.42.0.18:5432');
    expect(html).toContain('macuxierp · PG 16.14 · TLS ativo');
    expect(html).not.toContain('Ubuntu 16.14');
    expect(html).toContain('6,4 GB / 20 GiB (32%)');
    expect(html).toContain('4 / 100 conexões');
    expect(html).toContain('class="bd-kpi-valor bd-kpi-migracao bd-codigo" title="0130_plataforma_banco_dados.sql">0130_plataforma_banco_dados</div>');

    // Tabelas de monitoramento
    expect(html).toContain('Maiores tabelas / schemas');
    expect(html).toContain('Papéis do PostgreSQL');
    expect(html).toContain('pg_auth_members sem filiação cruzada');

    // Barra única no rodapé: Alterar servidor (.mx-botao), Atualizar (.mx-botao-secundario) e Reverter (destrutivo à direita)
    expect(html).toContain('class="mx-botao">Alterar servidor</button>');
    expect(html).toMatch(/class="mx-botao-secundario"[^>]*data-botao-atualizar=""[^>]*>Atualizar<\/button>/);
    expect(html).toContain('class="mx-botao-secundario botao-perigo-contorno rodape-destrutivo">Reverter</button>');
    expect(html).not.toContain('Preparar banco');
  });

  it('Popup Único Alterar servidor PostgreSQL: Bloco 1 readonly, Bloco 2 editável 12 colunas SEM tabelas de bancos/tabelas do destino, atalho ERP-04 e modo limpo', () => {
    const statusComAdmin = {
      ...STATUS_SAUDAVEL,
      servidor: { ...STATUS_SAUDAVEL.servidor, admin_usuario: 'macuxiadmin' },
    } as StatusBancoResposta;

    const htmlPopup = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={statusComAdmin}
        totpAtivo={false}
        popupInicial="alterar"
        formInicial={{
          host: '10.42.0.45',
          porta: '5432',
          banco: 'macuxierp',
          volume_gib: '20',
          admin_usuario: 'macuxiadmin',
          admin_senha: 'segredo-teste-invalido',
        }}
        diagnosticoInicial={{
          operacaoId: '550e8400-e29b-41d4-a716-446655440000',
          diagnostico: { ...DIAGNOSTICO_DESTINO, destino_tem_dados: true, tabelas_existentes: 12 },
        }}
      />,
    );

    const popup = htmlPopup.slice(htmlPopup.indexOf('bd-popup-servidor-wrap'));
    expect(popup).toContain('Alterar servidor PostgreSQL');
    expect(popup).not.toContain('mx-botao-primario');

    // Bloco 1 — SERVIDOR ATUAL (readonly espelho 1:1)
    expect(popup).toContain('SERVIDOR ATUAL');
    expect(popup).toContain('Conectado · PG 16.14 · TLS ativo · 6,4 GB usados');
    expect(popup).toMatch(/<input[^>]*id="bd-atual-host"[^>]*disabled=""[^>]*value="10\.42\.0\.18"/);
    expect(popup).toMatch(/<input[^>]*id="bd-atual-usuario"[^>]*disabled=""[^>]*value="macuxiadmin"/);
    expect(popup).toMatch(/<input[^>]*id="bd-atual-senha"[^>]*disabled=""[^>]*value="••••••••••••"/);
    expect(popup).toMatch(/<input[^>]*id="bd-atual-ca"[^>]*disabled=""[^>]*value="Certificado CA configurado \(verify-full\)"/);

    // Bloco 2 — NOVO SERVIDOR POSTGRESQL (12 colunas: 4+2+4+2, 3+4+5, 5+4+3; input CA 1 linha; ZERO tabelas de bancos/tabelas do destino)
    expect(popup).toContain('NOVO SERVIDOR POSTGRESQL');
    expect(popup).toContain('Conexão validada · PG 16.14 · TLS ativo · 8 ms');
    expect(popup).toContain('class="campo bd-col-4"><label for="bd-host">Host / IP privado</label>');
    expect(popup).toContain('class="campo bd-col-2"><label for="bd-porta">Porta</label>');
    expect(popup).toContain('class="campo bd-col-4"><label for="bd-banco">Banco</label>');
    expect(popup).toContain('class="campo bd-col-2"><label for="bd-volume">Volume (GiB)</label>');
    expect(popup).toContain('class="campo bd-col-3"><label for="bd-usuario">Usuário admin do PostgreSQL</label>');
    expect(popup).toContain('class="campo bd-col-5"><label for="bd-ca">Certificado CA PEM (opcional)</label><input id="bd-ca" type="text" class="bd-input-ca"');
    expect(popup).not.toContain('<textarea');
    expect(popup).not.toContain('Bancos em ');
    expect(popup).not.toContain('Tabelas em ');
    expect(popup).not.toContain('bd-modal-banco-destino');

    // Linha 3 integrada (Modo da cópia + Senha Master + Código 2FA + atalho ERP-04 destacado)
    expect(popup).toContain('class="campo bd-col-5"><label for="bd-modo-copia">Modo da cópia</label>');
    expect(popup).toContain('Copiar banco completo (dados, estrutura e papéis)');
    expect(popup).toContain('Criar banco limpo (apenas estrutura e Superadmin)');
    expect(popup).toContain('Senha Master');
    expect(popup).toContain('Código 2FA (6 dígitos)');
    expect(popup).toContain('href="/plataforma/autenticador"');
    expect(popup).toContain('bd-atalho-2fa--destaque');
    expect(popup).toContain('Cadastrar meu autenticador');

    // Aviso inline de sobrescrita quando destino_tem_dados
    expect(popup).toContain('O banco de destino já contém dados e será sobrescrito.');
    expect(popup).toContain('Confirmo sobrescrever o destino.');

    // Rodapé único do popup
    expect(popup).toContain('>Testar conexão</button>');
    expect(popup).toContain('>Copiar banco</button>');
    expect(popup).toContain('class="mx-botao">Ativar banco</button>');
    expect(popup).toContain('>Cancelar</button>');

    // Alternando Modo da cópia para 'limpo' muda rótulo para 'Criar banco limpo'
    const htmlLimpo = renderToStaticMarkup(
      <TelaBancoDados statusInicial={STATUS_SAUDAVEL} totpAtivo popupInicial="alterar" modoCopiaInicial="limpo" />,
    );
    expect(htmlLimpo).toContain('>Criar banco limpo</button>');
  });

  it('Bloco 3 (Andamento da cópia) dentro do popup: spinner vivo, pct, cronômetro mm:ss, barra 4px, 4 etapas e falha dupla BD-04', () => {
    const progressoEmAndamento: ProgressoOperacaoBanco = {
      operacao_id: '550e8400-e29b-41d4-a716-446655440000',
      tipo: 'copiar',
      status: 'em_andamento',
      etapa_atual: 3,
      total_etapas: 4,
      progresso_pct: 68,
      iniciada_em_utc: '2026-12-07T12:00:00.000Z',
      etapas: [
        { numero: 1, titulo: 'Validar destino', status: 'concluida', detalhe: 'TLS · PG 16.14' },
        { numero: 2, titulo: 'Pausar escrita', status: 'concluida', detalhe: 'Escrita pausada' },
        { numero: 3, titulo: 'Papéis e cópia', status: 'em_andamento', detalhe: 'Passo 3/4 · Restaurando tabelas…' },
        { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente', detalhe: null },
      ],
      pronto_para_ativar: false,
      atualizado_em_utc: '2026-12-07T12:02:05.000Z',
    };

    const htmlVivo = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        popupInicial="alterar"
        progressoInicial={progressoEmAndamento}
        agoraInicialMs={Date.parse('2026-12-07T12:02:05.000Z')}
      />,
    );
    expect(htmlVivo).toContain('ANDAMENTO DA CÓPIA');
    expect(htmlVivo).toContain('bd-spinner bd-spinner--sm');
    expect(htmlVivo).toContain('Em andamento · 68% · 02:05');
    expect(htmlVivo).toContain('class="bd-barra-copia" role="progressbar"');
    expect(htmlVivo).toContain('aria-valuenow="68"');
    expect(htmlVivo).toContain('bd-spinner bd-spinner--etapa');
    expect(htmlVivo).toContain('Passo 3/4 · Restaurando tabelas…');

    // Falha dupla do worker (BD-04)
    const falhaDupla = {
      ...progressoEmAndamento,
      status: 'falhou' as const,
      etapas: [
        { numero: 1, titulo: 'Validar destino', status: 'concluida' as const, detalhe: 'TLS · PG 16.14' },
        { numero: 2, titulo: 'Pausar escrita', status: 'concluida' as const, detalhe: 'Escrita pausada' },
        { numero: 3, titulo: 'Papéis e cópia', status: 'falhou' as const, detalhe: 'Falha no pg_restore' },
        { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente' as const, detalhe: null },
      ],
      worker_retomado: false,
      erro_codigo: 'FALHA_COPIA',
      erro_mensagem: 'Falha no pg_restore ao restaurar staging.',
      erro_worker: 'Container macuxierp-worker não atingiu estado running.',
    } as ProgressoOperacaoBanco;

    const resumo = formatarFalhaCopia(falhaDupla);
    expect(resumo.erroPrincipal).toBe('Falha no pg_restore ao restaurar staging.');
    expect(resumo.erroWorker).toBe('Container macuxierp-worker não atingiu estado running.');

    const htmlFalha = renderToStaticMarkup(
      <TelaBancoDados statusInicial={STATUS_SAUDAVEL} popupInicial="alterar" progressoInicial={falhaDupla} />,
    );
    expect(htmlFalha).toContain('Falha na cópia:');
    expect(htmlFalha).toContain('Worker não retomado');
    expect(htmlFalha).toContain('Falha ao retomar worker:');
    expect(htmlFalha).toContain('Container macuxierp-worker não atingiu estado running.');
  });

  it('globals.css define popup 780px cabeçalho Azul Noite, migração com ellipsis, input CA 1 linha e zero cor literal em .bd-*', () => {
    const css = readFileSync(join(__dirname, '../../../globals.css'), 'utf8');
    expect(css).toContain('.bd-popup-servidor-wrap .mx-janela { width: min(780px, 100%); max-width: 780px; }');
    expect(css).toContain('.bd-popup-servidor-wrap .mx-janela-cab { background: var(--mx-cor-azul-noite);');
    expect(css).toContain('.bd-kpi-migracao { font-size: var(--mx-tamanho-pequeno); font-weight: var(--mx-peso-titulo);');
    expect(css).toContain('text-overflow: ellipsis;');
    expect(css).toContain('.bd-input-ca { display: block; width: 100%; height: var(--mx-medida-altura-campo);');
    expect(css).toContain('.bd-rodape .mx-botao:disabled, .bd-modal-rodape .mx-botao:disabled');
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

const PAYLOAD_ATIVAR_VALIDO = {
  operacao_id: '550e8400-e29b-41d4-a716-446655440000',
  destino: {
    host: '10.42.0.45',
    porta: 5432,
    banco: 'macuxierp_hml',
    volume_gib: 40,
    admin_usuario: 'pgadmin',
    admin_senha: 'segredo-teste-nao-real',
  },
  senha_master: 'senha-master-teste',
  codigo_totp: '123456',
};

const PAYLOAD_REVERTER_VALIDO = {
  senha_master: 'senha-master-teste',
  codigo_totp: '123456',
};

describe('Virada resiliente (Ativar e Reverter durante reinício da API)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('acoes.ts marca reconectar: true em ConfigIndisponivel e ErroPlataforma 502/503/504, mas nunca em 401/403/409/422', async () => {
    ativarBancoMock.mockRejectedValueOnce(new ConfigIndisponivel('HTTP 502'));
    const r502 = await ativarBancoAcao(PAYLOAD_ATIVAR_VALIDO, 'idem-1');
    expect(r502.ok).toBe(false);
    expect('reconectar' in r502 && r502.reconectar).toBe(true);

    for (const status of [502, 503, 504]) {
      ativarBancoMock.mockRejectedValueOnce(new ErroPlataforma(status, 'INDISPONIVEL', {}, 'API reiniciando'));
      const r = await ativarBancoAcao(PAYLOAD_ATIVAR_VALIDO, `idem-${status}`);
      expect(r.ok).toBe(false);
      expect('reconectar' in r && r.reconectar).toBe(true);
    }

    reverterBancoMock.mockRejectedValueOnce(new ConfigIndisponivel('API não respondeu'));
    const rRev = await reverterBancoAcao(PAYLOAD_REVERTER_VALIDO, 'idem-rev-1');
    expect(rRev.ok).toBe(false);
    expect('reconectar' in rRev && rRev.reconectar).toBe(true);

    // Erros definitivos de negócio/credencial NUNCA entram em reconectar
    const definitivos = [
      new ErroPlataforma(401, 'TOTP_INVALIDO', {}, 'Código 2FA inválido.'),
      new ErroPlataforma(403, 'TOTP_OBRIGATORIO', {}, 'Ative o 2FA antes de continuar.'),
      new ErroPlataforma(409, 'OPERACAO_EM_ANDAMENTO', {}, 'Já existe uma operação em andamento.'),
      new ErroPlataforma(422, 'BANCO_INCOMPATIVEL', {}, 'Migração pendente no destino.'),
    ];
    for (const err of definitivos) {
      ativarBancoMock.mockRejectedValueOnce(err);
      const r = await ativarBancoAcao(PAYLOAD_ATIVAR_VALIDO, `idem-def-${err.status}`);
      expect(r.ok).toBe(false);
      expect('reconectar' in r && r.reconectar).toBeFalsy();
    }
  });

  it('Caso 1: ativarBancoAcao retorna reconectar: true -> fecha modal, exibe spinner vivo, tolera !st.ok, aguarda operacao_vm_em_andamento e confirma novo host', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));

    // 1) Ação falha com 502/ConfigIndisponivel durante reinício esperado do container api
    ativarBancoMock.mockRejectedValueOnce(new ConfigIndisponivel('HTTP 502'));
    const sub = await executarSubmissaoVirada({
      tipo: 'ativar',
      alvo: { host: '10.42.0.45', porta: 5432, banco: 'macuxierp_hml' },
      executar: () => ativarBancoAcao(PAYLOAD_ATIVAR_VALIDO, 'idem-caso-1'),
    });

    expect(sub.modo).toBe('reconectar');
    if (sub.modo !== 'reconectar') throw new Error('Esperava modo reconectar');

    // Renderização durante a virada: modal fechado, spinner vivo exibido e botões de virada/destrutivos desabilitados
    const htmlDurante = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        viradaInicial={sub.virada}
      />,
    );
    expect(htmlDurante).not.toContain('role="dialog"');
    expect(htmlDurante).toContain('bd-spinner bd-spinner--sm');
    expect(htmlDurante).toContain(
      'Ativando 10.42.0.45:5432/macuxierp_hml e reiniciando a API… aguardando confirmação.',
    );
    expect(htmlDurante).not.toContain('Preparar banco');
    expect(htmlDurante).toMatch(/disabled=""[^>]*>Alterar servidor</);
    expect(htmlDurante).toMatch(/disabled=""[^>]*>Reverter</);

    // 2) Polling resiliente:
    //    - 1ª consulta: API ainda fora (!st.ok) -> ignorado
    //    - 2ª consulta: API voltou, mas dbctl ainda valida /v1/saude (operacao_vm_em_andamento: true) -> aguarda
    //    - 3ª consulta: novo host ativo e operacao_vm_em_andamento: false -> sucesso!
    const statusAindaNaVm: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      operacao_vm_em_andamento: true,
    };
    const statusAtivado: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      servidor: {
        ...STATUS_SAUDAVEL.servidor,
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp_hml',
      },
      operacao_vm_em_andamento: false,
      ultima_virada: {
        tipo: 'ativar',
        resultado: 'ok',
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp_hml',
        motivo: null,
        concluida_em_utc: '2026-12-07T18:00:06.000Z',
      },
    };

    lerStatus
      .mockRejectedValueOnce(new ConfigIndisponivel('HTTP 502'))
      .mockResolvedValueOnce(statusAindaNaVm)
      .mockResolvedValueOnce(statusAtivado);

    const atualizacoes: StatusBancoResposta[] = [];
    let desfecho: DesfechoViradaBanco | null = null;
    const parar = iniciarPollingVirada({
      virada: sub.virada,
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: (st) => atualizacoes.push(st),
      aoConcluir: (d) => {
        desfecho = d;
      },
    });

    // 1º ciclo (2 s): !st.ok tolerado
    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(atualizacoes).toHaveLength(0);
    expect(desfecho).toBeNull();

    // 2º ciclo (4 s): operacao_vm_em_andamento: true -> atualiza status mas segue aguardando
    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(atualizacoes).toHaveLength(1);
    expect(atualizacoes[0]?.operacao_vm_em_andamento).toBe(true);
    expect(desfecho).toBeNull();

    // 3º ciclo (6 s): novo host ativo + operacao_vm_em_andamento: false -> conclui com sucesso
    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(atualizacoes).toHaveLength(2);
    expect(desfecho).toEqual({
      tipo: 'sucesso',
      mensagem: 'Banco ativado (10.42.0.45:5432 · macuxierp_hml).',
      status: statusAtivado,
    });
    parar();
  });

  it('Caso 2: ativarBancoAcao retorna reconectar: true -> status volta com host anterior e rollback_executado -> exibe motivo real do rollback', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:10:00.000Z'));

    ativarBancoMock.mockRejectedValueOnce(new ErroPlataforma(503, 'API_REINICIANDO', {}, 'Reiniciando'));
    const sub = await executarSubmissaoVirada({
      tipo: 'ativar',
      alvo: { host: '10.42.0.45', porta: 5432, banco: 'macuxierp_hml' },
      executar: () => ativarBancoAcao(PAYLOAD_ATIVAR_VALIDO, 'idem-caso-2'),
    });
    expect(sub.modo).toBe('reconectar');
    if (sub.modo !== 'reconectar') throw new Error('Esperava modo reconectar');

    const statusRollback: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      operacao_vm_em_andamento: false,
      ultima_virada: {
        tipo: 'ativar',
        resultado: 'rollback_executado',
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp_hml',
        motivo: 'Falha no /v1/saude',
        concluida_em_utc: '2026-12-07T18:10:04.000Z',
      },
    };
    lerStatus.mockResolvedValueOnce(statusRollback);

    let desfecho: DesfechoViradaBanco | null = null;
    const parar = iniciarPollingVirada({
      virada: sub.virada,
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: vi.fn(),
      aoConcluir: (d) => {
        desfecho = d;
      },
    });

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(desfecho).not.toBeNull();
    expect(desfecho!.tipo).toBe('erro');
    expect(desfecho!.mensagem).toContain('Falha no /v1/saude');
    parar();
  });

  it('Caso 3: ativarBancoAcao retorna erro de credenciais (sem reconectar) -> NÃO entra em polling e mantém erro para o modal', async () => {
    ativarBancoMock.mockRejectedValueOnce(new ErroPlataforma(401, 'TOTP_INVALIDO', {}, 'Código 2FA (TOTP) inválido.'));
    const sub = await executarSubmissaoVirada({
      tipo: 'ativar',
      alvo: { host: '10.42.0.45', porta: 5432, banco: 'macuxierp_hml' },
      executar: () => ativarBancoAcao(PAYLOAD_ATIVAR_VALIDO, 'idem-caso-3'),
    });

    expect(sub).toEqual({
      modo: 'erro',
      erro: 'Código 2FA (TOTP) inválido.',
      chaveNova: false,
    });
    expect(lerStatus).not.toHaveBeenCalled();

    // Popup continua aberto (nenhum spinner de virada renderizado)
    const htmlModalAberto = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        popupInicial="alterar"
      />,
    );
    expect(htmlModalAberto).toContain('role="dialog"');
    expect(htmlModalAberto).not.toContain('reiniciando a API');
  });

  it('Caso 4: reverterBancoAcao retorna reconectar: true -> polling confirma reversão para banco_anterior', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:20:00.000Z'));

    reverterBancoMock.mockRejectedValueOnce(new ConfigIndisponivel('HTTP 502'));
    const alvoAnterior = {
      host: STATUS_SAUDAVEL.banco_anterior!.host,
      porta: STATUS_SAUDAVEL.banco_anterior!.porta,
      banco: STATUS_SAUDAVEL.banco_anterior!.banco,
    };

    const sub = await executarSubmissaoVirada({
      tipo: 'reverter',
      alvo: alvoAnterior,
      executar: () => reverterBancoAcao(PAYLOAD_REVERTER_VALIDO, 'idem-caso-4'),
    });
    expect(sub.modo).toBe('reconectar');
    if (sub.modo !== 'reconectar') throw new Error('Esperava modo reconectar');

    expect(mensagemViradaEmAndamento(sub.virada, false)).toBe(
      'Revertendo para 10.42.0.10:5432/macuxierp e reiniciando a API… aguardando confirmação.',
    );

    const statusRevertido: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      servidor: {
        ...STATUS_SAUDAVEL.servidor,
        host: '10.42.0.10',
        porta: 5432,
        banco: 'macuxierp',
      },
      operacao_vm_em_andamento: false,
      ultima_virada: {
        tipo: 'reverter',
        resultado: 'ok',
        host: '10.42.0.10',
        porta: 5432,
        banco: 'macuxierp',
        motivo: null,
        concluida_em_utc: '2026-12-07T18:20:04.000Z',
      },
    };
    lerStatus
      .mockRejectedValueOnce(new ConfigIndisponivel('API não respondeu'))
      .mockResolvedValueOnce(statusRevertido);

    let desfecho: DesfechoViradaBanco | null = null;
    const parar = iniciarPollingVirada({
      virada: sub.virada,
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: vi.fn(),
      aoConcluir: (d) => {
        desfecho = d;
      },
    });

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(desfecho).toBeNull();

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(desfecho).toEqual({
      tipo: 'sucesso',
      mensagem: 'Banco anterior restaurado (10.42.0.10:5432 · macuxierp).',
      status: statusRevertido,
    });
    parar();
  });

  it('Caso 5: carregamento inicial com operacao_vm_em_andamento: true mostra aviso com spinner e desabilita Reverter até liberar', async () => {
    vi.useFakeTimers();
    const statusOcupado: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      operacao_vm_em_andamento: true,
    };

    const htmlBloqueado = renderToStaticMarkup(
      <TelaBancoDados statusInicial={statusOcupado} popupInicial="alterar" />,
    );
    expect(htmlBloqueado).toContain('bd-spinner bd-spinner--sm');
    expect(htmlBloqueado).toContain(MENSAGEM_OPERACAO_VM_EM_ANDAMENTO);
    expect(htmlBloqueado).not.toContain('Preparar banco');
    expect(htmlBloqueado).toMatch(/disabled=""[^>]*>Alterar servidor</);
    expect(htmlBloqueado).toMatch(/disabled=""[^>]*>Copiar banco</);
    expect(htmlBloqueado).toMatch(/disabled=""[^>]*>Ativar banco</);
    expect(htmlBloqueado).toMatch(/disabled=""[^>]*>Reverter</);

    // Polling de operação na VM continua até operacao_vm_em_andamento virar false
    const statusLiberado: StatusBancoResposta = {
      ...STATUS_SAUDAVEL,
      operacao_vm_em_andamento: false,
    };
    lerStatus
      .mockRejectedValueOnce(new ConfigIndisponivel('HTTP 502'))
      .mockResolvedValueOnce(statusOcupado)
      .mockResolvedValueOnce(statusLiberado);

    let ultimoStatus: StatusBancoResposta = statusOcupado;
    let concluiu = false;
    const parar = iniciarPollingOperacaoVm({
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: (st) => {
        ultimoStatus = st;
      },
      aoConcluir: () => {
        concluiu = true;
      },
    });

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(concluiu).toBe(false);

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(concluiu).toBe(false);
    expect(ultimoStatus.operacao_vm_em_andamento).toBe(true);

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(concluiu).toBe(true);
    expect(ultimoStatus.operacao_vm_em_andamento).toBe(false);
    parar();

    // Após liberar, aviso some e Alterar servidor / Reverter voltam habilitados
    const htmlLiberado = renderToStaticMarkup(
      <TelaBancoDados statusInicial={ultimoStatus} />,
    );
    expect(htmlLiberado).not.toContain(MENSAGEM_OPERACAO_VM_EM_ANDAMENTO);
    expect(htmlLiberado).not.toMatch(/disabled=""[^>]*>Reverter</);
    expect(htmlLiberado).toContain('>Reverter</button>');
  });

  it('tolera exceção de transporte na Server Action e encerra com aviso orientando Atualizar após 90 s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:30:00.000Z'));

    // Exceção crua de rede no browser também aciona reconectar
    const sub = await executarSubmissaoVirada({
      tipo: 'ativar',
      alvo: { host: '10.42.0.45', porta: 5432, banco: 'macuxierp_hml' },
      executar: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    expect(sub.modo).toBe('reconectar');
    if (sub.modo !== 'reconectar') throw new Error('Esperava modo reconectar');

    lerStatus.mockRejectedValue(new ConfigIndisponivel('HTTP 502'));

    let desfecho: DesfechoViradaBanco | null = null;
    const parar = iniciarPollingVirada({
      virada: sub.virada,
      consultarStatus: atualizarStatusBancoAcao,
      aoAtualizarStatus: vi.fn(),
      aoConcluir: (d) => {
        desfecho = d;
      },
    });

    await vi.advanceTimersByTimeAsync(TIMEOUT_POLLING_VIRADA_MS - INTERVALO_POLLING_VIRADA_MS);
    expect(desfecho).toBeNull();

    await vi.advanceTimersByTimeAsync(INTERVALO_POLLING_VIRADA_MS);
    expect(desfecho).toEqual({
      tipo: 'timeout',
      mensagem: MENSAGEM_TIMEOUT_VIRADA,
    });
    expect(desfecho!.mensagem).toContain('Atualizar');
    parar();
  });
});

describe('Hotfix Atualizar (sem revalidatePath), Reverter, dispatch Copiar/Limpo e guardas estáticas', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('atualizarStatusBancoAcao NÃO chama revalidatePath, preservando o estado da tela e campos preenchidos', async () => {
    lerStatus.mockResolvedValueOnce(STATUS_SAUDAVEL);
    const r = await atualizarStatusBancoAcao();
    expect(r).toEqual({ ok: true, valor: STATUS_SAUDAVEL });
    expect(revalidarCaminho).not.toHaveBeenCalled();

    const html = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        popupInicial="alterar"
        formInicial={{ host: '10.42.0.45', banco: 'macuxierp' }}
      />,
    );
    expect(html).toContain('value="10.42.0.45"');
    expect(html).toContain('value="macuxierp"');
    expect(html).toContain('data-botao-atualizar=""');
  });

  it('modal compacto Reverter exibe origem/anterior, Senha Master + Código 2FA + atalho ERP-04 e botão Confirmar reversão', () => {
    const htmlRev = renderToStaticMarkup(
      <TelaBancoDados statusInicial={STATUS_SAUDAVEL} totpAtivo={false} popupInicial="reverter" />,
    );
    const dialogo = htmlRev.slice(htmlRev.indexOf('role="dialog"'));
    expect(dialogo).toContain('Reverter banco');
    expect(dialogo).toContain('10.42.0.18:5432 · macuxierp');
    expect(dialogo).toContain('10.42.0.10:5432 · macuxierp');
    expect(dialogo).toContain('Senha Master');
    expect(dialogo).toContain('Código 2FA (6 dígitos)');
    expect(dialogo).toContain('href="/plataforma/autenticador"');
    expect(dialogo).toContain('Confirmar reversão');
    expect(dialogo).not.toContain('mx-botao-primario');
  });

  it('opção __limpo__ despacha prepararBancoAcao(modo_preparo: superadmin) e modo completo despacha copiarBancoAcao', async () => {
    expect(descreverModalCopia(ORIGEM_BANCO_LIMPO)).toEqual({
      modo: 'limpo',
      titulo: 'Criar banco limpo',
      rotuloConfirmar: 'Confirmar banco limpo',
      exigeConfirmacaoForte: false,
    });
    expect(descreverModalCopia('macuxierp')).toEqual({
      modo: 'copiar',
      titulo: 'Confirmar cópia',
      rotuloConfirmar: 'Confirmar cópia',
      exigeConfirmacaoForte: true,
    });

    prepararBancoMock.mockResolvedValueOnce({ ok: true, banco: 'macuxierp' });
    const execLimpo = await executarAcaoModalCopia({
      origem: ORIGEM_BANCO_LIMPO,
      operacaoId: PAYLOAD_ATIVAR_VALIDO.operacao_id,
      destino: PAYLOAD_ATIVAR_VALIDO.destino,
      destinoTemDados: true,
      confirmarSobrescrita: true,
      senhaMaster: '',
      codigoTotp: '',
      chaveIdempotencia: 'idem-limpo-1',
      preparar: prepararBancoAcao,
      copiar: copiarBancoAcao,
    });
    expect(execLimpo.modo).toBe('limpo');
    expect(execLimpo.resultado.ok).toBe(true);
    expect(prepararBancoMock).toHaveBeenCalledTimes(1);
    expect(prepararBancoMock).toHaveBeenCalledWith(
      'token-teste',
      expect.objectContaining({
        operacao_id: PAYLOAD_ATIVAR_VALIDO.operacao_id,
        modo_preparo: 'superadmin',
        confirmar_sobrescrita: true,
      }),
      'idem-limpo-1',
    );
    expect(copiarBancoMock).not.toHaveBeenCalled();

    copiarBancoMock.mockResolvedValueOnce({
      operacao_id: PAYLOAD_ATIVAR_VALIDO.operacao_id,
      tipo: 'copiar',
      status: 'em_andamento',
      etapa_atual: 1,
      total_etapas: 4,
      progresso_pct: 10,
      iniciada_em_utc: '2026-12-07T18:00:00.000Z',
      etapas: [],
      pronto_para_ativar: false,
      atualizado_em_utc: '2026-12-07T18:00:00.000Z',
    });
    const execCopiar = await executarAcaoModalCopia({
      origem: 'macuxierp',
      operacaoId: PAYLOAD_ATIVAR_VALIDO.operacao_id,
      destino: PAYLOAD_ATIVAR_VALIDO.destino,
      destinoTemDados: true,
      confirmarSobrescrita: true,
      senhaMaster: 'senha-master-teste',
      codigoTotp: '123456',
      chaveIdempotencia: 'idem-copiar-1',
      preparar: prepararBancoAcao,
      copiar: copiarBancoAcao,
    });
    expect(execCopiar.modo).toBe('copiar');
    expect(execCopiar.resultado.ok).toBe(true);
    expect(copiarBancoMock).toHaveBeenCalledTimes(1);
    expect(copiarBancoMock).toHaveBeenCalledWith(
      'token-teste',
      expect.objectContaining({
        operacao_id: PAYLOAD_ATIVAR_VALIDO.operacao_id,
        banco_origem: 'macuxierp',
        confirmar_sobrescrita: true,
      }),
      'idem-copiar-1',
    );
  });

  it('guardas estáticas: zero mx-botao-primario, zero <Abas>, zero inspecionarBancoAcao e zero listagem de bancos/tabelas do destino', () => {
    const fonteTela = readFileSync(join(__dirname, 'tela-banco-dados.tsx'), 'utf8');
    expect(fonteTela).not.toContain('mx-botao-primario');
    expect(fonteTela).not.toContain('<Abas');
    expect(fonteTela).not.toContain('inspecionarBancoAcao');
    expect(fonteTela).not.toContain('Preparar banco');
    expect(fonteTela).not.toContain('<textarea');
  });
});


