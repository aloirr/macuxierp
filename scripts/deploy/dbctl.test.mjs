/**
 * Testes do controlador local `macuxi-erp-dbctl` (ADR 0028, RN-BD-02..13):
 * - Cifra AES-256-GCM (AAD por produto, adulteração recusada, materialização atômica 0600);
 * - Anti-SSRF (localhost, 127/8, ::1, link-local, interface docker0 recusados) e validação CA PEM (PRIVATE KEY recusada);
 * - Unix socket real sem TCP, protocolo JSON fechado (verbo desconhecido recusado);
 * - Cópia assíncrona em 4 etapas reais (exigência de confirmar_sobrescrita, conferência origem × destino,
 *   falha segura na etapa 3 retomando worker e preservando banco atual, zero vazamento de senha);
 * - Trava pré-ativar (recusa ativar sem teste/cópia prévia ou com parâmetros alterados);
 * - Rollback automático <= 30 s no ativar + reversão sob demanda (`reverter`) + auditoria local sem senhas.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import {
  AAD_ERP,
  CAMINHO_CHAVE_MESTRA_PADRAO,
  cifrarConfigBanco,
  decifrarConfigBanco,
  garantirChaveMestraDbctl,
  materializarDoCofre,
  resolverCaminhoChaveMestra,
} from './producao/dbctl-cripto.mjs';
import {
  TABELAS_CHECKSUM_CRITICAS,
  TABELAS_MULTITENANT_CRITICAS,
  TABELAS_OBRIGATORIAS_CONFERENCIA,
  criarControladorDbctl,
  criarOperacoesReaisHost,
  diagnosticarErroPsql,
  ehLinhaRuidoDocker,
  filtrarRuidoDocker,
  filtrarTocRestore,
  iniciarServidorUnixDbctl,
  montarSqlSnapshotSuperadmin,
} from './producao/dbctl-servidor.mjs';
import { conferirRotaHost, sanitizarSemSegredos, validarDestino } from './producao/dbctl-validar.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRODUCAO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'producao');
const REPO_RAIZ = resolve(PRODUCAO_DIR, '..', '..', '..');

const raiz = mkdtempSync(join(tmpdir(), 'macuxi-erp-dbctl-test-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

const HOST_ATUAL = 'banco-atual.exemplo.invalid';
const HOST_NOVO = 'banco-novo.exemplo.invalid';

const DESTINO = {
  host: HOST_NOVO,
  porta: 5432,
  banco: 'macuxierp_novo',
  volume_gib: 40,
  admin_usuario: 'macuxi_admin',
  admin_senha: 'SenhaUltraSecretaDbctl99!',
};

const GERADOS_ENV_PADRAO = [
  'MACUXIERP_SENHA_APP=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'MACUXIERP_SENHA_WORKER=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  'MACUXIERP_SENHA_LEITURA=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  'MACUXIERP_SENHA_CONFIG=dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
].join('\n');

function responderPsqlPapeisERlsOk(sql, opts, { configComLogin = true, mailComLogin = false } = {}) {
  const user = opts?.env?.PGUSER;
  if (sql.includes('FROM pg_roles r') && sql.includes('macuxierp_app')) {
    const linhas = [
      'macuxierp_app|t|f|f|f|f',
      `macuxierp_config|${configComLogin ? 't' : 'f'}|f|f|f|f`,
      'macuxierp_leitura|t|f|f|f|f',
      ...(mailComLogin ? ['macuxierp_mail|t|f|f|f|f'] : []),
      'macuxierp_worker|t|f|f|f|f',
    ];
    return { stdout: `${linhas.join('\n')}\n`, stderr: '' };
  }
  if (sql.includes('pg_auth_members')) return { stdout: '\n', stderr: '' };
  if (sql.includes('SET LOCAL ROLE macuxierp_config') && user === 'macuxierp_app') {
    return { stdout: 'macuxierp_config|t|t\n', stderr: '' };
  }
  if (sql.includes('has_schema_privilege') || sql.includes('has_function_privilege')) {
    if (user === 'macuxierp_app') return { stdout: 'macuxierp_app|t|t\n', stderr: '' };
    if (user === 'macuxierp_worker') return { stdout: 'macuxierp_worker|t|t\n', stderr: '' };
    if (user === 'macuxierp_leitura') return { stdout: 'macuxierp_leitura|t|t|t\n', stderr: '' };
    if (user === 'macuxierp_config') return { stdout: 'macuxierp_config|t|t\n', stderr: '' };
    if (user === 'macuxierp_mail') return { stdout: 'macuxierp_mail|t\n', stderr: '' };
  }
  if (sql.includes('FROM cadastros.produto') && user === 'macuxierp_app' && !sql.includes('set_config')) {
    return { stdout: '0|0|0|0\n', stderr: '' };
  }
  if (sql.includes('SELECT id::text FROM plataforma.tenant')) {
    return { stdout: '11111111-1111-4111-8111-111111111111\n22222222-2222-4222-8222-222222222222\n', stderr: '' };
  }
  if (sql.includes("set_config('app.tenant_id'")) {
    return { stdout: '2|0|1|0|1|0|1|0\n', stderr: '' };
  }
  if (sql.includes('WHERE tenant_id =') && sql.includes('cadastros.produto')) {
    return { stdout: '2|1|1|1\n', stderr: '' };
  }
  if (sql.includes('FROM unnest(ARRAY[') && sql.includes('to_regclass(t)')) {
    return { stdout: `${TABELAS_OBRIGATORIAS_CONFERENCIA.map((t) => `${t}|1`).join('\n')}\n`, stderr: '' };
  }
  if (sql.includes('GROUP BY tenant_id')) {
    return {
      stdout: `${TABELAS_MULTITENANT_CRITICAS.map((t) => `${t}|11111111-1111-4111-8111-111111111111|1`).join('\n')}\n`,
      stderr: '',
    };
  }
  if (sql.includes('row_to_json(r)::text')) {
    return { stdout: `${TABELAS_CHECKSUM_CRITICAS.map((t) => `${t}|d41d8cd98f00b204e9800998ecf8427e`).join('\n')}\n`, stderr: '' };
  }
  if (sql.includes('FROM pg_policies')) {
    return { stdout: '42|abcdef1234567890abcdef1234567890|0\n', stderr: '' };
  }
  if (sql.includes('AS tabela, count(*)::bigint AS total FROM')) {
    return { stdout: `${TABELAS_OBRIGATORIAS_CONFERENCIA.map((t) => `${t}|1`).join('\n')}\n`, stderr: '' };
  }
  return null;
}

function enviarUnix(caminhoSocket, payload) {
  return new Promise((resolve, reject) => {
    const conn = createConnection(caminhoSocket);
    const chunks = [];
    conn.on('connect', () => conn.write(`${JSON.stringify(payload)}\n`));
    conn.on('data', (c) => chunks.push(c));
    conn.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8').trim()));
      } catch (e) {
        reject(e);
      }
    });
    conn.on('error', reject);
  });
}

function criarAmbienteTeste(nome, { comGeradosEnv = true } = {}) {
  const base = join(raiz, nome);
  const pastaConfig = join(base, 'etc');
  const pastaApp = join(base, 'app');
  const pastaTmpBase = join(base, 'tmp');
  const arquivoAuditoria = join(base, 'log', 'auditoria.jsonl');
  const arquivoTrava = join(base, 'lock', 'vm.lock');
  mkdirSync(pastaApp, { recursive: true });
  mkdirSync(pastaTmpBase, { recursive: true });
  writeFileSync(join(pastaApp, 'banco.env'), `MACUXI_PG_HOST=${HOST_ATUAL}\nMACUXI_PG_PORTA=5432\nMACUXIERP_BANCO=macuxierp\n`, { mode: 0o600 });
  writeFileSync(join(pastaApp, 'admin.env'), 'MACUXI_PG_ADMIN_USUARIO=macuxi_admin\nMACUXI_PG_ADMIN_SENHA=SenhaAntiga00!\n', { mode: 0o600 });
  writeFileSync(join(pastaApp, 'imagens.env'), 'MACUXIERP_VERSAO=v0.3.47\nMACUXIERP_PG_SSL_NODE=no-verify\nMACUXIERP_PG_SSL_LIBPQ=require\n', { mode: 0o600 });
  if (comGeradosEnv) {
    writeFileSync(join(pastaApp, 'gerados.env'), `${GERADOS_ENV_PADRAO}\n`, { mode: 0o600 });
  }
  return { base, pastaConfig, pastaApp, pastaTmpBase, arquivoAuditoria, arquivoTrava };
}

describe('macuxi-erp-dbctl — cifra AES-256-GCM e validadores (ADR 0028)', () => {
  it('resolve chave mestra isolada em /etc/macuxi/erp/dbctl-master.key com override por MACUXI_DBCTL_MASTER_KEY', () => {
    assert.equal(CAMINHO_CHAVE_MESTRA_PADRAO, '/etc/macuxi/erp/dbctl-master.key');
    assert.equal(resolverCaminhoChaveMestra('/etc/macuxi', {}), '/etc/macuxi/erp/dbctl-master.key');
    assert.equal(
      resolverCaminhoChaveMestra('/etc/macuxi', { MACUXI_DBCTL_MASTER_KEY: '/tmp/custom.key' }),
      '/tmp/custom.key',
    );
  });

  it('cifra, decifra, rejeita AAD/adulteração e materializa arquivos 0600 sem vazar senha', () => {
    const dir = join(raiz, 'cripto');
    const chavePath = join(dir, 'erp', 'dbctl-master.key');
    const chave = garantirChaveMestraDbctl(chavePath);
    assert.equal(statSync(chavePath).mode & 0o777, 0o600);

    const enc = cifrarConfigBanco(DESTINO, chave, AAD_ERP);
    assert.ok(!enc.toString('utf8').includes(DESTINO.admin_senha));

    const dec = decifrarConfigBanco(enc, chave, AAD_ERP);
    assert.equal(dec.host, DESTINO.host);
    assert.equal(dec.admin_senha, DESTINO.admin_senha);

    // AAD de outro produto (FDV) falha
    assert.throws(() => decifrarConfigBanco(enc, chave, Buffer.from('macuxi-dbctl:fdv:v1')));

    // Adulteração de 1 byte falha
    const adulterado = Buffer.from(enc);
    adulterado[adulterado.length - 1] ^= 0xff;
    assert.throws(() => decifrarConfigBanco(adulterado, chave, AAD_ERP));

    const encPath = join(dir, 'erp', 'banco-gerenciado.env.enc');
    mkdirSync(join(dir, 'erp'), { recursive: true });
    writeFileSync(encPath, enc, { mode: 0o600 });

    const appDir = join(dir, 'app');
    const mat = materializarDoCofre({ caminhoChave: chavePath, caminhoEnc: encPath, pastaApp: appDir });
    assert.equal(mat.host, DESTINO.host);
    assert.equal(mat.banco, DESTINO.banco);
    assert.equal(statSync(join(appDir, 'banco.env')).mode & 0o777, 0o600);
    assert.equal(statSync(join(appDir, 'admin.env')).mode & 0o777, 0o600);
    assert.match(readFileSync(join(appDir, 'banco.env'), 'utf8'), /MACUXIERP_BANCO=macuxierp_novo/);
  });

  it('RN-BD-05 e RN-BD-13: bloqueia SSRF, interface docker0, chave privada no CA e sanitiza senhas', () => {
    const metadataIp = [169, 254, 169, 254].join('.');
    for (const host of ['localhost', '127.0.0.1', metadataIp, '::1', '0.0.0.0']) {
      assert.throws(() => validarDestino({ ...DESTINO, host }, { validarCa: false }));
    }
    assert.throws(() =>
      conferirRotaHost(HOST_NOVO, () => `${HOST_NOVO} dev docker0 src loopback`),
    );
    assert.equal(
      conferirRotaHost(HOST_NOVO, () => `${HOST_NOVO} dev eth0 src vpc`),
      'eth0',
    );
    assert.throws(() =>
      validarDestino({
        ...DESTINO,
        ca_pem: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----',
      }),
    );
    const limpo = sanitizarSemSegredos(
      `erro postgres://u:${DESTINO.admin_senha}@${HOST_NOVO}/db PGPASSWORD=${DESTINO.admin_senha}`,
      [DESTINO.admin_senha],
    );
    assert.ok(!limpo.includes(DESTINO.admin_senha));
  });
});

describe('macuxi-erp-dbctl — Unix socket fechado, 4 etapas do copiar, trava pré-ativar, rollback e reverter', () => {
  it('executa testar → copiar (4 etapas + sobrescrita) → ativar (sucesso) → reverter sobre Unix socket real', async () => {
    const env = criarAmbienteTeste('fluxo-ok');
    let workerPausado = 0;
    let workerRetomado = 0;
    let recriacoes = 0;

    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes: {
        adquirirTrava: (fn) => fn(),
        async testarConexao(d) {
          return {
            versao_pg: '16.4',
            tls: true,
            tls_verificado: false,
            latencia_ms: 4,
            createdb: true,
            createrole: true,
            rota_dev: 'eth0',
            banco_existe: true,
            destino_tem_dados: d.host === DESTINO.host,
            tabelas_existentes: d.host === DESTINO.host ? 12 : 0,
            espaco_livre_bytes: 40 * 1024 ** 3,
            tamanho_origem_bytes: 1024 ** 3,
            espaco_suficiente: true,
          };
        },
        async prepararBanco() {
          return { banco_criado: false, ultima_migracao: '0130_plataforma_banco_dados.sql', papeis_ok: true, modo_preparo: 'superadmin', duracao_ms: 10 };
        },
        async pausarWorker() {
          workerPausado += 1;
        },
        async retomarWorker() {
          workerRetomado += 1;
        },
        async copiarDadosCompleto() {},
        async conferirPosCopia() {
          return [
            { item: 'fiscal.nfe_xml', origem: '100 linhas', destino: '100 linhas', conferido: true },
            { item: 'Última migração', origem: '0130_plataforma_banco_dados.sql', destino: '0130_plataforma_banco_dados.sql', conferido: true },
            { item: 'Papéis e RLS', origem: '4 papéis · RLS ok', destino: '4 papéis · RLS ok', conferido: true },
          ];
        },
        async recriarServicos() {
          recriacoes += 1;
        },
        async validarSaude() {
          return { ok: true, versao: 'v0.3.47' };
        },
      },
    });

    const sock = join(env.base, 'erp.sock');
    const servidor = await iniciarServidorUnixDbctl({ caminhoSocket: sock, controlador });
    try {
      // Socket criado com modo 0660 para acesso pelo grupo GID 1000 do contêiner macuxierp-api
      assert.equal(statSync(sock).mode & 0o777, 0o660);

      // Verbo fora do protocolo fechado é recusado
      const invalido = await enviarUnix(sock, { verbo: 'exec_shell', cmd: 'id' });
      assert.equal(invalido.ok, false);
      assert.equal(invalido.codigo, 'VERBO_INVALIDO');

      // Ativar sem testar antes é bloqueado
      const ativarSemTeste = await enviarUnix(sock, {
        verbo: 'ativar',
        operacao_id: '550e8400-e29b-41d4-a716-446655440000',
        destino: DESTINO,
      });
      assert.equal(ativarSemTeste.ok, false);
      assert.equal(ativarSemTeste.codigo, 'OPERACAO_NAO_VALIDADA');

      // 1. Testar
      const teste = await enviarUnix(sock, { verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
      assert.equal(teste.ok, true);
      assert.equal(teste.diagnostico.destino_tem_dados, true);

      // 2. Copiar sem confirmar_sobrescrita é bloqueado com DESTINO_COM_DADOS
      const semConf = await enviarUnix(sock, {
        verbo: 'copiar',
        ator_id: 'sa-1',
        operacao_id: teste.operacao_id,
        destino: DESTINO,
        confirmar_sobrescrita: false,
      });
      assert.equal(semConf.ok, false);
      assert.equal(semConf.codigo, 'DESTINO_COM_DADOS');

      // 3. Copiar com confirmar_sobrescrita: true executa 4 etapas reais
      const copia = await enviarUnix(sock, {
        verbo: 'copiar',
        ator_id: 'sa-1',
        operacao_id: teste.operacao_id,
        destino: DESTINO,
        confirmar_sobrescrita: true,
      });
      assert.equal(copia.ok, true);
      await controlador.operacoesMemoria.get(teste.operacao_id)._promessa;

      const prog = await enviarUnix(sock, { verbo: 'operacao', operacao_id: teste.operacao_id });
      assert.equal(prog.ok, true);
      assert.equal(prog.progresso.status, 'concluida');
      assert.equal(prog.progresso.pronto_para_ativar, true);
      assert.equal(prog.progresso.worker_retomado, true);
      assert.equal(workerPausado, 1);
      assert.equal(workerRetomado, 1);
      assert.equal(prog.progresso.etapas.every((e) => e.status === 'concluida'), true);

      // 4. Ativar
      const ativado = await enviarUnix(sock, {
        verbo: 'ativar',
        ator_id: 'sa-1',
        operacao_id: teste.operacao_id,
        destino: DESTINO,
      });
      assert.equal(ativado.ok, true);
      assert.equal(ativado.rollback_executado, false);
      assert.equal(ativado.reversao_disponivel, true);
      assert.equal(recriacoes, 1);
      assert.ok(readFileSync(join(env.pastaApp, 'banco.env'), 'utf8').includes(`MACUXI_PG_HOST=${HOST_NOVO}`));

      // Chave mestra fica isolada em <pastaConfig>/erp/dbctl-master.key (nunca na raiz de /etc/macuxi)
      assert.equal(existsSync(join(env.pastaConfig, 'erp', 'dbctl-master.key')), true);
      assert.equal(existsSync(join(env.pastaConfig, 'dbctl-master.key')), false);
      assert.equal(statSync(join(env.pastaConfig, 'erp', 'dbctl-master.key')).mode & 0o777, 0o600);

      // 5. Status reflete origem superadmin e reversao_disponivel
      const st = await enviarUnix(sock, { verbo: 'status' });
      assert.equal(st.origem, 'superadmin');
      assert.equal(st.host, HOST_NOVO);
      assert.equal(st.reversao_disponivel, true);
      assert.equal(st.banco_anterior.host, HOST_ATUAL);

      // 6. Reverter sob demanda volta ao host anterior
      const rev = await enviarUnix(sock, { verbo: 'reverter', ator_id: 'sa-1' });
      assert.equal(rev.ok, true);
      assert.equal(rev.host, HOST_ATUAL);
      assert.ok(readFileSync(join(env.pastaApp, 'banco.env'), 'utf8').includes(`MACUXI_PG_HOST=${HOST_ATUAL}`));

      // Auditoria local gravada sem nenhuma senha
      const aud = readFileSync(env.arquivoAuditoria, 'utf8');
      assert.ok(!aud.includes(DESTINO.admin_senha));
      assert.ok(!aud.includes('SenhaAntiga00!'));
    } finally {
      servidor.close();
    }
  });

  it('falha na etapa 3 do copiar retoma worker, preserva banco atual e nunca vaza senha; falha de saúde no ativar executa rollback automático', async () => {
    const env = criarAmbienteTeste('fluxo-falha');
    let workerRetomado = 0;
    let chamadasSaude = 0;

    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes: {
        adquirirTrava: (fn) => fn(),
        async testarConexao() {
          return {
            versao_pg: '16.4',
            tls: true,
            tls_verificado: false,
            latencia_ms: 5,
            createdb: true,
            createrole: true,
            rota_dev: 'eth0',
            banco_existe: false,
            destino_tem_dados: false,
            tabelas_existentes: 0,
            espaco_livre_bytes: 40 * 1024 ** 3,
            tamanho_origem_bytes: 1024 ** 3,
            espaco_suficiente: true,
          };
        },
        async pausarWorker() {},
        async retomarWorker() {
          workerRetomado += 1;
        },
        async copiarDadosCompleto(d) {
          throw new Error(`pg_restore falhou em postgres://u:${d.admin_senha}@${HOST_NOVO}/db`);
        },
        async recriarServicos() {},
        async validarSaude() {
          chamadasSaude += 1;
          return chamadasSaude === 1 ? { ok: false, motivo: 'timeout 30s' } : { ok: true, versao: 'v0.3.47' };
        },
      },
    });

    const t1 = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
    await controlador.processarRequisicao({ verbo: 'copiar', ator_id: 'sa-1', operacao_id: t1.operacao_id, destino: DESTINO });
    await controlador.operacoesMemoria.get(t1.operacao_id)._promessa;

    const prog = await controlador.processarRequisicao({ verbo: 'operacao', operacao_id: t1.operacao_id });
    assert.equal(prog.progresso.status, 'falhou');
    assert.equal(prog.progresso.worker_retomado, true);
    assert.equal(prog.progresso.pronto_para_ativar, false);
    assert.equal(workerRetomado, 1);
    assert.ok(!prog.progresso.erro_mensagem.includes(DESTINO.admin_senha));

    // Agora testa rollback automático no ativar após teste aprovado
    const t2 = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
    const ativ = await controlador.processarRequisicao({ verbo: 'ativar', ator_id: 'sa-1', operacao_id: t2.operacao_id, destino: DESTINO });
    assert.equal(ativ.ok, false);
    assert.equal(ativ.codigo, 'ROLLBACK_EXECUTADO');
    assert.equal(ativ.rollback_executado, true);
    assert.ok(readFileSync(join(env.pastaApp, 'banco.env'), 'utf8').includes(`MACUXI_PG_HOST=${HOST_ATUAL}`));
  });
});

describe('macuxi-erp-dbctl — contrato de deploy, isolamento ERP/FDV, GID 1000 e sonda obrigatória', () => {
  it('preparar-vm.sh garante Node 22 LTS, postgresql-client, isolamento total, GID 1000 e falha explícita sem warning silencioso', () => {
    const sh = readFileSync(join(PRODUCAO_DIR, 'preparar-vm.sh'), 'utf8');
    // 1. Node 22 LTS + postgresql-client-16 (sem reiniciar Docker)
    assert.match(sh, /deb\.nodesource\.com\/node_22\.x nodistro main/);
    assert.match(sh, /postgresql-client-16/);
    assert.match(sh, /psql pg_dump pg_restore/);
    assert.doesNotMatch(sh, /systemctl\s+restart\s+docker/);
    // 2. Isolamento total ERP x FDV + migração segura da chave + remoção da unit legada
    assert.match(sh, /DBCTL_OPT=\/opt\/macuxi-erp-dbctl/);
    assert.match(sh, /DBCTL_LOG=\/var\/log\/macuxi-erp-dbctl/);
    assert.match(sh, /DBCTL_SOCK=\/run\/macuxi-erp-dbctl\/erp\.sock/);
    assert.match(sh, /DBCTL_KEY="\$DBCTL_ERP_ETC\/dbctl-master\.key"/);
    assert.match(sh, /cp -p "\$DBCTL_KEY_LEGADA" "\$DBCTL_KEY"/);
    assert.match(sh, /\/etc\/systemd\/system\/macuxi-erp-dbctl\.service/);
    assert.match(sh, /rm -f \/etc\/systemd\/system\/macuxi-dbctl\.service/);
    assert.match(sh, /RuntimeDirectory=macuxi-erp-dbctl macuxi-erp-dbctl\/tmp/);
    assert.match(sh, /RuntimeDirectoryMode=0750/);
    assert.match(sh, /apt-cache show postgresql-client-16/);
    // 3. GID 1000 para contêiner macuxierp-api (usuário node)
    assert.match(sh, /getent group 1000/);
    assert.match(sh, /groupadd -g 1000 macuxi-erp-sock/);
    assert.match(sh, /Group=\$SOCK_GRP/);
    assert.match(sh, /SupplementaryGroups=docker/);
    // 4. Sem falha silenciosa + sonda JSON status + journalctl + exit 1
    assert.doesNotMatch(sh, /::warning::não consegui ligar o macuxi-.*dbctl/);
    assert.match(sh, /journalctl -u macuxi-erp-dbctl\.service -n 40 --no-pager/);
    assert.match(sh, /verbo:\s*"status"/);
  });

  it('implantar.sh executa sonda real de macuxi-erp-dbctl de dentro do contêiner macuxierp-api e aciona rollback se falhar', () => {
    const sh = readFileSync(join(PRODUCAO_DIR, 'implantar.sh'), 'utf8');
    assert.match(sh, /conferir_dbctl_api\(\)/);
    assert.match(sh, /dc exec -T macuxierp-api node -e/);
    assert.match(sh, /MACUXIERP_DBCTL_SOCKET \|\| "\/run\/macuxi-erp-dbctl\/erp\.sock"/);
    assert.match(sh, /verbo:\s*"status"/);
    assert.match(sh, /controlador_disponivel: false — macuxi-erp-dbctl inacessível de dentro do contêiner macuxierp-api/);
    assert.match(sh, /if subir "\$VERSAO" && conferir "\$VERSAO" && conferir_dbctl_api; then/);
  });

  it('compose.yml monta diretório /run/macuxi-erp-dbctl e dbctl-materializar.sh usa /etc/macuxi/erp/dbctl-master.key', () => {
    const compose = readFileSync(join(REPO_RAIZ, 'compose.yml'), 'utf8');
    assert.match(compose, /- \/run\/macuxi-erp-dbctl:\/run\/macuxi-erp-dbctl/);
    assert.doesNotMatch(compose, /\/run\/macuxi-dbctl/);
    assert.match(compose, /MACUXIERP_DBCTL_SOCKET:\s*\$\{MACUXIERP_DBCTL_SOCKET:-\/run\/macuxi-erp-dbctl\/erp\.sock\}/);

    const mat = readFileSync(join(PRODUCAO_DIR, 'dbctl-materializar.sh'), 'utf8');
    assert.match(mat, /CHAVE="\$\{MACUXI_DBCTL_MASTER_KEY:-\$\{PASTA_DBCTL\}\/erp\/dbctl-master\.key\}"/);
  });

  it('sonda real do implantar.sh retorna controlador_disponivel:true contra socket ativo e falha contra socket ausente', async () => {
    const sh = readFileSync(join(PRODUCAO_DIR, 'implantar.sh'), 'utf8');
    const m = sh.match(/script_sonda='([\s\S]*?)'\n\s*for i in/);
    assert.ok(m && m[1], 'não encontrou script_sonda em implantar.sh');
    const scriptSonda = m[1];

    const env = criarAmbienteTeste('sonda-real');
    const controlador = criarControladorDbctl({ ...env, validarCa: false });
    const sock = join(env.base, 'erp.sock');
    const servidor = await iniciarServidorUnixDbctl({ caminhoSocket: sock, controlador });
    try {
      const { stdout } = await execFileAsync(process.execPath, ['-e', scriptSonda], {
        env: { ...process.env, MACUXIERP_DBCTL_SOCKET: sock },
        timeout: 10_000,
      });
      const parsed = JSON.parse(stdout.trim());
      assert.equal(parsed.controlador_disponivel, true);
      assert.equal(parsed.origem, 'secrets_github');
    } finally {
      servidor.close();
    }

    await assert.rejects(
      execFileAsync(process.execPath, ['-e', scriptSonda], {
        env: { ...process.env, MACUXIERP_DBCTL_SOCKET: join(env.base, 'nao-existe.sock') },
        timeout: 10_000,
      }),
    );
  });

  it('desliga timeout de leitura após receber \\n: operação demorando > 6 s completa sem cair em TIMEOUT', async () => {
    const env = criarAmbienteTeste('operacao-lenta');
    const sock = join(env.base, 'erp.sock');
    const controlador = {
      async processarRequisicao(req) {
        await new Promise((r) => setTimeout(r, 6_200));
        return { ok: true, eco: req.verbo };
      },
    };
    const servidor = await iniciarServidorUnixDbctl({ caminhoSocket: sock, controlador });
    try {
      const inicio = Date.now();
      const res = await enviarUnix(sock, { verbo: 'preparar' });
      assert.equal(res.ok, true);
      assert.equal(res.eco, 'preparar');
      assert.ok(Date.now() - inicio >= 6_000, 'operação deve ter superado o TIMEOUT_SOCKET_MS padrão de 5 s');
    } finally {
      servidor.close();
    }
  });

  it('preserva totp_segredo_cifrado, totp_ativado_em, totp_ultimo_passo e recuperacao_hashes no INSERT ... ON CONFLICT DO UPDATE do Master', () => {
    const segredoBytes = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);
    const sqlComTotp = montarSqlSnapshotSuperadmin({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'master@exemplo.invalid',
      nome: "Master D'Ávila",
      senha_hash: '$argon2id$v=19$hash',
      totp_segredo_cifrado: JSON.parse(JSON.stringify(segredoBytes)),
      totp_ativado_em: '2026-12-05T15:30:00.000Z',
      totp_ultimo_passo: '59880123',
      recuperacao_hashes: ['$argon2id$rec1', '$argon2id$rec2'],
    });
    assert.match(sqlComTotp, /totp_segredo_cifrado,\s*totp_ativado_em,\s*totp_ultimo_passo,\s*recuperacao_hashes/);
    assert.match(sqlComTotp, /decode\('deadbeef0102',\s*'hex'\)/);
    assert.match(sqlComTotp, /'2026-12-05T15:30:00\.000Z'::timestamptz/);
    assert.match(sqlComTotp, /59880123::bigint/);
    assert.match(sqlComTotp, /ARRAY\['\$argon2id\$rec1',\s*'\$argon2id\$rec2'\]::text\[\]/);
    assert.match(sqlComTotp, /ON CONFLICT \(id\) DO UPDATE SET[\s\S]*totp_segredo_cifrado = EXCLUDED\.totp_segredo_cifrado/);
    assert.match(sqlComTotp, /totp_ativado_em = EXCLUDED\.totp_ativado_em/);
    assert.match(sqlComTotp, /totp_ultimo_passo = EXCLUDED\.totp_ultimo_passo/);
    assert.match(sqlComTotp, /recuperacao_hashes = EXCLUDED\.recuperacao_hashes/);

    // Também aceita o alias totp_codigos_recuperacao_hash
    const sqlAlias = montarSqlSnapshotSuperadmin({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'master@exemplo.invalid',
      nome: 'Master',
      senha_hash: '$argon2id$v=19$hash',
      totp_codigos_recuperacao_hash: ['$argon2id$alias1'],
    });
    assert.match(sqlAlias, /ARRAY\['\$argon2id\$alias1'\]::text\[\]/);

    const sqlSemTotp = montarSqlSnapshotSuperadmin({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'master@exemplo.invalid',
      nome: 'Master',
      senha_hash: '$argon2id$v=19$hash',
      totp_segredo_cifrado: null,
      totp_ativado_em: null,
      totp_ultimo_passo: null,
      recuperacao_hashes: null,
    });
    assert.match(sqlSemTotp, /NULL,\s*NULL,\s*NULL,\s*NULL\)/);
  });
});

describe('macuxi-erp-dbctl — diagnóstico claro do psql/pg_dump/pg_restore, mkdirSync tmp, fallback de banco e 2FA no prepararBanco', () => {
  it('traduz todos os 7 erros clássicos de libpq/psql, limpa erros SQL sem Command failed: psql -X e nunca vaza senha', () => {
    const casos = [
      {
        nome: 'ENOENT binário ausente',
        err: Object.assign(new Error('spawn psql ENOENT'), { code: 'ENOENT', path: 'psql', stderr: '' }),
        codigo: 'PSQL_AUSENTE',
        mensagem: 'Cliente PostgreSQL (psql) não encontrado na VM.',
      },
      {
        nome: 'server does not support SSL',
        err: Object.assign(new Error('Command failed: psql -X -d postgres -c "SELECT 1"'), {
          stderr: `psql: error: connection to server at "${HOST_NOVO}", port 5432 failed: server does not support SSL, but SSL was required`,
        }),
        codigo: 'TLS_NAO_SUPORTADO',
        mensagem: `O servidor PostgreSQL destino (${HOST_NOVO}:5432) está com SSL/TLS desligado; ative TLS no servidor destino.`,
      },
      {
        nome: 'certificate verify failed',
        err: Object.assign(new Error('Command failed: psql -X ...'), {
          stderr: 'psql: error: SSL error: certificate verify failed (self-signed certificate in certificate chain)',
        }),
        codigo: 'TLS_CERTIFICADO_INVALIDO',
        mensagem: 'Falha na validação do certificado TLS do servidor destino; confira o Certificado CA PEM.',
      },
      {
        nome: 'Connection refused',
        err: Object.assign(new Error('Command failed: psql -X ...'), {
          stderr: `psql: error: connection to server at "${HOST_NOVO}", port 5432 failed: Connection refused`,
        }),
        codigo: 'CONEXAO_RECUSADA',
        mensagem: `Conexão recusada em ${HOST_NOVO}:5432 (verifique se o PostgreSQL está ativo, listen_addresses e firewall/Security Group).`,
      },
      {
        nome: 'timeout expired',
        err: Object.assign(new Error('Command failed: psql -X ...'), {
          stderr: `psql: error: connection to server at "${HOST_NOVO}", port 5432 failed: timeout expired`,
        }),
        codigo: 'TIMEOUT_CONEXAO',
        mensagem: `Tempo esgotado ao conectar em ${HOST_NOVO}:5432 (verifique rota privada VPC e Security Group/firewall na porta informada).`,
      },
      {
        nome: 'password authentication failed',
        err: Object.assign(new Error(`Command failed: psql -X PGPASSWORD=${DESTINO.admin_senha}`), {
          stderr: `psql: error: FATAL: password authentication failed for user "${DESTINO.admin_usuario}" (PGPASSWORD=${DESTINO.admin_senha})`,
        }),
        codigo: 'CREDENCIAIS_INVALIDAS',
        mensagem: 'Usuário ou senha admin recusados pelo servidor PostgreSQL destino.',
      },
      {
        nome: 'no pg_hba.conf entry',
        err: Object.assign(new Error('Command failed: psql -X ...'), {
          stderr: 'psql: error: FATAL: no pg_hba.conf entry for host "vm-prod.exemplo.invalid", user "macuxi_admin", database "postgres", SSL off',
        }),
        codigo: 'PG_HBA_BLOQUEADO',
        mensagem: 'O servidor PostgreSQL destino recusou o IP desta VM no pg_hba.conf (ou exige SSL/regra de rede).',
      },
    ];

    for (const caso of casos) {
      const res = diagnosticarErroPsql(caso.err, DESTINO);
      assert.equal(res.codigo, caso.codigo, `falha em ${caso.nome}`);
      assert.equal(res.mensagem, caso.mensagem, `mensagem incorreta em ${caso.nome}`);
      assert.ok(!res.mensagem.includes('Command failed:'), `vazou Command failed em ${caso.nome}`);
      assert.ok(!res.mensagem.includes('psql -X'), `vazou psql -X em ${caso.nome}`);
      assert.ok(!res.mensagem.includes(DESTINO.admin_senha), `vazou senha em ${caso.nome}`);
    }

    // Erro SQL genérico: devolve linha limpa do stderr sanitizado, sem Command failed: psql -X ... e sem senha
    const erroSql = Object.assign(
      new Error(`Command failed: psql -X -d postgres -c "CREATE DATABASE x"\nERROR: permission denied to create database`),
      {
        stderr: `ERROR: permission denied to create database (postgres://u:${DESTINO.admin_senha}@${HOST_NOVO}/db PGPASSWORD=${DESTINO.admin_senha})`,
      },
    );
    const diagSql = diagnosticarErroPsql(erroSql, DESTINO);
    assert.equal(diagSql.codigo, 'ERRO_PSQL');
    assert.match(diagSql.mensagem, /ERROR: permission denied to create database/);
    assert.ok(!diagSql.mensagem.includes('Command failed:'));
    assert.ok(!diagSql.mensagem.includes('psql -X'));
    assert.ok(!diagSql.mensagem.includes(DESTINO.admin_senha));
  });

  it('cria pastaTmpBase automaticamente antes de testarConexao, prepararBanco e copiarDadosCompleto sem ENOENT', async () => {
    const env = criarAmbienteTeste('tmp-inexistente');
    const tmpAusente = join(env.base, 'sub', 'tmp-que-nao-existe');

    const chamadas = [];
    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: tmpAusente,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        chamadas.push({ bin, args });
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          const resp = responderPsqlPapeisERlsOk(sql, opts);
          if (resp) return resp;
          if (sql.includes("current_setting('server_version')")) return { stdout: '16.6|t|t|t\n', stderr: '' };
          if (sql.includes('FROM pg_database') && sql.includes('rolcreatedb')) return { stdout: '1|t\n', stderr: '' };
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          if (sql.includes('count(*)::int')) return { stdout: '0\n', stderr: '' };
          if (sql.includes('controle.migracao')) return { stdout: '0142_migracao.sql\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    // Remove pastaTmpBase antes de CADA operação para garantir que cada mkdtempSync recria pastaTmpBase
    rmSync(tmpAusente, { recursive: true, force: true });
    assert.equal(existsSync(tmpAusente), false);
    const diag = await ops.testarConexao(DESTINO, 0);
    assert.equal(diag.versao_pg, '16.6');
    assert.equal(existsSync(tmpAusente), true);

    rmSync(tmpAusente, { recursive: true, force: true });
    assert.equal(existsSync(tmpAusente), false);
    const prep = await ops.prepararBanco(DESTINO, { modoPreparo: 'completo' });
    assert.equal(prep.ultima_migracao, '0142_migracao.sql');
    assert.equal(existsSync(tmpAusente), true);

    rmSync(tmpAusente, { recursive: true, force: true });
    assert.equal(existsSync(tmpAusente), false);
    await ops.copiarDadosCompleto(DESTINO);
    assert.equal(existsSync(tmpAusente), true);
    assert.ok(chamadas.some((c) => c.bin === 'pg_dump'));
    assert.ok(chamadas.some((c) => c.bin === 'pg_restore'));
  });

  it('fallback de banco de manutenção: -d postgres -> -d <destino.banco> -> -d template1 na sonda e reaproveitado no CREATE DATABASE', async () => {
    const env = criarAmbienteTeste('fallback-manutencao');

    // Cenário 1: postgres não existe e destino.banco ainda não existe -> cai em template1 e reaproveita template1 no CREATE DATABASE
    const dbsSonda = [];
    const dbsPreparo = [];
    const opsTemplate1 = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin !== 'psql') return { stdout: '', stderr: '' };
        const idxD = args.indexOf('-d');
        const db = idxD >= 0 ? args[idxD + 1] : '';
        const sql = args[args.length - 1] || '';
        const resp = responderPsqlPapeisERlsOk(sql, opts);
        if (resp) return resp;

        if (sql.includes("current_setting('server_version')")) {
          dbsSonda.push(db);
          if (db === 'postgres' || db === DESTINO.banco) {
            throw Object.assign(new Error(`Command failed: psql -X -d ${db}`), {
              stderr: `psql: error: FATAL:  database "${db}" does not exist`,
            });
          }
          return { stdout: '16.5|t|t|t\n', stderr: '' };
        }
        if (sql.includes('FROM pg_database')) {
          dbsPreparo.push({ acao: 'check', db });
          if (db === 'postgres' || db === DESTINO.banco) {
            throw Object.assign(new Error(`Command failed: psql -X -d ${db}`), {
              stderr: `psql: error: FATAL:  database "${db}" does not exist`,
            });
          }
          return { stdout: '\n', stderr: '' };
        }
        if (sql.includes('CREATE DATABASE')) {
          dbsPreparo.push({ acao: 'create', db });
          return { stdout: 'CREATE DATABASE\n', stderr: '' };
        }
        if (sql.includes('controle.migracao')) {
          return { stdout: '0142_teste.sql\n', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    const diag = await opsTemplate1.testarConexao(DESTINO, 0);
    assert.deepEqual(dbsSonda, ['postgres', DESTINO.banco, 'template1']);
    assert.equal(diag.banco_existe, false);
    assert.equal(dbsPreparo[0].db, 'template1');

    dbsPreparo.length = 0;
    const prep = await opsTemplate1.prepararBanco(DESTINO, { modoPreparo: 'completo' });
    assert.equal(prep.banco_criado, true);
    assert.deepEqual(dbsPreparo, [
      { acao: 'check', db: 'postgres' },
      { acao: 'check', db: DESTINO.banco },
      { acao: 'check', db: 'template1' },
      { acao: 'create', db: 'template1' },
    ]);

    // Cenário 2: postgres não existe mas destino.banco já existe -> para em destino.banco sem precisar ir até template1
    const dbsDestinoExiste = [];
    const opsDestinoExiste = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args) {
        if (bin !== 'psql') return { stdout: '', stderr: '' };
        const db = args[args.indexOf('-d') + 1];
        const sql = args[args.length - 1] || '';
        dbsDestinoExiste.push(db);
        if (db === 'postgres') {
          throw Object.assign(new Error('Command failed: psql -X -d postgres'), {
            stderr: 'psql: error: FATAL:  database "postgres" does not exist',
          });
        }
        if (sql.includes("current_setting('server_version')")) return { stdout: '16.5|t|t|t\n', stderr: '' };
        if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
        if (sql.includes('count(*)::int')) return { stdout: '3\n', stderr: '' };
        return { stdout: '', stderr: '' };
      },
    });

    const diag2 = await opsDestinoExiste.testarConexao(DESTINO, 0);
    assert.deepEqual(dbsDestinoExiste, ['postgres', DESTINO.banco, DESTINO.banco, DESTINO.banco]);
    assert.equal(diag2.banco_existe, true);
    assert.equal(diag2.tabelas_existentes, 3);
  });

  it('prepararBanco (modo superadmin) executa montarSqlSnapshotSuperadmin preservando colunas 2FA/TOTP e propaga erros traduzidos de psql/pg_dump/pg_restore', async () => {
    const env = criarAmbienteTeste('preparar-totp-e-erros');
    const sqlsExecutados = [];
    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          sqlsExecutados.push(sql);
          const resp = responderPsqlPapeisERlsOk(sql, opts);
          if (resp) return resp;
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          if (sql.includes('controle.migracao')) return { stdout: '0142_teste.sql\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    const segredoBytes = Buffer.from([0xaa, 0xbb, 0xcc, 0xdd]);
    await ops.prepararBanco(DESTINO, {
      modoPreparo: 'superadmin',
      superadminSnapshot: {
        id: '22222222-2222-4222-8222-222222222222',
        email: 'master@exemplo.invalid',
        nome: 'Master TOTP',
        senha_hash: '$argon2id$hash',
        totp_segredo_cifrado: segredoBytes,
        totp_ativado_em: '2026-12-06T12:00:00.000Z',
        totp_ultimo_passo: '59880999',
        totp_codigos_recuperacao_hash: ['$argon2id$r1', '$argon2id$r2'],
      },
    });

    const insertSql = sqlsExecutados.find((s) => s.includes('INSERT INTO plataforma.superadmin'));
    assert.ok(insertSql, 'prepararBanco deve executar INSERT em plataforma.superadmin');
    assert.match(insertSql, /totp_segredo_cifrado,\s*totp_ativado_em,\s*totp_ultimo_passo,\s*recuperacao_hashes/);
    assert.match(insertSql, /decode\('aabbccdd',\s*'hex'\)/);
    assert.match(insertSql, /'2026-12-06T12:00:00\.000Z'::timestamptz/);
    assert.match(insertSql, /59880999::bigint/);
    assert.match(insertSql, /ARRAY\['\$argon2id\$r1',\s*'\$argon2id\$r2'\]::text\[\]/);
    assert.match(insertSql, /ON CONFLICT \(id\) DO UPDATE SET/);

    // Erro traduzido em pg_dump / pg_restore sem Command failed e sem vazar senha
    const opsErroRestore = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args) {
        if (bin === 'pg_dump') return { stdout: '', stderr: '' };
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        if (bin === 'pg_restore') {
          throw Object.assign(new Error(`Command failed: pg_restore PGPASSWORD=${DESTINO.admin_senha}`), {
            stderr: `pg_restore: error: connection to server at "${HOST_NOVO}", port 5432 failed: server does not support SSL`,
          });
        }
        return { stdout: '', stderr: '' };
      },
    });

    await assert.rejects(
      () => opsErroRestore.copiarDadosCompleto(DESTINO),
      (err) => {
        assert.equal(err.codigo, 'TLS_NAO_SUPORTADO');
        assert.ok(!err.message.includes('Command failed:'));
        assert.ok(!err.message.includes(DESTINO.admin_senha));
        return true;
      },
    );

    const opsErroDumpAusente = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin) {
        if (bin === 'pg_dump') {
          throw Object.assign(new Error('spawn pg_dump ENOENT'), { code: 'ENOENT', path: 'pg_dump', stderr: '' });
        }
        return { stdout: '', stderr: '' };
      },
    });

    await assert.rejects(
      () => opsErroDumpAusente.copiarDadosCompleto(DESTINO),
      (err) => {
        assert.equal(err.codigo, 'PSQL_AUSENTE');
        assert.equal(err.message, 'Cliente PostgreSQL (psql) não encontrado na VM.');
        return true;
      },
    );
  });
});

describe('macuxi-erp-dbctl — filtrarTocRestore (pgaudit DBaaS), banco_origem e inspeção multibanco', () => {
  it('filtrarTocRestore remove EXTENSION, EVENT TRIGGER, COMMENT - EXTENSION e SCHEMA - public preservando demais itens', () => {
    const toc = [
      '; Archive created at 2026-12-07 10:00:00 UTC',
      '2; 3079 16384 EXTENSION - pgaudit ',
      '3; 3079 16395 EXTENSION - pgcrypto ',
      '4; 0 0 COMMENT - EXTENSION pgaudit ',
      '5; 3466 16500 EVENT TRIGGER - pgaudit_ddl_command_end postgres',
      '6; 2615 2200 SCHEMA - public pg_database_owner',
      '7; 2615 16600 SCHEMA - public_extra macuxi_admin',
      '8; 2615 16601 SCHEMA - plataforma macuxi_admin',
      '9; 1259 16602 TABLE plataforma superadmin macuxi_admin',
      '10; 2620 16603 TRIGGER plataforma trg_audit macuxi_admin',
      '11; 0 0 COMMENT - TABLE plataforma superadmin',
      '12; 0 16602 TABLE DATA plataforma superadmin macuxi_admin',
    ].join('\n');

    const filtrado = filtrarTocRestore(toc);
    assert.ok(!filtrado.includes('EXTENSION - pgaudit'));
    assert.ok(!filtrado.includes('EXTENSION - pgcrypto'));
    assert.ok(!filtrado.includes('COMMENT - EXTENSION pgaudit'));
    assert.ok(!filtrado.includes('EVENT TRIGGER - pgaudit_ddl_command_end'));
    assert.ok(!filtrado.includes('SCHEMA - public pg_database_owner'));

    assert.ok(filtrado.includes('; Archive created'));
    assert.ok(filtrado.includes('SCHEMA - public_extra'));
    assert.ok(filtrado.includes('SCHEMA - plataforma'));
    assert.ok(filtrado.includes('TABLE plataforma superadmin'));
    assert.ok(filtrado.includes('TRIGGER plataforma trg_audit'));
    assert.ok(filtrado.includes('COMMENT - TABLE plataforma superadmin'));
    assert.ok(filtrado.includes('TABLE DATA plataforma superadmin'));
  });

  it('copiarDadosCompleto usa --enable-row-security, --single-transaction, cria extensões, filtra restore.list, reaplica GRANTs oficiais e aceita banco_origem em dump e conferirPosCopia', async () => {
    const env = criarAmbienteTeste('pg-restore-toc-origem');
    const chamadas = [];
    let conteudoListaRestore = '';

    const tocExemplo = [
      '; Archive',
      '2; 3079 16384 EXTENSION - pgaudit',
      '3; 0 0 COMMENT - EXTENSION pgaudit',
      '4; 3466 16500 EVENT TRIGGER - pgaudit_ddl_command_end postgres',
      '5; 2615 2200 SCHEMA - public pg_database_owner',
      '6; 2615 16601 SCHEMA - plataforma macuxi_admin',
      '7; 1259 16602 TABLE plataforma superadmin macuxi_admin',
    ].join('\n');

    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        chamadas.push({ bin, args: [...args], pgDatabase: opts?.env?.PGDATABASE, pgUser: opts?.env?.PGUSER });
        if (bin === 'pg_restore' && args[0] === '--list') {
          return { stdout: tocExemplo, stderr: '' };
        }
        if (bin === 'pg_restore' && args.includes('--use-list')) {
          const listaPath = args[args.indexOf('--use-list') + 1];
          conteudoListaRestore = readFileSync(listaPath, 'utf8');
          return { stdout: '', stderr: '' };
        }
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          const resp = responderPsqlPapeisERlsOk(sql, opts);
          if (resp) return resp;
          if (sql.includes('FROM pg_database') && sql.includes('rolcreatedb')) return { stdout: '1|t\n', stderr: '' };
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          if (sql.includes('count(*)::int')) return { stdout: '0\n', stderr: '' };
          if (sql.includes('controle.migracao')) return { stdout: '0142_teste.sql\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    await ops.copiarDadosCompleto(DESTINO, { banco_origem: 'macuxierp_homolog' });

    const dumpCall = chamadas.find((c) => c.bin === 'pg_dump');
    assert.ok(dumpCall, 'pg_dump deve ser chamado');
    assert.equal(dumpCall.pgDatabase, 'macuxierp_homolog');
    assert.ok(dumpCall.args.includes('--format=custom'));
    assert.ok(dumpCall.args.includes('--no-owner'));
    assert.ok(dumpCall.args.includes('--no-privileges'));
    assert.ok(dumpCall.args.includes('--enable-row-security'));

    const extCall = chamadas.find((c) => c.bin === 'psql' && c.args.some((a) => a.includes('CREATE EXTENSION IF NOT EXISTS pgcrypto')));
    assert.ok(extCall, 'deve garantir extensões pgcrypto, pg_trgm e unaccent antes do pg_restore');
    assert.match(extCall.args[extCall.args.length - 1], /pg_trgm/);
    assert.match(extCall.args[extCall.args.length - 1], /unaccent/);

    const listCall = chamadas.find((c) => c.bin === 'pg_restore' && c.args[0] === '--list');
    assert.ok(listCall, 'pg_restore --list deve ser executado');

    const restoreCall = chamadas.find((c) => c.bin === 'pg_restore' && c.args.includes('--use-list'));
    assert.ok(restoreCall, 'pg_restore --use-list deve ser executado');
    assert.ok(restoreCall.args.includes('--no-comments'));
    assert.ok(restoreCall.args.includes('--no-owner'));
    assert.ok(restoreCall.args.includes('--no-privileges'));
    assert.ok(restoreCall.args.includes('--single-transaction'));
    assert.ok(!restoreCall.args.includes('--clean'), 'banco destino vazio não deve usar --clean');
    assert.ok(restoreCall.args.includes('--exit-on-error'));
    assert.ok(restoreCall.args.includes('--dbname'));
    assert.equal(restoreCall.args[restoreCall.args.indexOf('--dbname') + 1], DESTINO.banco);

    const grantsCall = chamadas.find((c) => c.bin === 'psql' && c.args.some((a) => a.endsWith('reaplicar-grants-pos-restore.sql')));
    assert.ok(grantsCall, 'BD-02: rotina SQL oficial reaplicar-grants-pos-restore.sql deve ser executada no Passo 4');

    assert.ok(!conteudoListaRestore.includes('pgaudit'));
    assert.ok(!conteudoListaRestore.includes('EVENT TRIGGER'));
    assert.ok(!conteudoListaRestore.includes('SCHEMA - public'));
    assert.ok(conteudoListaRestore.includes('SCHEMA - plataforma'));

    // conferirPosCopia respeita banco_origem, usa COUNT(*) exato e autentica os 4 papéis + RLS
    chamadas.length = 0;
    const conf = await ops.conferirPosCopia(DESTINO, { banco_origem: 'macuxierp_homolog' });
    assert.ok(conf.every((i) => i.conferido), `todos os itens devem conferir: ${JSON.stringify(conf.filter((i) => !i.conferido))}`);
    assert.ok(chamadas.some((c) => c.bin === 'psql' && c.args.includes('macuxierp_homolog')));
    for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', 'macuxierp_config']) {
      assert.ok(chamadas.some((c) => c.bin === 'psql' && c.pgUser === papel), `deve autenticar como ${papel}`);
    }

    // Recusa banco_origem inválido
    await assert.rejects(
      () => ops.copiarDadosCompleto(DESTINO, { banco_origem: 'Banco;DROP' }),
      (err) => err.codigo === 'DESTINO_INVALIDO',
    );
  });

  it('inspecionarServidor classifica todas as situações BD-05 (preparado, com_dados, incompleto, outro_sistema, historico_ilegivel, vazio) e controlador suporta inspecionar/testar/preparar', async () => {
    const env = criarAmbienteTeste('multibanco-inspecionar');
    const totalOb = TABELAS_OBRIGATORIAS_CONFERENCIA.length;
    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin !== 'psql') return { stdout: '', stderr: '' };
        const host = opts?.env?.PGHOST;
        const db = args[args.indexOf('-d') + 1];
        const sql = args[args.length - 1] || '';

        if (host === HOST_ATUAL) {
          if (sql.includes('FROM pg_database WHERE datistemplate = false')) {
            return { stdout: 'macuxierp\nmacuxierp_hml\npostgres\n', stderr: '' };
          }
        }
        if (sql.includes("current_setting('server_version')")) {
          return { stdout: '16.6|t|t|t\n', stderr: '' };
        }
        if (sql.includes('pg_database_size(d.datname)')) {
          return {
            stdout: [
              'macuxierp_com_dados|209715200',
              'macuxierp_incompleto|9437184',
              'macuxierp_ilegivel|9437184',
              'macuxierp_novo|104857600',
              'macuxierp_vazio|8388608',
              'postgres|7340032',
            ].join('\n') + '\n',
            stderr: '',
          };
        }
        if (sql.includes("to_regclass('controle.migracao')")) {
          if (db === 'macuxierp_novo') return { stdout: `45|0|1|${totalOb}|1\n`, stderr: '' };
          if (db === 'macuxierp_com_dados') return { stdout: `45|0|1|${totalOb}|1\n`, stderr: '' };
          if (db === 'macuxierp_incompleto') return { stdout: '1|0|1|0|0\n', stderr: '' };
          if (db === 'macuxierp_ilegivel') return { stdout: `45|0|1|${totalOb}|1\n`, stderr: '' };
          if (db === 'macuxierp_vazio') return { stdout: '0|0|0|0|0\n', stderr: '' };
          if (db === 'postgres') return { stdout: '2|0|0|0|0\n', stderr: '' };
        }
        if (sql.includes('FROM controle.migracao')) {
          if (db === 'macuxierp_ilegivel') {
            throw Object.assign(new Error('permission denied for table migracao'), {
              stderr: 'ERROR:  permission denied for table migracao',
            });
          }
          return { stdout: '0145_api_rest_embutir_arvore_catalogo.sql\n', stderr: '' };
        }
        if (sql.includes('SELECT EXISTS (SELECT 1 FROM plataforma.tenant')) {
          return { stdout: db === 'macuxierp_com_dados' ? 't\n' : 'f\n', stderr: '' };
        }
        if (sql.includes('pg_total_relation_size(c.oid)::bigint')) {
          return { stdout: 'fiscal|nfe_xml|4096000|1200\npedido|pedido_item|2048000|8500\n', stderr: '' };
        }
        if (sql.includes('FROM pg_database WHERE datname =')) {
          return { stdout: '1\n', stderr: '' };
        }
        if (sql.includes('count(*)::int')) {
          return { stdout: '0\n', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    const insp = await ops.inspecionarServidor(DESTINO, { bancoAlvo: 'macuxierp_novo' });
    assert.equal(insp.banco_selecionado, 'macuxierp_novo');
    assert.equal(insp.versao_pg, '16.6');
    assert.deepEqual(
      insp.bancos_destino.map((b) => [b.nome, b.situacao, b.ultima_migracao]),
      [
        ['macuxierp_com_dados', 'com_dados', '0145_api_rest_embutir_arvore_catalogo.sql'],
        ['macuxierp_incompleto', 'incompleto', '0145_api_rest_embutir_arvore_catalogo.sql'],
        ['macuxierp_ilegivel', 'historico_ilegivel', null],
        ['macuxierp_novo', 'preparado', '0145_api_rest_embutir_arvore_catalogo.sql'],
        ['macuxierp_vazio', 'vazio', null],
        ['postgres', 'outro_sistema', null],
      ],
    );
    assert.deepEqual(insp.bancos_origem, ['macuxierp', 'macuxierp_hml', 'postgres']);
    assert.equal(insp.maiores_tabelas.length, 2);
    assert.equal(insp.maiores_tabelas[0].tabela, 'nfe_xml');

    // Testa controlador com verbo inspecionar, testar enriquecido e preparar -> copiar exigindo sobrescrita
    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes: {
        ...ops,
        adquirirTrava: (fn) => fn(),
        async prepararBanco() {
          return { banco_criado: false, ultima_migracao: '0145_api_rest_embutir_arvore_catalogo.sql', papeis_ok: true, modo_preparo: 'superadmin', duracao_ms: 5 };
        },
        async pausarWorker() {},
        async retomarWorker() {},
      },
    });

    const resInsp = await controlador.processarRequisicao({
      verbo: 'inspecionar',
      ator_id: 'sa-1',
      destino: DESTINO,
      banco_alvo: 'macuxierp_novo',
    });
    assert.equal(resInsp.ok, true);
    assert.equal(resInsp.bancos_destino.length, 6);
    assert.deepEqual(resInsp.bancos_origem, ['macuxierp', 'macuxierp_hml', 'postgres']);

    const resTestar = await controlador.processarRequisicao({
      verbo: 'testar',
      ator_id: 'sa-1',
      destino: DESTINO,
    });
    assert.equal(resTestar.ok, true);
    assert.equal(resTestar.diagnostico.destino_tem_dados, false);
    assert.equal(resTestar.bancos_destino.length, 6);
    assert.deepEqual(resTestar.bancos_origem, ['macuxierp', 'macuxierp_hml', 'postgres']);

    // Preparar marca destino_tem_dados = true; copiar em seguida sem confirmar_sobrescrita é bloqueado com DESTINO_COM_DADOS
    const resPrep = await controlador.processarRequisicao({
      verbo: 'preparar',
      ator_id: 'sa-1',
      operacao_id: resTestar.operacao_id,
      destino: DESTINO,
      modo_preparo: 'superadmin',
    });
    assert.equal(resPrep.ok, true);

    const resCopiarSemConf = await controlador.processarRequisicao({
      verbo: 'copiar',
      ator_id: 'sa-1',
      operacao_id: resTestar.operacao_id,
      destino: DESTINO,
      confirmar_sobrescrita: false,
    });
    assert.equal(resCopiarSemConf.ok, false);
    assert.equal(resCopiarSemConf.codigo, 'DESTINO_COM_DADOS');
  });
});

describe('macuxi-erp-dbctl — filtro de ruído Docker Compose, sub-etapas vivas (Etapa 3) e conferirPosCopia resiliente', () => {
  it('filtra linhas de progresso do Docker Compose analisando stderr + stdout e nunca devolve ruído como mensagem de erro', async () => {
    assert.equal(ehLinhaRuidoDocker(' Container macuxierp-api  Creating'), true);
    assert.equal(ehLinhaRuidoDocker(' ✔ Container macuxierp-api  Started'), true);
    assert.equal(ehLinhaRuidoDocker(' Network macuxierp_default  Created'), true);
    assert.equal(ehLinhaRuidoDocker('[+] Running 2/2'), true);
    assert.equal(ehLinhaRuidoDocker('ERROR: permission denied for schema plataforma'), false);

    const ruidoPuro = [
      '\x1b[1A\x1b[2K Container prep-1-migrar-run-1  Creating',
      ' Container prep-1-migrar-run-1  Created',
      ' Container prep-1-migrar-run-1  Starting',
      ' Container prep-1-migrar-run-1  Started',
      '[+] Running 1/1',
    ].join('\n');
    assert.equal(filtrarRuidoDocker(ruidoPuro), '');

    // 1. stderr só com ruído do Docker, erro real no stdout -> extrai o erro do stdout sem ruído do Docker
    const errRuidoStderrErroStdout = Object.assign(
      new Error(`Command failed: bash /opt/macuxi-erp-dbctl/banco.sh\n${ruidoPuro}`),
      {
        stderr: ruidoPuro,
        stdout: `[banco] 12:00:00 DBaaS: PostgreSQL 16.6\n[banco] ERRO: migrações falharam 3 vezes\nERROR: relation "x" already exists`,
      },
    );
    const diag1 = diagnosticarErroPsql(errRuidoStderrErroStdout, DESTINO, { ferramenta: 'psql' });
    assert.equal(diag1.codigo, 'ERRO_PSQL');
    assert.match(diag1.mensagem, /migrações falharam 3 vezes/);
    assert.ok(!/Container\s+\S+\s+(?:Creating|Created|Starting|Started)/i.test(diag1.mensagem));

    // 2. stderr mistura ruído do Docker + erro real de pg_restore -> devolve apenas o erro real
    const errMisturado = Object.assign(new Error('Command failed: pg_restore ...'), {
      stderr: `${ruidoPuro}\npg_restore: error: could not execute query: ERROR: role "foo" does not exist`,
      stdout: '',
    });
    const diag2 = diagnosticarErroPsql(errMisturado, DESTINO, { ferramenta: 'pg_restore' });
    assert.equal(diag2.codigo, 'CREDENCIAIS_INVALIDAS');
    assert.ok(!/Container\s+prep-1/i.test(diag2.mensagem));

    // 3. stderr e stdout contendo APENAS ruído do Docker -> fallback limpo sem ruído
    const errSoRuido = Object.assign(new Error(`Command failed: psql -X\n${ruidoPuro}`), {
      stderr: ruidoPuro,
      stdout: ' Container macuxierp-api  Running\n',
    });
    const diag3 = diagnosticarErroPsql(errSoRuido, DESTINO, { ferramenta: 'pg_restore' });
    assert.equal(diag3.codigo, 'FALHA_COPIA');
    assert.match(diag3.mensagem, /Falha ao executar pg_restore no servidor PostgreSQL destino/);
    assert.ok(!/Container\s+/i.test(diag3.mensagem));

    // 4. rodarCompose (pausarWorker) com ruído do Docker no stderr e erro real no stdout
    const env = criarAmbienteTeste('compose-ruido');
    const opsCompose = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin) {
        if (bin === 'docker') {
          throw Object.assign(new Error(`Command failed: docker compose stop macuxierp-worker\n${ruidoPuro}`), {
            stderr: ' Container macuxierp-worker  Stopping\n Container macuxierp-worker  Stopped\n',
            stdout: 'Error response from daemon: container is restarting',
          });
        }
        return { stdout: '', stderr: '' };
      },
    });
    await assert.rejects(
      () => opsCompose.pausarWorker(),
      (err) => {
        assert.equal(err.codigo, 'FALHA_DOCKER_COMPOSE');
        assert.match(err.message, /container is restarting/i);
        assert.ok(!/Container macuxierp-worker\s+Stopping/i.test(err.message));
        return true;
      },
    );

    // 5. rodarCompose quando há APENAS ruído do Docker (sem erro em stdout/stderr) -> fallback limpo
    const opsComposeSoRuido = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin) {
        if (bin === 'docker') {
          throw Object.assign(new Error(`Command failed: docker compose up -d\n${ruidoPuro}`), {
            stderr: ruidoPuro,
            stdout: '',
          });
        }
        return { stdout: '', stderr: '' };
      },
    });
    await assert.rejects(
      () => opsComposeSoRuido.recriarServicos(),
      (err) => {
        assert.equal(err.codigo, 'FALHA_DOCKER_COMPOSE');
        assert.equal(err.message, 'Falha ao executar docker compose up.');
        return true;
      },
    );
  });

  it('copiarDadosCompleto reporta sub-etapas vivas via aoProgresso (45%, 55%, 68%, 76%) e controlador propaga progresso_pct, iniciada_em_utc e detalhe em tempo real', async () => {
    const env = criarAmbienteTeste('subetapas-vivas');
    const eventos = [];
    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin === 'pg_restore' && args[0] === '--list') {
          return { stdout: '6; 2615 16601 SCHEMA - plataforma macuxi_admin\n', stderr: '' };
        }
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          const resp = responderPsqlPapeisERlsOk(sql, opts);
          if (resp) return resp;
          if (sql.includes('FROM pg_database') && sql.includes('rolcreatedb')) return { stdout: '1|t\n', stderr: '' };
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          if (sql.includes('count(*)::int')) return { stdout: '0\n', stderr: '' };
          if (sql.includes('controle.migracao')) return { stdout: '0142_teste.sql\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    await ops.copiarDadosCompleto(DESTINO, {
      aoProgresso(pct, detalhe) {
        eventos.push([pct, detalhe]);
      },
    });

    assert.deepEqual(eventos, [
      [45, 'Passo 1/4 · Preparando extensões no destino…'],
      [55, 'Passo 2/4 · Gerando backup da origem (pg_dump)…'],
      [68, 'Passo 3/4 · Restaurando tabelas no destino (pg_restore)…'],
      [76, 'Passo 4/4 · Reaplicando migrações e papéis…'],
    ]);

    // Verifica propagação ao vivo no controlador (progresso_pct, iniciada_em_utc e etapas[2].detalhe)
    const snapshotsDuranteEtapa3 = [];
    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes: {
        adquirirTrava: (fn) => fn(),
        async testarConexao() {
          return {
            versao_pg: '16.6',
            tls: true,
            tls_verificado: false,
            latencia_ms: 4,
            createdb: true,
            createrole: true,
            rota_dev: 'eth0',
            banco_existe: true,
            destino_tem_dados: false,
            tabelas_existentes: 0,
            espaco_livre_bytes: 40 * 1024 ** 3,
            tamanho_origem_bytes: 1024 ** 3,
            espaco_suficiente: true,
          };
        },
        async pausarWorker() {},
        async retomarWorker() {},
        async copiarDadosCompleto(_dest, opcoes) {
          opcoes.aoProgresso(45, 'Passo 1/4 · Preparando extensões no destino…');
          const reg = [...controlador.operacoesMemoria.values()][0];
          snapshotsDuranteEtapa3.push({ pct: reg.progresso.progresso_pct, detalhe: reg.progresso.etapas[2].detalhe });
          opcoes.aoProgresso(68, 'Passo 3/4 · Restaurando tabelas no destino (pg_restore)…');
          snapshotsDuranteEtapa3.push({ pct: reg.progresso.progresso_pct, detalhe: reg.progresso.etapas[2].detalhe });
        },
        async conferirPosCopia() {
          return [{ item: 'Última migração', origem: '0142.sql', destino: '0142.sql', conferido: true }];
        },
      },
    });

    const t = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
    const c = await controlador.processarRequisicao({ verbo: 'copiar', ator_id: 'sa-1', operacao_id: t.operacao_id, destino: DESTINO });
    assert.equal(c.ok, true);
    assert.ok(typeof c.progresso.iniciada_em_utc === 'string' && c.progresso.iniciada_em_utc.length > 0);
    await controlador.operacoesMemoria.get(t.operacao_id)._promessa;

    assert.deepEqual(snapshotsDuranteEtapa3, [
      { pct: 45, detalhe: 'Passo 1/4 · Preparando extensões no destino…' },
      { pct: 68, detalhe: 'Passo 3/4 · Restaurando tabelas no destino (pg_restore)…' },
    ]);
    const final = await controlador.processarRequisicao({ verbo: 'operacao', operacao_id: t.operacao_id });
    assert.equal(final.progresso.status, 'concluida');
    assert.equal(final.progresso.progresso_pct, 100);
    assert.equal(final.progresso.iniciada_em_utc, c.progresso.iniciada_em_utc);
  });

  it('BD-01 e BD-05: conferirPosCopia usa COUNT(*) exato (sem reltuples), reprova tabela ausente e proíbe migOrigem === null && migDestino === null dar conferido: true', async () => {
    const env = criarAmbienteTeste('conferencia-tabela-ausente');
    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin !== 'psql') return { stdout: '', stderr: '' };
        const sql = args[args.length - 1] || '';
        assert.ok(!sql.includes('reltuples'), 'BD-01: conferirPosCopia nunca pode usar pg_class.reltuples');
        if (sql.includes('controle.migracao')) {
          throw Object.assign(new Error('Command failed: psql -X'), {
            stderr: 'ERROR:  relation "controle.migracao" does not exist',
          });
        }
        if (sql.includes('FROM unnest(ARRAY[') && sql.includes('to_regclass(t)')) {
          // Simula cadastros.produto ausente no destino
          const isDest = opts?.env?.PGHOST === HOST_NOVO;
          return {
            stdout:
              TABELAS_OBRIGATORIAS_CONFERENCIA.map((t) => `${t}|${isDest && t === 'cadastros.produto' ? '0' : '1'}`).join('\n') +
              '\n',
            stderr: '',
          };
        }
        const resp = responderPsqlPapeisERlsOk(sql, opts);
        if (resp) return resp;
        return { stdout: '', stderr: '' };
      },
    });

    const conf = await ops.conferirPosCopia(DESTINO);
    const itemMig = conf.find((c) => c.item === 'Última migração');
    assert.ok(itemMig);
    assert.equal(itemMig.origem, '—');
    assert.equal(itemMig.destino, '—');
    assert.equal(itemMig.conferido, false);

    const itemProd = conf.find((c) => c.item === 'cadastros.produto');
    assert.ok(itemProd);
    assert.equal(itemProd.destino, 'ausente');
    assert.equal(itemProd.conferido, false);
  });
});

describe('macuxi-erp-dbctl — Bloco 1 (BD-01..BD-05): credenciais, staging atômico e falha dupla do worker', () => {
  it('BD-02: recusa prepararBanco, copiarDadosCompleto e conferirPosCopia sem engolir credenciais ausentes em gerados.env', async () => {
    const env = criarAmbienteTeste('sem-credenciais', { comGeradosEnv: false });
    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando() {
        return { stdout: '', stderr: '' };
      },
    });

    await assert.rejects(() => ops.prepararBanco(DESTINO, { modoPreparo: 'completo' }), (e) => e.codigo === 'CREDENCIAIS_PAPEIS_AUSENTES');
    await assert.rejects(() => ops.copiarDadosCompleto(DESTINO), (e) => e.codigo === 'CREDENCIAIS_PAPEIS_AUSENTES');
    await assert.rejects(() => ops.conferirPosCopia(DESTINO), (e) => e.codigo === 'CREDENCIAIS_PAPEIS_AUSENTES');
  });

  it('BD-02 (VM real · MACUXIERP_SENHA_CONFIG vazia/ausente + MACUXIERP_SENHA_MAIL em gerados.env): aplica NOLOGIN, exige rolcanlogin=f, valida SET LOCAL ROLE via macuxierp_app e autentica macuxierp_mail', async () => {
    const env = criarAmbienteTeste('vm-real-config-vazia', { comGeradosEnv: false });
    const senhaApp = '11'.repeat(32);
    const senhaWorker = '22'.repeat(32);
    const senhaLeitura = '33'.repeat(32);
    const senhaMail = '55'.repeat(32);
    writeFileSync(
      join(env.pastaApp, 'gerados.env'),
      [
        `MACUXIERP_SENHA_APP=${senhaApp}`,
        `MACUXIERP_SENHA_WORKER=${senhaWorker}`,
        `MACUXIERP_SENHA_LEITURA=${senhaLeitura}`,
        `MACUXIERP_SENHA_MAIL=${senhaMail}`,
      ].join('\n') + '\n',
      { mode: 0o600 },
    );
    writeFileSync(join(env.pastaApp, '.env'), 'MACUXIERP_SENHA_CONFIG=\n', { mode: 0o600 });

    const chamadasPsql = [];
    let forcarConfigComLogin = false;

    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          chamadasPsql.push({ args: [...args], sql, pgUser: opts?.env?.PGUSER, pgPassword: opts?.env?.PGPASSWORD });
          if (forcarConfigComLogin && sql.includes('FROM pg_roles r') && sql.includes('macuxierp_app')) {
            return responderPsqlPapeisERlsOk(sql, opts, { configComLogin: true, mailComLogin: true });
          }
          const resp = responderPsqlPapeisERlsOk(sql, opts, { configComLogin: false, mailComLogin: true });
          if (resp) return resp;
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          if (sql.includes('controle.migracao')) return { stdout: '0145_teste.sql\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    const prep = await ops.prepararBanco(DESTINO, { modoPreparo: 'completo' });
    assert.equal(prep.papeis_ok, true);

    const alterRoles = chamadasPsql.find((c) => c.sql.includes('ALTER ROLE macuxierp_app LOGIN PASSWORD'));
    assert.ok(alterRoles, 'deve aplicar SCRAM nos papéis obrigatórios');
    assert.match(alterRoles.sql, /ALTER ROLE macuxierp_worker LOGIN PASSWORD 'SCRAM-SHA-256\$/);
    assert.match(alterRoles.sql, /ALTER ROLE macuxierp_leitura LOGIN PASSWORD 'SCRAM-SHA-256\$/);
    assert.match(alterRoles.sql, /ALTER ROLE macuxierp_mail LOGIN PASSWORD 'SCRAM-SHA-256\$/);
    assert.match(alterRoles.sql, /ALTER ROLE macuxierp_config NOLOGIN PASSWORD NULL;/);
    assert.ok(!alterRoles.sql.includes('ALTER ROLE macuxierp_config LOGIN PASSWORD'));

    // Nunca autentica diretamente como macuxierp_config; valida via SET LOCAL ROLE em macuxierp_app com --single-transaction
    assert.ok(!chamadasPsql.some((c) => c.pgUser === 'macuxierp_config'));
    const sondaSetRole = chamadasPsql.find(
      (c) => c.pgUser === 'macuxierp_app' && c.sql.includes('SET LOCAL ROLE macuxierp_config'),
    );
    assert.ok(sondaSetRole, 'deve validar macuxierp_config via SET LOCAL ROLE em macuxierp_app');
    assert.ok(sondaSetRole.args.includes('--single-transaction'));

    const sondaMail = chamadasPsql.find((c) => c.pgUser === 'macuxierp_mail');
    assert.ok(sondaMail, 'deve autenticar como macuxierp_mail quando MACUXIERP_SENHA_MAIL está presente');
    assert.equal(sondaMail.pgPassword, senhaMail);

    // conferirPosCopia aprova 5/5 com detalhe explícito de NOLOGIN
    const conf = await ops.conferirPosCopia(DESTINO);
    const itemPapeis = conf.find((c) => c.item === 'Papéis autenticados (5)');
    assert.ok(itemPapeis);
    assert.equal(itemPapeis.conferido, true);
    assert.match(itemPapeis.destino, /5\/5 verificados e íntegros \(macuxierp_config NOLOGIN via SET LOCAL ROLE\)/);

    // Se pg_roles devolver macuxierp_config com rolcanlogin=t quando MACUXIERP_SENHA_CONFIG está vazia -> reprova!
    forcarConfigComLogin = true;
    await assert.rejects(
      () => ops.prepararBanco(DESTINO, { modoPreparo: 'completo' }),
      (err) => err.codigo === 'FALHA_PAPEIS_RLS' && /macuxierp_config atributos fora do padrão/.test(err.message),
    );
  });

  it('BD-02 (VM real · MACUXIERP_SENHA_CONFIG preenchida em .env + MACUXIERP_SENHA_MAIL em gerados.env): aplica SCRAM LOGIN, exige rolcanlogin=t e autentica macuxierp_config com senha do .env', async () => {
    const env = criarAmbienteTeste('vm-real-config-env', { comGeradosEnv: false });
    const senhaApp = '11'.repeat(32);
    const senhaWorker = '22'.repeat(32);
    const senhaLeitura = '33'.repeat(32);
    const senhaConfigEnv = '44'.repeat(32);
    const senhaConfigGeradosAntiga = '99'.repeat(32);
    const senhaMail = '55'.repeat(32);

    // .env guarda MACUXIERP_SENHA_CONFIG (prevalece sobre gerados.env) e também serve de fallback para obrigatória ausente em gerados.env
    writeFileSync(
      join(env.pastaApp, 'gerados.env'),
      [
        `MACUXIERP_SENHA_APP=${senhaApp}`,
        `MACUXIERP_SENHA_WORKER=${senhaWorker}`,
        `MACUXIERP_SENHA_MAIL=${senhaMail}`,
        `MACUXIERP_SENHA_CONFIG=${senhaConfigGeradosAntiga}`,
      ].join('\n') + '\n',
      { mode: 0o600 },
    );
    writeFileSync(
      join(env.pastaApp, '.env'),
      [
        `MACUXIERP_SENHA_LEITURA=${senhaLeitura}`,
        `MACUXIERP_SENHA_CONFIG=${senhaConfigEnv}`,
      ].join('\n') + '\n',
      { mode: 0o600 },
    );

    const chamadasPsql = [];
    let forcarConfigSemLogin = false;

    const ops = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          chamadasPsql.push({ args: [...args], sql, pgUser: opts?.env?.PGUSER, pgPassword: opts?.env?.PGPASSWORD });
          if (forcarConfigSemLogin && sql.includes('FROM pg_roles r') && sql.includes('macuxierp_app')) {
            return responderPsqlPapeisERlsOk(sql, opts, { configComLogin: false, mailComLogin: true });
          }
          const resp = responderPsqlPapeisERlsOk(sql, opts, { configComLogin: true, mailComLogin: true });
          if (resp) return resp;
          if (sql.includes('FROM pg_database')) return { stdout: '1\n', stderr: '' };
          if (sql.includes('controle.migracao')) return { stdout: '0145_teste.sql\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    const prep = await ops.prepararBanco(DESTINO, { modoPreparo: 'completo' });
    assert.equal(prep.papeis_ok, true);

    const alterRoles = chamadasPsql.find((c) => c.sql.includes('ALTER ROLE macuxierp_app LOGIN PASSWORD'));
    assert.ok(alterRoles);
    assert.match(alterRoles.sql, /ALTER ROLE macuxierp_config LOGIN PASSWORD 'SCRAM-SHA-256\$/);
    assert.match(alterRoles.sql, /ALTER ROLE macuxierp_mail LOGIN PASSWORD 'SCRAM-SHA-256\$/);
    assert.ok(!alterRoles.sql.includes('NOLOGIN'));

    const sondaConfig = chamadasPsql.find((c) => c.pgUser === 'macuxierp_config');
    assert.ok(sondaConfig, 'deve autenticar diretamente como macuxierp_config');
    assert.equal(sondaConfig.pgPassword, senhaConfigEnv, 'MACUXIERP_SENHA_CONFIG do .env deve prevalecer sobre gerados.env');
    assert.ok(!chamadasPsql.some((c) => c.sql.includes('SET LOCAL ROLE macuxierp_config')));

    const conf = await ops.conferirPosCopia(DESTINO);
    const itemPapeis = conf.find((c) => c.item === 'Papéis autenticados (5)');
    assert.ok(itemPapeis);
    assert.equal(itemPapeis.conferido, true);
    assert.equal(itemPapeis.destino, '5/5 autenticados e íntegros');

    // Se pg_roles devolver macuxierp_config com rolcanlogin=f quando MACUXIERP_SENHA_CONFIG está preenchida -> reprova!
    forcarConfigSemLogin = true;
    await assert.rejects(
      () => ops.prepararBanco(DESTINO, { modoPreparo: 'completo' }),
      (err) => err.codigo === 'FALHA_PAPEIS_RLS' && /macuxierp_config atributos fora do padrão/.test(err.message),
    );
  });

  it('BD-03: destino existente com dados + CREATEDB usa staging temporário, promove atomicamente e descarta staging em falha preservando destino', async () => {
    const env = criarAmbienteTeste('staging-atomico');
    const sqls = [];
    const restoreCalls = [];

    // 1) Falha no pg_restore dentro do staging -> staging é descartado e destino NÃO sofre RENAME nem DROP
    const opsFalha = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      conferirRota: () => 'eth0',
      async executarComando(bin, args, opts) {
        if (bin === 'pg_restore' && args[0] === '--list') {
          return { stdout: '6; 2615 16601 SCHEMA - plataforma macuxi_admin\n', stderr: '' };
        }
        if (bin === 'pg_restore' && args.includes('--use-list')) {
          restoreCalls.push([...args]);
          throw Object.assign(new Error('interrompido'), { stderr: 'pg_restore: error: aborted by signal' });
        }
        if (bin === 'psql') {
          const sql = args[args.length - 1] || '';
          sqls.push({ db: args[args.indexOf('-d') + 1], sql });
          const resp = responderPsqlPapeisERlsOk(sql, opts);
          if (resp) return resp;
          if (sql.includes('FROM pg_database') && sql.includes('rolcreatedb')) return { stdout: '1|t\n', stderr: '' };
          if (sql.includes('count(*)::int')) return { stdout: '12\n', stderr: '' };
          return { stdout: '', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      },
    });

    await assert.rejects(() => opsFalha.copiarDadosCompleto(DESTINO), (e) => e.codigo === 'FALHA_COPIA');
    assert.equal(restoreCalls.length, 1);
    assert.ok(restoreCalls[0].includes('--single-transaction'));
    const dbAlvoRestore = restoreCalls[0][restoreCalls[0].indexOf('--dbname') + 1];
    assert.match(dbAlvoRestore, /^macuxierp_novo_stg_[0-9a-f]{8}$/);
    assert.ok(sqls.some((s) => s.sql.includes(`CREATE DATABASE ${dbAlvoRestore}`)));
    assert.ok(sqls.some((s) => s.sql.includes(`DROP DATABASE IF EXISTS ${dbAlvoRestore}`)));
    assert.ok(!sqls.some((s) => s.sql.includes(`ALTER DATABASE ${DESTINO.banco} RENAME`)));
  });

  it('BD-04: retomarWorker confirma estado running via docker compose ps e falha dupla expõe erro_mensagem + erro_worker', async () => {
    const env = criarAmbienteTeste('worker-falha-dupla');
    const dockerCalls = [];
    const opsWorkerFalha = criarOperacoesReaisHost({
      pastaApp: env.pastaApp,
      pastaScripts: env.base,
      arquivoTrava: env.arquivoTrava,
      pastaTmpBase: env.pastaTmpBase,
      tentativasConfirmacaoWorker: 2,
      intervaloConfirmacaoWorkerMs: 1,
      conferirRota: () => 'eth0',
      async executarComando(bin, args) {
        if (bin === 'docker') {
          dockerCalls.push([...args]);
          if (args.includes('ps')) {
            return { stdout: '\n', stderr: '' };
          }
        }
        return { stdout: '', stderr: '' };
      },
    });

    await assert.rejects(
      () => opsWorkerFalha.retomarWorker(),
      (err) => {
        assert.equal(err.codigo, 'FALHA_RETOMAR_WORKER');
        assert.match(err.message, /macuxierp-worker não atingiu estado running/i);
        return true;
      },
    );
    assert.ok(dockerCalls.some((a) => a.includes('ps') && a.includes('--status') && a.includes('running') && a.includes('--services') && a.includes('macuxierp-worker')));

    // Falha dupla no controlador (Etapa 3 falha E retomarWorker falha) -> expõe erro_mensagem + erro_worker simultaneamente
    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes: {
        adquirirTrava: (fn) => fn(),
        async testarConexao() {
          return {
            versao_pg: '16.6',
            tls: true,
            tls_verificado: false,
            latencia_ms: 4,
            createdb: true,
            createrole: true,
            rota_dev: 'eth0',
            banco_existe: true,
            destino_tem_dados: false,
            tabelas_existentes: 0,
            espaco_livre_bytes: 40 * 1024 ** 3,
            tamanho_origem_bytes: 1024 ** 3,
            espaco_suficiente: true,
          };
        },
        async pausarWorker() {},
        async retomarWorker() {
          const e = new Error('Serviço macuxierp-worker não atingiu estado running após retomada.');
          e.codigo = 'FALHA_RETOMAR_WORKER';
          throw e;
        },
        async copiarDadosCompleto() {
          const e = new Error('Falha no pg_restore ao restaurar staging.');
          e.codigo = 'FALHA_COPIA';
          throw e;
        },
        async conferirPosCopia() {
          return [];
        },
      },
    });

    const t = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
    const c = await controlador.processarRequisicao({ verbo: 'copiar', ator_id: 'sa-1', operacao_id: t.operacao_id, destino: DESTINO });
    assert.equal(c.ok, true);
    await controlador.operacoesMemoria.get(t.operacao_id)._promessa;

    const final = await controlador.processarRequisicao({ verbo: 'operacao', operacao_id: t.operacao_id });
    assert.equal(final.ok, true);
    assert.equal(final.progresso.status, 'falhou');
    assert.equal(final.progresso.erro_codigo, 'FALHA_COPIA');
    assert.equal(final.progresso.erro_mensagem, 'Falha no pg_restore ao restaurar staging.');
    assert.equal(final.progresso.worker_retomado, false);
    assert.equal(final.progresso.erro_worker, 'Serviço macuxierp-worker não atingiu estado running após retomada.');
  });
});

describe('macuxi-erp-dbctl — virada resiliente (operacao_vm_em_andamento e ultima_virada)', () => {
  const diagnosticoOk = {
    versao_pg: '16.6',
    tls: true,
    tls_verificado: false,
    latencia_ms: 4,
    createdb: true,
    createrole: true,
    rota_dev: 'eth0',
    banco_existe: true,
    destino_tem_dados: false,
    tabelas_existentes: 0,
    espaco_livre_bytes: 40 * 1024 ** 3,
    tamanho_origem_bytes: 1024 ** 3,
    espaco_suficiente: true,
  };

  it('a) expõe operacao_vm_em_andamento:true durante ativar, volta a false ao concluir, persiste ultima-virada.json (0640) e c) atualiza ao reverter', async () => {
    const env = criarAmbienteTeste('virada-resiliente-ok');
    let liberarRecriacao;
    let entrouNaRecriacao;
    const recriacaoIniciada = new Promise((r) => {
      entrouNaRecriacao = r;
    });
    let bloquearProximaRecriacao = true;

    const operacoes = {
      adquirirTrava: (fn) => fn(),
      async testarConexao() {
        return diagnosticoOk;
      },
      async recriarServicos() {
        if (bloquearProximaRecriacao) {
          bloquearProximaRecriacao = false;
          entrouNaRecriacao();
          await new Promise((r) => {
            liberarRecriacao = r;
          });
        }
      },
      async validarSaude() {
        return { ok: true, versao: 'v0.3.60' };
      },
    };

    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes,
    });

    // Estado inicial antes de qualquer virada
    const stInicial = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(stInicial.ok, true);
    assert.equal(stInicial.operacao_vm_em_andamento, false);
    assert.equal(stInicial.ultima_virada, null);

    const teste = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
    assert.equal(teste.ok, true);

    // Dispara ativar sem aguardar; pausa em ops.recriarServicos
    const promessaAtivar = controlador.processarRequisicao({
      verbo: 'ativar',
      ator_id: 'sa-1',
      operacao_id: teste.operacao_id,
      destino: DESTINO,
    });
    await recriacaoIniciada;

    const stDurante = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(stDurante.ok, true);
    assert.equal(stDurante.operacao_vm_em_andamento, true);

    liberarRecriacao();
    const resAtivar = await promessaAtivar;
    assert.equal(resAtivar.ok, true);

    const stAposAtivar = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(stAposAtivar.operacao_vm_em_andamento, false);
    assert.ok(stAposAtivar.ultima_virada);
    assert.equal(stAposAtivar.ultima_virada.tipo, 'ativar');
    assert.equal(stAposAtivar.ultima_virada.resultado, 'ok');
    assert.equal(stAposAtivar.ultima_virada.host, DESTINO.host);
    assert.equal(stAposAtivar.ultima_virada.porta, DESTINO.porta);
    assert.equal(stAposAtivar.ultima_virada.banco, DESTINO.banco);
    assert.equal(stAposAtivar.ultima_virada.motivo, null);
    assert.equal(stAposAtivar.ultima_virada.concluida_em_utc, resAtivar.ativado_em_utc);

    // Persistência em disco com modo 0640 e leitura após reinício do controlador
    const caminhoUltimaVirada = join(env.pastaConfig, 'erp', 'ultima-virada.json');
    assert.equal(existsSync(caminhoUltimaVirada), true);
    assert.equal(statSync(caminhoUltimaVirada).mode & 0o777, 0o640);
    const arquivoBruto = readFileSync(caminhoUltimaVirada, 'utf8');
    assert.ok(!arquivoBruto.includes(DESTINO.admin_senha));

    const controladorReiniciado = criarControladorDbctl({ ...env, validarCa: false, operacoes });
    const stReiniciado = await controladorReiniciado.processarRequisicao({ verbo: 'status' });
    assert.equal(stReiniciado.operacao_vm_em_andamento, false);
    assert.deepEqual(stReiniciado.ultima_virada, stAposAtivar.ultima_virada);

    // Reverter atualiza ultima_virada para tipo: 'reverter', resultado: 'ok'
    const resReverter = await controlador.processarRequisicao({ verbo: 'reverter', ator_id: 'sa-1' });
    assert.equal(resReverter.ok, true);

    const stAposReverter = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(stAposReverter.operacao_vm_em_andamento, false);
    assert.ok(stAposReverter.ultima_virada);
    assert.equal(stAposReverter.ultima_virada.tipo, 'reverter');
    assert.equal(stAposReverter.ultima_virada.resultado, 'ok');
    assert.equal(stAposReverter.ultima_virada.host, HOST_ATUAL);
    assert.equal(stAposReverter.ultima_virada.porta, 5432);
    assert.equal(stAposReverter.ultima_virada.banco, 'macuxierp');
    assert.equal(stAposReverter.ultima_virada.motivo, null);
    assert.equal(stAposReverter.ultima_virada.concluida_em_utc, resReverter.revertido_em_utc);
  });

  it('b) quando ativar falha saúde e executa rollback, registra ultima_virada com rollback_executado e motivo sanitizado sem senha', async () => {
    const env = criarAmbienteTeste('virada-resiliente-rollback');
    let chamadasSaude = 0;

    const controlador = criarControladorDbctl({
      ...env,
      validarCa: false,
      operacoes: {
        adquirirTrava: (fn) => fn(),
        async testarConexao() {
          return diagnosticoOk;
        },
        async recriarServicos() {},
        async validarSaude() {
          chamadasSaude += 1;
          if (chamadasSaude === 1) {
            return {
              ok: false,
              motivo: `Saúde falhou com postgres://macuxi_admin:${DESTINO.admin_senha}@${HOST_NOVO}:5432/${DESTINO.banco} PGPASSWORD=${DESTINO.admin_senha}`,
            };
          }
          return { ok: true, versao: 'v0.3.60' };
        },
      },
    });

    const teste = await controlador.processarRequisicao({ verbo: 'testar', ator_id: 'sa-1', destino: DESTINO });
    assert.equal(teste.ok, true);

    const ativ = await controlador.processarRequisicao({
      verbo: 'ativar',
      ator_id: 'sa-1',
      operacao_id: teste.operacao_id,
      destino: DESTINO,
    });
    assert.equal(ativ.ok, false);
    assert.equal(ativ.codigo, 'ROLLBACK_EXECUTADO');

    const st = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(st.operacao_vm_em_andamento, false);
    assert.ok(st.ultima_virada);
    assert.equal(st.ultima_virada.tipo, 'ativar');
    assert.equal(st.ultima_virada.resultado, 'rollback_executado');
    assert.equal(st.ultima_virada.host, DESTINO.host);
    assert.equal(st.ultima_virada.porta, DESTINO.porta);
    assert.equal(st.ultima_virada.banco, DESTINO.banco);
    assert.equal(typeof st.ultima_virada.motivo, 'string');
    assert.ok(st.ultima_virada.motivo.length > 0);
    assert.ok(!st.ultima_virada.motivo.includes(DESTINO.admin_senha));
    assert.ok(!st.ultima_virada.motivo.includes('postgres://macuxi_admin'));

    const caminhoUltimaVirada = join(env.pastaConfig, 'erp', 'ultima-virada.json');
    const disco = readFileSync(caminhoUltimaVirada, 'utf8');
    assert.ok(!disco.includes(DESTINO.admin_senha));
    assert.ok(!disco.includes('postgres://macuxi_admin'));
  });

  it('status expõe admin_usuario opcional de admin.env quando válido e jamais vaza MACUXI_PG_ADMIN_SENHA nem CA PEM', async () => {
    const env = criarAmbienteTeste('status-admin-usuario');
    const senhaSecreta = 'SenhaSuperSecretaAdminEnv#2026!';
    const caFake = '-----BEGIN CERTIFICATE-----\nMIIFAKECERTIFICADOSTATUS2026\n-----END CERTIFICATE-----\n';
    mkdirSync(join(env.pastaApp, 'certs'), { recursive: true });
    writeFileSync(join(env.pastaApp, 'certs', 'dbaas-ca.pem'), caFake, { mode: 0o600 });
    writeFileSync(
      join(env.pastaApp, 'admin.env'),
      `MACUXI_PG_ADMIN_USUARIO=doadmin\nMACUXI_PG_ADMIN_SENHA=${senhaSecreta}\n`,
      { mode: 0o600 },
    );

    const controlador = criarControladorDbctl({
      pastaConfig: env.pastaConfig,
      pastaApp: env.pastaApp,
      pastaTmpBase: env.pastaTmpBase,
      arquivoAuditoria: env.arquivoAuditoria,
      arquivoTrava: env.arquivoTrava,
      validarCa: false,
      operacoes: {},
    });

    // 1) admin.env válido -> devolve admin_usuario, tls_modo verify-full, ZERO senha/PEM
    const st1 = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(st1.ok, true);
    assert.equal(st1.admin_usuario, 'doadmin');
    assert.equal(st1.tls_modo, 'verify-full');
    const json1 = JSON.stringify(st1);
    assert.ok(!json1.includes(senhaSecreta));
    assert.ok(!json1.includes('BEGIN CERTIFICATE'));
    assert.ok(!json1.includes('MIIFAKECERTIFICADOSTATUS2026'));
    assert.ok(!('admin_senha' in st1));
    assert.ok(!('ca_pem' in st1));

    // 2) MACUXI_PG_ADMIN_USUARIO fora do padrão PG -> omite admin_usuario
    writeFileSync(
      join(env.pastaApp, 'admin.env'),
      `MACUXI_PG_ADMIN_USUARIO=Usuario-Invalido!\nMACUXI_PG_ADMIN_SENHA=${senhaSecreta}\n`,
      { mode: 0o600 },
    );
    const st2 = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(st2.ok, true);
    assert.equal('admin_usuario' in st2, false);
    assert.ok(!JSON.stringify(st2).includes(senhaSecreta));

    // 3) admin.env ausente -> omite admin_usuario sem falhar
    rmSync(join(env.pastaApp, 'admin.env'), { force: true });
    const st3 = await controlador.processarRequisicao({ verbo: 'status' });
    assert.equal(st3.ok, true);
    assert.equal('admin_usuario' in st3, false);
  });
});
