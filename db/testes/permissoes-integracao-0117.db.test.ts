import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listarMigracoes, migrar } from '../src/migrar';
import { consultar } from '../src/psql';
import { criarBancoDeTeste, pastaComMigracoesAntesDe, PG_DISPONIVEL } from './apoio';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — permissões da integração (0117)', () => {
  it('atualiza a v0.3.44 com a 0116 aplicada sem alterar sua guarda', () => {
    const banco = criarBancoDeTeste();
    const antigas = pastaComMigracoesAntesDe('0111');
    const ate117 = pastaComMigracoesAntesDe('0118');
    try {
      const correcao = listarMigracoes().find(m => m.nome.startsWith('0116_'))!;
      copyFileSync(correcao.caminho, join(antigas.pasta, correcao.nome));
      migrar(banco.conexao, { pasta: antigas.pasta, oficiais: false });

      const matriz = () => Object.fromEntries(
        consultar<{ funcao: string; assunto: string | null; verbo: string | null }>(
          banco.conexao,
          'SELECT * FROM plataforma.permissao_da_funcao() ORDER BY funcao',
        ).map(({ funcao, assunto, verbo }) => [funcao, [assunto, verbo]]),
      );
      const guarda = () => consultar(banco.conexao,
        "SELECT pg_get_functiondef('plataforma.exigir_superadmin(boolean)'::regprocedure) AS corpo");
      const acl = () => consultar(banco.conexao,
        "SELECT proacl::text AS privilegios FROM pg_proc WHERE oid = 'plataforma.permissao_da_funcao()'::regprocedure");
      const anterior = matriz();
      const guardaAnterior = guarda();
      const aclAnterior = acl();
      const feitas = migrar(banco.conexao, { pasta: ate117.pasta, oficiais: false });
      expect(feitas.map(n => n.slice(0, 4))).toEqual(['0111', '0112', '0113', '0114', '0115', '0117']);
      expect(matriz()).toEqual({
        ...anterior,
        'integracao_fdv.portal_testar': ['integracao', 'ver'],
        'cadastros.portal_entrada_entidades': ['integracao', 'ver'],
        'cadastros.portal_entrada_log': ['integracao', 'ver'],
        'cadastros.portal_entrada_lote_erros': ['integracao', 'ver'],
        'cadastros.portal_entrada_credencial_renomear': ['integracao', 'editar'],
        'integracao_fdv.portal_credencial_renomear': ['integracao', 'editar'],
        'integracao_fdv.portal_credencial_revogar': ['integracao', 'editar'],
      });
      expect(guarda()).toEqual(guardaAnterior);
      expect(acl()).toEqual(aclAnterior);
      expect(migrar(banco.conexao, { pasta: ate117.pasta, oficiais: false })).toEqual([]);
    } finally {
      ate117.remover();
      antigas.remover();
      banco.remover();
    }
  });
});
