/**
 * Testes de banco da migração 0150 (T-0240 — Cadastro completo de Nova Empresa:
 * inscricao_municipal, plataforma.empresa_inicializar_cadastro com core.empresa + filial matriz emissora +
 * unicidade de CNPJ/subdomínio, plataforma.empresa_primeiro_admin_criar_completo e permissao_da_funcao).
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
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0150 = fileURLToPath(
  new URL('../migrations/0150_empresa_cadastro_completo.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const HASH_A = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvQQ$aGFzaGZpY3RpY2lvQQ';
const SA_MASTER = '5a000000-0000-4000-8000-000000000150';
const T1 = novoTenant('cad-0150-a');
const T2 = novoTenant('cad-0150-b');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — cadastro completo de nova empresa (0150, T-0240)', () => {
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
       VALUES ('${SA_MASTER}', 'master.0150@exemplo.invalid', 'Master 0150', '${HASH_A}', false, true, 'superadmin');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) inicializa core.empresa + filial matriz emissora + subdomínio e valida unicidade de CNPJ/subdomínio', () => {
    const sessao = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessao);

    const dados1 = JSON.stringify({
      cnpj: '11222333000181',
      razao_social: 'AUTO PECAS AMAZONIA DISTRIBUIDORA LTDA COM NOME LONGO ACIMA DE SESSENTA CARACTERES',
      nome_fantasia: 'Amazonia Autopecas',
      ie: 'ISENTO',
      inscricao_municipal: 'IM-98765',
      regime_receita: 'simples',
      porte: 'EPP',
      cnae_principal: '4530701',
      email: 'fiscal@amazonia-teste.invalid',
      telefone: '92999990001',
      cep: '69005010',
      logradouro: 'Avenida Eduardo Ribeiro',
      numero: '520',
      complemento: 'Sala 201',
      bairro: 'Centro',
      municipio_ibge: '1302603',
      uf: 'AM',
      slug_subdominio: 'amazonia-pecas',
      fonte: 'manual',
    });

    const res = jsonComo<{ empresa: { slug_subdominio: string; ficha: { inscricao_municipal: string; ie: string } }; filial_matriz_id: string }>(
      CONFIG,
      `${pre}SELECT plataforma.empresa_inicializar_cadastro('${T1.id}', '${dados1}'::jsonb, 'req-init-0150-1');`,
    );

    expect(res.empresa.slug_subdominio).toBe('amazonia-pecas');
    expect(res.empresa.ficha.ie).toBe('ISENTO');
    expect(res.empresa.ficha.inscricao_municipal).toBe('IM-98765');
    expect(res.filial_matriz_id).toMatch(/^[0-9a-f-]{36}$/);

    // Filial matriz emissora truncada em 60 chars e emissora=true, padrao=true
    const filial = um<{ razao_social: string; crt: string; padrao: boolean; emissora: boolean; inscricao_municipal: string }>(
      `SELECT razao_social, crt, padrao, emissora, inscricao_municipal FROM cadastros.filial WHERE id = '${res.filial_matriz_id}'`,
    );
    expect(filial).toBeDefined();
    expect(filial?.razao_social.length).toBeLessThanOrEqual(60);
    expect(filial?.crt).toBe('1');
    expect(filial?.padrao).toBe(true);
    expect(filial?.emissora).toBe(true);
    expect(filial?.inscricao_municipal).toBe('IM-98765');

    // Idempotência pelo mesmo request_id devolve a mesma filial matriz
    const resRepetido = jsonComo<{ filial_matriz_id: string }>(
      CONFIG,
      `${pre}SELECT plataforma.empresa_inicializar_cadastro('${T1.id}', '${dados1}'::jsonb, 'req-init-0150-1');`,
    );
    expect(resRepetido.filial_matriz_id).toBe(res.filial_matriz_id);

    // CNPJ duplicado em outra empresa falha com 23505
    recusaDetalhada(
      banco.conexao,
      `${pre}SELECT plataforma.empresa_inicializar_cadastro('${T2.id}', '${JSON.stringify({
        cnpj: '11222333000181',
        razao_social: 'Outra Empresa LTDA',
        slug_subdominio: 'outra-empresa',
      })}'::jsonb, 'req-init-0150-dup-cnpj');`,
      '23505',
      /cnpj já cadastrado/i,
      { papel: CONFIG },
    );

    // Subdomínio duplicado em outra empresa falha com 23505
    recusaDetalhada(
      banco.conexao,
      `${pre}SELECT plataforma.empresa_inicializar_cadastro('${T2.id}', '${JSON.stringify({
        cnpj: '04252011000110',
        razao_social: 'Outra Empresa LTDA',
        slug_subdominio: 'amazonia-pecas',
      })}'::jsonb, 'req-init-0150-dup-sub');`,
      '23505',
      /subdomínio já cadastrado/i,
      { papel: CONFIG },
    );
  });

  it('(b) cria 1º administrador completo vinculando filial matriz e respeitando deve_trocar_senha', () => {
    const sessao = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessao);

    // Cria empresa limpa pelo portal (sem admin prévio)
    const novaEmp = jsonComo<{ id: string }>(
      CONFIG,
      `${pre}SELECT plataforma.empresa_criar(NULL, 'Empresa Nova 0150', 'America/Manaus', 'req-nova-0150', 'AM');`,
    );
    const init = jsonComo<{ filial_matriz_id: string }>(
      CONFIG,
      `${pre}SELECT plataforma.empresa_inicializar_cadastro('${novaEmp.id}', '${JSON.stringify({
        cnpj: '04252011000110',
        razao_social: 'Empresa Nova 0150 LTDA',
        slug_subdominio: 'nova-0150',
        cep: '69005010',
        logradouro: 'Rua Teste',
        numero: '100',
        bairro: 'Centro',
        municipio_ibge: '1302603',
        uf: 'AM',
      })}'::jsonb, 'req-init-nova-0150');`,
    );
    const out = linhas(
      rodarComo(
        banco.conexao,
        `${pre}SELECT plataforma.empresa_primeiro_admin_criar_completo(
          '${novaEmp.id}',
          'admin@nova-0150.macuxifdv.com.br',
          'Admin Nova 0150',
          '${HASH_A}',
          false,
          ARRAY['${init.filial_matriz_id}']::uuid[],
          'req-admin-0150-1'
        );`,
        { papel: CONFIG },
      ),
    );
    const userId = out[0];
    expect(userId).toMatch(/^[0-9a-f-]{36}$/);

    const u = um<{ email: string; deve_trocar_senha: boolean; filial_ids: string }>(
      `SELECT email, deve_trocar_senha, filial_ids::text FROM plataforma.usuario WHERE id = '${userId}'`,
    );
    expect(u).toBeDefined();
    expect(u?.email).toBe('admin@nova-0150.macuxifdv.com.br');
    expect(u?.deve_trocar_senha).toBe(false);
    expect(u?.filial_ids).toContain(init.filial_matriz_id);
  });

  it('(c) privilégios, permissao_da_funcao e reexecução idempotente da 0150', () => {
    const funcs = consultar<{ funcao: string; assunto: string; verbo: string }>(
      banco.conexao,
      `SELECT funcao, assunto, verbo FROM plataforma.permissao_da_funcao()
        WHERE funcao IN ('plataforma.empresa_inicializar_cadastro', 'plataforma.empresa_primeiro_admin_criar_completo')
        ORDER BY funcao`,
    );
    expect(funcs).toEqual([
      { funcao: 'plataforma.empresa_inicializar_cadastro', assunto: 'empresas', verbo: 'criar' },
      { funcao: 'plataforma.empresa_primeiro_admin_criar_completo', assunto: 'usuarios_clientes', verbo: 'criar' },
    ]);

    const acls = consultar<{ nome: string; pode_config: boolean; pode_app: boolean }>(
      banco.conexao,
      `SELECT p.proname AS nome,
              has_function_privilege('macuxierp_config', p.oid, 'EXECUTE') AS pode_config,
              has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS pode_app
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'plataforma'
          AND p.proname IN ('empresa_inicializar_cadastro', 'empresa_primeiro_admin_criar_completo')
        ORDER BY p.proname`,
    );
    expect(acls).toEqual([
      { nome: 'empresa_inicializar_cadastro', pode_config: true, pode_app: false },
      { nome: 'empresa_primeiro_admin_criar_completo', pode_config: true, pode_app: false },
    ]);

    // Reexecução idempotente da 0150
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0150, 'utf8'), { transacao: true });
  });
});
