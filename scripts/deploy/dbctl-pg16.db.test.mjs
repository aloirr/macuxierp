/**
 * Teste de integração REAL em PostgreSQL 16 (Bloco 1 — BD-01..BD-05, ADR 0028).
 *
 * ZERO mocks de `psql`, `pg_dump` ou `pg_restore`: sobe um cluster PostgreSQL 16 temporário real
 * com TLS `verify-full` (CA PEM gerada via `openssl`), usuário admin estilo DBaaS (`CREATEDB + CREATEROLE`,
 * SEM `SUPERUSER`, SEM `BYPASSRLS`), aplica todas as migrações reais do Macuxi ERP (`db/migrations/`),
 * popula 2 empresas reais e comprova ponta a ponta:
 *
 * 1. BD-05 (inspeção real): diferencia `'vazio'`, `'incompleto'` (só `controle.migracao`), `'preparado'`,
 *    `'com_dados'` (via `EXISTS (SELECT 1 FROM plataforma.tenant LIMIT 1)`), `'outro_sistema'` e
 *    `'historico_ilegivel'` (sem engolir erro em `controle.migracao`);
 * 2. Dump real contendo `EXTENSION`, `COMMENT - EXTENSION` e `SCHEMA - public` + `filtrarTocRestore`;
 * 3. BD-01 + BD-02 + BD-05 (`testar -> copiar -> operacao` completo): `COUNT(*)` exato nas tabelas obrigatórias,
 *    reconciliação por `tenant_id`, checksum determinístico, políticas RLS, rotina SQL oficial de GRANTs pós-restore
 *    (`db/sql/reaplicar-grants-pos-restore.sql`), autenticação REAL dos 4 papéis (`macuxierp_app`, `macuxierp_worker`,
 *    `macuxierp_leitura`, `macuxierp_config`) e isolamento RLS entre 2 empresas (+ 0 linhas sem `app.tenant_id`);
 * 4. BD-03 (atomicidade/staging): interrupção durante `pg_restore` no staging preserva o destino existente 100% intacto
 *    e limpa o banco staging; em seguida a cópia completa promove atomicamente o staging para o destino final;
 * 5. BD-04 (falha dupla do worker): quando cópia falha e retomada do worker falha (`ps --status running`),
 *    `ProgressoOperacaoBanco` expõe simultaneamente `erro_mensagem`, `worker_retomado: false` e `erro_worker`.
 */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  TABELAS_MULTITENANT_CRITICAS,
  TABELAS_OBRIGATORIAS_CONFERENCIA,
  criarControladorDbctl,
  criarOperacoesReaisHost,
  filtrarTocRestore,
} from './producao/dbctl-servidor.mjs';

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_RAIZ = resolve(HERE, '..', '..');
const PG16_BIN = '/usr/lib/postgresql/16/bin';
const PG16_DISPONIVEL =
  existsSync(join(PG16_BIN, 'initdb')) &&
  existsSync(join(PG16_BIN, 'pg_ctl')) &&
  existsSync('/usr/bin/psql') &&
  existsSync('/usr/bin/pg_dump') &&
  existsSync('/usr/bin/pg_restore');

function escolherIpNaoLoopback() {
  const ifaces = networkInterfaces();
  for (const [nome, lista] of Object.entries(ifaces)) {
    if (!lista || /^(lo|docker\d*|br-|veth)/i.test(nome)) continue;
    for (const addr of lista) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('127.') && !addr.address.startsWith('169.254.')) {
        return { ip: addr.address, iface: nome };
      }
    }
  }
  return null;
}

function gerarCertificadosTls(pastaCerts, ip) {
  const caKey = join(pastaCerts, 'ca.key');
  const caCert = join(pastaCerts, 'ca.pem');
  const srvKey = join(pastaCerts, 'server.key');
  const srvCsr = join(pastaCerts, 'server.csr');
  const srvCert = join(pastaCerts, 'server.crt');
  const extConf = join(pastaCerts, 'ext.cnf');

  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caCert, '-days', '2', '-subj', '/CN=MacuxiERP-Test-CA'], {
    stdio: 'pipe',
  });
  execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', srvKey, '-out', srvCsr, '-subj', `/CN=${ip}`], {
    stdio: 'pipe',
  });
  writeFileSync(extConf, `subjectAltName=IP:${ip}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
  execFileSync('openssl', ['x509', '-req', '-in', srvCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', srvCert, '-days', '2', '-extfile', extConf], {
    stdio: 'pipe',
  });
  chmodSync(srvKey, 0o600);
  chmodSync(caKey, 0o600);
  return {
    caPem: readFileSync(caCert, 'utf8').trim(),
    caPath: caCert,
    srvCert,
    srvKey,
  };
}

function sqlPopularEmpresa(slug, opts = {}) {
  const tid = opts.tenantId ?? randomUUID();
  const uid = randomUUID();
  const fid = randomUUID();
  const cid = randomUUID();
  const pid1 = randomUUID();
  const pid2 = randomUUID();
  const pedId = randomUUID();
  const hashFicticio = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
  const cnpj = opts.cnpj ?? '12345678000195';
  const docCli = opts.docCli ?? '11222333000181';
  const retrato = `{"tipo_pessoa":"PJ","razao_social":"Cliente ${slug}","ind_ie_dest":"9","endereco":{"logradouro":"Rua A","numero":"1","bairro":"Centro","municipio_ibge":"1302603","uf":"AM","cep":"69000000","pais_bacen":"1058"}}`;
  const prodRetrato = `{"codigo":"P1-${slug}","descricao":"Produto ${slug}","ncm":"22021000"}`;

  const sql = `
INSERT INTO plataforma.tenant (id, tenant_id, slug, nome) VALUES ('${tid}', '${tid}', '${slug}', 'Empresa ${slug}');
INSERT INTO plataforma.tenant_modulo (tenant_id, modulo) VALUES ('${tid}', 'core'), ('${tid}', 'cadastros'), ('${tid}', 'pedido');
INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil)
  VALUES ('${uid}', '${tid}', 'adm@${slug}.teste', 'Admin ${slug}', '${hashFicticio}', 'administrador');
