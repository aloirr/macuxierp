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
import { criarControladorDbctl, iniciarServidorUnixDbctl, montarSqlSnapshotSuperadmin } from './producao/dbctl-servidor.mjs';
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

function criarAmbienteTeste(nome) {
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
    assert.match(sh, /RuntimeDirectory=macuxi-erp-dbctl/);
    assert.match(sh, /RuntimeDirectoryMode=0750/);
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
