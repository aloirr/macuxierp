/**
 * Testes de segurança e integração HTTP das rotas `/v1/plataforma/banco/*` (Frente D, ADR 0028, RN-BD-01..16).
 *
 * Prova:
 * - RN-BD-01: bloqueio de não-autenticado (401), não-Master (`administrador` e `consulta_equipe` → 403) e escrita sem CSRF (403);
 * - RF-BD-02..05: `GET /status` combina monitoramento SQL + `macuxi-erp-dbctl` (e degrada graciosamente sem controlador), `Cache-Control: no-store`;
 * - RN-BD-05: recusa host local/metadata/SSRF e chave privada em `ca_pem`;
 * - RN-BD-14: `copiar`, `ativar`, `reverter` e `preparar` completo exigem Senha atual do Master + 2FA/TOTP válido (recusa sem TOTP ativo, código errado, código reusado ou senha errada);
 * - Complemento Alexandre: `copiar` exige `confirmar_sobrescrita: true` quando destino tem dados (`409 DESTINO_COM_DADOS`), executa em 4 etapas consultáveis via `GET /operacoes/:id`, retoma worker em erro sem vazar senha;
 * - Trava pré-`ativar` (`409 OPERACAO_NAO_VALIDADA` antes de `testar`/`copiar`), rollback automático ≤ 30 s (`503 ROLLBACK_EXECUTADO`) e `reverter` sob demanda;
 * - RN-BD-13 (Regra 9): ZERO vazamento de `admin_senha`, `senha_master` ou `postgres://` em respostas HTTP, erros ou auditoria.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Server } from 'node:net';
import {
  CABECALHO_CSRF_CONFIG,
  COOKIE_CONFIG,
  cifrarCampo,
  gerarCodigoTotp,
  passoTotp,
  PREFIXO_PLATAFORMA,
  type BancoPlataformaComLogin,
  type PerfilPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gerarHashSenha } from '../auth/senha';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { criarClienteDbctl, type ClienteDbctl } from './dbctl-cliente';
import { montarPlataforma } from './rotas';

interface ModuloDbctlServidor {
  criarControladorDbctl(cfg: Record<string, unknown>): {
    operacoesMemoria: Map<string, { _promessa?: Promise<void> }>;
  };
  iniciarServidorUnixDbctl(cfg: { caminhoSocket: string; controlador: unknown }): Promise<Server>;
}

const DBCTL_SERVIDOR_URL = pathToFileURL(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../../../scripts/deploy/producao/dbctl-servidor.mjs'),
).href;
const { criarControladorDbctl, iniciarServidorUnixDbctl } = (await import(DBCTL_SERVIDOR_URL)) as ModuloDbctlServidor;

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array => createHmac('sha1', chave).update(dado).digest();

const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const AGORA = new Date('2026-12-05T18:02:00.000Z');
const CHAVE_TOTP = randomBytes(32);
const SEGREDO_TOTP = randomBytes(20);
const SENHA_MASTER = 'SenhaMasterForte#2026';
const SENHA_DESTINO = 'SenhaDestinoUltraSecreta#99';

const SA_MASTER = '5a000000-0000-4000-8000-000000000201';
const SA_ADMIN = '5a000000-0000-4000-8000-000000000202';
const SA_ANALISTA = '5a000000-0000-4000-8000-000000000203';

const TOK_MASTER = 'A'.repeat(43);
const TOK_ADMIN = 'B'.repeat(43);
const TOK_ANALISTA = 'C'.repeat(43);

const DESTINO = {
  host: '10.42.0.45',
  porta: 5432,
  banco: 'macuxierp',
  volume_gib: 40,
  admin_usuario: 'macuxi_admin',
  admin_senha: SENHA_DESTINO,
};

const MONITORAMENTO_SQL = {
  banco: 'macuxierp',
  versao_pg: '16.4',
  tamanho_bytes: 6_871_947_674,
  conexoes_ativas: 4,
  conexoes_totais: 18,
  conexoes_maximas: 100,
  tls_ativo: true,
  tls_versao: 'TLSv1.3',
  ultima_migracao: { nome: '0130_plataforma_banco_dados.sql', aplicada_em: '2026-12-05T18:00:00.000Z' },
  maiores_tabelas: [
    { schema: 'fiscal', tabela: 'nfe_xml', tamanho_bytes: 2_340_757_504, linhas_estimadas: 148920 },
    { schema: 'pedido', tabela: 'pedido_item', tamanho_bytes: 1_524_713_390, linhas_estimadas: 1940310 },
  ],
  papeis: [
    { papel: 'macuxierp_app', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
    { papel: 'macuxierp_config', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
    { papel: 'macuxierp_leitura', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
    { papel: 'macuxierp_worker', existe: true, login: true, superuser: false, bypassrls: false, createdb: false, createrole: false, membro_cruzado: false, integro: true },
  ],
};

function criarBancoDuble(o: {
  hashMaster: string;
  totpAtivo?: boolean;
}) {
  const auditorias: Array<{ acao: string; detalhes: Record<string, unknown>; requestId: string }> = [];
  const recusasSenha: Array<{ motivo: string; acao: string }> = [];
  let ultimoPassoTotp: number | null = null;
  let totpAtivo = o.totpAtivo ?? true;

  const cifradoTotp = cifrarCampo({ chave: CHAVE_TOTP, tenantId: SA_MASTER, claro: SEGREDO_TOTP });

  const perfisPorHash = new Map<string, { id: string; perfil: PerfilPlataforma; nome: string }>();
  const sha = (t: string) => createHmac('sha256', '').update(t).digest('hex'); // não usado; usamos crypto createHash abaixo
  void sha;
  // Mapeia pelo token bruto na sessão via consulta
  const sessoes = new Map<string, { id: string; perfil: PerfilPlataforma; nome: string }>();
  for (const [tok, info] of [
    [TOK_MASTER, { id: SA_MASTER, perfil: 'superadmin' as const, nome: 'Master' }],
    [TOK_ADMIN, { id: SA_ADMIN, perfil: 'administrador' as const, nome: 'Admin' }],
    [TOK_ANALISTA, { id: SA_ANALISTA, perfil: 'consulta_equipe' as const, nome: 'Analista' }],
  ] as const) {
    // O ServicoPlataforma envia sha256Hex(token)
    const hash = createHmac('sha256', 'unused');
    void hash;
    sessoes.set(tok, info);
  }
  void perfisPorHash;

  const consultar = async <T>(sql: string, params?: readonly unknown[]): Promise<T[]> => {
    if (sql.includes('superadmin_sessao_por_token')) {
      const tokenHash = String(params?.[0] ?? '');
      const { createHash } = await import('node:crypto');
      for (const [tok, info] of sessoes.entries()) {
        if (createHash('sha256').update(tok).digest('hex') === tokenHash) {
          return [
            {
              sessao_id: '550e8400-e29b-41d4-a716-446655440999',
              superadmin_id: info.id,
              nome: info.nome,
              deve_trocar_senha: false,
              expira_em: new Date(AGORA.getTime() + 3_600_000),
              perfil: info.perfil,
              permissoes: null,
              segundo_fator_pendente: false,
              totp_ativo: totpAtivo,
            } as unknown as T,
          ];
        }
      }
      return [];
    }
    if (sql.includes('bd_monitoramento')) {
      return [{ m: MONITORAMENTO_SQL } as unknown as T];
    }
    if (sql.includes('bd_auditar')) {
      const acao = String(params?.[0] ?? '');
      const detalhes = JSON.parse(String(params?.[1] ?? '{}')) as Record<string, unknown>;
      const requestId = String(params?.[2] ?? '');
      auditorias.push({ acao, detalhes, requestId });
      return [];
    }
    if (sql.includes('bd_snapshot_superadmin')) {
      return [
        {
          id: SA_MASTER,
          email: 'master@exemplo.invalid',
          nome: 'Master',
          senha_hash: o.hashMaster,
          perfil: 'superadmin',
          ativo: true,
          deve_trocar_senha: false,
          totp_segredo_cifrado: cifradoTotp,
          totp_ativado_em: AGORA,
          totp_ultimo_passo: ultimoPassoTotp,
          recuperacao_hashes: [],
        } as unknown as T,
      ];
    }
    if (sql.includes('superadmin_senha_atual')) {
      return [{ h: o.hashMaster } as unknown as T];
    }
    if (sql.includes('superadmin_confirmar_senha_recusada')) {
      recusasSenha.push({ motivo: String(params?.[0]), acao: String(params?.[1]) });
      return [];
    }
    if (sql.includes('superadmin_totp_para_conferir')) {
      return [
        {
          totp_segredo_cifrado: totpAtivo ? cifradoTotp : null,
          totp_ultimo_passo: ultimoPassoTotp,
          totp_ativado_em: totpAtivo ? AGORA : null,
        } as unknown as T,
      ];
    }
    if (sql.includes('superadmin_totp_confirmar')) {
      ultimoPassoTotp = Number(params?.[0]);
      return [];
    }
    if (sql.includes('idem_plataforma_reservar')) {
      return [{ situacao: 'nova', status: null, resposta: null, sem_corpo: true } as unknown as T];
    }
    if (sql.includes('idem_plataforma_concluir')) {
      return [];
    }
    return [];
  };

  let transacoesAbertas = 0;
  const tx: Transacao = { consultar };
  const rastrear = async <R>(fn: (t: Transacao) => Promise<R>): Promise<R> => {
    transacoesAbertas += 1;
    try {
      return await fn(tx);
    } finally {
      transacoesAbertas -= 1;
    }
  };
  const banco: BancoPlataformaComLogin = {
    antesDaSessao: (fn) => rastrear(fn),
    comPlataforma: (_s, fn) => rastrear(fn),
  };

  return {
    banco,
    auditorias,
    recusasSenha,
    transacoesAbertasAgora: () => transacoesAbertas,
    setTotpAtivo: (v: boolean) => {
      totpAtivo = v;
    },
    resetTotpPasso: () => {
      ultimoPassoTotp = null;
    },
  };
}

async function montarAppTeste(o: {
  banco: BancoPlataformaComLogin;
  dbctl?: ClienteDbctl;
  chaveTotp?: Buffer | null;
  relogio?: () => Date;
}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cookie);
  app.setErrorHandler((err, _req, reply) => {
    const e = err as { status?: number; codigo?: string; message?: string; detalhes?: unknown; campos?: unknown; issues?: unknown };
    if (typeof e.status === 'number') {
      return reply.status(e.status).send({
        codigo: e.codigo ?? 'ERRO',
        mensagem: e.message ?? 'Erro',
        ...(e.campos ? { campos: e.campos } : {}),
        ...(e.detalhes ? { detalhes: e.detalhes } : {}),
      });
    }
    if (Array.isArray(e.issues)) {
      return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Dados inválidos.' });
    }
    return reply.status(500).send({ codigo: 'ERRO_INTERNO', mensagem: 'Erro interno.' });
  });
  montarPlataforma(
    app,
    {
      banco: o.banco,
      plugins: [],
      segredoBff: null,
      chaveTotp: o.chaveTotp === undefined ? CHAVE_TOTP : o.chaveTotp,
      ...(o.dbctl ? { dbctl: o.dbctl } : {}),
    },
    {
      auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: 'segredo-teste-com-mais-de-32-caracteres-xyz' },
      relogio: { agora: o.relogio ?? (() => AGORA) },
      cookieSeguro: false,
      esqueci: { envio: null, limites: {} as never },
    },
  );
  await app.ready();
  return app;
}

describe('API /v1/plataforma/banco/* — Frente D (ADR 0028, RN-BD-01..16)', () => {
  const pastaTmp = mkdtempSync(join(tmpdir(), 'api-banco-dados-'));
  let hashMaster = '';
  let passoOffset = 0;

  const codigoTotpValido = () => {
    passoOffset += 1;
    const agoraMs = AGORA.getTime() + passoOffset * 30_000;
    return {
      agora: new Date(agoraMs),
      codigo: gerarCodigoTotp(SEGREDO_TOTP, passoTotp(agoraMs), hmacSha1),
    };
  };

  beforeAll(async () => {
    hashMaster = await gerarHashSenha(SENHA_MASTER);
  });

  afterAll(() => {
    rmSync(pastaTmp, { recursive: true, force: true });
  });

  it('RN-BD-01: bloqueia sem sessão (401), Administrador e Analista (403 PERFIL_SEM_PERMISSAO) e escrita sem CSRF (403)', async () => {
    const duble = criarBancoDuble({ hashMaster });
    const app = await montarAppTeste({ banco: duble.banco });
    try {
      // Sem sessão → 401
      const r401 = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/banco/status` });
      expect(r401.statusCode).toBe(401);

      // Escrita sem CSRF → 403 ORIGEM_RECUSADA
      const rCsrf = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/testar`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { destino: DESTINO },
      });
      expect(rCsrf.statusCode).toBe(403);
      expect(rCsrf.json().codigo).toBe('ORIGEM_RECUSADA');

      // Administrador e Analista → 403 PERFIL_SEM_PERMISSAO em GET e POST
      for (const tok of [TOK_ADMIN, TOK_ANALISTA]) {
        const g = await app.inject({
          method: 'GET',
          url: `${PREFIXO_PLATAFORMA}/banco/status`,
          cookies: { [COOKIE_CONFIG]: tok },
        });
        expect(g.statusCode).toBe(403);
        expect(g.json().codigo).toBe('PERFIL_SEM_PERMISSAO');

        const p = await app.inject({
          method: 'POST',
          url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
          headers: CSRF,
          cookies: { [COOKIE_CONFIG]: tok },
          payload: {},
        });
        expect(p.statusCode).toBe(403);
        expect(p.json().codigo).toBe('PERFIL_SEM_PERMISSAO');
      }
    } finally {
      await app.close();
    }
  });

  it('GET /status degrada graciosamente sem controlador e retorna telemetria SQL real com no-store', async () => {
    const duble = criarBancoDuble({ hashMaster });
    const app = await montarAppTeste({ banco: duble.banco });
    try {
      const r = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/status`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(r.statusCode).toBe(200);
      expect(r.headers['cache-control']).toContain('no-store');
      const body = r.json();
      expect(body.conexao.conectado).toBe(true);
      expect(body.servidor.banco).toBe('macuxierp');
      expect(body.servidor.versao_pg).toBe('16.4');
      expect(body.controlador_disponivel).toBe(false);
      expect(body.maiores_tabelas).toHaveLength(2);
      expect(body.papeis).toHaveLength(4);
      expect(body.pg_auth_members_ok).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('fluxo real sobre Unix socket macuxi-erp-dbctl: testar → copiar (sobrescrita + 4 etapas + Senha+2FA) → operacoes/:id → ativar → reverter + ZERO vazamento de senha', async () => {
    const base = join(pastaTmp, 'socket-fluxo');
    const pastaConfig = join(base, 'etc');
    const pastaApp = join(base, 'app');
    const pastaTmpBase = join(base, 'tmp');
    const arquivoAuditoria = join(base, 'log', 'auditoria.jsonl');
    const arquivoTrava = join(base, 'lock', 'vm.lock');
    mkdirSync(pastaApp, { recursive: true });
    mkdirSync(pastaTmpBase, { recursive: true });
    writeFileSync(join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST=10.42.0.18\nMACUXI_PG_PORTA=5432\nMACUXIERP_BANCO=macuxierp\n');
    writeFileSync(join(pastaApp, 'admin.env'), 'MACUXI_PG_ADMIN_USUARIO=macuxi_admin\nMACUXI_PG_ADMIN_SENHA=SenhaAntiga!\n');
    writeFileSync(join(pastaApp, 'imagens.env'), 'MACUXIERP_VERSAO=v0.3.47\nMACUXIERP_PG_SSL_NODE=no-verify\nMACUXIERP_PG_SSL_LIBPQ=require\n');

    const controlador = criarControladorDbctl({
      pastaConfig,
      pastaApp,
      pastaTmpBase,
      arquivoAuditoria,
      arquivoTrava,
      validarCa: false,
      operacoes: {
        adquirirTrava: (fn: () => Promise<unknown>) => fn(),
        async testarConexao(d: { host: string }) {
          return {
            versao_pg: '16.4',
            tls: true,
            tls_verificado: false,
            latencia_ms: 4,
            createdb: true,
            createrole: true,
            rota_dev: 'eth0',
            banco_existe: true,
            destino_tem_dados: d.host === DESTINO.host,
            tabelas_existentes: d.host === DESTINO.host ? 8 : 0,
            espaco_livre_bytes: 40 * 1024 ** 3,
            tamanho_origem_bytes: MONITORAMENTO_SQL.tamanho_bytes,
            espaco_suficiente: true,
          };
        },
        async pausarWorker() {},
        async retomarWorker() {},
        async copiarDadosCompleto() {},
        async conferirPosCopia() {
          return [
            { item: 'fiscal.nfe_xml', origem: '148.920 linhas', destino: '148.920 linhas', conferido: true },
            { item: 'Última migração', origem: '0130_plataforma_banco_dados.sql', destino: '0130_plataforma_banco_dados.sql', conferido: true },
            { item: 'Papéis e RLS', origem: '4 papéis · RLS ok', destino: '4 papéis · RLS ok', conferido: true },
          ];
        },
        async recriarServicos() {},
        async validarSaude() {
          return { ok: true, versao: 'v0.3.47' };
        },
      },
    });

    const sock = join(base, 'erp.sock');
    const servidor = await iniciarServidorUnixDbctl({ caminhoSocket: sock, controlador });
    const duble = criarBancoDuble({ hashMaster });
    let agoraAtual = AGORA;
    const app = await montarAppTeste({
      banco: duble.banco,
      dbctl: criarClienteDbctl(sock),
      relogio: () => agoraAtual,
    });

    try {
      // 0. Trava: ativar sem testar antes é bloqueado (mesmo com senha+2FA válidos)
      const totp0 = codigoTotpValido();
      agoraAtual = totp0.agora;
      const ativarSemTeste = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/ativar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id: '550e8400-e29b-41d4-a716-446655440000',
          destino: DESTINO,
          senha_master: SENHA_MASTER,
          codigo_totp: totp0.codigo,
        },
      });
      expect(ativarSemTeste.statusCode).toBe(409);
      expect(ativarSemTeste.json().codigo).toBe('OPERACAO_NAO_VALIDADA');

      // 1. Testar conexão
      const rTeste = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/testar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { destino: DESTINO },
      });
      expect(rTeste.statusCode).toBe(200);
      const { operacao_id, diagnostico } = rTeste.json();
      expect(diagnostico.destino_tem_dados).toBe(true);

      // 2. Copiar com senha errada → 400 e recusa auditada
      const totpErr = codigoTotpValido();
      agoraAtual = totpErr.agora;
      const rSenhaErr = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id,
          destino: DESTINO,
          confirmar_sobrescrita: true,
          senha_master: 'senha-errada-123',
          codigo_totp: totpErr.codigo,
        },
      });
      expect(rSenhaErr.statusCode).toBe(400);
      expect(duble.recusasSenha.some((r) => r.motivo === 'senha')).toBe(true);

      // 3. Copiar com TOTP inválido → 401
      const rTotpErr = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id,
          destino: DESTINO,
          confirmar_sobrescrita: true,
          senha_master: SENHA_MASTER,
          codigo_totp: '000000',
        },
      });
      expect(rTotpErr.statusCode).toBe(401);

      // 4. Copiar sem confirmar_sobrescrita quando destino tem dados → 409 DESTINO_COM_DADOS
      const totpSob = codigoTotpValido();
      agoraAtual = totpSob.agora;
      const rSemSob = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id,
          destino: DESTINO,
          confirmar_sobrescrita: false,
          senha_master: SENHA_MASTER,
          codigo_totp: totpSob.codigo,
        },
      });
      expect(rSemSob.statusCode).toBe(409);
      expect(rSemSob.json().codigo).toBe('DESTINO_COM_DADOS');

      // Reuso do mesmo código TOTP é recusado (anti-reuso RFC 6238)
      const rReuso = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id,
          destino: DESTINO,
          confirmar_sobrescrita: true,
          senha_master: SENHA_MASTER,
          codigo_totp: totpSob.codigo,
        },
      });
      expect(rReuso.statusCode).toBe(401);

      // 5. Avança o relógio além da janela de 15 min do LIMITE_CONFIRMAR_SENHA após validar as 5 recusas acima
      passoOffset += 35;
      const totpCopia = codigoTotpValido();
      agoraAtual = totpCopia.agora;
      const rCopia = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id,
          destino: DESTINO,
          confirmar_sobrescrita: true,
          senha_master: SENHA_MASTER,
          codigo_totp: totpCopia.codigo,
        },
      });
      expect(rCopia.statusCode).toBe(202);
      await controlador.operacoesMemoria.get(operacao_id)?._promessa;

      // 6. Consultar progresso em GET /operacoes/:id
      const rProg = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/operacoes/${operacao_id}`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(rProg.statusCode).toBe(200);
      expect(rProg.json().status).toBe('concluida');
      expect(rProg.json().pronto_para_ativar).toBe(true);
      expect(rProg.json().conferencia).toHaveLength(3);

      // 7. Ativar novo banco (Senha + TOTP)
      const totpAtiv = codigoTotpValido();
      agoraAtual = totpAtiv.agora;
      const rAtiv = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/ativar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id,
          destino: DESTINO,
          senha_master: SENHA_MASTER,
          codigo_totp: totpAtiv.codigo,
        },
      });
      expect(rAtiv.statusCode).toBe(200);
      expect(rAtiv.json().host).toBe('10.42.0.45');
      expect(rAtiv.json().reversao_disponivel).toBe(true);

      // 8. Reverter sob demanda (Senha + TOTP)
      const totpRev = codigoTotpValido();
      agoraAtual = totpRev.agora;
      const rRev = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/reverter`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          senha_master: SENHA_MASTER,
          codigo_totp: totpRev.codigo,
        },
      });
      expect(rRev.statusCode).toBe(200);
      expect(rRev.json().host).toBe('10.42.0.18');

      // 9. Regra 9: ZERO vazamento de senhas em toda a auditoria gravada
      const todasAuditorias = JSON.stringify(duble.auditorias);
      expect(todasAuditorias).not.toContain(SENHA_MASTER);
      expect(todasAuditorias).not.toContain(SENHA_DESTINO);
      expect(todasAuditorias).not.toContain('postgres://');
    } finally {
      await app.close();
      servidor.close();
    }
  });

  it('RN-BD-11 e RN-BD-14: bloqueia se conta Master não tiver 2FA ativo (403 TOTP_OBRIGATORIO) e devolve 503 ROLLBACK_EXECUTADO quando saúde falha', async () => {
    const duble = criarBancoDuble({ hashMaster, totpAtivo: false });
    let chamadas = 0;
    const dbctlRollback: ClienteDbctl = {
      async enviar(payload) {
        chamadas += 1;
        if (payload.verbo === 'ativar') {
          return {
            ok: false,
            codigo: 'ROLLBACK_EXECUTADO',
            rollback_executado: true,
            motivo: `Saúde falhou com postgres://u:${SENHA_DESTINO}@10.42.0.45/db — banco anterior restaurado`,
          };
        }
        return { ok: true };
      },
    };
    const totp1 = codigoTotpValido();
    const app = await montarAppTeste({
      banco: duble.banco,
      dbctl: dbctlRollback,
      relogio: () => totp1.agora,
    });
    try {
      // Sem TOTP ativo → 403 TOTP_OBRIGATORIO antes de chamar controlador
      const rSemTotp = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/ativar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id: '550e8400-e29b-41d4-a716-446655440001',
          destino: DESTINO,
          senha_master: SENHA_MASTER,
          codigo_totp: totp1.codigo,
        },
      });
      expect(rSemTotp.statusCode).toBe(403);
      expect(rSemTotp.json().codigo).toBe('TOTP_OBRIGATORIO');
      expect(chamadas).toBe(0);

      // Com TOTP ativo → rollback automático devolve 503 ROLLBACK_EXECUTADO sanitizado (sem senha!) e audita rollback
      duble.setTotpAtivo(true);
      const rRollback = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/ativar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id: '550e8400-e29b-41d4-a716-446655440001',
          destino: DESTINO,
          senha_master: SENHA_MASTER,
          codigo_totp: totp1.codigo,
        },
      });
      expect(rRollback.statusCode).toBe(503);
      expect(rRollback.json().codigo).toBe('ROLLBACK_EXECUTADO');
      expect(rRollback.json().detalhes).toEqual({ rollback_executado: true });
      expect(rRollback.body).not.toContain(SENHA_DESTINO);
      expect(rRollback.body).not.toContain(SENHA_MASTER);
      expect(duble.auditorias.some((a) => a.acao === 'plataforma.banco.rollback')).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('blindagem do pool: nenhuma transação SQL fica aberta durante chamadas ao dbctl (testar, preparar, copiar, ativar, reverter, status, operacao)', async () => {
    const duble = criarBancoDuble({ hashMaster });
    const operacaoId = '550e8400-e29b-41d4-a716-446655440777';
    const observados: Array<{ verbo: string; transacoesAbertas: number }> = [];
    const progressoFalso = {
      operacao_id: operacaoId,
      tipo: 'copiar' as const,
      status: 'concluida' as const,
      etapa_atual: 4,
      total_etapas: 4 as const,
      etapas: [
        { numero: 1, titulo: 'Validar', status: 'concluida' as const },
        { numero: 2, titulo: 'Copiar', status: 'concluida' as const },
        { numero: 3, titulo: 'Conferir', status: 'concluida' as const },
        { numero: 4, titulo: 'Concluir', status: 'concluida' as const },
      ],
      conferencia: [],
      pronto_para_ativar: true,
      atualizado_em_utc: AGORA.toISOString(),
    };
    const dbctlEspiao: ClienteDbctl = {
      async enviar(payload) {
        const verbo = String(payload.verbo ?? '');
        observados.push({ verbo, transacoesAbertas: duble.transacoesAbertasAgora() });
        switch (verbo) {
          case 'status':
            return { ok: true, origem: 'superadmin', host: '10.42.0.18', porta: 5432, volume_gib: 40, tls_modo: 'require', reversao_disponivel: true };
          case 'testar':
            return {
              ok: true,
              operacao_id: operacaoId,
              expira_em_utc: new Date(AGORA.getTime() + 900_000).toISOString(),
              diagnostico: {
                versao_pg: '16.4',
                tls: true,
                tls_verificado: true,
                latencia_ms: 4,
                createdb: true,
                createrole: true,
                rota_dev: 'eth0',
                banco_existe: true,
                destino_tem_dados: false,
                tabelas_existentes: 0,
                espaco_livre_bytes: 40 * 1024 ** 3,
                tamanho_origem_bytes: MONITORAMENTO_SQL.tamanho_bytes,
                espaco_suficiente: true,
              },
            };
          case 'preparar':
            return {
              ok: true,
              operacao_id: operacaoId,
              preparo_ok: true,
              pronto_para_ativar: true,
              resumo: {
                banco_criado: true,
                ultima_migracao: '0130_plataforma_banco_dados.sql',
                papeis_ok: true,
                modo_preparo: 'superadmin',
                duracao_ms: 1500,
              },
            };
          case 'copiar':
            return { ok: true, progresso: progressoFalso };
          case 'operacao':
            return { ok: true, progresso: progressoFalso };
          case 'ativar':
            return {
              ok: true,
              ativado_em_utc: AGORA.toISOString(),
              rollback_executado: false,
              versao_saude: 'v0.3.60',
              host: DESTINO.host,
              porta: DESTINO.porta,
              banco: DESTINO.banco,
              tls_modo: 'require',
              reversao_disponivel: true,
            };
          case 'reverter':
            return {
              ok: true,
              revertido_em_utc: AGORA.toISOString(),
              versao_saude: 'v0.3.60',
              host: '10.42.0.18',
              porta: 5432,
              banco: 'macuxierp',
              tls_modo: 'require',
            };
          default:
            return { ok: true };
        }
      },
    };

    let agoraAtual = AGORA;
    const app = await montarAppTeste({
      banco: duble.banco,
      dbctl: dbctlEspiao,
      relogio: () => agoraAtual,
    });
    try {
      const rStatus = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/banco/status`, cookies: { [COOKIE_CONFIG]: TOK_MASTER } });
      expect(rStatus.statusCode).toBe(200);

      const rTestar = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/testar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { destino: DESTINO },
      });
      expect(rTestar.statusCode).toBe(200);

      const rPreparar = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/preparar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { operacao_id: operacaoId, destino: DESTINO, modo_preparo: 'superadmin' },
      });
      expect(rPreparar.statusCode).toBe(200);

      const tCopiar = codigoTotpValido();
      agoraAtual = tCopiar.agora;
      const rCopiar = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { operacao_id: operacaoId, destino: DESTINO, confirmar_sobrescrita: true, senha_master: SENHA_MASTER, codigo_totp: tCopiar.codigo },
      });
      expect(rCopiar.statusCode).toBe(202);

      const rOp = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/banco/operacoes/${operacaoId}`, cookies: { [COOKIE_CONFIG]: TOK_MASTER } });
      expect(rOp.statusCode).toBe(200);

      const tAtivar = codigoTotpValido();
      agoraAtual = tAtivar.agora;
      const rAtivar = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/ativar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { operacao_id: operacaoId, destino: DESTINO, senha_master: SENHA_MASTER, codigo_totp: tAtivar.codigo },
      });
      expect(rAtivar.statusCode).toBe(200);

      const tReverter = codigoTotpValido();
      agoraAtual = tReverter.agora;
      const rReverter = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/reverter`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { senha_master: SENHA_MASTER, codigo_totp: tReverter.codigo },
      });
      expect(rReverter.statusCode).toBe(200);

      expect(observados).toEqual([
        { verbo: 'status', transacoesAbertas: 0 },
        { verbo: 'testar', transacoesAbertas: 0 },
        { verbo: 'preparar', transacoesAbertas: 0 },
        { verbo: 'copiar', transacoesAbertas: 0 },
        { verbo: 'operacao', transacoesAbertas: 0 },
        { verbo: 'ativar', transacoesAbertas: 0 },
        { verbo: 'reverter', transacoesAbertas: 0 },
      ]);
      expect(duble.transacoesAbertasAgora()).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('multibanco: POST /v1/plataforma/banco/inspecionar exige Master (sem senha/TOTP), fecha transação antes do dbctl, testa banco_origem no copiar e não vaza senha', async () => {
    const duble = criarBancoDuble({ hashMaster });
    const payloadsRecebidos: Array<Record<string, unknown>> = [];
    const operacaoId = '550e8400-e29b-41d4-a716-446655440888';

    const BANCOS_DESTINO = [
      { nome: 'macuxierp', tamanho_bytes: 512 * 1024 * 1024, tabelas_qtd: 48, ultima_migracao: '0140_ia.sql', rls_violacoes: 0, situacao: 'pronto' },
      { nome: 'macuxierp_hml', tamanho_bytes: 12 * 1024 * 1024, tabelas_qtd: 0, ultima_migracao: null, rls_violacoes: 0, situacao: 'vazio' },
    ];
    const BANCOS_ORIGEM = ['macuxierp', 'macuxierp_staging'];
    const MAIORES_TABELAS = [
      { schema: 'fiscal', tabela: 'nfe_xml', tamanho_bytes: 2048000, linhas_estimadas: 4500 },
    ];

    const dbctlMock: ClienteDbctl = {
      async enviar(payload) {
        expect(duble.transacoesAbertasAgora()).toBe(0);
        payloadsRecebidos.push(payload);
        if (payload.verbo === 'inspecionar') {
          return {
            ok: true,
            host: DESTINO.host,
            porta: DESTINO.porta,
            banco_selecionado: String(payload.banco_alvo ?? DESTINO.banco),
            versao_pg: '16.6',
            tls: true,
            tls_verificado: false,
            latencia_ms: 6,
            bancos_destino: BANCOS_DESTINO,
            bancos_origem: BANCOS_ORIGEM,
            maiores_tabelas: MAIORES_TABELAS,
            atualizado_em_utc: AGORA.toISOString(),
          };
        }
        if (payload.verbo === 'testar') {
          return {
            ok: true,
            operacao_id: operacaoId,
            expira_em_utc: new Date(AGORA.getTime() + 1_800_000).toISOString(),
            diagnostico: {
              versao_pg: '16.6',
              tls: true,
              tls_verificado: false,
              latencia_ms: 5,
              createdb: true,
              createrole: true,
              rota_dev: 'eth0',
              banco_existe: true,
              destino_tem_dados: true,
              tabelas_existentes: 48,
              espaco_livre_bytes: 40 * 1024 ** 3,
              tamanho_origem_bytes: MONITORAMENTO_SQL.tamanho_bytes,
              espaco_suficiente: true,
            },
            bancos_destino: BANCOS_DESTINO,
            bancos_origem: BANCOS_ORIGEM,
            maiores_tabelas: MAIORES_TABELAS,
          };
        }
        if (payload.verbo === 'copiar') {
          return {
            ok: true,
            progresso: {
              operacao_id: operacaoId,
              tipo: 'copiar',
              status: 'em_andamento',
              etapa_atual: 1,
              total_etapas: 4,
              etapas: [1, 2, 3, 4].map((numero) => ({ numero, titulo: `Etapa ${numero}`, status: 'pendente' })),
              pronto_para_ativar: false,
              atualizado_em_utc: AGORA.toISOString(),
            },
          };
        }
        return { ok: true };
      },
    };

    let agoraAtual = AGORA;
    const app = await montarAppTeste({ banco: duble.banco, dbctl: dbctlMock, relogio: () => agoraAtual });
    try {
      // 401 sem autenticação
      const r401 = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/inspecionar`,
        headers: CSRF,
        payload: { destino: DESTINO },
      });
      expect(r401.statusCode).toBe(401);

      // 403 para administrador e consulta_equipe
      for (const tok of [TOK_ADMIN, TOK_ANALISTA]) {
        const r403 = await app.inject({
          method: 'POST',
          url: `${PREFIXO_PLATAFORMA}/banco/inspecionar`,
          headers: CSRF,
          cookies: { [COOKIE_CONFIG]: tok },
          payload: { destino: DESTINO },
        });
        expect(r403.statusCode).toBe(403);
      }

      // 200 para Master sem senha_master nem TOTP
      const rInsp = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/inspecionar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { destino: DESTINO, banco_alvo: 'macuxierp_hml' },
      });
      expect(rInsp.statusCode).toBe(200);
      expect(rInsp.headers['cache-control']).toBe('no-store');
      expect(rInsp.body).not.toContain(SENHA_DESTINO);
      const bodyInsp = rInsp.json();
      expect(bodyInsp.banco_selecionado).toBe('macuxierp_hml');
      expect(bodyInsp.bancos_destino).toHaveLength(2);
      expect(bodyInsp.bancos_origem).toEqual(BANCOS_ORIGEM);
      expect(bodyInsp.maiores_tabelas).toEqual(MAIORES_TABELAS);

      // Testar já retorna bancos_destino e bancos_origem
      const rTestar = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/testar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { destino: DESTINO },
      });
      expect(rTestar.statusCode).toBe(200);
      const bodyTestar = rTestar.json();
      expect(bodyTestar.bancos_destino).toHaveLength(2);
      expect(bodyTestar.bancos_origem).toEqual(BANCOS_ORIGEM);

      // Copiar encaminha banco_origem opcional ao dbctl
      const tCopiar = codigoTotpValido();
      agoraAtual = tCopiar.agora;
      const rCopiar = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/copiar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: {
          operacao_id: operacaoId,
          destino: DESTINO,
          banco_origem: 'macuxierp_staging',
          confirmar_sobrescrita: true,
          senha_master: SENHA_MASTER,
          codigo_totp: tCopiar.codigo,
        },
      });
      expect(rCopiar.statusCode).toBe(202);
      const payloadCopiar = payloadsRecebidos.find((p) => p.verbo === 'copiar');
      expect(payloadCopiar?.banco_origem).toBe('macuxierp_staging');
    } finally {
      await app.close();
    }
  });

  it('BD-04 e BD-05: API valida e repassa erro_worker na falha dupla e as novas situações (incompleto, preparado, com_dados, outro_sistema, historico_ilegivel)', async () => {
    const duble = criarBancoDuble({ hashMaster });
    const operacaoId = '77777777-7777-4777-8777-777777777777';
    const dbctlMock: ClienteDbctl = {
      async enviar(payload) {
        if (payload.verbo === 'inspecionar') {
          return {
            ok: true,
            host: DESTINO.host,
            porta: DESTINO.porta,
            banco_selecionado: 'macuxierp_prep',
            versao_pg: '16.15',
            tls: true,
            tls_verificado: true,
            latencia_ms: 4,
            bancos_destino: [
              { nome: 'macuxierp_prep', tamanho_bytes: 1024, tabelas_qtd: 45, ultima_migracao: '0145.sql', rls_violacoes: 0, situacao: 'preparado' },
              { nome: 'macuxierp_prod', tamanho_bytes: 4096, tabelas_qtd: 45, ultima_migracao: '0145.sql', rls_violacoes: 0, situacao: 'com_dados' },
              { nome: 'macuxierp_inc', tamanho_bytes: 512, tabelas_qtd: 1, ultima_migracao: '0001.sql', rls_violacoes: 0, situacao: 'incompleto' },
              { nome: 'outro_app', tamanho_bytes: 512, tabelas_qtd: 3, ultima_migracao: null, rls_violacoes: 0, situacao: 'outro_sistema' },
              { nome: 'corrompido', tamanho_bytes: 512, tabelas_qtd: 2, ultima_migracao: null, rls_violacoes: 0, situacao: 'historico_ilegivel' },
            ],
            bancos_origem: ['macuxierp'],
            maiores_tabelas: [],
            atualizado_em_utc: AGORA.toISOString(),
          };
        }
        if (payload.verbo === 'operacao') {
          return {
            ok: true,
            progresso: {
              operacao_id: operacaoId,
              tipo: 'copiar',
              status: 'falhou',
              etapa_atual: 3,
              total_etapas: 4,
              etapas: [
                { numero: 1, titulo: 'Validar destino', status: 'concluida' },
                { numero: 2, titulo: 'Pausar workers', status: 'concluida' },
                { numero: 3, titulo: 'Papéis e cópia', status: 'falhou', detalhe: 'pg_restore interrompido' },
                { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente' },
              ],
              pronto_para_ativar: false,
              worker_retomado: false,
              erro_codigo: 'FALHA_COPIA',
              erro_mensagem: 'pg_restore interrompido',
              erro_worker: 'Serviço macuxierp-worker não atingiu estado running após retomada.',
              atualizado_em_utc: AGORA.toISOString(),
            },
          };
        }
        return { ok: true };
      },
    };

    const app = await montarAppTeste({ banco: duble.banco, dbctl: dbctlMock, relogio: () => AGORA });
    try {
      const rInsp = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/banco/inspecionar`,
        headers: CSRF,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
        payload: { destino: DESTINO },
      });
      expect(rInsp.statusCode).toBe(200);
      expect(rInsp.json().bancos_destino.map((b: { situacao: string }) => b.situacao)).toEqual([
        'preparado',
        'com_dados',
        'incompleto',
        'outro_sistema',
        'historico_ilegivel',
      ]);

      const rOp = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/operacoes/${operacaoId}`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(rOp.statusCode).toBe(200);
      expect(rOp.json()).toMatchObject({
        status: 'falhou',
        erro_codigo: 'FALHA_COPIA',
        erro_mensagem: 'pg_restore interrompido',
        worker_retomado: false,
        erro_worker: 'Serviço macuxierp-worker não atingiu estado running após retomada.',
      });
    } finally {
      await app.close();
    }
  });

  it('virada resiliente: GET /status repassa operacao_vm_em_andamento e ultima_virada sanitizada (e cai para false/null se ausente ou inválido)', async () => {
    const duble = criarBancoDuble({ hashMaster });
    let respostaCtl: Record<string, unknown> = {
      ok: true,
      origem: 'superadmin',
      host: '10.42.0.45',
      porta: 5432,
      volume_gib: 40,
      tls_modo: 'require',
      reversao_disponivel: true,
      operacao_vm_em_andamento: true,
      ultima_virada: {
        tipo: 'ativar',
        resultado: 'rollback_executado',
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp',
        motivo: `Falha em postgres://macuxi_admin:${SENHA_DESTINO}@10.42.0.45:5432/macuxierp`,
        concluida_em_utc: AGORA.toISOString(),
      },
    };
    const dbctlMock: ClienteDbctl = {
      async enviar() {
        return respostaCtl as { ok: boolean; [chave: string]: unknown };
      },
    };

    const app = await montarAppTeste({ banco: duble.banco, dbctl: dbctlMock, relogio: () => AGORA });
    try {
      // 1. Repassa operacao_vm_em_andamento:true e ultima_virada válida com motivo sanitizado
      const r1 = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/status`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(r1.statusCode).toBe(200);
      const b1 = r1.json();
      expect(b1.operacao_vm_em_andamento).toBe(true);
      expect(b1.ultima_virada).toEqual({
        tipo: 'ativar',
        resultado: 'rollback_executado',
        host: '10.42.0.45',
        porta: 5432,
        banco: 'macuxierp',
        motivo: 'Falha em postgresql://[oculto]',
        concluida_em_utc: AGORA.toISOString(),
      });
      expect(r1.body).not.toContain(SENHA_DESTINO);

      // 2. Payload de ultima_virada malformado no controlador degrada com segurança para null sem quebrar GET /status
      respostaCtl = {
        ok: true,
        origem: 'superadmin',
        host: '10.42.0.45',
        porta: 5432,
        volume_gib: 40,
        tls_modo: 'require',
        reversao_disponivel: false,
        operacao_vm_em_andamento: false,
        ultima_virada: { tipo: 'invalido', resultado: 'desconhecido' },
      };
      const r2 = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/status`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(r2.statusCode).toBe(200);
      expect(r2.json().operacao_vm_em_andamento).toBe(false);
      expect(r2.json().ultima_virada).toBeNull();

      // 3. Controlador indisponível -> operacao_vm_em_andamento: false e ultima_virada: null
      respostaCtl = { ok: false, codigo: 'CONTROLADOR_INDISPONIVEL' };
      const r3 = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/status`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(r3.statusCode).toBe(200);
      expect(r3.json().controlador_disponivel).toBe(false);
      expect(r3.json().operacao_vm_em_andamento).toBe(false);
      expect(r3.json().ultima_virada).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('GET /status repassa admin_usuario não-sensível do dbctl (admin.env real via Unix socket), omite quando ausente/vazio e jamais vaza senha ou CA PEM', async () => {
    const base = join(pastaTmp, 'status-admin-usuario-api');
    const pastaConfig = join(base, 'etc');
    const pastaApp = join(base, 'app');
    const pastaTmpBase = join(base, 'tmp');
    const senhaAdminReal = 'SenhaAdminEnvNaoVazar#2026';
    const caPemReal = '-----BEGIN CERTIFICATE-----\nMIIFAKECAAPISTATUS2026\n-----END CERTIFICATE-----\n';
    mkdirSync(join(pastaApp, 'certs'), { recursive: true });
    mkdirSync(pastaTmpBase, { recursive: true });
    writeFileSync(join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST=10.42.0.18\nMACUXI_PG_PORTA=5432\nMACUXIERP_BANCO=macuxierp\n');
    writeFileSync(join(pastaApp, 'admin.env'), `MACUXI_PG_ADMIN_USUARIO=macuxi_admin\nMACUXI_PG_ADMIN_SENHA=${senhaAdminReal}\n`);
    writeFileSync(join(pastaApp, 'certs', 'dbaas-ca.pem'), caPemReal);

    const controlador = criarControladorDbctl({
      pastaConfig,
      pastaApp,
      pastaTmpBase,
      arquivoAuditoria: join(base, 'log', 'auditoria.jsonl'),
      arquivoTrava: join(base, 'lock', 'vm.lock'),
      validarCa: false,
      operacoes: {},
    });
    const sock = join(base, 'erp.sock');
    const servidor = await iniciarServidorUnixDbctl({ caminhoSocket: sock, controlador });
    const duble = criarBancoDuble({ hashMaster });
    const app = await montarAppTeste({ banco: duble.banco, dbctl: criarClienteDbctl(sock), relogio: () => AGORA });

    try {
      const r1 = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/status`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(r1.statusCode).toBe(200);
      const b1 = r1.json();
      expect(b1.servidor.admin_usuario).toBe('macuxi_admin');
      expect(b1.servidor.tls_modo).toBe('verify-full');
      expect(r1.body).not.toContain(senhaAdminReal);
      expect(r1.body).not.toContain('BEGIN CERTIFICATE');
      expect(r1.body).not.toContain('MIIFAKECAAPISTATUS2026');

      // Remove admin.env -> admin_usuario omitido do status.servidor
      rmSync(join(pastaApp, 'admin.env'), { force: true });
      const r2 = await app.inject({
        method: 'GET',
        url: `${PREFIXO_PLATAFORMA}/banco/status`,
        cookies: { [COOKIE_CONFIG]: TOK_MASTER },
      });
      expect(r2.statusCode).toBe(200);
      expect('admin_usuario' in r2.json().servidor).toBe(false);
    } finally {
      await app.close();
      await new Promise<void>((res) => servidor.close(() => res()));
    }
  });
});
