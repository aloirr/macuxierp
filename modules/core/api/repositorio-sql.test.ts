import type { Transacao } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { RepositorioCoreSql } from './repositorio-sql';

/**
 * Forma do SQL (sem banco): o teste contra o schema `core` (`*.db.test.ts`) entra quando o adaptador PostgreSQL da API
 * (T-0004b) estiver no main. Aqui se garante o que não pode regredir: o app nunca seleciona o cifrado (ADR 0005) e
 * toda inserção usa o tenant da sessão, nunca um valor vindo do chamador.
 */
function gravador() {
  const chamadas: { sql: string; params: readonly unknown[] }[] = [];
  const tx: Transacao = {
    consultar: async <L,>(sql: string, params: readonly unknown[] = []) => {
      chamadas.push({ sql, params });
      return [{ id: 'x', n: '0' }] as unknown as L[];
    },
  };
  return { tx, chamadas };
}

describe('repositório SQL do core', () => {
  it('ADR 0005: as leituras de certificado nunca listam as colunas cifradas', async () => {
    const { tx, chamadas } = gravador();
    await new RepositorioCoreSql().certificados(tx);
    await new RepositorioCoreSql().certificados(tx, 'f');
    for (const c of chamadas) {
      expect(c.sql).not.toMatch(/pfx|senha|nonce|SELECT \*/i);
    }
  });

  it('RN-CORE-05: 23505 do índice do external_id vira 409, sem eco do valor; outro erro segue como veio', async () => {
    const falha = (e: unknown) => ({ consultar: async () => { throw e; } }) as never;
    const novo = { id: 'u', nome: 'N', email: 'e@x.test', perfil: 'leitura' as const, filial_ids: [], ativo: true, external_id: 'ext-secreto', senha_hash: '$argon2id$x' };
    const r = new RepositorioCoreSql();
    const e = await r.criarUsuario(falha({ code: '23505', constraint: 'usuario_external_id_uq' }), novo).catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 409 });
    expect(JSON.stringify(e)).not.toContain('ext-secreto');
    await expect(r.criarUsuario(falha({ code: '23505', constraint: 'outro_uq' }), novo)).rejects.toMatchObject({ code: '23505' });
  });

  it('RLS: as inserções usam plataforma.tenant_atual() e nenhuma recebe tenant_id por parâmetro', async () => {
    const { tx, chamadas } = gravador();
    const r = new RepositorioCoreSql();
    const agora = new Date('2026-11-21T15:00:00Z');
    await r.criarUsuario(tx, { id: 'u', nome: 'N', email: 'e@x.test', perfil: 'leitura', filial_ids: [], ativo: true, external_id: null, senha_hash: '$argon2id$x' });
    await r.substituirCertificado(tx, { id: 'c', filial_id: 'f', titular: 't', cnpj: '1', valido_de: agora, valido_ate: agora, impressao_digital: 'a', pfx_cifrado: Buffer.alloc(1), pfx_nonce: Buffer.alloc(12), senha_cifrada: Buffer.alloc(1), senha_nonce: Buffer.alloc(12), chave_versao: 1 }, agora);
    await r.gravarAmbiente(tx, { filial_id: 'f', ambiente: 'homologacao', recado_aprovacao: null, alterado_por: 'u' });
    await r.criarExportacao(tx, 'e', 'u');
    const inserts = chamadas.filter((c) => /INSERT INTO/.test(c.sql));
    expect(inserts).toHaveLength(4);
    for (const i of inserts) expect(i.sql).toContain('plataforma.tenant_atual()');
  });

  it('RF-CORE-01/02: com token, a condição updated_at vai no próprio UPDATE e sem linha afetada devolve null (409)', async () => {
    const chamadas: { sql: string; params: readonly unknown[] }[] = [];
    const tx: Transacao = {
      consultar: async <L,>(sql: string, params: readonly unknown[] = []) => {
        chamadas.push({ sql, params });
        return [] as L[];
      },
    };
    const token = new Date('2026-11-21T15:00:00.123Z');
    const agora = new Date('2026-11-21T15:00:00Z');
    const r = new RepositorioCoreSql();
    await expect(r.atualizarUsuario(tx, 'u', { nome: 'N' }, agora, token)).resolves.toBeNull();
    await expect(r.atualizarEmpresa(tx, { razao_social: 'R', nome_fantasia: null, ie: null }, agora, token)).resolves.toBeNull();
    for (const c of chamadas) {
      expect(c.sql).toMatch(/UPDATE[\s\S]*WHERE[\s\S]*date_trunc\('milliseconds', updated_at\) = date_trunc\('milliseconds', \$\d+::timestamptz\)/);
      expect(c.params.at(-1)).toBe(token);
    }
  });

  it('RN-CORE-01: trava os administradores ativos com SELECT ... FOR UPDATE ordenado por id', async () => {
    const { tx, chamadas } = gravador();
    await new RepositorioCoreSql().travarAdministradoresAtivos(tx);
    expect(chamadas[0]?.sql).toMatch(/perfil = 'administrador' AND ativo AND deleted_at IS NULL ORDER BY id FOR UPDATE/);
  });

  it('RN-CORE-01: contar administradores exclui o próprio usuário e só conta os ativos', async () => {
    const { tx, chamadas } = gravador();
    await expect(new RepositorioCoreSql().contarAdministradoresAtivos(tx, 'u')).resolves.toBe(0);
    expect(chamadas[0]?.sql).toMatch(/perfil = 'administrador' AND ativo AND deleted_at IS NULL AND id <> \$1/);
    expect(chamadas[0]?.params).toEqual(['u']);
  });

  it('busca da lista escapa curingas do LIKE', async () => {
    const { tx, chamadas } = gravador();
    await new RepositorioCoreSql().listarUsuarios(tx, { limite: 10, busca: '50%_a', inativos: false });
    expect(chamadas[0]?.params[2]).toBe('50\\%\\_a');
  });

  it('origem do certificado: sem origem grava o padrão upload; com origem teste grava teste', async () => {
    const base = { id: 'c', filial_id: 'f', titular: 't', cnpj: '1', valido_de: new Date(), valido_ate: new Date(), impressao_digital: 'a', pfx_cifrado: Buffer.alloc(1), pfx_nonce: Buffer.alloc(12), senha_cifrada: Buffer.alloc(1), senha_nonce: Buffer.alloc(12), chave_versao: 1 };
    const g1 = gravador();
    await new RepositorioCoreSql().substituirCertificado(g1.tx, base, new Date());
    const g2 = gravador();
    await new RepositorioCoreSql().substituirCertificado(g2.tx, { ...base, origem: 'teste' }, new Date());
    const ins = (g: ReturnType<typeof gravador>) => g.chamadas.find((c) => /INSERT INTO core\.certificado/.test(c.sql))!;
    expect(ins(g1).sql).toMatch(/origem\)/);
    expect(ins(g1).params.at(-1)).toBe('upload');
    expect(ins(g2).params.at(-1)).toBe('teste');
  });

  it('2A-02: inativar, excluir e definirSenha revogam sessões vivas em plataforma.sessao; edição comum ou 0 linhas não revogam', async () => {
    const r = new RepositorioCoreSql();
    const gAtivoFalse = gravador();
    await r.atualizarUsuario(gAtivoFalse.tx, 'u-1', { ativo: false });
    expect(gAtivoFalse.chamadas.some((c) => /UPDATE plataforma\.sessao SET revogada_em = now\(\) WHERE usuario_id = \$1 AND revogada_em IS NULL/.test(c.sql) && c.params[0] === 'u-1')).toBe(true);

    const gNome = gravador();
    await r.atualizarUsuario(gNome.tx, 'u-1', { nome: 'Novo Nome' });
    expect(gNome.chamadas.some((c) => /plataforma\.sessao/.test(c.sql))).toBe(false);

    const gExcluir = gravador();
    await r.excluirUsuario(gExcluir.tx, 'u-2');
    expect(gExcluir.chamadas.some((c) => /UPDATE plataforma\.sessao SET revogada_em = now\(\) WHERE usuario_id = \$1 AND revogada_em IS NULL/.test(c.sql) && c.params[0] === 'u-2')).toBe(true);

    const gSenha = gravador();
    await r.definirSenha(gSenha.tx, 'u-3', '$argon2id$novo');
    expect(gSenha.chamadas.some((c) => /UPDATE plataforma\.sessao SET revogada_em = now\(\) WHERE usuario_id = \$1 AND revogada_em IS NULL/.test(c.sql) && c.params[0] === 'u-3')).toBe(true);

    const chamadasVazias: string[] = [];
    const txVazia: Transacao = { consultar: async <L,>(sql: string) => { chamadasVazias.push(sql); return [] as L[]; } };
    const instante = new Date('2026-11-21T15:00:00Z');
    await r.atualizarUsuario(txVazia, 'u-4', { ativo: false }, instante, instante);
    await r.excluirUsuario(txVazia, 'u-4');
    await r.definirSenha(txVazia, 'u-4', '$argon2id$x');
    expect(chamadasVazias.some((s) => /plataforma\.sessao/.test(s))).toBe(false);
  });
});
