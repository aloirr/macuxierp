/**
 * `ambiente-vm.sh` (T-0024, T-0057 ADR 0014 §11): o gerados.env ganha os segredos gerados UMA vez, o pepper da entrada
 * incluído, sem regenerar na publicação seguinte e sem valor no log. Roda o script de verdade com MACUXIERP_DIR e
 * MACUXI_FDV_DIR em pastas temporárias (configuração do FDV fictícia) e o usuário atual como dono.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'producao', 'ambiente-vm.sh');
const pasta = mkdtempSync(join(tmpdir(), 'ambiente-vm-'));
after(() => rmSync(pasta, { recursive: true, force: true }));

const erp = join(pasta, 'macuxierp');
const fdv = join(pasta, 'macuxi');
mkdirSync(erp, { recursive: true });
mkdirSync(fdv, { recursive: true });
writeFileSync(join(fdv, 'banco.env'), 'MACUXI_PG_HOST=banco.exemplo.invalid\nMACUXI_PG_PORTA=5432\n');
writeFileSync(join(fdv, 'admin.env'), 'MACUXI_PG_ADMIN_USUARIO=admin_ficticio\nMACUXI_PG_ADMIN_SENHA=senha-ficticia\n');
writeFileSync(join(fdv, 'segredos.env'), '');

function rodar() {
  const r = spawnSync('bash', [SCRIPT, userInfo().username], {
    env: { PATH: process.env.PATH, MACUXIERP_DIR: erp, MACUXI_FDV_DIR: fdv },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { status: r.status, saida: `${r.stdout}\n${r.stderr}` };
}
const gerados = () => readFileSync(join(erp, 'gerados.env'), 'utf8');
const valor = (texto, nome) => texto.match(new RegExp(`^${nome}=(.*)$`, 'm'))?.[1];

describe('ambiente-vm.sh: gerados.env (T-0057, pepper da entrada)', () => {
  it('gera o MACUXIERP_PEPPER_ENTRADA uma vez (64 hex), com os outros segredos, em 600 e sem o valor no log', () => {
    const r = rodar();
    assert.equal(r.status, 0, r.saida);
    const g = gerados();
    const pepper = valor(g, 'MACUXIERP_PEPPER_ENTRADA');
    assert.match(pepper ?? '', /^[0-9a-f]{64}$/);
    assert.match(valor(g, 'MACUXIERP_SEGREDO_BFF') ?? '', /^[0-9a-f]{64}$/);
    assert.notEqual(pepper, valor(g, 'MACUXIERP_SEGREDO_BFF'));
    assert.equal(statSync(join(erp, 'gerados.env')).mode & 0o777, 0o600);
    assert.match(r.saida, /gerado MACUXIERP_PEPPER_ENTRADA \(gerados\.env\)/);
    assert.ok(!r.saida.includes(pepper), 'o pepper apareceu no log');
  });

  it('a publicação seguinte não regenera nem duplica: o pepper continua o mesmo (trocar invalidaria as chaves)', () => {
    const antes = gerados();
    const r = rodar();
    assert.equal(r.status, 0, r.saida);
    assert.equal(gerados(), antes);
    assert.equal(gerados().match(/^MACUXIERP_PEPPER_ENTRADA=/gm)?.length, 1);
    assert.doesNotMatch(r.saida, /gerado MACUXIERP_PEPPER_ENTRADA/);
  });

  it('o compose passa o pepper só à api (obrigatório), e o env.modelo o documenta', () => {
    const compose = readFileSync(resolve(dirname(SCRIPT), '..', '..', '..', 'compose.yml'), 'utf8');
    const linhas = compose.split('\n').filter((l) => l.includes('MACUXIERP_PEPPER_ENTRADA:'));
    assert.equal(linhas.length, 1);
    assert.match(linhas[0], /\$\{MACUXIERP_PEPPER_ENTRADA:\?gerados\.env sem MACUXIERP_PEPPER_ENTRADA/);
    const api = compose.slice(compose.indexOf('macuxierp-api:'), compose.indexOf('macuxierp-worker:'));
    assert.ok(api.includes('MACUXIERP_PEPPER_ENTRADA:'), 'o pepper não está no serviço da api');
    assert.match(readFileSync(join(dirname(SCRIPT), 'env.modelo'), 'utf8'), /^MACUXIERP_PEPPER_ENTRADA=$/m);
  });

  it('sentinela: grava o nome (nunca o valor) de cada segredo gerado, em 600', () => {
    const sentinela = readFileSync(join(erp, '.chaves-geradas'), 'utf8').split('\n').filter(Boolean);
    for (const n of [
      'MACUXIERP_PEPPER_ENTRADA',
      'MACUXIERP_SEGREDO_BFF',
      'MACUXIERP_JWT_SEGREDO',
      'MACUXIERP_SENHA_MAIL',
      'MACUXIERP_CHAVE_A1',
      'MACUXIERP_CHAVE_INTEGRACAO',
      'MACUXIERP_CHAVE_TOTP',
      'MACUXIERP_CHAVE_MAIL',
      'MACUXIERP_CHAVE_IA',
    ]) assert.ok(sentinela.includes(n), n);
    assert.ok(sentinela.every((l) => /^MACUXIERP_[A-Z0-9_]+$/.test(l)), 'a sentinela levou um valor');
    assert.equal(statSync(join(erp, '.chaves-geradas')).mode & 0o777, 0o600);
  });

  it('chaves de cofre (.env): MACUXIERP_CHAVE_A1, INTEGRACAO, TOTP, MAIL e IA geradas (64 hex, 600), sem default vazio no compose.yml e validadas no implantar.sh', () => {
    const envTexto = readFileSync(join(erp, '.env'), 'utf8');
    assert.equal(statSync(join(erp, '.env')).mode & 0o777, 0o600);
    const chaves = ['MACUXIERP_CHAVE_A1', 'MACUXIERP_CHAVE_INTEGRACAO', 'MACUXIERP_CHAVE_TOTP', 'MACUXIERP_CHAVE_MAIL', 'MACUXIERP_CHAVE_IA'];
    const valores = new Set();
    for (const nome of chaves) {
      const v = valor(envTexto, nome);
      assert.match(v ?? '', /^[0-9a-f]{64}$/, `${nome} ausente ou fora de 64 hex`);
      assert.ok(!valores.has(v), `${nome} reutilizou valor de outra chave`);
      valores.add(v);
    }
    // MACUXIERP_SENHA_MAIL no gerados.env
    assert.match(valor(gerados(), 'MACUXIERP_SENHA_MAIL') ?? '', /^[0-9a-f]{64}$/);
    // compose.yml exige todas as 4 chaves de cofre com `:?` (nunca default vazio `:-`)
    const compose = readFileSync(resolve(dirname(SCRIPT), '..', '..', '..', 'compose.yml'), 'utf8');
    for (const nome of chaves) {
      assert.match(compose, new RegExp(`${nome}:\\s*\\$\\{${nome}:\\?\\.env sem ${nome}`), `${nome} sem :? no compose.yml`);
    }
    // implantar.sh confere todas as 4 chaves com chave_32_ok
    const implantar = readFileSync(join(dirname(SCRIPT), 'implantar.sh'), 'utf8');
    for (const nome of chaves) {
      assert.match(implantar, new RegExp(`chave_32_ok ${nome}`), `${nome} não validada no implantar.sh`);
    }
  });

  it('chave do .env que sumiu depois de gerada: PARA a publicação e não gera outra', () => {
    const envf = join(erp, '.env');
    const antes = readFileSync(envf, 'utf8');
    writeFileSync(envf, antes.replace(/^MACUXIERP_CHAVE_INTEGRACAO=.*\n/m, ''));
    const r = rodar();
    assert.equal(r.status, 1, r.saida);
    assert.match(r.saida, /MACUXIERP_CHAVE_INTEGRACAO já foi gerada nesta VM/);
    assert.doesNotMatch(readFileSync(envf, 'utf8'), /^MACUXIERP_CHAVE_INTEGRACAO=/m);
    writeFileSync(envf, antes);
    assert.equal(rodar().status, 0);

    // Mesma proteção para MACUXIERP_CHAVE_MAIL
    writeFileSync(envf, antes.replace(/^MACUXIERP_CHAVE_MAIL=.*\n/m, ''));
    const rMail = rodar();
    assert.equal(rMail.status, 1, rMail.saida);
    assert.match(rMail.saida, /MACUXIERP_CHAVE_MAIL já foi gerada nesta VM/);
    writeFileSync(envf, antes);
    assert.equal(rodar().status, 0);
  });

  it('segredo do gerados.env que sumiu depois de gerado (o pepper): para também; sem a linha na sentinela, gera de propósito', () => {
    const antes = gerados();
    writeFileSync(join(erp, 'gerados.env'), antes.replace(/^MACUXIERP_PEPPER_ENTRADA=.*\n/m, ''));
    const r = rodar();
    assert.equal(r.status, 1, r.saida);
    assert.match(r.saida, /MACUXIERP_PEPPER_ENTRADA já foi gerada nesta VM/);
    // troca de propósito: apagar também na sentinela
    const s = join(erp, '.chaves-geradas');
    writeFileSync(s, readFileSync(s, 'utf8').replace(/^MACUXIERP_PEPPER_ENTRADA\n/m, ''));
    assert.equal(rodar().status, 0);
    assert.notEqual(valor(gerados(), 'MACUXIERP_PEPPER_ENTRADA'), valor(antes, 'MACUXIERP_PEPPER_ENTRADA'));
  });

  it('VM de antes da sentinela: na 1ª execução, os segredos que já existem entram na sentinela sem serem trocados', () => {
    const s = join(erp, '.chaves-geradas');
    rmSync(s);
    const g = gerados();
    assert.equal(rodar().status, 0);
    assert.equal(gerados(), g);
    assert.match(readFileSync(s, 'utf8'), /^MACUXIERP_CHAVE_A1$/m);
  });

  it('interruptor do prazo médio (decisão 16 A): grava ligado no .env uma vez, nunca troca o que o operador mudou, fora da sentinela', () => {
    const envf = join(erp, '.env');
    assert.equal(valor(readFileSync(envf, 'utf8'), 'MACUXIERP_COMPLETAR_PRAZO_MEDIO'), 'ligado');
    writeFileSync(envf, readFileSync(envf, 'utf8').replace('MACUXIERP_COMPLETAR_PRAZO_MEDIO=ligado', 'MACUXIERP_COMPLETAR_PRAZO_MEDIO=desligado'));
    const r = rodar();
    assert.equal(r.status, 0, r.saida);
    const depois = readFileSync(envf, 'utf8');
    assert.equal(valor(depois, 'MACUXIERP_COMPLETAR_PRAZO_MEDIO'), 'desligado');
    assert.equal(depois.match(/^MACUXIERP_COMPLETAR_PRAZO_MEDIO=/gm)?.length, 1);
    assert.doesNotMatch(readFileSync(join(erp, '.chaves-geradas'), 'utf8'), /MACUXIERP_COMPLETAR_PRAZO_MEDIO/);
    const compose = readFileSync(resolve(dirname(SCRIPT), '..', '..', '..', 'compose.yml'), 'utf8');
    const worker = compose.slice(compose.indexOf('macuxierp-worker:'));
    assert.match(worker, /MACUXIERP_COMPLETAR_PRAZO_MEDIO: \$\{MACUXIERP_COMPLETAR_PRAZO_MEDIO:-ligado\}/);
    assert.equal(compose.split('\n').filter((l) => l.trim().startsWith('MACUXIERP_COMPLETAR_PRAZO_MEDIO:')).length, 1);
    assert.match(readFileSync(join(dirname(SCRIPT), 'env.modelo'), 'utf8'), /^MACUXIERP_COMPLETAR_PRAZO_MEDIO=ligado$/m);
  });

  it('ADR 0028 (RN-BD-12): banco-gerenciado.env.enc prevalece sobre /opt/macuxi do FDV e preserva segredos.env (S3)', async () => {
    const { AAD_ERP, cifrarConfigBanco, garantirChaveMestraDbctl } = await import('./producao/dbctl-cripto.mjs');
    const dbctlDir = join(pasta, 'etc-macuxi');
    const chavePath = join(dbctlDir, 'erp', 'dbctl-master.key');
    const encPath = join(dbctlDir, 'erp', 'banco-gerenciado.env.enc');
    const chave = garantirChaveMestraDbctl(chavePath);
    mkdirSync(join(dbctlDir, 'erp'), { recursive: true });
    const enc = cifrarConfigBanco(
      {
        host: 'banco-erp-proprio.exemplo.invalid',
        porta: 5439,
        banco: 'macuxierp_proprio',
        admin_usuario: 'admin_erp_proprio',
        admin_senha: 'senha-erp-proprio-nao-vazar',
        ca_pem: '',
      },
      chave,
      AAD_ERP,
    );
    writeFileSync(encPath, enc, { mode: 0o600 });

    const r = spawnSync('bash', [SCRIPT, userInfo().username], {
      env: { PATH: process.env.PATH, MACUXIERP_DIR: erp, MACUXI_FDV_DIR: fdv, MACUXI_DBCTL_DIR: dbctlDir },
      encoding: 'utf8',
      timeout: 30_000,
    });
    const saida = `${r.stdout}\n${r.stderr}`;
    assert.equal(r.status, 0, saida);
    assert.match(saida, /banco gerenciado pelo Superadmin/);
    assert.ok(!saida.includes('senha-erp-proprio-nao-vazar'), 'senha admin apareceu no log');
    const bancoEnv = readFileSync(join(erp, 'banco.env'), 'utf8');
    assert.equal(valor(bancoEnv, 'MACUXI_PG_HOST'), 'banco-erp-proprio.exemplo.invalid');
    assert.equal(valor(bancoEnv, 'MACUXI_PG_PORTA'), '5439');
    assert.equal(valor(bancoEnv, 'MACUXIERP_BANCO'), 'macuxierp_proprio');
    const adminEnv = readFileSync(join(erp, 'admin.env'), 'utf8');
    assert.equal(valor(adminEnv, 'MACUXI_PG_ADMIN_USUARIO'), 'admin_erp_proprio');
    assert.equal(statSync(join(erp, 'banco.env')).mode & 0o777, 0o600);
    assert.equal(statSync(join(erp, 'admin.env')).mode & 0o777, 0o600);

    // compose.yml monta o DIRETÓRIO /run/macuxi-erp-dbctl (nunca arquivo único .sock) só na api
    const compose = readFileSync(resolve(dirname(SCRIPT), '..', '..', '..', 'compose.yml'), 'utf8');
    const api = compose.slice(compose.indexOf('macuxierp-api:'), compose.indexOf('macuxierp-worker:'));
    assert.ok(api.includes('- /run/macuxi-erp-dbctl:/run/macuxi-erp-dbctl'), 'compose.yml deve montar o diretório /run/macuxi-erp-dbctl');
    assert.ok(!compose.includes('/run/macuxi-dbctl'), 'compose.yml não deve referenciar /run/macuxi-dbctl legado');
    assert.ok(api.includes('MACUXIERP_DBCTL_SOCKET: ${MACUXIERP_DBCTL_SOCKET:-/run/macuxi-erp-dbctl/erp.sock}'));
  });
});
