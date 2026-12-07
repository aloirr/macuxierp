import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InspecionarBancoResposta, ProgressoOperacaoBanco, StatusBancoResposta } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigIndisponivel, ErroPlataforma } from '@/lib/config/erros';
import { ativarBancoAcao, atualizarStatusBancoAcao, copiarBancoAcao, prepararBancoAcao, reverterBancoAcao } from './acoes';
import {
  assinaturaDestino,
  bancoTemDadosInspecionado,
  calcularPercentualCopia,
  calcularSegundosDecorridos,
  descreverModalCopia,
  ehSituacaoExcecaoBanco,
  erroExigeSobrescrita,
  formatarBackupCurto,
  formatarBytes,
  formatarCronometro,
  formatarDataManaus,
  formatarDuracao,
  formatarFalhaCopia,
  formatarInteiro,
  opcoesBancosUnicos,
  ORIGEM_BANCO_LIMPO,
  resolverBancoPadraoModal,
  rotuloSituacaoBanco,
  tomSituacaoExcecaoBanco,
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

const INSPECAO_MULTIBANCO: InspecionarBancoResposta = {
  ok: true,
  host: '10.42.0.45',
  porta: 5432,
  banco_selecionado: 'macuxierp_hml',
  versao_pg: '16.6',
  tls: true,
  tls_verificado: true,
  latencia_ms: 8,
  bancos_destino: [
    {
      nome: 'macuxierp_hml',
      tamanho_bytes: 52_428_800,
      tabelas_qtd: 42,
      ultima_migracao: '0140_ia.sql',
      rls_violacoes: 0,
      situacao: 'pronto',
    },
    {
      nome: 'macuxierp_vazio',
      tamanho_bytes: 8_388_608,
      tabelas_qtd: 0,
      ultima_migracao: null,
      rls_violacoes: 0,
      situacao: 'vazio',
    },
  ],
  bancos_origem: ['macuxierp', 'macuxierp_prod'],
  maiores_tabelas: [
    { schema: 'fiscal', tabela: 'nfe_xml', tamanho_bytes: 12_582_912, linhas_estimadas: 4210 },
    { schema: 'cadastros', tabela: 'cliente', tamanho_bytes: 4_194_304, linhas_estimadas: 980 },
  ],
  atualizado_em_utc: '2026-12-07T10:00:00.000Z',
};

describe('Plataforma › Banco de Dados (Frente D, ADR 0028, paridade multibanco FDV)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formatadores puros e helpers multibanco/sobrescrita', () => {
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

    expect(rotuloSituacaoBanco('pronto')).toBe('Pronto');
    expect(rotuloSituacaoBanco('vazio')).toBe('Vazio');
    expect(rotuloSituacaoBanco('com_tabelas')).toBe('Com tabelas');
    expect(rotuloSituacaoBanco('rls_pendente')).toBe('RLS pendente');
    expect(rotuloSituacaoBanco('inacessivel')).toBe('Inacessível');

    expect(ehSituacaoExcecaoBanco('pronto')).toBe(false);
    expect(ehSituacaoExcecaoBanco('vazio')).toBe(false);
    expect(ehSituacaoExcecaoBanco('com_tabelas')).toBe(false);
    expect(ehSituacaoExcecaoBanco('rls_pendente')).toBe(true);
    expect(ehSituacaoExcecaoBanco('inacessivel')).toBe(true);

    expect(bancoTemDadosInspecionado(INSPECAO_MULTIBANCO.bancos_destino[0])).toBe(true);
    expect(bancoTemDadosInspecionado(INSPECAO_MULTIBANCO.bancos_destino[1])).toBe(false);
    expect(bancoTemDadosInspecionado(undefined)).toBe(false);

    expect(erroExigeSobrescrita('O banco de destino já contém dados. Confirme explicitamente a sobrescrita.')).toBe(true);
    expect(erroExigeSobrescrita('DESTINO_COM_DADOS')).toBe(true);
    expect(erroExigeSobrescrita('Falha de rede')).toBe(false);

    expect(opcoesBancosUnicos('macuxierp_novo', ['macuxierp_hml', 'macuxierp_novo', 'macuxierp_vazio'])).toEqual([
      'macuxierp_novo',
      'macuxierp_hml',
      'macuxierp_vazio',
    ]);

    expect(formatarCronometro(0)).toBe('00:00');
    expect(formatarCronometro(65)).toBe('01:05');
    expect(formatarCronometro(612)).toBe('10:12');
    expect(calcularSegundosDecorridos('2026-12-07T12:00:00.000Z', Date.parse('2026-12-07T12:01:23.000Z'))).toBe(83);
    expect(
      calcularPercentualCopia({
        status: 'em_andamento',
        etapa_atual: 3,
        progresso_pct: 68,
        etapas: [
          { numero: 1, titulo: 'Validar destino', status: 'concluida' },
          { numero: 2, titulo: 'Pausar workers', status: 'concluida' },
          { numero: 3, titulo: 'Papéis e cópia', status: 'em_andamento' },
          { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente' },
        ],
      }),
    ).toBe(68);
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

  it('renderiza 4 KPIs, formulário 12 colunas em 2 linhas, barra única sem Preparar banco (mx-botao em Ativar e mx-botao-secundario em Atualizar) e ZERO badge verde', () => {
    const html = renderToStaticMarkup(<TelaBancoDados statusInicial={STATUS_SAUDAVEL} />);

    // Título sem trilha duplicada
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

    // Formulário 12 colunas: Linha 1 (4/2/4/2) e Linha 2 (4/4/4) com CA compacto 1 linha
    expect(html).toContain('class="campo bd-col-4"><label for="bd-host">Host / IP privado</label>');
    expect(html).toContain('class="campo bd-col-2"><label for="bd-porta">Porta</label>');
    expect(html).toContain('class="campo bd-col-4"><label for="bd-banco">Banco</label>');
    expect(html).toContain('class="campo bd-col-2"><label for="bd-volume">Volume (GiB)</label>');
    expect(html).toContain('class="campo bd-col-4"><label for="bd-usuario">Usuário admin do PostgreSQL</label>');
    expect(html).toContain('Senha admin do PostgreSQL');
    expect(html).toContain('class="campo bd-col-4"><label for="bd-ca">Certificado CA PEM (opcional)</label><textarea id="bd-ca" rows="1" class="bd-textarea-ca"');

    // Rodapé único sem Preparar banco, zero mx-botao-primario, mx-botao em Ativar banco e mx-botao-secundario em Atualizar
    expect(html).not.toContain('prevalece sobre os Secrets');
    expect(html).not.toContain('Preparar banco');
    expect(html).not.toContain('mx-botao-primario');
    expect(html).toContain('>Testar conexão</button>');
    expect(html).toContain('>Copiar banco</button>');
    expect(html).toContain('class="mx-botao" disabled="">Ativar banco</button>');
    expect(html).toContain('>Atualizar</button>');
    expect(html).toContain('>Reverter</button>');
    // Atualizar usa mx-botao-secundario nas duas abas (Monitoramento e Configurar e trocar servidor)
    expect(html.match(/class="mx-botao-secundario"[^>]*data-botao-atualizar=""[^>]*>Atualizar<\/button>/g)?.length).toBe(2);

    // ZERO badge verde em estado saudável
    expect(html).not.toContain('Filiação cruzada detectada');
    expect(html).not.toContain('Sem conexão');
  });

  it('renderiza Tabela 1 clicável (Bancos em host:porta) e Tabela 2 (Tabelas em banco) sem badge verde em estados normais', () => {
    const html = renderToStaticMarkup(
      <TelaBancoDados statusInicial={STATUS_SAUDAVEL} abaInicial="trocar" inspecaoInicial={INSPECAO_MULTIBANCO} />,
    );

    // Tabela 1 clicável
    expect(html).toContain('Bancos em 10.42.0.45:5432');
    expect(html).toContain('Clique em um banco para consultar');
    expect(html).toContain('<strong>PostgreSQL</strong> 16.6');
    expect(html).toContain('<strong>TLS</strong> Verificado');
    expect(html).toContain('<strong>Latência</strong> 8 ms');
    expect(html).toContain('type="radio"');
    expect(html).toContain('macuxierp_hml');
    expect(html).toContain('macuxierp_vazio');
    expect(html).toContain('0140_ia.sql');
    expect(html).toContain('<span>Pronto</span>');
    expect(html).toContain('<span>Vazio</span>');
    expect(html).toContain('<span>Ok</span>');

    // Tabela 2 (Tabelas em <banco>)
    expect(html).toContain('Tabelas em macuxierp_hml');
    expect(html).toContain('>Schema</th>');
    expect(html).toContain('>Tabela</th>');
    expect(html).toContain('>Tamanho</th>');
    expect(html).toContain('>Linhas</th>');
    expect(html).toContain('cadastros');
    expect(html).toContain('4.210');
  });

  it('progresso vivo na cópia: spinner no topo direito com pct e cronômetro mm:ss, barra 4px e spinner na etapa em andamento', () => {
    const progressoEmAndamento: ProgressoOperacaoBanco = {
      operacao_id: '550e8400-e29b-41d4-a716-446655440000',
      tipo: 'copiar',
      status: 'em_andamento',
      etapa_atual: 3,
      total_etapas: 4,
      progresso_pct: 68,
      iniciada_em_utc: '2026-12-07T12:00:00.000Z',
      etapas: [
        { numero: 1, titulo: 'Validar destino', status: 'concluida', detalhe: 'TLS · PG 16.6 · 40 GiB' },
        { numero: 2, titulo: 'Pausar workers', status: 'concluida', detalhe: 'Escrita pausada com segurança' },
        {
          numero: 3,
          titulo: 'Papéis e cópia',
          status: 'em_andamento',
          detalhe: 'Passo 3/4 · Restaurando tabelas no destino (pg_restore)…',
        },
        { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente', detalhe: null },
      ],
      pronto_para_ativar: false,
      atualizado_em_utc: '2026-12-07T12:01:05.000Z',
    };

    const html = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        inspecaoInicial={INSPECAO_MULTIBANCO}
        progressoInicial={progressoEmAndamento}
        agoraInicialMs={Date.parse('2026-12-07T12:01:05.000Z')}
      />,
    );

    // Topo direito: spinner + Em andamento · 68% · 01:05
    expect(html).toContain('bd-status-vivo');
    expect(html).toContain('bd-spinner bd-spinner--sm');
    expect(html).toContain('Em andamento · 68% · 01:05');

    // Barra fina 4px animada
    expect(html).toContain('class="bd-barra-copia" role="progressbar"');
    expect(html).toContain('aria-valuenow="68"');
    expect(html).toContain('class="bd-barra-copia-fill " style="width:68%"');

    // Etapa 3 em andamento troca círculo numérico pelo spinner e mostra sub-etapa viva
    expect(html).toContain('bd-etapa bd-etapa--ativa');
    expect(html).toContain('bd-spinner bd-spinner--etapa');
    expect(html).toContain('Passo 3/4 · Restaurando tabelas no destino (pg_restore)…');
    expect(html).not.toContain('class="bd-etapa-num" aria-hidden="true">3<');
  });

  it('ZERO redundância no modal unificado de Copiar banco (cópia completa × Banco limpo __limpo__): 2 colunas, cada IP 1x e classe mx-botao', () => {
    const htmlCopiar = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        inspecaoInicial={INSPECAO_MULTIBANCO}
        modalInicial="copiar"
      />,
    );
    const dialogoCopiar = htmlCopiar.slice(htmlCopiar.indexOf('role="dialog"'));
    expect(dialogoCopiar).toContain('>Confirmar cópia<');
    expect(dialogoCopiar).not.toContain('Confirmar cópia / migração');
    expect(dialogoCopiar).not.toContain('bd-modal-resumo');
    expect(dialogoCopiar).not.toContain('mx-botao-primario');
    expect(dialogoCopiar).toContain('class="mx-botao"');
    expect(dialogoCopiar).toContain('Origem · 10.42.0.18');
    expect(dialogoCopiar).toContain('Destino · 10.42.0.45');
    // 1ª opção padrão: cópia completa; última opção: Banco limpo (__limpo__)
    expect(dialogoCopiar).toContain('<option value="macuxierp" selected="">macuxierp (atual · cópia completa)</option>');
    expect(dialogoCopiar).toContain('>macuxierp_prod</option>');
    expect(dialogoCopiar).toContain(`<option value="${ORIGEM_BANCO_LIMPO}">Banco limpo (só estrutura e Superadmin)</option></select>`);
    expect(dialogoCopiar).toContain('>macuxierp_hml</option>');
    expect(dialogoCopiar).not.toContain('macuxierp_hml (atual)');
    // Cada IP aparece exatamente 1 única vez no modal
    expect(dialogoCopiar.match(/10\.42\.0\.18/g)?.length).toBe(1);
    expect(dialogoCopiar.match(/10\.42\.0\.45/g)?.length).toBe(1);
    // Sobrescrita enxuta sem repetir IP nem banco
    expect(dialogoCopiar).toContain('O destino já possui dados e será sobrescrito.');
    expect(dialogoCopiar).toContain('Confirmo sobrescrever o destino.');
    // Senha Master + micro legenda no modo cópia completa
    expect(dialogoCopiar).toContain('Senha de login do Master (Macuxi ERP)');
    expect(dialogoCopiar).toContain('Não é a senha do PostgreSQL.');

    // Modo Banco limpo (__limpo__): alterna título para "Criar banco limpo", botão primário para "Confirmar banco limpo" e dispensa 2FA/senha
    const htmlLimpo = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        inspecaoInicial={INSPECAO_MULTIBANCO}
        modalInicial="copiar"
        origemInicialModal={ORIGEM_BANCO_LIMPO}
      />,
    );
    const dialogoLimpo = htmlLimpo.slice(htmlLimpo.indexOf('role="dialog"'));
    expect(dialogoLimpo).toContain('>Criar banco limpo<');
    expect(dialogoLimpo).toContain('>Confirmar banco limpo</button>');
    expect(dialogoLimpo).toContain('class="mx-botao"');
    expect(dialogoLimpo).not.toContain('bd-modal-resumo');
    expect(dialogoLimpo).not.toContain('Senha de login do Master');
    expect(dialogoLimpo).toContain(`<option value="${ORIGEM_BANCO_LIMPO}" selected="">Banco limpo (só estrutura e Superadmin)</option>`);
  });

  it('globals.css define spinner girando, barra 4px, disabled 0.55 para .mx-botao e alinha altura de CampoSenha e textarea CA', () => {
    const css = readFileSync(join(__dirname, '../../../globals.css'), 'utf8');
    expect(css).toContain('@keyframes bd-girar');
    expect(css).toContain('border-top-color: var(--mx-cor-marca, var(--mx-cor-azul-noite))');
    expect(css).toContain('.bd-barra-copia { height: 4px;');
    expect(css).toContain('.bd-grade-12 .campo > label { margin-bottom: 4px; line-height: 1.5; }');
    expect(css).toContain('height: var(--mx-medida-altura-campo); min-height: var(--mx-medida-altura-campo);');
    expect(css).toContain('.bd-modal-corpo .campo { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }');
    expect(css).toContain('.bd-rodape .mx-botao:disabled, .bd-modal-rodape .mx-botao:disabled { background: var(--mx-cor-azul-noite); border-color: var(--mx-cor-azul-noite); color: var(--mx-cor-branco); opacity: 0.55; }');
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

  it('BD-05: exibe incompleto e historico_ilegivel como Chip tom="erro" e mantém zero badge verde', () => {
    expect(rotuloSituacaoBanco('incompleto')).toBe('Incompleto');
    expect(rotuloSituacaoBanco('historico_ilegivel')).toBe('Histórico ilegível');
    expect(rotuloSituacaoBanco('preparado')).toBe('Preparado');
    expect(rotuloSituacaoBanco('com_dados')).toBe('Com dados');
    expect(rotuloSituacaoBanco('outro_sistema')).toBe('Outro sistema');

    expect(tomSituacaoExcecaoBanco('incompleto')).toBe('erro');
    expect(tomSituacaoExcecaoBanco('historico_ilegivel')).toBe('erro');
    expect(tomSituacaoExcecaoBanco('inacessivel')).toBe('erro');
    expect(tomSituacaoExcecaoBanco('rls_pendente')).toBe('aviso');
    expect(tomSituacaoExcecaoBanco('outro_sistema')).toBe('aviso');
    expect(tomSituacaoExcecaoBanco('vazio')).toBeNull();
    expect(tomSituacaoExcecaoBanco('preparado')).toBeNull();
    expect(tomSituacaoExcecaoBanco('com_dados')).toBeNull();

    expect(ehSituacaoExcecaoBanco('incompleto')).toBe(true);
    expect(ehSituacaoExcecaoBanco('historico_ilegivel')).toBe(true);
    expect(ehSituacaoExcecaoBanco('preparado')).toBe(false);
    expect(ehSituacaoExcecaoBanco('com_dados')).toBe(false);

    const inspecaoExcecoes = {
      ...INSPECAO_MULTIBANCO,
      bancos_destino: [
        {
          nome: 'macuxierp_incompleto',
          tamanho_bytes: 1_048_576,
          tabelas_qtd: 1,
          ultima_migracao: '0145_api_rest.sql',
          rls_violacoes: 0,
          situacao: 'incompleto',
        },
        {
          nome: 'macuxierp_ilegivel',
          tamanho_bytes: 2_097_152,
          tabelas_qtd: 4,
          ultima_migracao: null,
          rls_violacoes: 0,
          situacao: 'historico_ilegivel',
        },
        {
          nome: 'macuxierp_preparado',
          tamanho_bytes: 8_388_608,
          tabelas_qtd: 90,
          ultima_migracao: '0145_api_rest.sql',
          rls_violacoes: 0,
          situacao: 'preparado',
        },
      ],
    } as unknown as InspecionarBancoResposta;

    const html = renderToStaticMarkup(
      <TelaBancoDados statusInicial={STATUS_SAUDAVEL} abaInicial="trocar" inspecaoInicial={inspecaoExcecoes} />,
    );
    expect(html).toContain('Incompleto');
    expect(html).toContain('Histórico ilegível');
    expect(html).toContain('<span>Preparado</span>');
    expect(html).toMatch(/erro[^>]*>Incompleto</);
    expect(html).toMatch(/erro[^>]*>Histórico ilegível</);
    expect(html).not.toContain('chip-sucesso');
  });

  it('BD-04: exibe claramente a falha principal e a falha adicional ao retomar o worker', () => {
    const falhaDupla = {
      operacao_id: '550e8400-e29b-41d4-a716-446655440001',
      tipo: 'copiar' as const,
      status: 'falhou' as const,
      etapa_atual: 3,
      total_etapas: 4 as const,
      progresso_pct: 68,
      iniciada_em_utc: '2026-12-07T12:00:00.000Z',
      etapas: [
        { numero: 1, titulo: 'Validar destino', status: 'concluida' as const, detalhe: 'TLS · PG 16.15' },
        { numero: 2, titulo: 'Pausar workers', status: 'concluida' as const, detalhe: 'Escrita pausada' },
        { numero: 3, titulo: 'Papéis e cópia', status: 'falhou' as const, detalhe: 'Falha no pg_restore' },
        { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente' as const, detalhe: null },
      ],
      pronto_para_ativar: false,
      worker_retomado: false,
      erro_codigo: 'FALHA_COPIA',
      erro_mensagem: 'Falha no pg_restore ao restaurar staging.',
      erro_worker: 'Container macuxierp-worker não atingiu estado running.',
      atualizado_em_utc: '2026-12-07T12:01:05.000Z',
    } as ProgressoOperacaoBanco;

    const resumo = formatarFalhaCopia(falhaDupla);
    expect(resumo.erroPrincipal).toBe('Falha no pg_restore ao restaurar staging.');
    expect(resumo.erroWorker).toBe('Container macuxierp-worker não atingiu estado running.');
    expect(resumo.mensagemToast).toContain(resumo.erroPrincipal);
    expect(resumo.mensagemToast).toContain(resumo.erroWorker!);

    const html = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        inspecaoInicial={INSPECAO_MULTIBANCO}
        progressoInicial={falhaDupla}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Falha na cópia:');
    expect(html).toContain('Falha no pg_restore ao restaurar staging.');
    expect(html).toContain('Worker não retomado');
    expect(html).toContain('Falha ao retomar worker:');
    expect(html).toContain('Container macuxierp-worker não atingiu estado running.');
    expect(html).not.toContain('chip-sucesso');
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
        abaInicial="trocar"
        inspecaoInicial={INSPECAO_MULTIBANCO}
        viradaInicial={sub.virada}
      />,
    );
    expect(htmlDurante).not.toContain('role="dialog"');
    expect(htmlDurante).toContain('bd-spinner bd-spinner--sm');
    expect(htmlDurante).toContain(
      'Ativando 10.42.0.45:5432/macuxierp_hml e reiniciando a API… aguardando confirmação.',
    );
    expect(htmlDurante).not.toContain('Preparar banco');
    expect(htmlDurante).toMatch(/disabled=""[^>]*>Copiar banco</);
    expect(htmlDurante).toMatch(/disabled=""[^>]*>Ativar banco</);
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

    // Modal continua aberto (nenhum spinner de virada renderizado)
    const htmlModalAberto = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        inspecaoInicial={INSPECAO_MULTIBANCO}
        modalInicial="ativar"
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
      <TelaBancoDados statusInicial={statusOcupado} abaInicial="trocar" />,
    );
    expect(htmlBloqueado).toContain('bd-spinner bd-spinner--sm');
    expect(htmlBloqueado).toContain(MENSAGEM_OPERACAO_VM_EM_ANDAMENTO);
    expect(htmlBloqueado).not.toContain('Preparar banco');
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

    // Após liberar, aviso some e Reverter volta habilitado
    const htmlLiberado = renderToStaticMarkup(
      <TelaBancoDados statusInicial={ultimoStatus} abaInicial="trocar" />,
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

describe('Hotfix Atualizar (sem revalidatePath), modal unificado Copiar/Banco limpo e pré-seleção segura de Destino', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('atualizarStatusBancoAcao NÃO chama revalidatePath, preservando aba Configurar e trocar servidor e campos preenchidos', async () => {
    lerStatus.mockResolvedValueOnce(STATUS_SAUDAVEL);
    const r = await atualizarStatusBancoAcao();
    expect(r).toEqual({ ok: true, valor: STATUS_SAUDAVEL });
    expect(revalidarCaminho).not.toHaveBeenCalled();

    const htmlTrocar = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        bancoInicial="macuxierp"
        inspecaoInicial={INSPECAO_MULTIBANCO}
      />,
    );
    expect(htmlTrocar).toContain('Configurar e trocar servidor');
    expect(htmlTrocar).toContain('value="10.42.0.45"');
    expect(htmlTrocar).toContain('value="macuxierp"');
    expect(htmlTrocar).toContain('data-botao-atualizar=""');
  });

  it('opção __limpo__ alterna título/botão para Criar banco limpo / Confirmar banco limpo e despacha prepararBancoAcao(modo_preparo: superadmin)', async () => {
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

  it('pré-seleção segura de Destino prioriza form.banco ("macuxierp") e NUNCA pré-seleciona banco com situacao outro_sistema ("macuxi")', () => {
    const inspecaoOutroSistema = {
      ...INSPECAO_MULTIBANCO,
      banco_selecionado: 'macuxi',
      bancos_destino: [
        {
          nome: 'macuxi',
          tamanho_bytes: 20_971_520,
          tabelas_qtd: 30,
          ultima_migracao: null,
          rls_violacoes: 0,
          situacao: 'outro_sistema',
        },
        {
          nome: 'macuxierp',
          tamanho_bytes: 8_388_608,
          tabelas_qtd: 0,
          ultima_migracao: null,
          rls_violacoes: 0,
          situacao: 'vazio',
        },
      ],
    } as unknown as InspecionarBancoResposta;

    // Com form.banco preenchido -> usa form.banco.trim()
    expect(resolverBancoPadraoModal('  macuxierp  ', inspecaoOutroSistema, 'macuxierp_atual')).toBe('macuxierp');
    // Mesmo com form.banco vazio -> IGNORA banco outro_sistema ("macuxi") e cai no banco atual do servidor
    expect(resolverBancoPadraoModal('   ', inspecaoOutroSistema, 'macuxierp_atual')).toBe('macuxierp_atual');
    // Com form.banco vazio e banco inspecionado normal (não outro_sistema) -> aceita inspecao.banco_selecionado
    expect(resolverBancoPadraoModal('', INSPECAO_MULTIBANCO, 'macuxierp_atual')).toBe('macuxierp_hml');

    // No modal renderizado (mesmo sem bancoInicial): Destino vem com "macuxierp", NUNCA "macuxi"
    const htmlCopiar = renderToStaticMarkup(
      <TelaBancoDados
        statusInicial={STATUS_SAUDAVEL}
        abaInicial="trocar"
        inspecaoInicial={inspecaoOutroSistema}
        modalInicial="copiar"
      />,
    );
    const dialogoCopiar = htmlCopiar.slice(htmlCopiar.indexOf('role="dialog"'));
    expect(dialogoCopiar).toContain('<option value="macuxierp" selected="">macuxierp</option>');
    expect(dialogoCopiar).not.toContain('<option value="macuxi" selected="">');

    // Guardas estáticas: zero mx-botao-primario e zero botão Preparar banco em tela-banco-dados.tsx
    const fonteTela = readFileSync(join(__dirname, 'tela-banco-dados.tsx'), 'utf8');
    expect(fonteTela).not.toContain('mx-botao-primario');
    expect(fonteTela).not.toContain('Preparar banco');
    expect(fonteTela).toContain('resolverBancoPadraoModal(form.banco, inspecao, status.servidor.banco)');
  });
});


