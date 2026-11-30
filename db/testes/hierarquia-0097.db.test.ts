/**
 * v0.3.38, migrações 0097 a 0099 (T-0151, ADR 0025; RN-CORE-43 a 46, RN-CAD-21, RN-CAD-22): hierarquia de usuários.
 * A massa é gravada antes da 0097 (vendedor sem usuário, vendedor ligado ao administrador, clientes com e sem vendedor)
 * e as três migrações rodam por cima; depois, os arquivos rodam de novo (reexecução sem efeito). Dados fictícios.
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
  definicoesDe,
  executar,
  falha,
  PG_DISPONIVEL,
  type PastaDeMigracoes,
  pastaComMigracoesAntesDe,
  permitirSetRole,
  privilegiosDe,
  recusaDetalhada,
} from './apoio.ts';
import { fixtureFaturamento, fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const lerMigracao = (nome: string): string =>
  readFileSync(fileURLToPath(new URL(`../migrations/${nome}`, import.meta.url)), 'utf8');
const MIGRACOES = [
  '0097_plataforma_hierarquia.sql',
  '0098_cadastros_vendedor_projecao.sql',
  '0099_pedido_faturamento_hierarquia.sql',
];
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const APP = 'macuxierp_app';
const A = novoTenant('hier-a');
const B = novoTenant('hier-b');
/** Vendedor sem usuário gravado antes da 0097 e o cliente dele; um cliente sem vendedor. */
const VEND_A = randomUUID();
const CLI_A = randomUUID();
const CLI_SEM = randomUUID();
const VEND_B = randomUUID();
const SA = '5a000000-0000-4000-8000-000000000097';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — hierarquia de usuários (0097 a 0099, ADR 0025)', () => {
  let banco: BancoDeTeste;
  let anteriores: PastaDeMigracoes;

  const q = <T = Record<string, unknown>>(sql: string, ctx = {}): T[] =>
    consultar<T>(banco.conexao, sql, ctx);
  const um = <T = Record<string, unknown>>(sql: string, ctx = {}): T => q<T>(sql, ctx)[0] as T;
  const x = (sql: string, ctx = {}): void => executar(banco.conexao, sql, ctx);
  const comoApp = (tenant: string, autor?: string, extra = ''): string =>
    `SET ROLE ${APP};
SELECT set_config('app.tenant_id', '${tenant}', true);
${autor ? `SELECT set_config('app.usuario_id', '${autor}', true);` : ''}
${extra}`;
  const contagens = (): Record<string, number> =>
    um<Record<string, number>>(`SELECT
      (SELECT count(*)::int FROM plataforma.usuario) AS usuarios,
      (SELECT count(*)::int FROM plataforma.usuario_superior_historico) AS historico,
      (SELECT count(*)::int FROM cadastros.carteira_movimento) AS carteira,
      (SELECT count(*)::int FROM cadastros.vendedor WHERE usuario_id IS NULL) AS sem_usuario`);
  const novoUsuario = (
    t: string,
    perfil: string,
    opcoes: { acessa?: boolean; superior?: string | null; email?: string | null } = {},
  ): string => {
    const id = randomUUID();
    const acessa = opcoes.acessa ?? false;
    const email =
      opcoes.email === undefined ? (acessa ? `'${id.slice(0, 8)}@hier.teste'` : 'NULL') : opcoes.email;
    x(`INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email, senha_hash, superior_id)
       VALUES ('${id}', '${t}', 'Usuario ${perfil}', '${perfil}', ${acessa}, ${email ?? 'NULL'},
         ${acessa ? `'${HASH}'` : 'NULL'}, ${opcoes.superior ? `'${opcoes.superior}'` : 'NULL'});`);
    return id;
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0097');
    migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    permitirSetRole(banco.conexao);
    x(
      [A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t) + fixtureFaturamento(t)).join('\n') +
        `
INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id, external_id, created_at)
  VALUES ('${VEND_A}', '${A.id}', '20', 'Vendedor Sem Usuario', '${A.filial}', 'VX-20', '2026-01-02T00:00:00Z'),
    ('${VEND_B}', '${B.id}', '20', 'Vendedor B', '${B.filial}', NULL, now());
INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id, vendedor_id)
  VALUES ('${CLI_A}', '${A.id}', 'PF', '90000000001', '9', 'Cliente Da Carteira', '${A.filial}', '${VEND_A}'),
    ('${CLI_SEM}', '${A.id}', 'PF', '90000000002', '9', 'Cliente Sem Vendedor', '${A.filial}', NULL);`,
    );
    migrar(banco.conexao, { oficiais: false });
  });

  afterAll(() => {
    anteriores?.remover();
    banco?.remover();
  });

  describe('migração de dados (ADR 0025 §2)', () => {
    it('o vendedor sem usuário vira usuário vendedor sem acesso com o mesmo UUID, e o usuario_id = id', () => {
      expect(
        um(`SELECT u.perfil, u.acessa_sistema, u.email, u.senha_hash, u.filial_ids = ARRAY['${A.filial}'::uuid] AS filial,
              u.ativo, u.external_id, u.nome, u.created_at = '2026-01-02T00:00:00Z' AS criado, v.usuario_id = v.id AS mesmo
            FROM cadastros.vendedor v JOIN plataforma.usuario u ON u.id = v.id WHERE v.id = '${VEND_A}'`),
      ).toEqual({
        perfil: 'vendedor',
        acessa_sistema: false,
        email: null,
        senha_hash: null,
        filial: true,
        ativo: true,
        external_id: 'VX-20',
        nome: 'Vendedor Sem Usuario',
        criado: true,
        mesmo: true,
      });
    });

    it('o vendedor já ligado a um usuário de outro perfil (o administrador) não muda', () => {
      expect(
        um(`SELECT v.usuario_id::text AS u, (SELECT perfil FROM plataforma.usuario WHERE id = v.usuario_id) AS perfil
              FROM cadastros.vendedor v WHERE v.tenant_id = '${A.id}' AND v.codigo = 'V1'`),
      ).toEqual({ u: A.usuario, perfil: 'administrador' });
    });

    it('usuario_id fica NOT NULL e o índice único passa a valer sobre todos os vivos', () => {
      expect(
        um(`SELECT a.attnotnull AS nn FROM pg_attribute a
             WHERE a.attrelid = 'cadastros.vendedor'::regclass AND a.attname = 'usuario_id'`),
      ).toEqual({ nn: true });
      expect(
        um(`SELECT to_regclass('cadastros.vendedor_usuario_uq') IS NULL AS velho_saiu,
                   pg_get_indexdef('cadastros.vendedor_usuario_vivo_uq'::regclass) AS def`),
      ).toEqual({
        velho_saiu: true,
        def: expect.stringMatching(/UNIQUE INDEX .* \(tenant_id, usuario_id\) WHERE \(deleted_at IS NULL\)$/),
      });
      expect(
        falha(() =>
          x(`INSERT INTO cadastros.vendedor (tenant_id, codigo, nome, filial_id, usuario_id)
               VALUES ('${A.id}', '21', 'Outro', '${A.filial}', '${VEND_A}');`),
        ),
      ).toMatch(/vendedor_usuario_vivo_uq/);
    });

    it('histórico inicial: uma linha cadastro/migracao por cliente vivo com vendedor, nenhuma para o sem vendedor', () => {
      expect(
        q(`SELECT cliente_id::text AS c, vendedor_de, vendedor_para::text AS para, movimento, origem, autor_id, lote_id
             FROM cadastros.carteira_movimento WHERE tenant_id = '${A.id}' AND origem = 'migracao' ORDER BY 1`),
      ).toEqual(
        [
          {
            c: A.cliente,
            para: um<{ v: string }>(
              `SELECT vendedor_id::text AS v FROM cadastros.cliente WHERE id = '${A.cliente}'`,
            ).v,
          },
          { c: CLI_A, para: VEND_A },
        ]
          .map((r) => ({
            ...r,
            vendedor_de: null,
            movimento: 'cadastro',
            origem: 'migracao',
            autor_id: null,
            lote_id: null,
          }))
          .sort((a, b) => a.c.localeCompare(b.c)),
      );
    });

    it('todo usuário existente ganha a linha "Criado" do histórico de superior', () => {
      expect(
        um(`SELECT count(*)::int AS sem FROM plataforma.usuario u
             WHERE NOT EXISTS (SELECT 1 FROM plataforma.usuario_superior_historico h WHERE h.usuario_id = u.id)`),
      ).toEqual({ sem: 0 });
    });

    it('reexecutar as três migrações (2 vezes) não cria nem muda nada', () => {
      const antes = contagens();
      for (let i = 0; i < 2; i += 1) for (const m of MIGRACOES) x(lerMigracao(m));
      expect(contagens()).toEqual(antes);
      expect(antes.sem_usuario).toBe(0);
    });
  });

  describe('plataforma.usuario (ADR 0025 §1.1)', () => {
    it('aceita os perfis novos e o usuário sem acesso sem e-mail nem senha nos quatro perfis permitidos', () => {
      for (const p of ['vendedor', 'supervisor', 'gerente', 'administrativo'])
        expect(novoUsuario(A.id, p)).toBeTruthy();
      expect(novoUsuario(A.id, 'administrativo', { acessa: true })).toBeTruthy();
    });

    it('recusa "sem acesso" nos perfis que sempre acessam (usuario_sem_acesso_perfil_ck)', () => {
      for (const p of ['administrador', 'faturista', 'fiscal', 'leitura', 'analista_implantacao'])
        recusaDetalhada(
          banco.conexao,
          `INSERT INTO plataforma.usuario (tenant_id, nome, perfil, acessa_sistema) VALUES ('${A.id}', 'Sem Acesso', '${p}', false);`,
          '23514',
          /usuario_sem_acesso_perfil_ck/,
        );
    });

    it('recusa quem acessa sem e-mail ou sem senha (usuario_acesso_ck) e telefone fora de 10 ou 11 dígitos', () => {
      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.usuario (tenant_id, nome, perfil, senha_hash) VALUES ('${A.id}', 'Sem Email', 'vendedor', '${HASH}');`,
        '23514',
        /usuario_acesso_ck/,
      );
      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.usuario (tenant_id, nome, perfil, email) VALUES ('${A.id}', 'Sem Senha', 'vendedor', 'sem.senha@hier.teste');`,
        '23514',
        /usuario_acesso_ck/,
      );
      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.usuario (tenant_id, nome, perfil, acessa_sistema, telefone) VALUES ('${A.id}', 'Fone', 'vendedor', false, '9299-1234');`,
        '23514',
        /usuario_telefone_ck/,
      );
      x(`INSERT INTO plataforma.usuario (tenant_id, nome, perfil, acessa_sistema, telefone)
           VALUES ('${A.id}', 'Fone Ok', 'vendedor', false, '92991234567');`);
    });

    it('superior de outro tenant cai na FK; superior igual a si mesmo é recusado (23514)', () => {
      const v = novoUsuario(A.id, 'vendedor');
      recusaDetalhada(
        banco.conexao,
        `UPDATE plataforma.usuario SET superior_id = '${B.usuario}' WHERE id = '${v}';`,
        '23503',
        /usuario_superior_fk/,
      );
      // O gatilho de ciclo (BEFORE) vem antes do CHECK usuario_superior_ck: os dois são 23514.
      recusaDetalhada(
        banco.conexao,
        `UPDATE plataforma.usuario SET superior_id = id WHERE id = '${v}';`,
        '23514',
        /ciclo na hierarquia/,
      );
      expect(definicoesDe(banco.conexao, 'plataforma.usuario', ['usuario_superior_ck'])).toEqual([
        { def: 'CHECK ((superior_id <> id))' },
      ]);
    });

    it('recusa o ciclo (RN-CORE-44) com check_violation e DETAIL MXU10', () => {
      const g = novoUsuario(A.id, 'gerente');
      const s = novoUsuario(A.id, 'supervisor', { superior: g });
      const v = novoUsuario(A.id, 'vendedor', { superior: s });
      for (const alvo of [s, v])
        recusaDetalhada(
          banco.conexao,
          `UPDATE plataforma.usuario SET superior_id = '${alvo}' WHERE id = '${g}';`,
          'MXU10',
          /ciclo na hierarquia/,
        );
      expect(um(`SELECT superior_id FROM plataforma.usuario WHERE id = '${g}'`)).toEqual({
        superior_id: null,
      });
    });

    it('hierarquia_do_usuario e subordinados (RN-CORE-45), como o app, sob a RLS do tenant', () => {
      const g = novoUsuario(A.id, 'gerente');
      const s = novoUsuario(A.id, 'supervisor', { superior: g });
      const v = novoUsuario(A.id, 'vendedor', { superior: s });
      const vg = novoUsuario(A.id, 'vendedor', { superior: g });
      const ctx = { papel: APP, tenant: A.id };
      expect(q(`SELECT * FROM plataforma.hierarquia_do_usuario('${v}')`, ctx)).toEqual([
        { usuario_id: v, perfil: 'vendedor', superior_id: s, supervisor_id: s, gerente_id: g },
      ]);
      expect(q(`SELECT * FROM plataforma.hierarquia_do_usuario('${vg}')`, ctx)).toEqual([
        { usuario_id: vg, perfil: 'vendedor', superior_id: g, supervisor_id: null, gerente_id: g },
      ]);
      expect(q(`SELECT * FROM plataforma.hierarquia_do_usuario('${g}')`, ctx)).toEqual([
        { usuario_id: g, perfil: 'gerente', superior_id: null, supervisor_id: null, gerente_id: null },
      ]);
      expect(
        q(`SELECT s::text AS id FROM plataforma.subordinados('${g}') s ORDER BY 1`, ctx).map((r) => r.id),
      ).toEqual([s, v, vg].sort());
      // Outro tenant não vê ninguém.
      expect(
        q(`SELECT * FROM plataforma.hierarquia_do_usuario('${v}')`, { papel: APP, tenant: B.id }),
      ).toEqual([]);
      expect(q(`SELECT * FROM plataforma.subordinados('${g}')`, { papel: APP, tenant: B.id })).toEqual([]);
      // Excluído sai dos subordinados e do gerente herdado.
      x(`UPDATE plataforma.usuario SET deleted_at = now() WHERE id = '${s}';`);
      expect(
        q(`SELECT s::text AS id FROM plataforma.subordinados('${g}') s ORDER BY 1`, ctx).map((r) => r.id),
      ).toEqual([vg]);
      expect(
        um(`SELECT gerente_id, supervisor_id FROM plataforma.hierarquia_do_usuario('${v}')`, ctx),
      ).toEqual({
        gerente_id: null,
        supervisor_id: null,
      });
    });

    it('o login (conta_por_email) ignora o usuário sem acesso, mesmo com e-mail', () => {
      novoUsuario(A.id, 'vendedor', { acessa: false, email: `'sem.acesso@hier.teste'` });
      expect(q(`SELECT * FROM plataforma.conta_por_email('sem.acesso@hier.teste')`, { papel: APP })).toEqual(
        [],
      );
      novoUsuario(A.id, 'vendedor', { acessa: true, email: `'com.acesso@hier.teste'` });
      expect(
        q(`SELECT tipo FROM plataforma.conta_por_email('com.acesso@hier.teste')`, { papel: APP }),
      ).toEqual([{ tipo: 'usuario' }]);
    });

    it('desligar o acesso apaga a senha, a troca pendente e a temporária e revoga as sessões, na mesma transação', () => {
      const u = novoUsuario(A.id, 'gerente', { acessa: true });
      x(`UPDATE plataforma.usuario SET deve_trocar_senha = true, senha_temporaria_hash = '${HASH}',
           senha_temporaria_expira_em = now() + interval '1 hour' WHERE id = '${u}';
         INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em)
           VALUES ('${A.id}', '${u}', gen_random_uuid(), encode(sha256(convert_to('${u}', 'UTF8')), 'hex'), now() + interval '1 day');`);
      x(comoApp(A.id, A.usuario, `UPDATE plataforma.usuario SET acessa_sistema = false WHERE id = '${u}';`));
      expect(
        um(`SELECT senha_hash, deve_trocar_senha, senha_temporaria_hash, email IS NOT NULL AS email,
              (SELECT count(*)::int FROM plataforma.sessao WHERE usuario_id = u.id AND revogada_em IS NULL) AS vivas
            FROM plataforma.usuario u WHERE id = '${u}'`),
      ).toEqual({
        senha_hash: null,
        deve_trocar_senha: false,
        senha_temporaria_hash: null,
        email: true,
        vivas: 0,
      });
    });
  });

  describe('histórico de superior (ADR 0025 §1.2)', () => {
    const historico = (u: string): Record<string, unknown>[] =>
      q(`SELECT superior_de::text AS de, superior_para::text AS para, perfil, alterado_por::text AS por,
              superadmin_id::text AS sa
           FROM plataforma.usuario_superior_historico WHERE usuario_id = '${u}' ORDER BY alterado_em, created_at, id`);

    it('a criação grava a linha "Criado" e cada troca de superior grava de, para e o autor de app.usuario_id', () => {
      const s1 = novoUsuario(A.id, 'supervisor');
      const s2 = novoUsuario(A.id, 'supervisor');
      const v = novoUsuario(A.id, 'vendedor', { superior: s1 });
      x(comoApp(A.id, A.usuario, `UPDATE plataforma.usuario SET superior_id = '${s2}' WHERE id = '${v}';`));
      // Mesmo valor e outra coluna: nada novo. Autor fora do formato ou de outro tenant: nulo, sem derrubar a gravação.
      x(
        comoApp(
          A.id,
          A.usuario,
          `UPDATE plataforma.usuario SET superior_id = '${s2}', nome = 'Vendedor Novo' WHERE id = '${v}';`,
        ),
      );
      x(
        comoApp(
          A.id,
          'nao-e-uuid',
          `SELECT set_config('app.usuario_id', 'nao-e-uuid', true);
        UPDATE plataforma.usuario SET superior_id = NULL WHERE id = '${v}';`,
        ),
      );
      x(comoApp(A.id, B.usuario, `UPDATE plataforma.usuario SET superior_id = '${s1}' WHERE id = '${v}';`));
      expect(historico(v)).toEqual([
        { de: null, para: s1, perfil: 'vendedor', por: null, sa: null },
        { de: s1, para: s2, perfil: 'vendedor', por: A.usuario, sa: null },
        { de: s2, para: null, perfil: 'vendedor', por: null, sa: null },
        { de: null, para: s1, perfil: 'vendedor', por: null, sa: null },
      ]);
    });

    it('com a sessão de superadmin viva (macuxierp.sessao_superadmin), o autor é o superadmin', () => {
      const sessao = randomUUID();
      x(`INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo)
           VALUES ('${SA}', 'sa-0097@plataforma.teste', 'Superadmin Ficticio', '${HASH}', false, true)
           ON CONFLICT DO NOTHING;
         INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
           VALUES ('${sessao}', '${SA}', encode(sha256(convert_to('${sessao}', 'UTF8')), 'hex'), now() + interval '8 hours', now());`);
      const g = novoUsuario(A.id, 'gerente');
      const v = novoUsuario(A.id, 'vendedor');
      x(`SELECT set_config('macuxierp.sessao_superadmin', '${sessao}', true);
         UPDATE plataforma.usuario SET superior_id = '${g}' WHERE id = '${v}';`);
      expect(historico(v).at(-1)).toEqual({ de: null, para: g, perfil: 'vendedor', por: null, sa: SA });
    });
  });

  describe('carteira (ADR 0025 §1.4, RN-CAD-21)', () => {
    const movimentos = (c: string): Record<string, unknown>[] =>
      q(`SELECT vendedor_de::text AS de, vendedor_para::text AS para, movimento, lote_id::text AS lote,
              autor_id::text AS autor, origem
           FROM cadastros.carteira_movimento WHERE cliente_id = '${c}' AND origem <> 'migracao'
          ORDER BY ocorrido_em, created_at, id`);

    it('transferir, retirar e acrescentar pelo BKO gravam lote, autor e origem; cadastro sem autor = carga', () => {
      const v2 = randomUUID();
      x(
        `INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id) VALUES ('${v2}', '${A.id}', '30', 'Vendedor Dois', '${A.filial}');`,
      );
      const lote = randomUUID();
      const lote2 = randomUUID();
      x(
        comoApp(
          A.id,
          A.usuario,
          `SELECT set_config('app.carteira_lote', '${lote}', true);
        UPDATE cadastros.cliente SET vendedor_id = '${v2}' WHERE id = '${CLI_A}';`,
        ),
      );
      x(
        comoApp(
          A.id,
          A.usuario,
          `SELECT set_config('app.carteira_lote', '${lote2}', true);
        UPDATE cadastros.cliente SET vendedor_id = NULL WHERE id = '${CLI_A}';`,
        ),
      );
      // Mesmo vendedor de novo (outra transação): nada novo.
      x(
        comoApp(
          A.id,
          A.usuario,
          `SELECT set_config('app.carteira_lote', '${lote2}', true);
        UPDATE cadastros.cliente SET vendedor_id = '${VEND_A}', razao_social = razao_social WHERE id = '${CLI_A}';`,
        ),
      );
      x(
        comoApp(
          A.id,
          A.usuario,
          `UPDATE cadastros.cliente SET vendedor_id = '${VEND_A}' WHERE id = '${CLI_A}';`,
        ),
      );
      expect(movimentos(CLI_A)).toEqual([
        { de: VEND_A, para: v2, movimento: 'transferir', lote, autor: A.usuario, origem: 'bko' },
        { de: v2, para: null, movimento: 'retirar', lote: lote2, autor: A.usuario, origem: 'bko' },
        { de: null, para: VEND_A, movimento: 'acrescentar', lote: lote2, autor: A.usuario, origem: 'bko' },
      ]);
      const novo = randomUUID();
      const novoInt = randomUUID();
      x(
        comoApp(
          A.id,
          undefined,
          `INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id, vendedor_id)
        VALUES ('${novo}', '${A.id}', 'PF', '90000000003', '9', 'Cliente Novo', '${A.filial}', '${v2}');`,
        ),
      );
      x(
        comoApp(
          A.id,
          undefined,
          `SELECT set_config('app.carteira_origem', 'integracao', true);
        INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id, vendedor_id)
        VALUES ('${novoInt}', '${A.id}', 'PF', '90000000004', '9', 'Cliente Integracao', '${A.filial}', '${v2}');`,
        ),
      );
      expect(movimentos(novo)).toEqual([
        { de: null, para: v2, movimento: 'cadastro', lote: null, autor: null, origem: 'carga' },
      ]);
      expect(movimentos(novoInt)).toEqual([
        { de: null, para: v2, movimento: 'cadastro', lote: null, autor: null, origem: 'integracao' },
      ]);
      // Cliente sem vendedor: nada.
      expect(movimentos(CLI_SEM)).toEqual([]);
    });

    it('vendedor gravado sem usuario_id depois da 0098 (rota antiga) recebe usuario_id = id; a 0098 reexecutada cria o usuário', () => {
      const v = randomUUID();
      x(
        comoApp(
          A.id,
          undefined,
          `INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id, external_id)
        VALUES ('${v}', '${A.id}', '31', 'Vendedor Da Carga', '${A.filial}', 'VX-31');`,
        ),
      );
      const ler = (): Record<string, unknown> =>
        um(`SELECT v.usuario_id = v.id AS mesmo, u.perfil, u.acessa_sistema, u.external_id
              FROM cadastros.vendedor v LEFT JOIN plataforma.usuario u ON u.id = v.id WHERE v.id = '${v}'`);
      // O gatilho só preenche: o usuário é da porta do core (ADR 0025 §5.3).
      expect(ler()).toEqual({ mesmo: true, perfil: null, acessa_sistema: null, external_id: null });
      x(lerMigracao(MIGRACOES[1]!));
      expect(ler()).toEqual({ mesmo: true, perfil: 'vendedor', acessa_sistema: false, external_id: 'VX-31' });
    });
  });

  describe('retrato no pedido e na nota (ADR 0025 §1.5, RN-CAD-22)', () => {
    it('pedido ganha supervisor_id, gerente_id e hierarquia_em com UPDATE para app e worker; nota ganha o trio', () => {
      for (const papel of ['macuxierp_app', 'macuxierp_worker'])
        expect(
          um(`SELECT bool_and(has_column_privilege('${papel}', 'pedido.pedido', c, 'UPDATE')) AS ok
                FROM unnest(ARRAY['supervisor_id', 'gerente_id', 'hierarquia_em']) c`),
        ).toEqual({ ok: true });
      expect(
        um(`SELECT bool_and(has_column_privilege('macuxierp_leitura', 'faturamento.nota', c, 'SELECT')) AS ok
              FROM unnest(ARRAY['vendedor_id', 'supervisor_id', 'gerente_id']) c`),
      ).toEqual({ ok: true });
      expect(
        q(`SELECT table_schema || '.' || column_name AS c, data_type FROM information_schema.columns
            WHERE (table_schema, table_name) IN (('pedido', 'pedido'), ('faturamento', 'nota'))
              AND column_name IN ('vendedor_id', 'supervisor_id', 'gerente_id', 'hierarquia_em') ORDER BY 1`),
      ).toEqual([
        { c: 'faturamento.gerente_id', data_type: 'uuid' },
        { c: 'faturamento.supervisor_id', data_type: 'uuid' },
        { c: 'faturamento.vendedor_id', data_type: 'uuid' },
        { c: 'pedido.gerente_id', data_type: 'uuid' },
        { c: 'pedido.hierarquia_em', data_type: 'timestamp with time zone' },
        { c: 'pedido.supervisor_id', data_type: 'uuid' },
        { c: 'pedido.vendedor_id', data_type: 'uuid' },
      ]);
    });

    it('a nota autorizada nunca muda o trio (regra 7)', () => {
      recusaDetalhada(
        banco.conexao,
        comoApp(
          A.id,
          undefined,
          `UPDATE faturamento.nota SET vendedor_id = '${VEND_A}' WHERE id = '${A.nota}';`,
        ),
        '42501',
        /nunca é editada/,
      );
    });
  });

  describe('RLS e só INSERT nas tabelas novas', () => {
    const tabelas = ['plataforma.usuario_superior_historico', 'cadastros.carteira_movimento'];

    it('RLS ligada; cada tenant só vê as próprias linhas; sem tenant, nenhuma', () => {
      for (const t of tabelas) {
        expect(um(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = '${t}'::regclass`)).toEqual({
          rls: true,
        });
        for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
          for (const tn of [A, B]) {
            const r = um<{ total: number; alheias: number }>(
              `SELECT count(*)::int AS total, count(*) FILTER (WHERE tenant_id <> '${tn.id}')::int AS alheias FROM ${t}`,
              { papel, tenant: tn.id },
            );
            expect({ t, papel, alheias: r.alheias, vazio: r.total === 0 }).toEqual({
              t,
              papel,
              alheias: 0,
              vazio: false,
            });
          }
          expect(um(`SELECT count(*)::int AS n FROM ${t}`, { papel })).toEqual({ n: 0 });
        }
      }
    });

    it('app, worker e leitura só leem; UPDATE e DELETE caem no gatilho só de inserção, até para o dono', () => {
      for (const t of tabelas) {
        for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura'])
          expect({ t, papel, p: privilegiosDe(banco.conexao, papel, t) }).toEqual({ t, papel, p: 'S' });
        expect(falha(() => x(`UPDATE ${t} SET external_id = 'x' WHERE tenant_id = '${A.id}';`))).toMatch(/./);
        expect(falha(() => x(`DELETE FROM ${t} WHERE tenant_id = '${A.id}';`))).toMatch(/./);
      }
      expect(
        falha(() =>
          x(
            comoApp(
              A.id,
              undefined,
              `INSERT INTO cadastros.carteira_movimento (tenant_id, cliente_id, movimento, origem)
            VALUES ('${A.id}', '${CLI_A}', 'cadastro', 'bko');`,
            ),
          ),
        ),
      ).toMatch(/permission denied/);
    });
  });
});
