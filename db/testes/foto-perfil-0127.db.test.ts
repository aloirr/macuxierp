import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  PG_DISPONIVEL,
  consultar,
  criarBancoDeTeste,
  erroDe,
  executar,
  permitirSetRole,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const A = novoTenant('foto-a');
const B = novoTenant('foto-b');
const FOTO_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0sQAAAAASUVORK5CYII=';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — foto de perfil (0127, T-0171)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixturePlataforma(B));
  });

  afterAll(() => banco?.remover());

  it('usuario: macuxierp_app atualiza foto_data_url no próprio tenant (RLS) e CHECK recusa formato inválido', () => {
    executar(banco.conexao, `UPDATE plataforma.usuario SET foto_data_url = '${FOTO_PNG}' WHERE id = '${A.usuario}';`, {
      papel: 'macuxierp_app',
      tenant: A.id,
    });
    const [lida] = consultar<{ foto_data_url: string | null }>(
      banco.conexao,
      `SELECT foto_data_url FROM plataforma.usuario WHERE id = '${A.usuario}'`,
      { papel: 'macuxierp_app', tenant: A.id },
    );
    expect(lida?.foto_data_url).toBe(FOTO_PNG);

    // CHECK recusa SVG/texto arbitrário
    const erro = erroDe(() =>
      executar(banco.conexao, `UPDATE plataforma.usuario SET foto_data_url = 'data:image/svg+xml;base64,abc' WHERE id = '${A.usuario}';`, {
        papel: 'macuxierp_app',
        tenant: A.id,
      }),
    );
    expect(erro).toMatch(/usuario_foto_data_url_ck/);

    // Remoção (NULL) permitida
    executar(banco.conexao, `UPDATE plataforma.usuario SET foto_data_url = NULL WHERE id = '${A.usuario}';`, {
      papel: 'macuxierp_app',
      tenant: A.id,
    });
    const [apos] = consultar<{ foto_data_url: string | null }>(
      banco.conexao,
      `SELECT foto_data_url FROM plataforma.usuario WHERE id = '${A.usuario}'`,
      { papel: 'macuxierp_app', tenant: A.id },
    );
    expect(apos?.foto_data_url).toBeNull();
  });

  it('superadmin: funções da própria conta gravam, leem e removem foto só com sessão válida (macuxierp_config)', () => {
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha)
       VALUES ('foto-0127@macuxi.teste', 'Superadmin Foto', '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', false);`,
    );
    const [sa] = consultar<{ id: string }>(
      banco.conexao,
      `SELECT id FROM plataforma.superadmin WHERE email = 'foto-0127@macuxi.teste'`,
    );
    const tokenHash = createHash('sha256').update('tok-foto-0127').digest('hex');
    const [sessao] = consultar<{ id: string }>(
      banco.conexao,
      `SELECT plataforma.superadmin_abrir_sessao('${sa!.id}'::uuid, '${tokenHash}', now() + interval '1 hour') AS id`,
      { papel: 'macuxierp_config' },
    );

    const comoSessao = <T>(expr: string) =>
      consultar<T>(
        banco.conexao,
        `SELECT ${expr} FROM (SELECT set_config('macuxierp.sessao_superadmin', '${sessao!.id}', true)) _`,
        { papel: 'macuxierp_config' },
      );

    expect(comoSessao<{ f: string | null }>('plataforma.superadmin_foto_perfil_ler() AS f')[0]?.f).toBeNull();
    executar(
      banco.conexao,
      `SELECT set_config('macuxierp.sessao_superadmin', '${sessao!.id}', true);
       SELECT plataforma.superadmin_foto_perfil_gravar('${FOTO_PNG}');`,
      { papel: 'macuxierp_config' },
    );
    expect(comoSessao<{ f: string | null }>('plataforma.superadmin_foto_perfil_ler() AS f')[0]?.f).toBe(FOTO_PNG);

    // Remoção (NULL)
    executar(
      banco.conexao,
      `SELECT set_config('macuxierp.sessao_superadmin', '${sessao!.id}', true);
       SELECT plataforma.superadmin_foto_perfil_gravar(NULL);`,
      { papel: 'macuxierp_config' },
    );
    expect(comoSessao<{ f: string | null }>('plataforma.superadmin_foto_perfil_ler() AS f')[0]?.f).toBeNull();

    // Idempotência da migração
    migrar(banco.conexao, { oficiais: false });
  });
});
