/**
 * T-0143, migração 0095 (ADR 0024 §5, RN-CORE-42): "Copiar chave" nas chaves de integração do /config. O cifrado da
 * /entrada (cadastros.entrada_credencial.chave_cifrada) e o do FDV (integracao_fdv.credencial.chave_cifrada) só saem
 * pelas funções ..._copiar (SECURITY DEFINER, EXECUTE só do macuxierp_config): nenhum papel lê a coluna direto. Trocar,
 * revogar e excluir anulam o cifrado na mesma transação (gatilho); a cópia audita sem o valor; a credencial gravada
 * antes da 0095 volta com o cifrado nulo e sem auditoria; o invólucro de 5 argumentos (rollback da API) grava o
 * cifrado nulo. As linhas "antes da regra" são gravadas com as migrações anteriores à 0095.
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
  pastaComMigracoesAntesDe,
  permitirSetRole,
  privilegiosDe,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0095_copiar_chave_de_integracao.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
const PAPEIS = ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', CONFIG] as const;
/** Com cadastros e integracao-fdv licenciados. */
const A = novoTenant('copiar-0095-a');
/** Com os dois módulos, sem credencial nenhuma. */
const B = novoTenant('copiar-0095-b');
/** Sem a licença do cadastros. */
const C = novoTenant('copiar-0095-c');
const SA = '5a000000-0000-4000-8000-000000000951';
/** Perfil Consulta do /config (consulta_equipe, 0093). */
const SC = '5a000000-0000-4000-8000-000000000952';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const HMAC = `decode('${'cd'.repeat(32)}', 'hex')`;
const PREFIXO = 'mxe_0095';
/** Cifrados fictícios (40 bytes): o hex nunca pode aparecer na auditoria. */
const CIFRADO_HEX = 'ef'.repeat(40);
const CIFRADO = `decode('${CIFRADO_HEX}', 'hex')`;
const CIFRADO_FDV_HEX = 'ab'.repeat(40);
const CIFRADO_FDV = `decode('${CIFRADO_FDV_HEX}', 'hex')`;
const PREFIXO_FDV = 'pfx0095';
/** Gravada antes da 0095 (definir de 5 argumentos da 0071). */
const ANTIGA = 'cx-0095-antiga';

const DEFINIR_7 = 'cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, bytea, integer, text)';
const DEFINIR_5 = 'cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, text)';
const COPIAR_ENTRADA = 'cadastros.portal_entrada_credencial_copiar(uuid, text, text)';
const COPIAR_FDV = 'integracao_fdv.portal_credencial_copiar(uuid, text)';
const GATILHOS = [
  'cadastros.entrada_cifrada_so_anula()',
  'cadastros.entrada_cifrada_anula_ao_sair()',
  'integracao_fdv.credencial_anula_ao_sair()',
] as const;

