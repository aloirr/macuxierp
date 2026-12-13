/**
 * Regressão da migração 0154 (achado P0 2A-02; RN-CORE-41):
 * - `plataforma.sessao_tocar` aceita sessão viva quando usuário (`ativo = true`, `deleted_at IS NULL`,
 *   `acessa_sistema = true`) e tenant (`situacao = 'ativo'`, `deleted_at IS NULL`) estão ativos;
 * - rejeita imediatamente (`estado = 'revogada'`, datas nulas) e revoga a família na mesma transação
 *   quando o usuário é inativado (`ativo = false`), excluído (`deleted_at IS NOT NULL`) ou perde acesso
 *   (`acessa_sistema = false`), ou quando o tenant é suspenso, encerrado ou excluído (`deleted_at IS NOT NULL`),
 *   tanto em uso normal (`p_contar_uso = true`) quanto no fluxo de refresh (`p_contar_uso = false`);
 * - reexecução idempotente sem duplicar função nem alterar privilégios/assinatura da 0094.
 * Dados 100% fictícios.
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
  PG_DISPONIVEL,
  permitirSetRole,
  rodarScript,
} from './apoio.ts';
import { fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const SQL_0154 = readFileSync(
  fileURLToPath(new URL('../migrations/0154_sessao_tocar_validar_usuario_tenant.sql', import.meta.url)),
  'utf8',
);
const APP = 'macuxierp_app';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const TOCAR = 'plataforma.sessao_tocar(uuid, boolean, interval, interval)';

const T_ATIVO = novoTenant('sessao-0154-ativo');
const T_SUSPENSO = novoTenant('sessao-0154-suspenso');
const T_ENCERRADO = novoTenant('sessao-0154-encerrado');
const T_EXCLUIDO = novoTenant('sessao-0154-excluido');

interface Toque {
  estado: string;
  iniciada_em: string | null;
  ultimo_uso_em: string | null;
  agora: string;
}

describe.skipIf(!PG_DISPONIVEL)(
  'banco macuxierp — plataforma.sessao_tocar valida usuário e tenant ativos (0154, 2A-02)',
  () => {
    let banco: BancoDeTeste;

    const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;

    const criarUsuario = (
      tenantId: string,
      opts: { ativo?: boolean; acessaSistema?: boolean; perfil?: string } = {},
    ): string => {
      const id = randomUUID();
      const ativo = opts.ativo ?? true;
      const acessa = opts.acessaSistema ?? true;
      const perfil = opts.perfil ?? 'vendedor';
      const email = acessa ? `'u-${id}@exemplo.invalid'` : 'NULL';
      const senha = acessa ? `'${HASH}'` : 'NULL';
      executar(
        banco.conexao,
        `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo, acessa_sistema)
         VALUES ('${id}', '${tenantId}', ${email}, 'Usuario Ficticio', ${senha}, '${perfil}', ${ativo}, ${acessa});`,
      );
      return id;
    };

    const criarFamilia = (tenantId: string, usuarioId: string, linhasExtras = 0): string => {
      const f = randomUUID();
      executar(
        banco.conexao,
        `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em, ultimo_uso_em)
         VALUES ('${tenantId}', '${usuarioId}', '${f}', ${hashSql(`${f}-0`)}, now() + interval '30 days',
           now() - interval '5 minutes');`,
      );
      for (let i = 1; i <= linhasExtras; i += 1) {
        executar(
          banco.conexao,
          `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em, ultimo_uso_em)
           VALUES ('${tenantId}', '${usuarioId}', '${f}', ${hashSql(`${f}-${i}`)}, now() + interval '30 days',
             now() - interval '5 minutes');`,
        );
      }
      return f;
    };

    const tocar = (tenantId: string, familiaId: string, contarUso = true): Toque =>
      consultar<Toque>(
        banco.conexao,
        `SELECT * FROM plataforma.sessao_tocar('${familiaId}', ${contarUso}, interval '60 minutes', interval '12 hours')`,
        { papel: APP, tenant: tenantId },
      )[0] as Toque;

    const vivas = (familiaId: string): number =>
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.sessao WHERE familia = '${familiaId}' AND revogada_em IS NULL`,
      ).n;

    const ultimoUso = (familiaId: string): string =>
      um<{ u: string }>(`SELECT max(ultimo_uso_em)::text AS u FROM plataforma.sessao WHERE familia = '${familiaId}'`).u;

    beforeAll(() => {
      banco = criarBancoDeTeste();
      migrar(banco.conexao, { oficiais: false });
      permitirSetRole(banco.conexao);
      executar(
        banco.conexao,
        `${fixturePlataforma(T_ATIVO)}${fixturePlataforma(T_SUSPENSO)}${fixturePlataforma(T_ENCERRADO)}${fixturePlataforma(T_EXCLUIDO)}`,
      );
    }, 180_000);

    afterAll(() => {
      banco?.remover();
    });

    it('(a) usuário ativo em tenant ativo: aceita sessão tanto no uso (true) quanto no refresh (false)', () => {
      const u = criarUsuario(T_ATIVO.id);
      const f = criarFamilia(T_ATIVO.id, u);

      const refresh = tocar(T_ATIVO.id, f, false);
      expect(refresh.estado).toBe('ativa');
      expect(refresh.iniciada_em).toBeTruthy();
      expect(refresh.ultimo_uso_em).toBeTruthy();
      expect(vivas(f)).toBe(1);

      const uso = tocar(T_ATIVO.id, f, true);
      expect(uso.estado).toBe('ativa');
      expect(uso.ultimo_uso_em).toBe(uso.agora);
      expect(vivas(f)).toBe(1);
    });

    it('(b) usuário inativado (ativo = false): rejeita imediatamente e revoga toda a família em uso e refresh', () => {
      const uUso = criarUsuario(T_ATIVO.id);
      const fUso = criarFamilia(T_ATIVO.id, uUso, 1);
      const usoAntes = ultimoUso(fUso);
      executar(banco.conexao, `UPDATE plataforma.usuario SET ativo = false WHERE id = '${uUso}';`);

      const rUso = tocar(T_ATIVO.id, fUso, true);
      expect(rUso).toMatchObject({ estado: 'revogada', iniciada_em: null, ultimo_uso_em: null });
      expect(vivas(fUso)).toBe(0);
      expect(ultimoUso(fUso)).toBe(usoAntes);

      const uRef = criarUsuario(T_ATIVO.id);
      const fRef = criarFamilia(T_ATIVO.id, uRef);
      executar(banco.conexao, `UPDATE plataforma.usuario SET ativo = false WHERE id = '${uRef}';`);

      const rRef = tocar(T_ATIVO.id, fRef, false);
      expect(rRef).toMatchObject({ estado: 'revogada', iniciada_em: null, ultimo_uso_em: null });
      expect(vivas(fRef)).toBe(0);
    });

    it('(c) usuário excluído (deleted_at IS NOT NULL): rejeita imediatamente e revoga a família', () => {
      const u = criarUsuario(T_ATIVO.id);
      const f = criarFamilia(T_ATIVO.id, u, 1);
      executar(banco.conexao, `UPDATE plataforma.usuario SET deleted_at = now() WHERE id = '${u}';`);

      const r = tocar(T_ATIVO.id, f, true);
      expect(r).toMatchObject({ estado: 'revogada', iniciada_em: null, ultimo_uso_em: null });
      expect(vivas(f)).toBe(0);
    });

    it('(d) usuário sem acesso ao sistema (acessa_sistema = false): defesa em profundidade rejeita e revoga', () => {
      const u = criarUsuario(T_ATIVO.id, { acessaSistema: false, perfil: 'vendedor' });
      const f = criarFamilia(T_ATIVO.id, u);

      const r = tocar(T_ATIVO.id, f, false);
      expect(r).toMatchObject({ estado: 'revogada', iniciada_em: null, ultimo_uso_em: null });
      expect(vivas(f)).toBe(0);
    });

    it('(e) tenant suspenso, encerrado ou excluído: rejeita imediatamente e revoga a família mesmo com usuário ativo', () => {
      const fSusp = criarFamilia(T_SUSPENSO.id, T_SUSPENSO.usuario, 1);
      const usoAntes = ultimoUso(fSusp);
      executar(banco.conexao, `UPDATE plataforma.tenant SET situacao = 'suspenso' WHERE id = '${T_SUSPENSO.id}';`);
      expect(tocar(T_SUSPENSO.id, fSusp, true)).toMatchObject({
        estado: 'revogada',
        iniciada_em: null,
        ultimo_uso_em: null,
      });
      expect(vivas(fSusp)).toBe(0);
      expect(ultimoUso(fSusp)).toBe(usoAntes);

      // Também bloqueia refresh (p_contar_uso = false) em tenant suspenso
      const fSuspRef = criarFamilia(T_SUSPENSO.id, T_SUSPENSO.usuario);
      expect(tocar(T_SUSPENSO.id, fSuspRef, false)).toMatchObject({
        estado: 'revogada',
        iniciada_em: null,
        ultimo_uso_em: null,
      });
      expect(vivas(fSuspRef)).toBe(0);

      // Tenant encerrado
      const fEnc = criarFamilia(T_ENCERRADO.id, T_ENCERRADO.usuario);
      executar(banco.conexao, `UPDATE plataforma.tenant SET situacao = 'encerrado' WHERE id = '${T_ENCERRADO.id}';`);
      expect(tocar(T_ENCERRADO.id, fEnc, true)).toMatchObject({
        estado: 'revogada',
        iniciada_em: null,
        ultimo_uso_em: null,
      });
      expect(vivas(fEnc)).toBe(0);

      // Tenant com soft-delete (deleted_at)
      const fDel = criarFamilia(T_EXCLUIDO.id, T_EXCLUIDO.usuario);
      executar(banco.conexao, `UPDATE plataforma.tenant SET deleted_at = now() WHERE id = '${T_EXCLUIDO.id}';`);
      expect(tocar(T_EXCLUIDO.id, fDel, false)).toMatchObject({
        estado: 'revogada',
        iniciada_em: null,
        ultimo_uso_em: null,
      });
      expect(vivas(fDel)).toBe(0);
    });

    it('(f) idempotência, assinatura, segurança e privilégios da 0154', () => {
      rodarScript(banco.conexao, SQL_0154, { transacao: true });
      rodarScript(banco.conexao, SQL_0154, { transacao: true });

      const meta = um<Record<string, unknown>>(
        `SELECT (SELECT count(*)::int FROM pg_proc WHERE pronamespace = 'plataforma'::regnamespace
                   AND proname = 'sessao_tocar') AS n,
           p.prosecdef AS definer,
           array_to_string(p.proconfig, ',') AS cfg,
           obj_description(p.oid, 'pg_proc') LIKE '%0094%' AS ref_0094,
           obj_description(p.oid, 'pg_proc') LIKE '%0154%' AS ref_0154,
           has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
           has_function_privilege('${APP}', p.oid, 'EXECUTE') AS app,
           has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS worker,
           has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS leitura,
           has_function_privilege('macuxierp_config', p.oid, 'EXECUTE') AS config
         FROM pg_proc p WHERE p.oid = '${TOCAR}'::regprocedure`,
      );
      expect(meta).toEqual({
        n: 1,
        definer: false,
        cfg: 'search_path=pg_catalog, pg_temp',
        ref_0094: true,
        ref_0154: true,
        publico: false,
        app: true,
        worker: false,
        leitura: false,
        config: false,
      });
    });
  },
);
