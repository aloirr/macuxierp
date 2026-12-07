/**
 * Aceite real em PostgreSQL 16 do pedido ERP-04 (primeiro cadastro do autenticador 2FA/TOTP do Master):
 *
 * Prova os DOIS cenários de aceite contra PostgreSQL 16 real (migrações 0126 + 0130 + papel `macuxierp_config`),
 * com `criarApp` completo, `BancoPlataformaPg` real e controlador `dbctl` simulado para banco descartável:
 *
 * - Cenário 1 — 2FA opcional no login (`totpObrigatorio: false`, Master já conectado):
 *   1. Conta Master inédita entra (`POST /v1/plataforma/auth/entrar`), `GET /auth/eu` sem `totp_ativo` nem `segundo_fator_pendente`.
 *   2. Abre Banco de Dados (`GET /banco/status` → 200 com `servidor.admin_usuario` sem vazar senha/PEM) e testa destino (`POST /banco/testar` → 200).
 *   3. Tentar operação crítica (`POST /banco/preparar` modo `completo`) sem 2FA devolve HTTP 403 `TOTP_OBRIGATORIO`.
 *   4. Master já conectado cadastra TOTP (`POST /auth/totp/cadastro` → 200 `{ chave_base32, otpauth_uri }` sem e-mail, `no-store`),
 *      confirma os 6 dígitos em `t0` (`POST /auth/totp/ativar` → 200 com 10 códigos de recuperação, `no-store`) e
 *      `GET /auth/eu` passa a retornar `totp_ativo: true`.
 *   5. Reuso do código de `t0` falha com HTTP 401 (anti-reuso `ultimo_passo`); avançando 30 s (`t1`), o novo código conclui
 *      operação crítica em banco descartável (`POST /banco/preparar` completo → 200 e `POST /banco/copiar` em `t2` → 202) sem HTTP 403.
 *
 * - Cenário 2 — 2FA obrigatório desde o login (`totpObrigatorio: true`):
 *   1. Conta Master inédita entra (`POST /v1/plataforma/auth/entrar`), `GET /auth/eu` retorna `segundo_fator_pendente: true`
 *      e `proximo_passo: 'cadastrar_totp'`; rotas de negócio (`GET /banco/status`) respondem HTTP 401.
 *   2. Cadastra TOTP (`POST /auth/totp/cadastro` → `{ chave_base32, otpauth_uri }`) e ativa com os 6 dígitos em `t0`
 *      (`POST /auth/totp/ativar` → 10 códigos de recuperação).
 *   3. Sessão é liberada na hora (`GET /auth/eu` retorna `totp_ativo: true` sem `segundo_fator_pendente`); `GET /banco/status` → 200.
 *   4. Avançando 30 s (`t1`), gera novo código TOTP e conclui operação em banco descartável (`POST /banco/preparar` completo → 200 e
 *      `POST /banco/copiar` em `t2` → 202) sem HTTP 403.
 *   5. Novo login passa a exigir `proximo_passo: 'segundo_fator'` e aceita um dos códigos de recuperação guardados (9 restantes).
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  CABECALHO_CSRF_CONFIG,
  CAMINHOS_BANCO_DADOS_PLATAFORMA,
  CAMINHOS_TOTP_PLATAFORMA,
  COOKIE_CONFIG,
  PREFIXO_PLATAFORMA,
  TotpAtivarResposta,
  TotpCadastroResposta,
  decodificarBase32,
  gerarCodigoTotp,
  passoTotp,
} from '@macuxierp/platform-sdk';
import { BancoPlataformaPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE, destinoDeLogs } from '../apoio-teste';
import { criarApp } from '../app';
import { gerarHashSenha } from '../auth/senha';
import { montarDependenciasProducao } from '../modulos';
import type { ClienteDbctl, RespostaBrutaDbctl } from './dbctl-cliente';

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array =>
  createHmac('sha1', chave).update(dado).digest();

const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const CHAVE_TOTP = randomBytes(32);
const SENHA_MASTER = 'SenhaMasterErp04#2026!';
const SENHA_DESTINO_FAKE = 'SenhaBancoDescartavel#2026!';

const DESTINO_DESCARTAVEL = {
  host: '10.42.0.88',
  porta: 5432,
  banco: 'macuxierp_descartavel',
  volume_gib: 20,
  admin_usuario: 'macuxi_admin',
  admin_senha: SENHA_DESTINO_FAKE,
};

function criarDbctlDescartavel(agora: () => Date): { dbctl: ClienteDbctl; chamadas: string[] } {
  const chamadas: string[] = [];
  const operacoesValidas = new Set<string>();

  const dbctl: ClienteDbctl = {
    async enviar(payload): Promise<RespostaBrutaDbctl> {
      const verbo = String(payload.verbo ?? '');
      chamadas.push(verbo);
      const iso = agora().toISOString();

      if (verbo === 'status') {
        return {
          ok: true,
          origem: 'superadmin',
          host: '10.42.0.10',
          porta: 5432,
          banco: 'macuxierp',
          admin_usuario: 'macuxi_admin',
          tls_modo: 'require',
          volume_gib: 40,
          backup: { ultimo_em_utc: iso, situacao: 'ok' },
          reversao_disponivel: false,
          banco_anterior: null,
          operacao_vm_em_andamento: false,
          ultima_virada: null,
          atualizado_em_utc: iso,
        };
      }

      if (verbo === 'testar') {
        const operacao_id = randomUUID();
        operacoesValidas.add(operacao_id);
        return {
          ok: true,
          operacao_id,
          expira_em_utc: new Date(agora().getTime() + 30 * 60 * 1000).toISOString(),
          diagnostico: {
            versao_pg: '16.6',
            tls: true,
            tls_verificado: false,
            latencia_ms: 4,
            createdb: true,
            createrole: true,
            rota_dev: 'eth0',
            banco_existe: true,
            destino_tem_dados: false,
            tabelas_existentes: 0,
            espaco_livre_bytes: 20 * 1024 ** 3,
            tamanho_origem_bytes: 1024 * 1024,
            espaco_suficiente: true,
          },
        };
      }

      if (verbo === 'preparar') {
        const operacao_id = String(payload.operacao_id ?? '');
        if (!operacoesValidas.has(operacao_id)) {
          return { ok: false, codigo: 'OPERACAO_NAO_VALIDADA', motivo: 'Teste a conexão antes de preparar.' };
        }
        return {
          ok: true,
          operacao_id,
          preparo_ok: true,
          pronto_para_ativar: true,
          resumo: {
            banco_criado: false,
            ultima_migracao: '0130_plataforma_banco_dados.sql',
            papeis_ok: true,
            modo_preparo: payload.modo_preparo === 'superadmin' ? 'superadmin' : 'completo',
            duracao_ms: 120,
          },
        };
      }

      if (verbo === 'copiar') {
        const operacao_id = String(payload.operacao_id ?? '');
        if (!operacoesValidas.has(operacao_id)) {
          return { ok: false, codigo: 'OPERACAO_NAO_VALIDADA', motivo: 'Teste a conexão antes de copiar.' };
        }
        return {
          ok: true,
          progresso: {
            operacao_id,
            tipo: 'copiar',
            status: 'em_andamento',
            etapa_atual: 1,
            total_etapas: 4,
            progresso_pct: 25,
            iniciada_em_utc: iso,
            etapas: [
              { numero: 1, titulo: 'Pausar worker', status: 'concluida', iniciado_em_utc: iso, concluido_em_utc: iso },
              { numero: 2, titulo: 'Copiar dados', status: 'em_andamento', iniciado_em_utc: iso, concluido_em_utc: null },
              { numero: 3, titulo: 'Conferir integridade', status: 'pendente', iniciado_em_utc: null, concluido_em_utc: null },
              { numero: 4, titulo: 'Retomar worker', status: 'pendente', iniciado_em_utc: null, concluido_em_utc: null },
            ],
            pronto_para_ativar: false,
            atualizado_em_utc: iso,
          },
        };
      }

      return { ok: false, codigo: 'VERBO_INVALIDO', motivo: `Verbo não suportado no aceite: ${verbo}` };
    },
  };

  return { dbctl, chamadas };
}

async function montarAppAceite(p: {
  b: BancoEfemero;
  totpObrigatorio: boolean;
  relogio: () => Date;
  dbctl: ClienteDbctl;
  logs: string[];
}): Promise<FastifyInstance> {
  const bancoApp = p.b.banco('macuxierp_app');
  const bancoPlataforma = new BancoPlataformaPg(p.b.admin, {
    papel: 'macuxierp_app',
    totpObrigatorio: p.totpObrigatorio,
  });
  const producao = montarDependenciasProducao({
    banco: bancoApp,
    bancoPlataforma,
    chaveA1: randomBytes(32),
    chaveIntegracao: null,
    pepperEntrada: null,
    config: {
      versao: 'teste-erp04',
      jwtSegredo: JWT_SEGREDO_DE_TESTE,
      cookieSeguro: true,
      segredoBff: null,
      chaveTotp: CHAVE_TOTP,
    },
  });
  return criarApp({
    ...producao,
    plataforma: {
      ...producao.plataforma!,
      dbctl: p.dbctl,
      chaveTotp: CHAVE_TOTP,
    },
    auth: { ...producao.auth, argon2: ARGON2_RAPIDO },
    relogio: { agora: p.relogio },
    logger: { level: 'debug', stream: destinoDeLogs(p.logs) },
  });
}

describe.skipIf(!PG_DISPONIVEL)('ERP-04 — Aceite real em PostgreSQL 16 do primeiro cadastro 2FA (TOTP) do Master', () => {
  let b: BancoEfemero;
  let hashMaster: string;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    hashMaster = await gerarHashSenha(SENHA_MASTER, ARGON2_RAPIDO);
  }, 120_000);

  afterAll(async () => {
    await b?.remover();
  });

  it('Cenário 1 (2FA opcional no login): Master conectado sem 2FA toma 403 no Banco, cadastra/ativa TOTP e conclui operação em banco descartável com novo código', async () => {
    const emailMaster = 'master-erp04-opcional@exemplo.invalid';
    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo)
       VALUES ($1, 'Master Inédito Opcional', $2, 'superadmin', false, true)`,
      [emailMaster, hashMaster],
    );

    let agoraMs = new Date('2026-12-07T18:00:00.000Z').getTime();
    const agora = () => new Date(agoraMs);
    const logs: string[] = [];
    const { dbctl, chamadas } = criarDbctlDescartavel(agora);
    const app = await montarAppAceite({ b, totpObrigatorio: false, relogio: agora, dbctl, logs });

    try {
      // 1) Login da conta Master inédita (sem 2FA)
      const login = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/auth/entrar`,
        remoteAddress: '10.9.4.1',
        headers: CSRF,
        payload: { email: emailMaster, senha: SENHA_MASTER },
      });
      expect(login.statusCode).toBe(200);
      const token = login.cookies.find((c) => c.name === COOKIE_CONFIG)?.value;
      expect(token).toBeTruthy();

      const pedir = (method: 'GET' | 'POST', caminho: string, payload?: Record<string, unknown>) =>
        app.inject({
          method,
          url: `${PREFIXO_PLATAFORMA}${caminho}`,
          cookies: { [COOKIE_CONFIG]: token! },
          headers: CSRF,
          ...(payload ? { payload } : {}),
        });

      // 2) /auth/eu: Master conectado sem 2FA e sem segundo_fator_pendente
      const euAntes = await pedir('GET', '/auth/eu');
      expect(euAntes.statusCode).toBe(200);
      const corpoEuAntes = euAntes.json<{
        superadmin: { perfil: string };
        totp_ativo?: boolean;
        segundo_fator_pendente?: boolean;
        proximo_passo?: string;
      }>();
      expect(corpoEuAntes.superadmin.perfil).toBe('superadmin');
      expect(corpoEuAntes.totp_ativo).toBeUndefined();
      expect(corpoEuAntes.segundo_fator_pendente).toBeUndefined();
      expect(corpoEuAntes.proximo_passo).toBeUndefined();

      // 3) Abre Banco de Dados (status + testar) e confirma admin_usuario não-sensível
      const st = await pedir('GET', CAMINHOS_BANCO_DADOS_PLATAFORMA.status);
      expect(st.statusCode).toBe(200);
      expect(st.json().servidor.admin_usuario).toBe('macuxi_admin');
      expect(st.body).not.toContain(SENHA_DESTINO_FAKE);

      const teste = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.testar, {
        destino: DESTINO_DESCARTAVEL,
        modo_preparo: 'completo',
      });
      expect(teste.statusCode).toBe(200);
      const { operacao_id } = teste.json<{ operacao_id: string }>();

      // 4) Tentativa de operação crítica sem 2FA -> HTTP 403 TOTP_OBRIGATORIO
      const sem2fa = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.preparar, {
        operacao_id,
        destino: DESTINO_DESCARTAVEL,
        modo_preparo: 'completo',
        senha_master: SENHA_MASTER,
        codigo_totp: '123456',
      });
      expect(sem2fa.statusCode).toBe(403);
      expect(sem2fa.json().codigo).toBe('TOTP_OBRIGATORIO');

      // 5) Master já conectado inicia o cadastro do autenticador -> chave_base32 + otpauth_uri (sem e-mail)
      const cad = await pedir('POST', CAMINHOS_TOTP_PLATAFORMA.cadastrar);
      expect(cad.statusCode).toBe(200);
      expect(cad.headers['cache-control']).toBe('no-store');
      const cadastro = TotpCadastroResposta.parse(cad.json());
      expect('segredo_base32' in cad.json()).toBe(false);
      expect(cadastro.otpauth_uri).not.toContain('@');
      expect(cadastro.otpauth_uri).toContain(`secret=${cadastro.chave_base32}`);

      // 6) Confirma os 6 dígitos no relógio t0 e guarda os 10 códigos de recuperação
      const segredo = decodificarBase32(cadastro.chave_base32);
      const passoT0 = passoTotp(agoraMs);
      const codigoT0 = gerarCodigoTotp(segredo, passoT0, hmacSha1);

      const ativ = await pedir('POST', CAMINHOS_TOTP_PLATAFORMA.ativar, { codigo: codigoT0 });
      expect(ativ.statusCode).toBe(200);
      expect(ativ.headers['cache-control']).toBe('no-store');
      const { codigos_recuperacao } = TotpAtivarResposta.parse(ativ.json());
      expect(codigos_recuperacao).toHaveLength(10);

      // 7) /auth/eu passa a retornar totp_ativo: true sem segundo_fator_pendente
      const euDepois = await pedir('GET', '/auth/eu');
      expect(euDepois.statusCode).toBe(200);
      expect(euDepois.json()).toMatchObject({ totp_ativo: true });
      expect(euDepois.json().segundo_fator_pendente).toBeUndefined();
      expect(euDepois.json().proximo_passo).toBeUndefined();

      // 8) Reuso do mesmo código (passo t0) é bloqueado com HTTP 401 (anti-reuso RN-BD-14)
      const reuso = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.preparar, {
        operacao_id,
        destino: DESTINO_DESCARTAVEL,
        modo_preparo: 'completo',
        senha_master: SENHA_MASTER,
        codigo_totp: codigoT0,
      });
      expect(reuso.statusCode).toBe(401);

      // 9) Avança o relógio 30 s (t1) e gera novo código TOTP -> conclui operação em banco descartável (HTTP 200)
      agoraMs += 30_000;
      const passoT1 = passoTotp(agoraMs);
      expect(passoT1).toBe(passoT0 + 1);
      const codigoT1 = gerarCodigoTotp(segredo, passoT1, hmacSha1);

      const prepOk = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.preparar, {
        operacao_id,
        destino: DESTINO_DESCARTAVEL,
        modo_preparo: 'completo',
        senha_master: SENHA_MASTER,
        codigo_totp: codigoT1,
      });
      expect(prepOk.statusCode).toBe(200);
      expect(prepOk.json()).toMatchObject({ ok: true, operacao_id, preparo_ok: true, pronto_para_ativar: true });

      // 10) Avança mais 30 s (t2) e inicia cópia em banco descartável (HTTP 202)
      agoraMs += 30_000;
      const passoT2 = passoTotp(agoraMs);
      const codigoT2 = gerarCodigoTotp(segredo, passoT2, hmacSha1);

      const copiarOk = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.copiar, {
        operacao_id,
        destino: DESTINO_DESCARTAVEL,
        confirmar_sobrescrita: false,
        senha_master: SENHA_MASTER,
        codigo_totp: codigoT2,
      });
      expect(copiarOk.statusCode).toBe(202);
      expect(copiarOk.json()).toMatchObject({ operacao_id, tipo: 'copiar', status: 'em_andamento' });
      expect(chamadas).toEqual(['status', 'testar', 'preparar', 'copiar']);

      // Confirma persistência real no PG 16 e ZERO vazamento de segredos nos logs
      const { rows } = await b.admin.query<{
        totp_ativado_em: Date | null;
        totp_ultimo_passo: string | null;
        recuperacao_qtd: number;
      }>(
        `SELECT totp_ativado_em, totp_ultimo_passo, coalesce(array_length(recuperacao_hashes, 1), 0) AS recuperacao_qtd
         FROM plataforma.superadmin WHERE email = $1`,
        [emailMaster],
      );
      expect(rows[0]?.totp_ativado_em).toBeInstanceOf(Date);
      expect(Number(rows[0]?.totp_ultimo_passo)).toBe(passoT2);
      expect(rows[0]?.recuperacao_qtd).toBe(10);

      const todosLogs = logs.join('\n');
      for (const segredoTexto of [SENHA_MASTER, SENHA_DESTINO_FAKE, cadastro.chave_base32, cadastro.otpauth_uri, ...codigos_recuperacao]) {
        expect(todosLogs).not.toContain(segredoTexto);
      }
    } finally {
      await app.close();
    }
  });

  it('Cenário 2 (2FA obrigatório desde o login): Master inédito cai em cadastrar_totp, cadastra/ativa TOTP, libera sessão e conclui operação em banco descartável com novo código', async () => {
    const emailMaster = 'master-erp04-obrigatorio@exemplo.invalid';
    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo)
       VALUES ($1, 'Master Inédito Obrigatório', $2, 'superadmin', false, true)`,
      [emailMaster, hashMaster],
    );

    let agoraMs = new Date('2026-12-07T19:00:00.000Z').getTime();
    const agora = () => new Date(agoraMs);
    const logs: string[] = [];
    const { dbctl, chamadas } = criarDbctlDescartavel(agora);
    const app = await montarAppAceite({ b, totpObrigatorio: true, relogio: agora, dbctl, logs });

    try {
      // 1) Login com 2FA obrigatório desde o início
      const login = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/auth/entrar`,
        remoteAddress: '10.9.4.2',
        headers: CSRF,
        payload: { email: emailMaster, senha: SENHA_MASTER },
      });
      expect(login.statusCode).toBe(200);
      const token = login.cookies.find((c) => c.name === COOKIE_CONFIG)?.value;
      expect(token).toBeTruthy();

      const pedir = (method: 'GET' | 'POST', caminho: string, payload?: Record<string, unknown>, cookieToken = token!) =>
        app.inject({
          method,
          url: `${PREFIXO_PLATAFORMA}${caminho}`,
          cookies: { [COOKIE_CONFIG]: cookieToken },
          headers: CSRF,
          ...(payload ? { payload } : {}),
        });

      // 2) /auth/eu indica segundo_fator_pendente: true e proximo_passo: cadastrar_totp; /banco/status é 401
      const eu1 = await pedir('GET', '/auth/eu');
      expect(eu1.statusCode).toBe(200);
      expect(eu1.json()).toMatchObject({
        segundo_fator_pendente: true,
        proximo_passo: 'cadastrar_totp',
      });
      expect(eu1.json().totp_ativo).toBeUndefined();

      const statusBloq = await pedir('GET', CAMINHOS_BANCO_DADOS_PLATAFORMA.status);
      expect(statusBloq.statusCode).toBe(401);

      // 3) Cadastra TOTP -> devolve chave_base32 + otpauth_uri válidos (sem e-mail)
      const cad = await pedir('POST', CAMINHOS_TOTP_PLATAFORMA.cadastrar);
      expect(cad.statusCode).toBe(200);
      expect(cad.headers['cache-control']).toBe('no-store');
      const cadastro = TotpCadastroResposta.parse(cad.json());
      expect('segredo_base32' in cad.json()).toBe(false);
      expect(cadastro.otpauth_uri).not.toContain('@');
      expect(cadastro.otpauth_uri).toContain(`secret=${cadastro.chave_base32}`);

      // 4) Ativa com código de 6 dígitos em t0 e recebe 10 códigos de recuperação
      const segredo = decodificarBase32(cadastro.chave_base32);
      const passoT0 = passoTotp(agoraMs);
      const codigoT0 = gerarCodigoTotp(segredo, passoT0, hmacSha1);

      const ativ = await pedir('POST', CAMINHOS_TOTP_PLATAFORMA.ativar, { codigo: codigoT0 });
      expect(ativ.statusCode).toBe(200);
      expect(ativ.headers['cache-control']).toBe('no-store');
      const { codigos_recuperacao } = TotpAtivarResposta.parse(ativ.json());
      expect(codigos_recuperacao).toHaveLength(10);

      // 5) Sessão liberada imediatamente: totp_ativo: true, segundo_fator_pendente ausente, /banco/status -> 200
      const eu2 = await pedir('GET', '/auth/eu');
      expect(eu2.statusCode).toBe(200);
      expect(eu2.json()).toMatchObject({ totp_ativo: true });
      expect(eu2.json().segundo_fator_pendente).toBeUndefined();
      expect(eu2.json().proximo_passo).toBeUndefined();

      const stOk = await pedir('GET', CAMINHOS_BANCO_DADOS_PLATAFORMA.status);
      expect(stOk.statusCode).toBe(200);
      expect(stOk.json().servidor.admin_usuario).toBe('macuxi_admin');

      // 6) Testa banco descartável e conclui operação crítica no próximo passo (t1 = t0 + 30 s)
      const teste = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.testar, {
        destino: DESTINO_DESCARTAVEL,
        modo_preparo: 'completo',
      });
      expect(teste.statusCode).toBe(200);
      const { operacao_id } = teste.json<{ operacao_id: string }>();

      agoraMs += 30_000;
      const passoT1 = passoTotp(agoraMs);
      const codigoT1 = gerarCodigoTotp(segredo, passoT1, hmacSha1);

      const prepOk = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.preparar, {
        operacao_id,
        destino: DESTINO_DESCARTAVEL,
        modo_preparo: 'completo',
        senha_master: SENHA_MASTER,
        codigo_totp: codigoT1,
      });
      expect(prepOk.statusCode).toBe(200);
      expect(prepOk.json()).toMatchObject({ ok: true, operacao_id, preparo_ok: true, pronto_para_ativar: true });

      agoraMs += 30_000;
      const passoT2 = passoTotp(agoraMs);
      const codigoT2 = gerarCodigoTotp(segredo, passoT2, hmacSha1);

      const copiarOk = await pedir('POST', CAMINHOS_BANCO_DADOS_PLATAFORMA.copiar, {
        operacao_id,
        destino: DESTINO_DESCARTAVEL,
        confirmar_sobrescrita: false,
        senha_master: SENHA_MASTER,
        codigo_totp: codigoT2,
      });
      expect(copiarOk.statusCode).toBe(202);
      expect(copiarOk.json()).toMatchObject({ operacao_id, tipo: 'copiar', status: 'em_andamento' });
      expect(chamadas).toEqual(['status', 'testar', 'preparar', 'copiar']);

      // 7) Segundo login da mesma conta cai em proximo_passo: 'segundo_fator' e aceita código de recuperação guardado
      const login2 = await app.inject({
        method: 'POST',
        url: `${PREFIXO_PLATAFORMA}/auth/entrar`,
        remoteAddress: '10.9.4.3',
        headers: CSRF,
        payload: { email: emailMaster, senha: SENHA_MASTER },
      });
      expect(login2.statusCode).toBe(200);
      const token2 = login2.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;

      const euPendente = await pedir('GET', '/auth/eu', undefined, token2);
      expect(euPendente.statusCode).toBe(200);
      expect(euPendente.json()).toMatchObject({
        segundo_fator_pendente: true,
        totp_ativo: true,
        proximo_passo: 'segundo_fator',
      });

      const recOk = await pedir('POST', CAMINHOS_TOTP_PLATAFORMA.segundoFator, { codigo: codigos_recuperacao[0] }, token2);
      expect(recOk.statusCode).toBe(200);
      expect(recOk.json()).toEqual({ ok: true, meio: 'recuperacao', recuperacao_restantes: 9 });

      const euLiberada = await pedir('GET', '/auth/eu', undefined, token2);
      expect(euLiberada.statusCode).toBe(200);
      expect(euLiberada.json().segundo_fator_pendente).toBeUndefined();
      expect(euLiberada.json().totp_ativo).toBe(true);

      // ZERO vazamento de segredos nos logs
      const todosLogs = logs.join('\n');
      for (const segredoTexto of [SENHA_MASTER, SENHA_DESTINO_FAKE, cadastro.chave_base32, cadastro.otpauth_uri, ...codigos_recuperacao]) {
        expect(todosLogs).not.toContain(segredoTexto);
      }
    } finally {
      await app.close();
    }
  });
});
