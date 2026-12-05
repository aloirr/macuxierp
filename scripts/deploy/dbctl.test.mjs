/**
 * Testes do controlador local `macuxi-dbctl` (ADR 0028, RN-BD-02..13):
 * - Cifra AES-256-GCM (AAD por produto, adulteração recusada, materialização atômica 0600);
 * - Anti-SSRF (localhost, 127/8, ::1, link-local, interface docker0 recusados) e validação CA PEM (PRIVATE KEY recusada);
 * - Unix socket real sem TCP, protocolo JSON fechado (verbo desconhecido recusado);
 * - Cópia assíncrona em 4 etapas reais (exigência de confirmar_sobrescrita, conferência origem × destino,
 *   falha segura na etapa 3 retomando worker e preservando banco atual, zero vazamento de senha);
 * - Trava pré-ativar (recusa ativar sem teste/cópia prévia ou com parâmetros alterados);
 * - Rollback automático <= 30 s no ativar + reversão sob demanda (`reverter`) + auditoria local sem senhas.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  AAD_ERP,
  cifrarConfigBanco,
  decifrarConfigBanco,
  garantirChaveMestraDbctl,
  materializarDoCofre,
} from './producao/dbctl-cripto.mjs';
import { criarControladorDbctl, iniciarServidorUnixDbctl } from './producao/dbctl-servidor.mjs';
import { conferirRotaHost, sanitizarSemSegredos, validarDestino } from './producao/dbctl-validar.mjs';

const raiz = mkdtempSync(join(tmpdir(), 'macuxi-dbctl-test-'));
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

describe('macuxi-dbctl — cifra AES-256-GCM e validadores (ADR 0028)', () => {
  it('cifra, decifra, rejeita AAD/adulteração e materializa arquivos 0600 sem vazar senha', () => {
    const dir = join(raiz, 'cripto');
    const chavePath = join(dir, 'dbctl-master.key');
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

describe('macuxi-dbctl — Unix socket fechado, 4 etapas do copiar, trava pré-ativar, rollback e reverter', () => {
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
