import {
  CABECALHO_CSRF_CONFIG,
  CAMINHOS_ESQUECI_SENHA,
  MENSAGEM_ESQUECI_NEUTRA,
  type BancoPlataformaComLogin,
  type ContextoPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo, tenantDaTx } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it, vi } from 'vitest';
import { criarApp } from './app';
import { ARGON2_RAPIDO, EnvioEmailMemoria, JWT_SEGREDO_DE_TESTE, SENHA_DE_TESTE } from './apoio-teste';
import { RepositorioAuthMemoria } from './auth/repositorio-memoria';
import { gerarHashSenha } from './auth/senha';
import { CONFIG_AUTH_PADRAO } from './auth/servico';
import { pluginEmailPlataforma } from './plataforma/email';

const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const USR_COM_REC = '1f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5b';
const USR_SEM_REC = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const SA_ID = '6e7f8a9b-0c1d-4e2f-8a3b-5c6d7e8f9a0b';
const INICIO = new Date('2026-12-16T12:00:00Z');
const CHAVE_MAIL = Buffer.from('f'.repeat(64), 'hex');

function criarBancoSuperadmin(
  estado: {
    email: string;
    data_nascimento: string | null;
    email_recuperacao: string | null;
    recuperacao_falhas: number;
    recuperacao_bloqueado_ate: Date | null;
    temporaria_hash: string | null;
  },
  agora: () => Date = () => INICIO,
): BancoPlataformaComLogin {
  const tx: Transacao = {
    async consultar<R = Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<R[]> {
      if (sql.includes('superadmin_para_login')) {
        if (String(params[0]).toLowerCase() !== estado.email.toLowerCase()) return [];
        return [{
          id: SA_ID,
          nome: 'Master Macuxi',
          email: estado.email,
          senha_hash: 'hash-master',
          ativo: true,
          falhas_login: 0,
          bloqueado_ate: null,
          deve_trocar_senha: false,
          senha_temporaria_hash: estado.temporaria_hash,
          senha_temporaria_expira_em: null,
        }] as unknown as R[];
      }
      if (sql.includes('superadmin_recuperacao_consultar')) {
        if (String(params[0]).toLowerCase() !== estado.email.toLowerCase()) return [];
        return [{
          id: SA_ID,
          email: estado.email,
          ativo: true,
          data_nascimento: estado.data_nascimento,
          email_recuperacao: estado.email_recuperacao,
          recuperacao_falhas: estado.recuperacao_falhas,
          recuperacao_bloqueado_ate: estado.recuperacao_bloqueado_ate?.toISOString() ?? null,
        }] as unknown as R[];
      }
      if (sql.includes('superadmin_recuperacao_registrar_falha')) {
        const expirou = Boolean(estado.recuperacao_bloqueado_ate && estado.recuperacao_bloqueado_ate.getTime() <= agora().getTime());
        estado.recuperacao_falhas = expirou ? 1 : estado.recuperacao_falhas + 1;
        estado.recuperacao_bloqueado_ate = estado.recuperacao_falhas >= 5 ? new Date(agora().getTime() + 15 * 60_000) : null;
        return [{
          recuperacao_falhas: estado.recuperacao_falhas,
          recuperacao_bloqueado_ate: estado.recuperacao_bloqueado_ate?.toISOString() ?? null,
        }] as unknown as R[];
      }
      if (sql.includes('superadmin_recuperacao_salvar_email')) {
        estado.email_recuperacao = String(params[1]);
        estado.recuperacao_falhas = 0;
        estado.recuperacao_bloqueado_ate = null;
        return [] as R[];
      }
      if (sql.includes('superadmin_recuperacao_limpar_falhas')) {
        estado.recuperacao_falhas = 0;
        estado.recuperacao_bloqueado_ate = null;
        return [] as R[];
      }
      if (sql.includes('superadmin_emitir_temporaria')) {
        estado.temporaria_hash = String(params[1]);
        return [] as R[];
      }
      return [] as R[];
    },
  };
  return {
    async comPlataforma<T>(_sessao: unknown, fn: (tx: Transacao) => Promise<T>): Promise<T> {
      return fn(tx);
    },
    async antesDaSessao<T>(fn: (tx: Transacao) => Promise<T>): Promise<T> {
      return fn(tx);
    },
  };
}

function criarRepoCoreMemoria(repo: RepositorioAuthMemoria) {
  return {
    async emitirSenhaTemporaria(tx: Transacao, usuarioId: string, hash: string, expiraEm: Date) {
      const u = repo.usuarios.find((x) => x.id === usuarioId && x.tenant_id === tenantDaTx(tx));
      if (!u) throw new Error('usuário fora do tenant');
      Object.assign(u, { senha_temporaria_hash: hash, senha_temporaria_expira_em: expiraEm });
    },
  };
}