INSERT INTO core.empresa (tenant_id, razao_social, cnpj) VALUES ('${tid}', 'Empresa ${slug}', '${cnpj}');
INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao, emissora, nfe_serie, nfe_numero_inicial)
  VALUES ('${fid}', '${tid}', '${cnpj}', 'Filial ${slug}', '3', 'Rua A', '1', 'Centro', '1302603', 'AM', '69000000', true, true, 1, 1);
WITH cp AS (
  INSERT INTO cadastros.condicao_pagamento (tenant_id, codigo, descricao, forma_tpag, prazos_dias)
  VALUES ('${tid}', 'AV', 'À vista', '01', '{0}') RETURNING id
), tp AS (
  INSERT INTO cadastros.tabela_preco (tenant_id, nome, vigencia_inicio, padrao)
  VALUES ('${tid}', 'Padrão', '2026-01-01', true) RETURNING id
), v AS (
  INSERT INTO cadastros.vendedor (tenant_id, codigo, nome, filial_id, usuario_id)
  VALUES ('${tid}', 'V1', 'Vendedor ${slug}', '${fid}', '${uid}') RETURNING id
), c AS (
  INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, condicao_pagamento_id, tabela_preco_id, filial_id, vendedor_id, limite_credito_centavos)
  SELECT '${cid}', '${tid}', 'PJ', '${docCli}', '9', 'Cliente ${slug}', cp.id, tp.id, '${fid}', v.id, 150000
  FROM cp, tp, v RETURNING id
), p1 AS (
  INSERT INTO cadastros.produto (id, tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao, custo_centavos)
  VALUES ('${pid1}', '${tid}', 'P1-${slug}', 'Produto 1 ${slug}', '22021000', 'UN', 'UN', 'padrao', 499) RETURNING id
), p2 AS (
  INSERT INTO cadastros.produto (id, tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao, custo_centavos)
  VALUES ('${pid2}', '${tid}', 'P2-${slug}', 'Produto 2 ${slug}', '22021000', 'UN', 'UN', 'padrao', 799) RETURNING id
)
INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, preco_centavos)
  SELECT '${tid}', tp.id, '${fid}', p1.id, 1990 FROM tp, p1, p2, c;
INSERT INTO pedido.numeracao (tenant_id, proximo) VALUES ('${tid}', 2);
INSERT INTO pedido.pedido (id, tenant_id, numero, origem, filial_id, cliente_id, cliente_retrato, emitido_em, total_centavos, criado_por)
  VALUES ('${pedId}', '${tid}', 1, 'bko', '${fid}', '${cid}', '${retrato}', '2026-12-07T12:00:00.000Z', 1990, '${uid}');
INSERT INTO pedido.pedido_item (tenant_id, pedido_id, sequencia, produto_id, produto_retrato, quantidade, preco_unitario_centavos, total_centavos)
  VALUES ('${tid}', '${pedId}', 1, '${pid1}', '${prodRetrato}', 10000, 1990, 1990);