interface Copia {
  conector_id?: string;
  credencial_id?: string;
  chave_cifrada: string | null;
  chave_mestra_versao: number;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — copiar chave de integração (T-0143, 0095)', () => {
  let banco: BancoDeTeste;
  let sessao: string;
  let sessaoConsulta: string;

  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const comoConfig = (sql: string, s: string | null = sessao): string[] =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }));
  const recusaConfig = (sql: string, codigo: string, padrao: RegExp, s: string | null = sessao): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
  const definir = (t: string, conector: string, cifrado: string = CIFRADO, versao = '1'): string =>
    `SELECT cadastros.portal_entrada_credencial_definir('${t}', '${conector}', ${HMAC}, '${PREFIXO}', ${cifrado}, ${versao},
       'req-def-0095');`;
  const definir5 = (t: string, conector: string): string =>
    `SELECT cadastros.portal_entrada_credencial_definir('${t}', '${conector}', ${HMAC}, '${PREFIXO}', 'req-def5-0095');`;
  const definirFdv = (t: string, anterior: string | null): string =>
    `SELECT integracao_fdv.portal_credencial_definir('${t}', ${anterior ? `'${anterior}'` : 'NULL'}, 'conector-0095',
       'teste', ${CIFRADO_FDV}, '${PREFIXO_FDV}', 1, false, NULL, 'req-fdv-0095');`;
  const copiarEntradaSql = (t: string, conector: string, req = 'req-copiar-0095'): string =>
    `SELECT conector_id, encode(chave_cifrada, 'hex') AS chave_cifrada, chave_mestra_versao
       FROM cadastros.portal_entrada_credencial_copiar('${t}', '${conector}', '${req}')`;
  const copiarFdvSql = (t: string, req = 'req-copiar-fdv-0095'): string =>
    `SELECT credencial_id, encode(chave_cifrada, 'hex') AS chave_cifrada, chave_mestra_versao
       FROM integracao_fdv.portal_credencial_copiar('${t}', '${req}')`;
  /** A cópia como o macuxierp_config, com a sessão do superadmin. */
  const copiar = (sql: string, s: string = sessao): Copia[] =>
    JSON.parse(comoConfig(`SELECT coalesce(json_agg(q), '[]'::json) FROM (${sql}) q;`, s).at(-1) ?? '[]') as Copia[];
  const credenciais = (t: string, conector: string): { cifrado: boolean; ativa: boolean; versao: number }[] =>
    consultar(
      banco.conexao,
      `SELECT chave_cifrada IS NOT NULL AS cifrado, chave_mestra_versao AS versao,
              (substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL) AS ativa
         FROM cadastros.entrada_credencial WHERE tenant_id = '${t}' AND conector_id = '${conector}'
        ORDER BY created_at, id`,
    );
  const credenciaisFdv = (t: string): { id: string; cifrado: boolean; ativa: boolean }[] =>
    consultar(
      banco.conexao,
      `SELECT id, chave_cifrada IS NOT NULL AS cifrado, (substituida_em IS NULL AND deleted_at IS NULL) AS ativa
         FROM integracao_fdv.credencial WHERE tenant_id = '${t}' ORDER BY created_at, id`,
    );
  const auditoriaCopia = (t: string): { acao: string; superadmin_id: string; entidade: string; entidade_id: string; antes: unknown; depois: unknown; request_id: string; texto: string }[] =>
    consultar(
      banco.conexao,
      `SELECT acao, superadmin_id, entidade, entidade_id, antes, depois, request_id, a::text AS texto
         FROM plataforma.auditoria a WHERE tenant_id = '${t}' AND acao LIKE '%.credencial.copiar' ORDER BY created_at, id`,
    );

  beforeAll(() => {
    banco = criarBancoDeTeste();
    const anteriores = pastaComMigracoesAntesDe('0095');
    try {
      migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    } finally {
      anteriores.remover();
    }
    permitirSetRole(banco.conexao);
    sessao = randomUUID();
    sessaoConsulta = randomUUID();
    const sessaoDe = (id: string, sa: string): string =>
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${id}', '${sa}', encode(sha256(convert_to('${id}', 'UTF8')), 'hex'), now() + interval '8 hours', now());`;
    executar(
      banco.conexao,
      `${[A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t)).join('\n')}
${fixturePlataforma(C)}
UPDATE plataforma.tenant_modulo SET ativo = false WHERE tenant_id = '${C.id}' AND modulo = 'cadastros';
INSERT INTO plataforma.tenant_modulo (tenant_id, modulo) VALUES ('${A.id}', 'integracao-fdv'), ('${B.id}', 'integracao-fdv');
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
  VALUES ('${SA}', 'sa0095@plataforma.teste', 'Administracao Ficticia', '${HASH}', false, true, 'superadmin'),
         ('${SC}', 'sc0095@plataforma.teste', 'Consulta Ficticia', '${HASH}', false, true, 'consulta_equipe');
${sessaoDe(sessao, SA)}
${sessaoDe(sessaoConsulta, SC)}`,
    );
    // antes da regra: a credencial da /entrada (só HMAC) e duas do FDV (a substituída ainda guarda o cifrado)
    comoConfig(definir5(A.id, ANTIGA));
    comoConfig(definirFdv(A.id, null));
    const primeira = credenciaisFdv(A.id)[0]?.id ?? '';
    comoConfig(definirFdv(A.id, primeira));
    expect(credenciaisFdv(A.id).map((c) => c.cifrado)).toEqual([true, true]);
    migrar(banco.conexao, { oficiais: false });
  });

  afterAll(() => banco?.remover());

  it('(a) colunas e CHECKs da entrada_credencial; a linha de antes fica com o cifrado nulo e a versão 1', () => {
    expect(
      consultar(
        banco.conexao,
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = 'cadastros.entrada_credencial'::regclass AND conname IN ('entrada_credencial_chave_cifrada_check',
            'entrada_credencial_chave_mestra_versao_check', 'entrada_credencial_cifrada_so_da_ativa') ORDER BY conname`,
      ),
    ).toEqual([
      { conname: 'entrada_credencial_chave_cifrada_check', def: 'CHECK (((chave_cifrada IS NULL) OR (length(chave_cifrada) > 28)))' },
      { conname: 'entrada_credencial_chave_mestra_versao_check', def: 'CHECK ((chave_mestra_versao >= 1))' },
      {
        conname: 'entrada_credencial_cifrada_so_da_ativa',
        def: 'CHECK (((chave_cifrada IS NULL) OR ((substituida_em IS NULL) AND (revogada_em IS NULL) AND (deleted_at IS NULL))))',
      },
    ]);
    expect(credenciais(A.id, ANTIGA)).toEqual([{ cifrado: false, ativa: true, versao: 1 }]);
  });

  it('(b) nenhum papel lê o cifrado direto: sem SELECT de coluna; o config sem privilégio nas duas tabelas', () => {
    const coluna = (papel: string, tabela: string, col: string): boolean =>
      um<{ p: boolean }>(`SELECT has_column_privilege('${papel}', '${tabela}', '${col}', 'SELECT') AS p`).p;
    for (const papel of PAPEIS) {
      expect({ papel, entrada: coluna(papel, 'cadastros.entrada_credencial', 'chave_cifrada') }).toEqual({ papel, entrada: false });
      expect({ papel, versao: coluna(papel, 'cadastros.entrada_credencial', 'chave_mestra_versao') }).toEqual({ papel, versao: false });
    }
    for (const papel of ['macuxierp_app', 'macuxierp_leitura', CONFIG]) {
      expect({ papel, fdv: coluna(papel, 'integracao_fdv.credencial', 'chave_cifrada') }).toEqual({ papel, fdv: false });
    }
    // o worker segue com o que já tinha no FDV (0007) e sem a entrada_credencial
    expect(coluna('macuxierp_worker', 'integracao_fdv.credencial', 'chave_cifrada')).toBe(true);
    for (const t of ['cadastros.entrada_credencial', 'integracao_fdv.credencial']) {
      expect({ t, p: privilegiosDe(banco.conexao, CONFIG, t) }).toEqual({ t, p: '-' });
      expect({
        t,
        algumaColuna: um<{ p: boolean }>(`SELECT has_any_column_privilege('${CONFIG}', '${t}', 'SELECT') AS p`).p,
      }).toEqual({ t, algumaColuna: false });
    }
    recusaDetalhada(banco.conexao, 'SELECT chave_cifrada FROM cadastros.entrada_credencial;', '42501', /permission denied/, { papel: CONFIG });
    recusaDetalhada(banco.conexao, 'SELECT chave_cifrada FROM integracao_fdv.credencial;', '42501', /permission denied/, { papel: CONFIG });
    recusaDetalhada(banco.conexao, 'SELECT chave_cifrada FROM cadastros.entrada_credencial;', '42501', /permission denied/, { papel: 'macuxierp_app', tenant: A.id });
  });

  it('(c) EXECUTE só do macuxierp_config nas do portal; gatilhos sem EXECUTE; SECURITY DEFINER com search_path fixo', () => {
    const exec = (papel: string, f: string): boolean =>
      um<{ p: boolean }>(`SELECT has_function_privilege('${papel}', '${f}', 'EXECUTE') AS p`).p;
    for (const f of [DEFINIR_7, DEFINIR_5, COPIAR_ENTRADA, COPIAR_FDV]) {
      expect({ f, p: PAPEIS.map((p) => exec(p, f)) }).toEqual({ f, p: [false, false, false, true] });
      expect({ f, publico: exec('public', f) }).toEqual({ f, publico: false });
      expect({
        f,
        ...um<{ definer: boolean; config: string[] }>(
          `SELECT prosecdef AS definer, proconfig AS config FROM pg_proc WHERE oid = '${f}'::regprocedure`,
        ),
      }).toEqual({ f, definer: true, config: ['search_path=pg_catalog, pg_temp'] });
    }
    for (const f of GATILHOS) expect({ f, p: [...PAPEIS, 'public'].map((p) => exec(p, f)) }).toEqual({ f, p: [false, false, false, false, false] });
  });

  it('(d) a chave criada antes da regra volta com o cifrado nulo e sem auditoria (a API responde 422 RN-CORE-42)', () => {
    expect(copiar(copiarEntradaSql(A.id, ANTIGA))).toEqual([{ conector_id: ANTIGA, chave_cifrada: null, chave_mestra_versao: 1 }]);
    expect(auditoriaCopia(A.id)).toEqual([]);
  });

  it('(e) definir com o cifrado; a cópia devolve o cifrado e audita quem, quando e o request_id, sem o valor nem o prefixo', () => {
    const conector = 'cx-0095-nova';
    comoConfig(definir(A.id, conector, CIFRADO, 'NULL'));
    expect(credenciais(A.id, conector)).toEqual([{ cifrado: true, ativa: true, versao: 1 }]);
    expect(copiar(copiarEntradaSql(A.id, conector, 'req-copia-e'))).toEqual([
      { conector_id: conector, chave_cifrada: CIFRADO_HEX, chave_mestra_versao: 1 },
    ]);
    const id = um<{ id: string }>(
      `SELECT id FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND conector_id = '${conector}'`,
    ).id;
    const [a, ...resto] = auditoriaCopia(A.id);
    expect(resto).toEqual([]);
    expect({ ...a, texto: undefined }).toEqual({
      acao: 'cadastros.entrada.credencial.copiar',
      superadmin_id: SA,
      entidade: 'entrada_credencial',
      entidade_id: id,
      antes: null,
      depois: { conector_id: conector },
      request_id: 'req-copia-e',
      texto: undefined,
    });
    expect(a?.texto).not.toContain(CIFRADO_HEX);
    expect(a?.texto).not.toContain(PREFIXO);
    expect(a?.texto).not.toContain('cdcdcdcd');
  });

  it('(f) trocar e revogar anulam o cifrado da anterior na mesma transação', () => {
    const conector = 'cx-0095-troca';
    comoConfig(definir(A.id, conector));
    // a troca e a leitura no mesmo script (uma transação): a anterior já está sem o cifrado antes do commit
    const mesma = linhas(
      rodarComo(
        banco.conexao,
        `SET LOCAL ROLE ${CONFIG};
${sessaoSql(sessao)}${definir(A.id, conector)}
RESET ROLE;
SELECT string_agg((chave_cifrada IS NOT NULL)::text || '/' || (substituida_em IS NULL)::text, ',' ORDER BY created_at, id)
  FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND conector_id = '${conector}';`,
      ),
    );
    expect(mesma.at(-1)).toBe('false/false,true/true');
    comoConfig(`SELECT cadastros.portal_entrada_credencial_revogar('${A.id}', '${conector}', 'req-rev-0095');`);
    expect(credenciais(A.id, conector)).toEqual([
      { cifrado: false, ativa: false, versao: 1 },
      { cifrado: false, ativa: false, versao: 1 },
    ]);
    // sem ativa, a cópia não acha nada
    recusaConfig(copiarEntradaSql(A.id, conector), 'P0002', /credencial não encontrada/);
  });

  it('(g) excluir anula; o cifrado só nasce no INSERT (UPDATE com valor = 42501); a CHECK recusa cifrado fora da ativa', () => {
    const conector = 'cx-0095-excluir';
    comoConfig(definir(A.id, conector));
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.entrada_credencial SET chave_cifrada = decode(repeat('11', 40), 'hex')
        WHERE tenant_id = '${A.id}' AND conector_id = '${conector}';`,
      '42501',
      /o cifrado só pode ser anulado/,
    );
    executar(banco.conexao, `UPDATE cadastros.entrada_credencial SET deleted_at = now() WHERE tenant_id = '${A.id}' AND conector_id = '${conector}';`);
    expect(credenciais(A.id, conector)).toEqual([{ cifrado: false, ativa: false, versao: 1 }]);
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo, chave_cifrada, revogada_em)
       VALUES ('${A.id}', 'cx-0095-check', ${HMAC}, '${PREFIXO}', ${CIFRADO}, now());`,
      '23514',
      /entrada_credencial_cifrada_so_da_ativa/,
    );
  });

  it('(h) o invólucro de 5 argumentos (rollback da API) grava o cifrado nulo e, na troca, anula o da anterior', () => {
    const conector = 'cx-0095-rollback';
    comoConfig(definir(A.id, conector));
    comoConfig(definir5(A.id, conector));
    expect(credenciais(A.id, conector)).toEqual([
      { cifrado: false, ativa: false, versao: 1 },
      { cifrado: false, ativa: true, versao: 1 },
    ]);
    expect(copiar(copiarEntradaSql(A.id, conector))).toEqual([{ conector_id: conector, chave_cifrada: null, chave_mestra_versao: 1 }]);
    expect(
      consultar(
        banco.conexao,
        `SELECT acao FROM plataforma.auditoria WHERE tenant_id = '${A.id}' AND acao LIKE 'cadastros.entrada.credencial.%'
           AND depois ->> 'conector_id' = '${conector}' ORDER BY created_at, id`,
      ),
    ).toEqual([{ acao: 'cadastros.entrada.credencial.criar' }, { acao: 'cadastros.entrada.credencial.trocar' }]);
  });

  it('(i) recusas do definir e do copiar da /entrada: cifrado curto, sessão, Consulta, licença e outra empresa', () => {
    recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${definir(A.id, 'cx-0095-curto', `decode(repeat('01', 28), 'hex')`)}`, '23514', 'cifrado_invalido', { papel: CONFIG });
    comoConfig(definir(A.id, 'cx-0095-29', `decode(repeat('01', 29), 'hex')`, '2'));
    expect(credenciais(A.id, 'cx-0095-29')).toEqual([{ cifrado: true, ativa: true, versao: 2 }]);
    const antes = auditoriaCopia(A.id).length;
    recusaConfig(copiarEntradaSql(A.id, 'cx-0095-29'), 'MXS01', /.+/, null);
    recusaConfig(copiarEntradaSql(A.id, 'cx-0095-29'), 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    recusaConfig(definir(A.id, 'cx-0095-consulta'), 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    recusaConfig(copiarEntradaSql(C.id, 'cx-0095-29'), 'MXC04', /.+/);
    // a credencial é de A: pela empresa B, não existe
    recusaConfig(copiarEntradaSql(B.id, 'cx-0095-29'), 'P0002', /credencial não encontrada/);
    expect(auditoriaCopia(A.id).length).toBe(antes);
    expect(auditoriaCopia(B.id)).toEqual([]);
  });

  it('(j) FDV: o ajuste anulou a substituída de antes; trocar anula na mesma transação; a cópia audita sem o valor', () => {
    const [velha, ativa] = credenciaisFdv(A.id);
    expect([velha?.cifrado, velha?.ativa, ativa?.cifrado, ativa?.ativa]).toEqual([false, false, true, true]);
    const mesma = linhas(
      rodarComo(
        banco.conexao,
        `SET LOCAL ROLE ${CONFIG};
${sessaoSql(sessao)}${definirFdv(A.id, ativa?.id ?? null)}
RESET ROLE;
SELECT string_agg((chave_cifrada IS NOT NULL)::text || '/' || (substituida_em IS NULL)::text, ',' ORDER BY created_at, id)
  FROM integracao_fdv.credencial WHERE tenant_id = '${A.id}';`,
      ),
    );
    expect(mesma.at(-1)).toBe('false/false,false/false,true/true');
    const nova = credenciaisFdv(A.id).at(-1);
    expect(copiar(copiarFdvSql(A.id, 'req-copia-fdv'))).toEqual([
      { credencial_id: nova?.id, chave_cifrada: CIFRADO_FDV_HEX, chave_mestra_versao: 1 },
    ]);
    const a = auditoriaCopia(A.id).filter((x) => x.acao.startsWith('integracao-fdv.'));
    expect(a.map((x) => ({ ...x, texto: undefined }))).toEqual([
      {
        acao: 'integracao-fdv.credencial.copiar',
        superadmin_id: SA,
        entidade: 'credencial',
        entidade_id: nova?.id,
        antes: null,
        depois: { conector_id: 'conector-0095', ambiente: 'teste' },
        request_id: 'req-copia-fdv',
        texto: undefined,
      },
    ]);
    expect(a[0]?.texto).not.toContain(CIFRADO_FDV_HEX);
    expect(a[0]?.texto).not.toContain(PREFIXO_FDV);
  });

  it('(k) FDV: recusas da cópia (sessão, Consulta, sem credencial = MXI01) sem auditoria', () => {
    const antes = auditoriaCopia(A.id).length;
    recusaConfig(copiarFdvSql(A.id), 'MXS01', /.+/, null);
    recusaConfig(copiarFdvSql(A.id), 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    recusaConfig(copiarFdvSql(B.id), 'MXI01', /cadastre a credencial do FDV antes/);
    expect(auditoriaCopia(A.id).length).toBe(antes);
    expect(auditoriaCopia(B.id)).toEqual([]);
  });

  it('(l) reexecutar a 0095 não muda nada', () => {
    const retrato = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT 'e' AS t, id, chave_cifrada IS NOT NULL AS c FROM cadastros.entrada_credencial
         UNION ALL SELECT 'f', id, chave_cifrada IS NOT NULL FROM integracao_fdv.credencial ORDER BY 1, 2`,
      );
    const antes = retrato();
    executar(banco.conexao, lerMigracao());
    expect(retrato()).toEqual(antes);
  });
});

function lerMigracao(): string {
  return readFileSync(MIGRACAO, 'utf8');
}