describe('Recuperação inteligente unificada (3 etapas + trava brute-force + conta permanente)', () => {
  it('POST /v1/auth/esqueci/consultar devolve Cenário A (mascarado) e Cenário B (data de nascimento) para usuário ERP e superadmin', async () => {
    const relogio = new RelogioFixo(INICIO);
    const repo = new RepositorioAuthMemoria(() => relogio.agora());
    const hash = await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO);
    repo.tenants.push({ id: TENANT, slug: 'empresa-demo', razao_social: 'Empresa Demo', fuso: 'America/Manaus', situacao: 'ativo' });
    repo.usuarios.push(
      {
        id: USR_COM_REC,
        tenant_id: TENANT,
        nome: 'Ana Teste',
        email: 'ana@empresa-demo.invalid',
        senha_hash: hash,
        perfil: 'administrador',
        filial_ids: [],
        ativo: true,
        falhas_login: 0,
        bloqueado_ate: null,
        deve_trocar_senha: false,
        data_nascimento: '1991-04-20',
        email_recuperacao: 'ana.pessoal@exemplo.invalid',
      },
      {
        id: USR_SEM_REC,
        tenant_id: TENANT,
        nome: 'Beto Teste',
        email: 'beto@empresa-demo.invalid',
        senha_hash: hash,
        perfil: 'administrativo',
        filial_ids: [],
        ativo: true,
        falhas_login: 0,
        bloqueado_ate: null,
        deve_trocar_senha: false,
        data_nascimento: '1988-09-12',
        email_recuperacao: null,
      },
    );
    repo.superadmins.push('master@macuxifdv.com.br');

    const estadoSa = {
      email: 'master@macuxifdv.com.br',
      data_nascimento: '1985-01-15',
      email_recuperacao: 'master.pessoal@exemplo.invalid',
      recuperacao_falhas: 0,
      recuperacao_bloqueado_ate: null as Date | null,
      temporaria_hash: null as string | null,
    };

    const app = await criarApp({
      versao: '0.3.50',
      auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
      cookieSeguro: false,
      banco: new BancoMemoria(),
      repoAuth: repo,
      licencas: { ler: async () => [] },
      outbox: new OutboxMemoria(),
      auditoria: new AuditoriaMemoria(),
      trabalhos: new FilaDeTrabalhosMemoria(),
      relogio,
      modulos: [],
      plataforma: { banco: criarBancoSuperadmin(estadoSa, () => relogio.agora()), plugins: [], segredoBff: null },
      esqueci: { envio: new EnvioEmailMemoria(), repoCore: criarRepoCoreMemoria(repo) },
    });

    const c1 = await app.inject({ method: 'POST', url: CAMINHOS_ESQUECI_SENHA.consultar, payload: { email: 'ana@empresa-demo.invalid' } });
    expect(c1.statusCode).toBe(200);
    expect(c1.json()).toEqual({ modo: 'confirmar_email', email_mascarado: 'an***@exemplo.invalid', possui_data_nascimento: true });

    const c2 = await app.inject({ method: 'POST', url: CAMINHOS_ESQUECI_SENHA.consultar, payload: { email: 'beto@empresa-demo.invalid' } });
    expect(c2.statusCode).toBe(200);
    expect(c2.json()).toEqual({ modo: 'cadastrar_recuperacao', email_mascarado: null, possui_data_nascimento: true });

    const c3 = await app.inject({ method: 'POST', url: CAMINHOS_ESQUECI_SENHA.consultar, payload: { email: 'master@macuxifdv.com.br' } });
    expect(c3.statusCode).toBe(200);
    expect(c3.json()).toEqual({ modo: 'confirmar_email', email_mascarado: 'ma***@exemplo.invalid', possui_data_nascimento: true });

    await app.close();
  });

  it('POST /v1/auth/esqueci valida Cenário A, Cenário B (data de nascimento), trava brute-force (inclusive caminho legado) e recusa data sem email_recuperacao', async () => {
    const relogio = new RelogioFixo(INICIO);
    const repo = new RepositorioAuthMemoria(() => relogio.agora());
    const emailMem = new EnvioEmailMemoria();
    const hash = await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO);
    repo.tenants.push({ id: TENANT, slug: 'empresa-demo', razao_social: 'Empresa Demo', fuso: 'America/Manaus', situacao: 'ativo' });
    repo.usuarios.push(
      {
        id: USR_COM_REC,
        tenant_id: TENANT,
        nome: 'Ana Teste',
        email: 'ana@empresa-demo.invalid',
        senha_hash: hash,
        perfil: 'administrador',
        filial_ids: [],
        ativo: true,
        falhas_login: 0,
        bloqueado_ate: null,
        deve_trocar_senha: false,
        data_nascimento: '1991-04-20',
        email_recuperacao: 'ana.pessoal@exemplo.invalid',
        recuperacao_falhas: 0,
        recuperacao_bloqueado_ate: null,
      },
      {
        id: USR_SEM_REC,
        tenant_id: TENANT,
        nome: 'Beto Teste',
        email: 'beto@empresa-demo.invalid',
        senha_hash: hash,
        perfil: 'administrativo',
        filial_ids: [],
        ativo: true,
        falhas_login: 0,
        bloqueado_ate: null,
        deve_trocar_senha: false,
        data_nascimento: '1988-09-12',
        email_recuperacao: null,
        recuperacao_falhas: 0,
        recuperacao_bloqueado_ate: null,
      },
    );

    const app = await criarApp({
      versao: '0.3.50',
      auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
      cookieSeguro: false,
      banco: new BancoMemoria(),
      repoAuth: repo,
      licencas: { ler: async () => [] },
      outbox: new OutboxMemoria(),
      auditoria: new AuditoriaMemoria(),
      trabalhos: new FilaDeTrabalhosMemoria(),
      relogio,
      modulos: [],
      esqueci: { envio: emailMem, repoCore: criarRepoCoreMemoria(repo) },
    });

    // data_nascimento sem email_recuperacao -> 400
    const semRec = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'beto@empresa-demo.invalid', data_nascimento: '1988-09-12' },
    });
    expect(semRec.statusCode).toBe(400);

    // Cenário B com data de nascimento incorreta -> 400/422 e conta falha
    const bErr = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'beto@empresa-demo.invalid', data_nascimento: '1999-01-01', email_recuperacao: 'beto.pessoal@exemplo.invalid' },
    });
    expect([400, 422]).toContain(bErr.statusCode);
    expect(emailMem.enviados).toHaveLength(0);

    // Cenário B com data de nascimento correta -> 202, salva email_recuperacao e envia para o pessoal
    const bOk = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'beto@empresa-demo.invalid', data_nascimento: '1988-09-12', email_recuperacao: 'beto.pessoal@exemplo.invalid' },
    });
    expect(bOk.statusCode).toBe(202);
    expect(bOk.json()).toEqual({ mensagem: MENSAGEM_ESQUECI_NEUTRA });
    expect(repo.usuarios.find((u) => u.id === USR_SEM_REC)?.email_recuperacao).toBe('beto.pessoal@exemplo.invalid');
    await new Promise((r) => setTimeout(r, 20));
    expect(emailMem.enviados).toHaveLength(1);
    expect(emailMem.enviados[0]?.para).toBe('beto.pessoal@exemplo.invalid');

    // Cenário A: 4 erros seguidos e no 5º erro bloqueia (429 por 15 min)
    for (let i = 1; i <= 4; i++) {
      const r = await app.inject({
        method: 'POST',
        url: CAMINHOS_ESQUECI_SENHA.tenant,
        payload: { email: 'ana@empresa-demo.invalid', email_recuperacao: `errado${i}@exemplo.invalid` },
      });
      expect([400, 422]).toContain(r.statusCode);
    }
    const r5 = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'ana@empresa-demo.invalid', email_recuperacao: 'errado5@exemplo.invalid' },
    });
    expect(r5.statusCode).toBe(429);
    expect(r5.json().detalhes?.retry_after_s).toBe(900);

    // Caminho legado durante bloqueio também retorna 429 (não contorna a trava)
    const legBloq = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'ana@empresa-demo.invalid' },
    });
    expect(legBloq.statusCode).toBe(429);

    // Após expirar 15 minutos, e-mail exato funciona e envia para ana.pessoal@exemplo.invalid
    relogio.avancar(16 * 60_000);
    const aOk = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'ana@empresa-demo.invalid', email_recuperacao: 'ana.pessoal@exemplo.invalid' },
    });
    expect(aOk.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(emailMem.enviados).toHaveLength(2);
    expect(emailMem.enviados[1]?.para).toBe('ana.pessoal@exemplo.invalid');

    await app.close();
  });

  it('POST /v1/auth/esqueci e POST /v1/plataforma/auth/esqueci cobrem superadmin (Cenário B, Cenário A, 429 e caminho legado)', async () => {
    const relogio = new RelogioFixo(INICIO);
    const repo = new RepositorioAuthMemoria(() => relogio.agora());
    const emailMem = new EnvioEmailMemoria();
    repo.superadmins.push('master@macuxifdv.com.br');

    const estadoSa = {
      email: 'master@macuxifdv.com.br',
      data_nascimento: '1985-01-15',
      email_recuperacao: null as string | null,
      recuperacao_falhas: 0,
      recuperacao_bloqueado_ate: null as Date | null,
      temporaria_hash: null as string | null,
    };

    const app = await criarApp({
      versao: '0.3.50',
      auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
      cookieSeguro: false,
      banco: new BancoMemoria(),
      repoAuth: repo,
      licencas: { ler: async () => [] },
      outbox: new OutboxMemoria(),
      auditoria: new AuditoriaMemoria(),
      trabalhos: new FilaDeTrabalhosMemoria(),
      relogio,
      modulos: [],
      plataforma: { banco: criarBancoSuperadmin(estadoSa, () => relogio.agora()), plugins: [], segredoBff: null },
      esqueci: { envio: emailMem, repoCore: criarRepoCoreMemoria(repo) },
    });

    const csrf = { [CABECALHO_CSRF_CONFIG]: '1' };

    // data_nascimento sem email_recuperacao -> 400
    const saSemRec = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.plataforma,
      headers: csrf,
      payload: { email: 'master@macuxifdv.com.br', data_nascimento: '1985-01-15' },
    });
    expect(saSemRec.statusCode).toBe(400);

    // Cenário B via /v1/auth/esqueci (desvio para superadmin): data correta grava email_recuperacao e emite temporária
    const saB = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.tenant,
      payload: { email: 'master@macuxifdv.com.br', data_nascimento: '15/01/1985', email_recuperacao: 'master.pessoal@exemplo.invalid' },
    });
    expect(saB.statusCode).toBe(202);
    expect(estadoSa.email_recuperacao).toBe('master.pessoal@exemplo.invalid');
    expect(estadoSa.temporaria_hash).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(emailMem.enviados).toHaveLength(1);
    expect(emailMem.enviados[0]?.para).toBe('master.pessoal@exemplo.invalid');

    // Cenário A via /v1/plataforma/auth/esqueci: confirmação exata funciona
    const saA = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.plataforma,
      headers: csrf,
      payload: { email: 'master@macuxifdv.com.br', email_recuperacao: 'master.pessoal@exemplo.invalid' },
    });
    expect(saA.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(emailMem.enviados).toHaveLength(2);
    expect(emailMem.enviados[1]?.para).toBe('master.pessoal@exemplo.invalid');

    // Caminho legado sem bloqueio envia para email_recuperacao (não para o corporativo)
    const saLeg = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.plataforma,
      headers: csrf,
      payload: { email: 'master@macuxifdv.com.br' },
    });
    expect(saLeg.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(emailMem.enviados).toHaveLength(3);
    expect(emailMem.enviados[2]?.para).toBe('master.pessoal@exemplo.invalid');

    // 5 erros consecutivos no Cenário A -> 429 (e bloqueia também caminho legado)
    for (let i = 1; i <= 4; i++) {
      const r = await app.inject({
        method: 'POST',
        url: CAMINHOS_ESQUECI_SENHA.plataforma,
        headers: csrf,
        payload: { email: 'master@macuxifdv.com.br', email_recuperacao: `erro${i}@exemplo.invalid` },
      });
      expect(r.statusCode).toBe(400);
    }
    const r5 = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.plataforma,
      headers: csrf,
      payload: { email: 'master@macuxifdv.com.br', email_recuperacao: 'erro5@exemplo.invalid' },
    });
    expect(r5.statusCode).toBe(429);
    expect(r5.json().detalhes?.retry_after_s).toBe(900);

    const saLegBloq = await app.inject({
      method: 'POST',
      url: CAMINHOS_ESQUECI_SENHA.plataforma,
      headers: csrf,
      payload: { email: 'master@macuxifdv.com.br' },
    });
    expect(saLegBloq.statusCode).toBe(429);

    await app.close();
  });

  it('PATCH /v1/plataforma/email/contas/:id recusa inativar conta permanente com 422 CONTA_PERMANENTE (SQLSTATE 23514)', async () => {
    const plugin = pluginEmailPlataforma({ chaveMail: CHAVE_MAIL });
    const rota = plugin.rotas.find((r) => r.metodo === 'PATCH' && r.caminho === '/email/contas/:id')!;
    const ctx: ContextoPlataforma = {
      sessao: { superadmin_id: SA_ID, sessao_id: '5a000000-0000-4000-8000-000000000002' },
      tx: {
        consultar: vi.fn().mockRejectedValue(Object.assign(new Error('conta permanente'), { code: '23514', detail: 'conta_permanente' })),
      } as unknown as Transacao,
      request_id: 'req-perm-test',
      agora: INICIO,
      auditar: vi.fn(),
    };

    await expect(
      rota.executar(ctx, {
        corpo: { ativa: false },
        consulta: undefined,
        params: { id: '11111111-1111-4111-8111-111111111111' },
        cabecalhos: {},
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'CONTA_PERMANENTE' });
  });
});
