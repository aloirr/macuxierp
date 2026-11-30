/**
 * Confirmação de senha recusada na auditoria (T-0143, ADR 0024 §3 adendo, migração 0105) contra o PostgreSQL migrado, com
 * as dependências de produção (`appPgDeTeste`): a senha errada (400) desfaz a transação da rota, e a linha
 * `plataforma.superadmin.confirmar_senha_recusada` sobrevive porque vai numa transação própria aberta depois do rollback;
 * o 429 do limite grava `limite`. A linha nunca tem a senha nem o hash. Dados fictícios. Sem Postgres pula; com
 * MACUXI_PG_EXIGIR=1 falha.
 */
import {
  ACAO_AUDITORIA_SENHA_RECUSADA,
  CABECALHO_CSRF_CONFIG,
  CAMINHOS_ENTRADA_PLATAFORMA,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  COOKIE_CONFIG,
  LIMITE_CONFIRMAR_SENHA,
  PREFIXO_PLATAFORMA,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const SENHA = 'senha-do-superadmin-de-teste';
const ERRADA = 'senha-errada-de-teste';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };

const url = (caminho: string, id: string) => `${PREFIXO_PLATAFORMA}${caminho.replace(':id', id)}`;

interface LinhaAuditoria {
  tenant_id: string;
  superadmin_id: string;
  entidade: string;
  depois: { motivo: string; acao: string };
  request_id: string | null;
  l: string;
}

describe.skipIf(!PG_DISPONIVEL)('confirmação de senha recusada na auditoria (T-0143, 0105)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let A: string;
  const logs: string[] = [];
  let seq = 0;

  /** Superadmin novo por cenário: o limite de confirmação é por superadmin e por processo. */
  async function entrar(): Promise<{ id: string; token: string; hash: string }> {
    seq += 1;
    const email = `sa-recusa-${seq}@exemplo.invalid`;
    const hash = await gerarHashSenha(SENHA, ARGON2_RAPIDO);
    const r = await b.admin.query<{ id: string }>(
      "INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo, perfil) VALUES ($1, $2, $3, false, true, 'superadmin') RETURNING id",
      [email, `Equipe ${seq}`, hash],
    );
    const login = await app.inject({ method: 'POST', url: '/v1/plataforma/auth/entrar', remoteAddress: `10.9.2.${seq}`, headers: CSRF, payload: { email, senha: SENHA } });
    expect(login.statusCode, login.body).toBe(200);
    return { id: r.rows[0]!.id, token: login.cookies.find((x) => x.name === COOKIE_CONFIG)!.value, hash };
  }
  const copiarEntrada = (token: string, senha: string) =>
    app.inject({ method: 'POST', url: url(CAMINHOS_ENTRADA_PLATAFORMA.copiar, A), headers: CSRF, cookies: { [COOKIE_CONFIG]: token }, payload: { conector_id: 'erp-recusa', senha } });
  const recusas = async (superadmin: string) =>
    (
      await b.admin.query<LinhaAuditoria>(
        'SELECT tenant_id, superadmin_id, entidade, depois, request_id, to_jsonb(a)::text AS l FROM plataforma.auditoria a WHERE acao = $1 AND superadmin_id = $2 ORDER BY created_at, id',
        [ACAO_AUDITORIA_SENHA_RECUSADA, superadmin],
      )
    ).rows;
  const referencia = async () => (await b.admin.query<{ t: string }>('SELECT plataforma.tenant_referencia() AS t')).rows[0]!.t;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    A = await criarTenant(b.admin, 'recusa-senha-a', ['core', 'cadastros', 'integracao-fdv']);
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', chaveIntegracao: null, logger: { level: 'debug', stream: destinoDeLogs(logs) } }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('senha errada: 400 e a linha motivo senha sobrevive ao rollback da rota, sem a senha nem o hash', async () => {
    const { id, token, hash } = await entrar();
    const r = await copiarEntrada(token, ERRADA);
    expect([r.statusCode, r.json().codigo]).toEqual([400, 'VALIDACAO']);
    const linhas = await recusas(id);
    expect(linhas).toHaveLength(1);
    const [l] = linhas;
    expect(l).toMatchObject({ tenant_id: await referencia(), superadmin_id: id, entidade: 'superadmin', depois: { motivo: 'senha', acao: 'plataforma.cadastros.entrada' } });
    expect(l!.request_id).toBeTruthy();
    for (const proibido of [ERRADA, SENHA, hash, '$argon2']) expect(l!.l).not.toContain(proibido);
    // a transação da rota foi desfeita: nada da cópia nem da credencial ficou
    expect((await b.admin.query("SELECT 1 FROM plataforma.auditoria WHERE acao = 'cadastros.entrada.credencial.copiar' AND superadmin_id = $1", [id])).rows).toEqual([]);
    expect(logs.join('\n')).not.toContain('confirmar_senha_recusada_sem_auditoria');
  });

  it('limite: 5 senhas erradas gravam senha e a 6ª tentativa (429) grava limite', async () => {
    const { id, token } = await entrar();
    for (let i = 0; i < LIMITE_CONFIRMAR_SENHA.maximo; i += 1) expect((await copiarEntrada(token, ERRADA)).statusCode).toBe(400);
    const sexta = await copiarEntrada(token, SENHA);
    expect([sexta.statusCode, sexta.headers['retry-after']]).toEqual([429, String(LIMITE_CONFIRMAR_SENHA.janela_s)]);
    const motivos = (await recusas(id)).map((l) => l.depois.motivo);
    expect(motivos).toEqual([...Array<string>(LIMITE_CONFIRMAR_SENHA.maximo).fill('senha'), 'limite']);
    for (const l of await recusas(id)) expect(l.l).not.toContain(SENHA);
  });

  it('senha certa não grava recusa; a rota do FDV grava a própria ação (formato aceito pela 0105)', async () => {
    const { id, token } = await entrar();
    // senha certa: passa da confirmação (o executar responde o que for; aqui sem chave mestra), sem linha de recusa
    const certa = await copiarEntrada(token, SENHA);
    expect(certa.statusCode).not.toBe(400);
    expect(await recusas(id)).toEqual([]);
    const fdv = await app.inject({ method: 'POST', url: url(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.copiar, A), headers: CSRF, cookies: { [COOKIE_CONFIG]: token }, payload: { senha: ERRADA } });
    expect(fdv.statusCode).toBe(400);
    expect((await recusas(id)).map((l) => l.depois)).toEqual([{ motivo: 'senha', acao: 'plataforma.integracao_fdv.configurar' }]);
    expect(logs.join('\n')).not.toContain(ERRADA);
  });
});