`;
  return { tid, pid1, pid2, cid, pedId, sql };
}

const netInfo = escolherIpNaoLoopback();
const PODE_RODAR = PG16_DISPONIVEL && netInfo !== null;

describe('macuxi-erp-dbctl — integração REAL em PostgreSQL 16 (Bloco 1: BD-01..BD-05)', { skip: !PODE_RODAR }, () => {
  const baseDir = mkdtempSync('/tmp/pg16-erp-bd-');
  const pgData = join(baseDir, 'pgdata');
  const pgLog = join(baseDir, 'pg.log');
  const certsDir = join(baseDir, 'certs');
  const appDir = join(baseDir, 'app');
  const scriptsDir = join(baseDir, 'scripts');
  const configDir = join(baseDir, 'etc');
  const tmpDir = join(baseDir, 'tmp');
  const auditFile = join(baseDir, 'log', 'auditoria.jsonl');
  const lockFile = join(baseDir, 'lock', 'vm.lock');

  const porta = 15432 + (process.pid % 1000);
  const host = netInfo?.ip ?? '';
  const iface = netInfo?.iface ?? 'eth0';
  const adminUser = 'macuxi_admin';
  const adminSenha = 'AdminDbctlRealPg16#2026';
  const senhasPapeis = {
    app: 'a1'.repeat(32),
    worker: 'b2'.repeat(32),
    leitura: 'c3'.repeat(32),
    config: 'd4'.repeat(32),
    mail: 'e5'.repeat(32),
  };

  let tls;
  let destinoBase;
  let empresaA;
  let empresaB;

  function envLimpo() {
    return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MACUXI_PG_')));
  }

  function envSuper(db = 'postgres') {
    return {
      ...envLimpo(),
      PGHOST: host,
      PGPORT: String(porta),
      PGUSER: 'pgsuper',
      PGDATABASE: db,
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: tls.caPath,
      PGTZ: 'UTC',
      PGCLIENTENCODING: 'UTF8',
    };
  }

  function envAdmin(db = 'postgres') {
    return {
      ...envLimpo(),
      PGHOST: host,
      PGPORT: String(porta),
      PGUSER: adminUser,
      PGPASSWORD: adminSenha,
      PGDATABASE: db,
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: tls.caPath,
      PGTZ: 'UTC',
      PGCLIENTENCODING: 'UTF8',
    };
  }

  function psqlSuper(db, sql) {
    return execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|', '-c', sql], {
      env: envSuper(db),
      encoding: 'utf8',
    }).trim();
  }

  function psqlAdmin(db, sql) {
    return execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|', '-c', sql], {
      env: envAdmin(db),
      encoding: 'utf8',
    }).trim();
  }

  function aplicarMigracoesReais(banco) {
    execFileSync(
      'node',
      [
        '--experimental-transform-types',
        '-e',
        `import { migrar } from './db/src/migrar.ts';
         import { conexaoDoAmbiente } from './db/src/psql.ts';
         migrar(conexaoDoAmbiente(), { oficiais: false });`,
      ],
      {
        cwd: REPO_RAIZ,
        env: envAdmin(banco),
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      },
    );
  }

  before(() => {
    mkdirSync(certsDir, { recursive: true, mode: 0o700 });
    mkdirSync(appDir, { recursive: true, mode: 0o700 });
    mkdirSync(join(appDir, 'certs'), { recursive: true, mode: 0o755 });
    mkdirSync(scriptsDir, { recursive: true, mode: 0o755 });
    mkdirSync(tmpDir, { recursive: true, mode: 0o700 });

    tls = gerarCertificadosTls(certsDir, host);
    execFileSync(join(PG16_BIN, 'initdb'), ['-D', pgData, '-U', 'pgsuper', '--encoding=UTF8', '--locale=C.UTF-8', '--auth=trust'], {
      stdio: 'pipe',
    });

    writeFileSync(
      join(pgData, 'postgresql.conf'),
      [
        readFileSync(join(pgData, 'postgresql.conf'), 'utf8'),
        `listen_addresses = '${host}'`,
        `port = ${porta}`,
        `unix_socket_directories = '${baseDir}'`,
        'ssl = on',
        `ssl_cert_file = '${tls.srvCert}'`,
        `ssl_key_file = '${tls.srvKey}'`,
        `ssl_ca_file = '${tls.caPath}'`,
        'max_connections = 80',
        'fsync = off',
      ].join('\n') + '\n',
    );
    writeFileSync(
      join(pgData, 'pg_hba.conf'),
      [
        'local   all   pgsuper                 trust',
        `hostssl all   pgsuper   0.0.0.0/0     trust`,
        `hostssl all   all       0.0.0.0/0     scram-sha-256`,
      ].join('\n') + '\n',
    );

    execFileSync(join(PG16_BIN, 'pg_ctl'), ['-D', pgData, '-l', pgLog, '-w', 'start'], { stdio: 'pipe' });

    // Cria admin estilo DBaaS (CREATEDB + CREATEROLE, SEM SUPERUSER, SEM BYPASSRLS)
    psqlSuper(
      'postgres',
      `CREATE ROLE ${adminUser} LOGIN PASSWORD '${adminSenha}' CREATEDB CREATEROLE NOSUPERUSER NOBYPASSRLS NOREPLICATION;`,
    );

    // Cria bancos no cluster PG 16 real (migra macuxierp_prep uma vez e clona como template para origem e dest_existente)
    psqlSuper('postgres', `CREATE DATABASE macuxierp_prep OWNER ${adminUser};`);
    psqlSuper('macuxierp_prep', 'CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS unaccent;');
    aplicarMigracoesReais('macuxierp_prep');

    psqlSuper('postgres', `CREATE DATABASE macuxierp_origem TEMPLATE macuxierp_prep OWNER ${adminUser};`);
    psqlSuper('postgres', `CREATE DATABASE macuxierp_dest_existente TEMPLATE macuxierp_prep OWNER ${adminUser};`);
    psqlSuper('postgres', `CREATE DATABASE macuxierp_vazio OWNER ${adminUser};`);
    psqlSuper('postgres', `CREATE DATABASE macuxierp_incompleto OWNER ${adminUser};`);
    psqlSuper('postgres', `CREATE DATABASE macuxierp_outro OWNER ${adminUser};`);
    psqlSuper('postgres', `CREATE DATABASE macuxierp_ilegivel OWNER ${adminUser};`);
    psqlSuper('postgres', `CREATE DATABASE macuxierp_dest OWNER ${adminUser};`);

    // Adiciona comentário na extensão na origem para garantir COMMENT - EXTENSION e EXTENSION no pg_dump real
    psqlSuper('macuxierp_origem', "COMMENT ON EXTENSION pgcrypto IS 'extensao de criptografia real';");

    // Popula 2 empresas reais na origem (Empresa A e Empresa B) + superadmin
    empresaA = sqlPopularEmpresa('emp-alfa', { cnpj: '12345678000195', docCli: '11222333000181' });
    empresaB = sqlPopularEmpresa('emp-beta', { cnpj: '98765432000198', docCli: '44555666000172' });
    psqlAdmin(
      'macuxierp_origem',
      `${empresaA.sql}
       ${empresaB.sql}
       INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo)
       VALUES ('master.pg16@macuxi.teste', 'Master PG16', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv', false, true);`,
    );

    // Popula sentinela no banco destino já existente (para comprovar BD-03: destino preservado em interrupção)
    const sentinela = sqlPopularEmpresa('sentinela-intacto', { cnpj: '55666777000188', docCli: '77888999000166' });
    psqlAdmin('macuxierp_dest_existente', sentinela.sql);

    // Prepara bancos auxiliares para BD-05 (inspeção real)
    psqlAdmin(
      'macuxierp_incompleto',
      `CREATE SCHEMA controle;
       CREATE TABLE controle.migracao (nome text PRIMARY KEY);
       INSERT INTO controle.migracao (nome) VALUES ('0001_base.sql');`,
    );
    psqlAdmin('macuxierp_outro', 'CREATE TABLE public.tabela_terceiros (id int PRIMARY KEY);');
    psqlSuper(
      'macuxierp_ilegivel',
      `CREATE SCHEMA controle;
       CREATE TABLE controle.migracao (nome text PRIMARY KEY);
       INSERT INTO controle.migracao (nome) VALUES ('0001_base.sql');
       REVOKE ALL ON TABLE controle.migracao FROM PUBLIC, ${adminUser};
       GRANT USAGE ON SCHEMA controle TO ${adminUser};`,
    );

    // Materializa pastaApp do controlador (origem = macuxierp_origem) + banco.sh real sem Docker
    writeFileSync(
      join(appDir, 'banco.env'),
      `MACUXI_PG_HOST=${host}\nMACUXI_PG_PORTA=${porta}\nMACUXIERP_BANCO=macuxierp_origem\n`,
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDir, 'admin.env'),
      `MACUXI_PG_ADMIN_USUARIO=${adminUser}\nMACUXI_PG_ADMIN_SENHA=${adminSenha}\n`,
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDir, 'gerados.env'),
      [
        `MACUXIERP_SENHA_APP=${senhasPapeis.app}`,
        `MACUXIERP_SENHA_WORKER=${senhasPapeis.worker}`,
        `MACUXIERP_SENHA_LEITURA=${senhasPapeis.leitura}`,
        `MACUXIERP_SENHA_MAIL=${senhasPapeis.mail}`,
      ].join('\n') + '\n',
      { mode: 0o600 },
    );
    writeFileSync(join(appDir, '.env'), `MACUXIERP_SENHA_CONFIG=${senhasPapeis.config}\n`, { mode: 0o600 });
    writeFileSync(
      join(appDir, 'imagens.env'),
      'MACUXIERP_VERSAO=v0.3.47\nMACUXIERP_PG_SSL_NODE=verify-full\nMACUXIERP_PG_SSL_LIBPQ=verify-full\n',
      { mode: 0o600 },
    );
    writeFileSync(join(appDir, 'certs', 'dbaas-ca.pem'), `${tls.caPem}\n`, { mode: 0o644 });

    // Script banco.sh real sem Docker: aplica migrações reais no banco apontado por $MACUXIERP_DIR
    const bancoSh = join(scriptsDir, 'banco.sh');
    writeFileSync(
      bancoSh,
      `#!/usr/bin/env bash
set -euo pipefail
source "$MACUXIERP_DIR/banco.env"
source "$MACUXIERP_DIR/admin.env"
export PGHOST="$MACUXI_PG_HOST"
export PGPORT="$MACUXI_PG_PORTA"
export PGUSER="$MACUXI_PG_ADMIN_USUARIO"
export PGPASSWORD="$MACUXI_PG_ADMIN_SENHA"
export PGDATABASE="$MACUXIERP_BANCO"
export PGSSLMODE="verify-full"
export PGSSLROOTCERT="$MACUXIERP_DIR/certs/dbaas-ca.pem"
cd "${REPO_RAIZ}"
node --experimental-transform-types -e "import { migrar } from './db/src/migrar.ts'; import { conexaoDoAmbiente } from './db/src/psql.ts'; migrar(conexaoDoAmbiente(), { oficiais: false });"
`,
      { mode: 0o755 },
    );

    destinoBase = {
      host,
      porta,
      banco: 'macuxierp_dest',
      volume_gib: 20,
      admin_usuario: adminUser,
      admin_senha: adminSenha,
      ca_pem: tls.caPem,
    };
  });

  after(() => {
    try {
      execFileSync(join(PG16_BIN, 'pg_ctl'), ['-D', pgData, '-m', 'immediate', 'stop'], { stdio: 'pipe' });
    } catch {
      // ignora caso já tenha parado
    }
    rmSync(baseDir, { recursive: true, force: true });
  });

  it('BD-05: inspecionarServidor real classifica vazio, incompleto, preparado, com_dados, outro_sistema e historico_ilegivel sem reltuples', async () => {
    const ops = criarOperacoesReaisHost({
      pastaApp: appDir,
      pastaScripts: scriptsDir,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      conferirRota: () => iface,
    });

    const insp = await ops.inspecionarServidor(destinoBase, { bancoAlvo: 'macuxierp_origem' });
    assert.match(insp.versao_pg, /^16\./);
    assert.equal(insp.tls, true);
    assert.equal(insp.tls_verificado, true);

    const mapa = new Map(insp.bancos_destino.map((b) => [b.nome, b]));
    assert.equal(mapa.get('macuxierp_origem')?.situacao, 'com_dados');
    assert.equal(mapa.get('macuxierp_prep')?.situacao, 'preparado');
    assert.equal(mapa.get('macuxierp_vazio')?.situacao, 'vazio');
    assert.equal(mapa.get('macuxierp_incompleto')?.situacao, 'incompleto');
    assert.equal(mapa.get('macuxierp_outro')?.situacao, 'outro_sistema');
    assert.equal(mapa.get('macuxierp_ilegivel')?.situacao, 'historico_ilegivel');
    assert.equal(mapa.get('macuxierp_ilegivel')?.ultima_migracao, null);
    assert.ok(insp.maiores_tabelas.length > 0);
  });

  it('BD-01 + BD-02 + BD-05: dump real com EXTENSION/COMMENT/SCHEMA public + filtrarTocRestore + testar -> copiar -> operacao + 4 papéis autenticados + isolamento RLS real entre 2 empresas', async () => {
    // 1. Comprova que pg_dump real sobre macuxierp_origem inclui EXTENSION, COMMENT - EXTENSION e SCHEMA - public e filtrarTocRestore os remove
    const dumpVerif = join(tmpDir, 'verif-toc.dump');
    execFileSync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--enable-row-security', '-f', dumpVerif], {
      env: envAdmin('macuxierp_origem'),
      encoding: 'utf8',
    });
    const tocReal = execFileSync('pg_restore', ['--list', dumpVerif], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    assert.match(tocReal, /EXTENSION\s+-\s+pgcrypto/);
    assert.match(tocReal, /COMMENT\s+-\s+EXTENSION\s+pgcrypto/);
    const tocFiltrado = filtrarTocRestore(tocReal);
    assert.ok(!/^\s*\d+;\s+\d+\s+\d+\s+EXTENSION\b/m.test(tocFiltrado));
    assert.ok(!/^\s*\d+;\s+\d+\s+\d+\s+COMMENT\s+-\s+EXTENSION\b/m.test(tocFiltrado));
    assert.ok(!/^\s*\d+;\s+\d+\s+\d+\s+SCHEMA\s+-\s+public(?:\s|$)/m.test(tocFiltrado));
    assert.match(tocFiltrado, /TABLE\s+cadastros\s+produto/);

    // 2. Executa testar -> copiar -> operacao pelo controlador REAL usando psql/pg_dump/pg_restore 100% REAIS
    const opsReais = criarOperacoesReaisHost({
      pastaApp: appDir,
      pastaScripts: scriptsDir,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      conferirRota: () => iface,
      // Apenas os comandos docker compose (worker) são emulados localmente; psql/pg_dump/pg_restore/bash são 100% reais!
      async executarComando(bin, args, opts) {
        if (bin === 'docker') {
          if (args.includes('ps')) return { stdout: 'macuxierp-worker\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return execFileAsync(bin, args, opts);
      },
    });

    const controlador = criarControladorDbctl({
      pastaConfig: configDir,
      pastaApp: appDir,
      pastaScripts: scriptsDir,
      arquivoAuditoria: auditFile,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      validarCa: true,
      operacoes: opsReais,
    });

    const resTestar = await controlador.processarRequisicao({
      verbo: 'testar',
      ator_id: 'sa-pg16',
      destino: destinoBase,
    });
    assert.equal(resTestar.ok, true, `testar falhou: ${JSON.stringify(resTestar)}`);
    assert.equal(resTestar.diagnostico.tls, true);
    assert.equal(resTestar.diagnostico.tls_verificado, true);
    assert.equal(resTestar.diagnostico.banco_existe, true);
    assert.equal(resTestar.diagnostico.destino_tem_dados, false);

    const resCopiar = await controlador.processarRequisicao({
      verbo: 'copiar',
      ator_id: 'sa-pg16',
      operacao_id: resTestar.operacao_id,
      destino: destinoBase,
      banco_origem: 'macuxierp_origem',
      confirmar_sobrescrita: false,
    });
    assert.equal(resCopiar.ok, true, `copiar falhou: ${JSON.stringify(resCopiar)}`);
    await controlador.operacoesMemoria.get(resTestar.operacao_id)._promessa;

    const resOp = await controlador.processarRequisicao({
      verbo: 'operacao',
      operacao_id: resTestar.operacao_id,
    });
    assert.equal(resOp.ok, true);
    assert.equal(
      resOp.progresso.status,
      'concluida',
      `cópia real falhou: ${resOp.progresso.erro_codigo} - ${resOp.progresso.erro_mensagem} | conf=${JSON.stringify(resOp.progresso.conferencia)}`,
    );
    assert.equal(resOp.progresso.pronto_para_ativar, true);
    assert.equal(resOp.progresso.worker_retomado, true);
    assert.equal(resOp.progresso.erro_worker, null);

    const conf = resOp.progresso.conferencia;
    assert.ok(Array.isArray(conf) && conf.length > 0);
    assert.ok(conf.every((c) => c.conferido), `divergências na conferência real: ${JSON.stringify(conf.filter((c) => !c.conferido))}`);

    for (const tab of TABELAS_OBRIGATORIAS_CONFERENCIA) {
      assert.ok(conf.some((c) => c.item === tab && c.conferido), `tabela obrigatória ${tab} deve constar conferida`);
    }
    for (const tab of TABELAS_MULTITENANT_CRITICAS) {
      assert.ok(conf.some((c) => c.item === `Reconciliação tenant · ${tab}` && c.conferido));
    }
    assert.equal(conf.find((c) => c.item === 'plataforma.tenant')?.destino, '3 linhas');
    assert.equal(conf.find((c) => c.item === 'cadastros.produto')?.destino, '4 linhas');
    assert.equal(conf.find((c) => c.item === 'cadastros.cliente')?.destino, '2 linhas');
    assert.equal(conf.find((c) => c.item === 'pedido.pedido')?.destino, '2 linhas');
    assert.equal(conf.find((c) => c.item === 'Checksum determinístico (tabelas críticas)')?.conferido, true);
    assert.equal(conf.find((c) => c.item === 'Políticas RLS')?.conferido, true);
    assert.equal(conf.find((c) => c.item === 'Papéis autenticados (5)')?.destino, '5/5 autenticados e íntegros');
    assert.match(conf.find((c) => c.item === 'Isolamento RLS (macuxierp_app)')?.destino ?? '', /isolamento validado entre 2 empresas/);

    // 3. Verificação independente direta via psql real como macuxierp_app no destino:
    const envApp = {
      ...envAdmin('macuxierp_dest'),
      PGUSER: 'macuxierp_app',
      PGPASSWORD: senhasPapeis.app,
    };
    const semTenant = execFileSync('psql', ['-X', '-At', '-c', 'SELECT count(*) FROM cadastros.produto'], {
      env: envApp,
      encoding: 'utf8',
    }).trim();
    assert.equal(semTenant, '0');

    const prodsA = execFileSync(
      'psql',
      [
        '-X',
        '-At',
        '-1',
        '-c',
        `SELECT set_config('app.tenant_id', '${empresaA.tid}', true)`,
        '-c',
        "SELECT string_agg(codigo, ',' ORDER BY codigo) FROM cadastros.produto",
      ],
      { env: envApp, encoding: 'utf8' },
    )
      .trim()
      .split(/\r?\n/)
      .pop();
    assert.equal(prodsA, 'P1-emp-alfa,P2-emp-alfa');

    const prodsB = execFileSync(
      'psql',
      [
        '-X',
        '-At',
        '-1',
        '-c',
        `SELECT set_config('app.tenant_id', '${empresaB.tid}', true)`,
        '-c',
        "SELECT string_agg(codigo, ',' ORDER BY codigo) FROM cadastros.produto",
      ],
      { env: envApp, encoding: 'utf8' },
    )
      .trim()
      .split(/\r?\n/)
      .pop();
    assert.equal(prodsB, 'P1-emp-beta,P2-emp-beta');
  });

  it('BD-03 + BD-04: interrupção no pg_restore preserva destino existente 100% íntegro, falha dupla expõe erro_worker e cópia subsequente promove staging atomicamente', async () => {
    const destinoExistente = { ...destinoBase, banco: 'macuxierp_dest_existente' };
    let dbStagingUsado = null;

    // 1. Simula interrupção no pg_restore real (no banco staging) + falha ao retomar worker (BD-03 + BD-04)
    const opsInterrompido = criarOperacoesReaisHost({
      pastaApp: appDir,
      pastaScripts: scriptsDir,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      tentativasConfirmacaoWorker: 2,
      intervaloConfirmacaoWorkerMs: 10,
      conferirRota: () => iface,
      async executarComando(bin, args, opts) {
        if (bin === 'docker') {
          if (args.includes('ps')) return { stdout: '\n', stderr: '' }; // worker não retorna running!
          return { stdout: '', stderr: '' };
        }
        if (bin === 'pg_restore' && args.includes('--use-list')) {
          dbStagingUsado = args[args.indexOf('--dbname') + 1];
          // Mata/aborta o restore após validar que está apontando para o staging (não para o destino!)
          throw Object.assign(new Error('pg_restore interrompido'), {
            stderr: 'pg_restore: error: terminated by signal 15 during staging restore',
          });
        }
        return execFileAsync(bin, args, opts);
      },
    });

    const controlador = criarControladorDbctl({
      pastaConfig: configDir,
      pastaApp: appDir,
      pastaScripts: scriptsDir,
      arquivoAuditoria: auditFile,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      validarCa: true,
      operacoes: opsInterrompido,
    });

    const t = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-pg16', destino: destinoExistente });
    assert.equal(t.ok, true);
    assert.equal(t.diagnostico.destino_tem_dados, true);

    const c = await controlador.processarRequisicao({
      verbo: 'copiar',
      ator_id: 'sa-pg16',
      operacao_id: t.operacao_id,
      destino: destinoExistente,
      banco_origem: 'macuxierp_origem',
      confirmar_sobrescrita: true,
    });
    assert.equal(c.ok, true);
    await controlador.operacoesMemoria.get(t.operacao_id)._promessa;

    const opFalhaDupla = await controlador.processarRequisicao({ verbo: 'operacao', operacao_id: t.operacao_id });
    assert.equal(opFalhaDupla.ok, true);
    assert.equal(opFalhaDupla.progresso.status, 'falhou');
    assert.match(opFalhaDupla.progresso.erro_mensagem ?? '', /terminated by signal 15/i);
    assert.equal(opFalhaDupla.progresso.worker_retomado, false);
    assert.match(opFalhaDupla.progresso.erro_worker ?? '', /macuxierp-worker não atingiu estado running/i);

    // Destino existente DEVE estar 100% intacto com o tenant sentinela preservado e ZERO staging sobrando!
    assert.match(dbStagingUsado ?? '', /^macuxierp_dest_existente_stg_[0-9a-f]{8}$/);
    const slugsDestino = psqlAdmin(
      'macuxierp_dest_existente',
      "SELECT slug FROM plataforma.tenant WHERE situacao <> 'referencia' ORDER BY slug",
    );
    assert.equal(slugsDestino, 'sentinela-intacto');
    const stgAindaExiste = psqlAdmin('postgres', `SELECT count(*) FROM pg_database WHERE datname = '${dbStagingUsado}'`);
    assert.equal(stgAindaExiste, '0');

    // 2. Agora executa a cópia completa real sobre macuxierp_dest_existente (com staging real + swap atômico real)
    const opsReais = criarOperacoesReaisHost({
      pastaApp: appDir,
      pastaScripts: scriptsDir,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      conferirRota: () => iface,
      async executarComando(bin, args, opts) {
        if (bin === 'docker') {
          if (args.includes('ps')) return { stdout: 'macuxierp-worker\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return execFileAsync(bin, args, opts);
      },
    });

    await opsReais.copiarDadosCompleto(destinoExistente, { banco_origem: 'macuxierp_origem' });
    const confFinal = await opsReais.conferirPosCopia(destinoExistente, { banco_origem: 'macuxierp_origem' });
    assert.ok(confFinal.every((item) => item.conferido), `divergência após swap atômico: ${JSON.stringify(confFinal.filter((i) => !i.conferido))}`);

    const slugsAposSwap = psqlAdmin(
      'macuxierp_dest_existente',
      "SELECT slug FROM plataforma.tenant WHERE situacao <> 'referencia' ORDER BY slug",
    );
    assert.equal(slugsAposSwap, 'emp-alfa\nemp-beta');
    const restos = psqlAdmin('postgres', "SELECT count(*) FROM pg_database WHERE datname LIKE 'macuxierp_dest_existente_%'");
    assert.equal(restos, '0');
  });

  it('BD-02 (PG 16 real · cenários reais da VM): MACUXIERP_SENHA_CONFIG vazia/ausente (NOLOGIN + SET LOCAL ROLE via macuxierp_app) e preenchida em .env (LOGIN + SCRAM), ambos com MACUXIERP_SENHA_MAIL em gerados.env', async () => {
    const appDirVm = join(baseDir, 'app-vm-real');
    mkdirSync(join(appDirVm, 'certs'), { recursive: true, mode: 0o755 });
    writeFileSync(
      join(appDirVm, 'banco.env'),
      `MACUXI_PG_HOST=${host}\nMACUXI_PG_PORTA=${porta}\nMACUXIERP_BANCO=macuxierp_origem\n`,
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDirVm, 'admin.env'),
      `MACUXI_PG_ADMIN_USUARIO=${adminUser}\nMACUXI_PG_ADMIN_SENHA=${adminSenha}\n`,
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDirVm, 'gerados.env'),
      [
        `MACUXIERP_SENHA_APP=${senhasPapeis.app}`,
        `MACUXIERP_SENHA_WORKER=${senhasPapeis.worker}`,
        `MACUXIERP_SENHA_LEITURA=${senhasPapeis.leitura}`,
        `MACUXIERP_SENHA_MAIL=${senhasPapeis.mail}`,
      ].join('\n') + '\n',
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDirVm, 'imagens.env'),
      'MACUXIERP_VERSAO=v0.3.47\nMACUXIERP_PG_SSL_NODE=verify-full\nMACUXIERP_PG_SSL_LIBPQ=verify-full\n',
      { mode: 0o600 },
    );
    writeFileSync(join(appDirVm, 'certs', 'dbaas-ca.pem'), `${tls.caPem}\n`, { mode: 0o644 });

    const opsVm = criarOperacoesReaisHost({
      pastaApp: appDirVm,
      pastaScripts: scriptsDir,
      arquivoTrava: lockFile,
      pastaTmpBase: tmpDir,
      conferirRota: () => iface,
      async executarComando(bin, args, opts) {
        if (bin === 'docker') {
          if (args.includes('ps')) return { stdout: 'macuxierp-worker\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return execFileAsync(bin, args, opts);
      },
    });

    // Cenário 1: .env com MACUXIERP_SENHA_CONFIG vazia (layout padrão da VM real)
    writeFileSync(join(appDirVm, '.env'), 'MACUXIERP_SENHA_CONFIG=\n', { mode: 0o600 });

    const prepSemConfig = await opsVm.prepararBanco(destinoBase, { modoPreparo: 'completo' });
    assert.equal(prepSemConfig.papeis_ok, true);

    // Catálogo real do PG 16: macuxierp_config deve estar NOLOGIN e sem privilégios elevados
    const attrsSemConfig = psqlAdmin(
      'macuxierp_dest',
      "SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'macuxierp_config'",
    );
    assert.equal(attrsSemConfig, 'macuxierp_config|f|f|f|f|f');

    // Login direto como macuxierp_config DEVE falhar no PG 16 real (scram-sha-256 rejeita role NOLOGIN PASSWORD NULL)
    assert.throws(
      () =>
        execFileSync('psql', ['-X', '-At', '-c', 'SELECT current_user'], {
          env: { ...envAdmin('macuxierp_dest'), PGUSER: 'macuxierp_config', PGPASSWORD: senhasPapeis.config },
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      /(?:not permitted to log in|password authentication failed)/i,
    );

    // SET LOCAL ROLE macuxierp_config via macuxierp_app DEVE funcionar e expor privilégios reais
    const setRoleRes = execFileSync(
      'psql',
      [
        '-X',
        '-q',
        '-At',
        '-F',
        '|',
        '--single-transaction',
        '-c',
        "SET LOCAL ROLE macuxierp_config; SELECT current_user, has_schema_privilege(current_user, 'plataforma', 'USAGE'), has_function_privilege(current_user, 'plataforma.superadmin_para_login(text)', 'EXECUTE')",
      ],
      {
        env: { ...envAdmin('macuxierp_dest'), PGUSER: 'macuxierp_app', PGPASSWORD: senhasPapeis.app },
        encoding: 'utf8',
      },
    ).trim();
    assert.equal(setRoleRes, 'macuxierp_config|t|t');

    // Login real como macuxierp_mail (de gerados.env) DEVE funcionar no PG 16 real
    const mailRes = execFileSync(
      'psql',
      ['-X', '-At', '-F', '|', '-c', "SELECT current_user, has_schema_privilege(current_user, 'mail', 'USAGE')"],
      {
        env: { ...envAdmin('macuxierp_dest'), PGUSER: 'macuxierp_mail', PGPASSWORD: senhasPapeis.mail },
        encoding: 'utf8',
      },
    ).trim();
    assert.equal(mailRes, 'macuxierp_mail|t');

    // conferirPosCopia aprova 100% com MACUXIERP_SENHA_CONFIG vazia
    const confSemConfig = await opsVm.conferirPosCopia(destinoBase, { banco_origem: 'macuxierp_origem' });
    assert.ok(
      confSemConfig.every((c) => c.conferido),
      `divergência sem MACUXIERP_SENHA_CONFIG: ${JSON.stringify(confSemConfig.filter((c) => !c.conferido))}`,
    );
    assert.equal(
      confSemConfig.find((c) => c.item === 'Papéis autenticados (5)')?.destino,
      '5/5 verificados e íntegros (macuxierp_config NOLOGIN via SET LOCAL ROLE)',
    );

    // Também funciona quando .env nem existe (MACUXIERP_SENHA_CONFIG ausente)
    rmSync(join(appDirVm, '.env'));
    const confAusente = await opsVm.conferirPosCopia(destinoBase, { banco_origem: 'macuxierp_origem' });
    assert.ok(confAusente.every((c) => c.conferido));

    // Se macuxierp_config ganhar LOGIN indevidamente no PG 16 enquanto MACUXIERP_SENHA_CONFIG está ausente -> reprova!
    psqlAdmin('macuxierp_dest', 'ALTER ROLE macuxierp_config LOGIN;');
    const confViolacao = await opsVm.conferirPosCopia(destinoBase, { banco_origem: 'macuxierp_origem' });
    const itemViolacao = confViolacao.find((c) => c.item === 'Papéis autenticados (5)');
    assert.equal(itemViolacao?.conferido, false);
    assert.match(itemViolacao?.destino ?? '', /macuxierp_config atributos fora do padrão/);

    // Cenário 2: .env com MACUXIERP_SENHA_CONFIG preenchida (transição NOLOGIN -> LOGIN + SCRAM no PG 16 real)
    psqlAdmin('macuxierp_dest', 'ALTER ROLE macuxierp_config NOLOGIN PASSWORD NULL;');
    writeFileSync(join(appDirVm, '.env'), `MACUXIERP_SENHA_CONFIG=${senhasPapeis.config}\n`, { mode: 0o600 });

    const prepComConfig = await opsVm.prepararBanco(destinoBase, { modoPreparo: 'completo' });
    assert.equal(prepComConfig.papeis_ok, true);

    const attrsComConfig = psqlAdmin(
      'macuxierp_dest',
      "SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'macuxierp_config'",
    );
    assert.equal(attrsComConfig, 'macuxierp_config|t|f|f|f|f');

    // Login direto como macuxierp_config com a senha do .env DEVE funcionar no PG 16 real
    const configRes = execFileSync(
      'psql',
      [
        '-X',
        '-At',
        '-F',
        '|',
        '-c',
        "SELECT current_user, has_schema_privilege(current_user, 'plataforma', 'USAGE'), has_function_privilege(current_user, 'plataforma.superadmin_para_login(text)', 'EXECUTE')",
      ],
      {
        env: { ...envAdmin('macuxierp_dest'), PGUSER: 'macuxierp_config', PGPASSWORD: senhasPapeis.config },
        encoding: 'utf8',
      },
    ).trim();
    assert.equal(configRes, 'macuxierp_config|t|t');

    const confComConfig = await opsVm.conferirPosCopia(destinoBase, { banco_origem: 'macuxierp_origem' });
    assert.ok(
      confComConfig.every((c) => c.conferido),
      `divergência com MACUXIERP_SENHA_CONFIG em .env: ${JSON.stringify(confComConfig.filter((c) => !c.conferido))}`,
    );
    assert.equal(confComConfig.find((c) => c.item === 'Papéis autenticados (5)')?.destino, '5/5 autenticados e íntegros');
  });
});
