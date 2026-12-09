/**
 * Testes de banco da migração 0146 (T-0238 — Subdomínio único por empresa, provisionamento DNS em `mail`,
 * identidade única ERP ↔ FDV e Painel Unificado `Plataforma › Contas`).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  privilegiosDe,
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0146 = fileURLToPath(
  new URL('../migrations/0146_subdominio_empresa_mail_dns_identidade.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const APP = 'macuxierp_app';
const MAIL = 'macuxierp_mail';
const HASH_A = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvQQ$aGFzaGZpY3RpY2lvQQ';
const HASH_B = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvQg$aGFzaGZpY3RpY2lvQg';
const SA_MASTER = '5a000000-0000-4000-8000-000000000146';
const SA_ADMIN = '5a000000-0000-4000-8000-000000000147';
const T1 = novoTenant('sub-0146-a');
const T2 = novoTenant('sub-0146-b');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — subdomínio, DNS mail e identidade única (0146, T-0238)', () => {
  let banco: BancoDeTeste;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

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
    rodarScript(banco.conexao, fixturePlataforma(T2), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES
         ('${SA_MASTER}', 'master.0146@exemplo.invalid', 'Master 0146', '${HASH_A}', false, true, 'superadmin'),
         ('${SA_ADMIN}', 'admin.0146@exemplo.invalid', 'Admin 0146', '${HASH_A}', false, true, 'administrador');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) slug_subdominio: unicidade, bloqueio de reservados e exposição em empresa_json', () => {
    const sessaoMaster = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessaoMaster);

    const emp1 = jsonComo<{ slug_subdominio: string }>(
      CONFIG,
      `${pre}SELECT plataforma.empresa_definir_subdominio('${T1.id}', 'thathyany', 'req-sub-1');`,
    );
    expect(emp1.slug_subdominio).toBe('thathyany');

    // Reservado falha fechado
    for (const reservado of ['erp', 'fdv', 'mail', 'api', 'send', 'links', 'macuxi']) {
      recusaDetalhada(
        banco.conexao,
        `${pre}SELECT plataforma.empresa_definir_subdominio('${T2.id}', '${reservado}', 'req-res-${reservado}');`,
        '23514',
        /reservado/,
        { papel: CONFIG },
      );
    }

    // Duplicidade em outra empresa falha com unique_violation
    recusaDetalhada(
      banco.conexao,
      `${pre}SELECT plataforma.empresa_definir_subdominio('${T2.id}', 'thathyany', 'req-dup');`,
      '23505',
      /tenant_slug_subdominio_uq/,
      { papel: CONFIG },
    );

    const emp2 = jsonComo<{ slug_subdominio: string }>(
      CONFIG,
      `${pre}SELECT plataforma.empresa_definir_subdominio('${T2.id}', 'distribuidora-norte', 'req-sub-2');`,
    );
    expect(emp2.slug_subdominio).toBe('distribuidora-norte');

    // tenant_subdominio via macuxierp_app retorna o slug do tenant
    const subApp = linhas(
      rodarComo(banco.conexao, `SELECT plataforma.tenant_subdominio('${T1.id}');`, { papel: APP }),
    )[0];
    expect(subApp).toBe('thathyany');
  });

  it('(b) mail.subdominio_empresa tem RLS sem FORCE, zero grant direto e funções exclusivas Master', () => {
    expect(privilegiosDe(banco.conexao, CONFIG, 'mail.subdominio_empresa')).toBe('-');
    expect(privilegiosDe(banco.conexao, APP, 'mail.subdominio_empresa')).toBe('-');
    expect(privilegiosDe(banco.conexao, MAIL, 'mail.subdominio_empresa')).toBe('-');
    expect(
      um<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT c.relrowsecurity, c.relforcerowsecurity
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'mail' AND c.relname = 'subdominio_empresa'`,
      ),
    ).toEqual({ relrowsecurity: true, relforcerowsecurity: false });

    const sessaoAdmin = abrirSessaoSa(SA_ADMIN);
    recusaDetalhada(
      banco.conexao,
      `${sessaoSql(sessaoAdmin)}SELECT plataforma.mail_dns_config_ler_cifrada();`,
      'MXS13',
      /permissão/,
      { papel: CONFIG },
    );

    const sessaoMaster = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessaoMaster);
    rodarComo(
      banco.conexao,
      `${pre}SELECT plataforma.mail_dns_config_salvar(decode('aabbccdd', 'hex'), 'cf_••••9901', 'zone-123', false, 'req-dns-1');`,
      { papel: CONFIG },
    );
    const salvo = jsonComo<{ dominio: string; situacao: string }>(
      CONFIG,
      `${pre}SELECT plataforma.mail_subdominio_salvar(
         '${T1.id}', 'thathyany', 'thathyany.macuxifdv.com.br', 'Thathyany Auto Peças',
         'dom_123', 'sa-east-1', '[{"type":"TXT","name":"resend._domainkey.thathyany","value":"p=abc","status":"verified"}]'::jsonb,
         'verificado', NULL, 'req-sub-dns-1'
       );`,
    );
    expect(salvo.dominio).toBe('thathyany.macuxifdv.com.br');
    expect(salvo.situacao).toBe('verificado');

    const painel = jsonComo<{
      config: { dns_api_token_configurado: boolean; dns_api_token_mascara: string; dns_zone_id: string };
      subdominios: Array<{ dominio: string; situacao: string }>;
    }>(CONFIG, `${pre}SELECT plataforma.mail_painel();`);
    expect(painel.config.dns_api_token_configurado).toBe(true);
    expect(painel.config.dns_api_token_mascara).toBe('cf_••••9901');
    expect(painel.config.dns_zone_id).toBe('zone-123');
    expect(painel.subdominios.some((s) => s.dominio === 'thathyany.macuxifdv.com.br' && s.situacao === 'verificado')).toBe(true);
    expect(painel.subdominios.some((s) => s.dominio === 'distribuidora-norte.macuxifdv.com.br' && s.situacao === 'pendente')).toBe(true);
  });

  it('(c) identidade única, ativação de e-mail com senha_hash aproveitada (deve_trocar_senha=false) e sincronização de senha/inativação', () => {
    const sessaoMaster = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessaoMaster);
    const email = 'alexandre.guerreiro@thathyany.macuxifdv.com.br';

    // Rejeita e-mail de outro subdomínio
    recusaDetalhada(
      banco.conexao,
      `SELECT plataforma.identidade_liberar_acesso('${T1.id}', 'joao@outro.macuxifdv.com.br', 'João', 'operador', '${HASH_A}', '{}'::uuid[], 'req-err');`,
      '23514',
      /subdomínio/,
      { papel: APP },
    );

    // Libera acesso no ERP reaproveitando hash Argon2id
    const liberado = jsonComo<{ email: string; deve_trocar_senha: boolean; ativo: boolean }>(
      APP,
      `SELECT plataforma.identidade_liberar_acesso('${T1.id}', '${email}', 'Alexandre Guerreiro', 'administrador', '${HASH_A}', '{}'::uuid[], 'req-lib-1');`,
    );
    expect(liberado.email).toBe(email);
    expect(liberado.deve_trocar_senha).toBe(false);
    expect(liberado.ativo).toBe(true);

    // Ativa caixa de e-mail reaproveitando hash Argon2id (deve_trocar_senha = false)
    const mailId = linhas(
      rodarComo(
        banco.conexao,
        `${pre}SELECT plataforma.mail_conta_ativar_com_hash('${email}', 'Alexandre Guerreiro', 'Diretor', '${T1.id}', '${HASH_A}', 'Alexandre · Diretor', '', 'pessoal@exemplo.invalid', 'req-mail-1');`,
        { papel: CONFIG },
      ),
    )[0]!;
    expect(mailId).toMatch(/^[0-9a-f-]{36}$/);
    const mcAntes = um<{ deve_trocar_senha: boolean; senha_hash: string; cargo: string }>(
      `SELECT deve_trocar_senha, senha_hash, cargo FROM mail.conta WHERE id = '${mailId}'`,
    );
    expect(mcAntes).toEqual({ deve_trocar_senha: false, senha_hash: HASH_A, cargo: 'Diretor' });

    // Consulta de identidade retorna hash Argon2id e sistemas_ativos = ['erp', 'email']
    const ident = jsonComo<{ encontrada: boolean; sistemas_ativos: string[]; senha_hash_argon2id: string }>(
      APP,
      `SELECT plataforma.identidade_consultar_por_email('${email}');`,
    );
    expect(ident.encontrada).toBe(true);
    expect(ident.sistemas_ativos).toEqual(['erp', 'email']);
    expect(ident.senha_hash_argon2id).toBe(HASH_A);

    // Painel unificado lista sem expor senha_hash
    const unificado = jsonComo<{ contas: Array<Record<string, unknown>> }>(
      CONFIG,
      `${pre}SELECT plataforma.contas_unificadas_listar();`,
    );
    const conta = unificado.contas.find((c) => c.email === email);
    expect(conta).toBeTruthy();
    expect(conta!.email_corporativo_ativo).toBe(true);
    expect(conta).not.toHaveProperty('senha_hash');
    expect(conta).not.toHaveProperty('senha_hash_argon2id');

    // Sincronização local atualiza senha em ERP e Mail simultaneamente e inativa revogando sessões
    const sync = jsonComo<{ erp_atualizado: boolean; mail_atualizado: boolean }>(
      APP,
      `SELECT plataforma.identidade_sincronizar_local('${email}', '${HASH_B}', false, 'Alexandre G.');`,
    );
    expect(sync).toEqual({ erp_atualizado: true, mail_atualizado: true });
    expect(
      um<{ senha_hash: string; ativo: boolean; nome: string }>(
        `SELECT senha_hash, ativo, nome FROM plataforma.usuario WHERE email = '${email}'`,
      ),
    ).toEqual({ senha_hash: HASH_B, ativo: false, nome: 'Alexandre G.' });
    expect(
      um<{ senha_hash: string; ativa: boolean; nome: string }>(
        `SELECT senha_hash, ativa, nome FROM mail.conta WHERE id = '${mailId}'`,
      ),
    ).toEqual({ senha_hash: HASH_B, ativa: false, nome: 'Alexandre G.' });
  });

  it('(d) reexecução idempotente da migração 0146', () => {
    expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO_0146, 'utf8'), { transacao: true })).not.toThrow();
  });
});
