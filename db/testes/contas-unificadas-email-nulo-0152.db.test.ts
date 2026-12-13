/**
 * Testes de banco da migração 0152:
 * - `plataforma.contas_unificadas_listar()` e `plataforma.identidade_listar_contas_hub()` ignoram vendedores sem acesso
 *   (`email IS NULL`) e placeholders `@sem-email.invalid`, evitando crash HTTP 500 em `Plataforma › Contas`;
 * - `plataforma.programa_repositorio` atualiza `simulador-thathyany` para `MacuxiSimulador.zip` (`v1.0.22`).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0152 = fileURLToPath(
  new URL('../migrations/0152_contas_unificadas_filtrar_email_nulo.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const APP = 'macuxierp_app';
const HASH_TESTE = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvQQ$aGFzaGZpY3RpY2lvQQ';
const SA_MASTER = '5a000000-0000-4000-8000-000000000152';
const T1 = novoTenant('contas-0152');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — filtro email nulo em contas + URL Simulador (0152)', () => {
  let banco: BancoDeTeste;

  const abrirSessaoSa = (saId: string) => {
    const sId = randomUUID();
    const tok = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sId}', '${saId}', '${tok}', now() + interval '4 hours', now());`,
    );
    return sId;
  };

  const jsonComo = <T>(papel: string, sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, sql, { papel }));
    return JSON.parse(out[0] ?? 'null') as T;
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA_MASTER}', 'master-0152@exemplo.invalid', 'Master 0152', '${HASH_TESTE}', false, true, 'superadmin');`,
    );

    // 1) Usuário real com e-mail válido
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, ativo, email, senha_hash, filial_ids)
       VALUES ('${randomUUID()}', '${T1.id}', 'Admin Valido', 'administrador', true, true, 'admin@empresa0152.macuxifdv.com.br', '${HASH_TESTE}', '{}'::uuid[]);`,
    );

    // 2) Vendedor sem acesso (email = NULL, criado pelo fluxo de carga/Simulador)
    const vendSemAcessoId = randomUUID();
    rodarComo(
      banco.conexao,
      `SELECT set_config('app.tenant_id', '${T1.id}', true);
       SELECT plataforma.garantir_vendedor_sem_acesso('${vendSemAcessoId}', 'Vendedor Sem Login', NULL, '000099', true);`,
      { papel: APP },
    );

    // 3) Usuário com placeholder @sem-email.invalid
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, ativo, email, senha_hash, filial_ids)
       VALUES ('${randomUUID()}', '${T1.id}', 'Placeholder Sem Email', 'vendedor', false, true, 'vend-000100@sem-email.invalid', NULL, '{}'::uuid[]);`,
    );
  }, 180_000);

  afterAll(() => banco?.remover());

  it('omite vendedores com email NULL e @sem-email.invalid em contas_unificadas_listar e identidade_listar_contas_hub', () => {
    const pre = sessaoSql(abrirSessaoSa(SA_MASTER));

    const painel = jsonComo<{ contas: Array<{ email: unknown; nome: string }> }>(
      CONFIG,
      `${pre}SELECT plataforma.contas_unificadas_listar();`,
    );
    expect(painel.contas.length).toBeGreaterThan(0);
    expect(painel.contas.some((c) => c.email === 'admin@empresa0152.macuxifdv.com.br')).toBe(true);
    expect(painel.contas.some((c) => c.nome === 'Vendedor Sem Login')).toBe(false);
    expect(painel.contas.some((c) => c.nome === 'Placeholder Sem Email')).toBe(false);
    expect(painel.contas.every((c) => typeof c.email === 'string' && c.email.includes('@'))).toBe(true);

    const hub = jsonComo<{ contas: Array<{ email: unknown; nome: string }> }>(
      APP,
      `SELECT plataforma.identidade_listar_contas_hub();`,
    );
    expect(hub.contas.some((c) => c.email === 'admin@empresa0152.macuxifdv.com.br')).toBe(true);
    expect(hub.contas.some((c) => c.nome === 'Vendedor Sem Login')).toBe(false);
    expect(hub.contas.some((c) => c.nome === 'Placeholder Sem Email')).toBe(false);
    expect(hub.contas.every((c) => typeof c.email === 'string' && c.email.includes('@'))).toBe(true);
  });

  it('atualiza o Simulador Macuxi em plataforma.programa_repositorio para MacuxiSimulador.zip e v1.0.24 (atualizado na 0155)', () => {
    const pre = sessaoSql(abrirSessaoSa(SA_MASTER));
    const lista = jsonComo<{ itens: Array<{ slug: string; versao: string; url_download: string }> }>(
      CONFIG,
      `${pre}SELECT plataforma.programas_listar();`,
    );
    const sim = lista.itens.find((i) => i.slug === 'simulador-thathyany');
    expect(sim).toMatchObject({
      slug: 'simulador-thathyany',
      versao: 'v1.0.24',
      url_download: 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador.zip',
    });
  });

  it('reexecuta a migração 0152 de forma 100% idempotente', () => {
    expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO_0152, 'utf8'), { transacao: true })).not.toThrow();
  });
});
