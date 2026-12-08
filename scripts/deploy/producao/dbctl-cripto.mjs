#!/usr/bin/env node
/**
 * Cifra AES-256-GCM e materialização atômica (0600) do controlador local `macuxi-erp-dbctl` (ADR 0028 §2.2).
 * - Chave mestra: 32 bytes em `/etc/macuxi/erp/dbctl-master.key` (modo 0600, isolada do FDV).
 * - Payload cifrado: versão(1B=0x01) || IV(12B) || authTag(16B) || ciphertext, com AAD fixo por produto
 *   (`macuxi-dbctl:erp:v1`).
 * - Gravação atômica: arquivo temporário na mesma pasta + chmod + fsync + rename (nunca arquivo parcial ou 0644 para segredos).
 * - Zero impressão de segredos em stdout/stderr.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const AAD_ERP = Buffer.from('macuxi-dbctl:erp:v1', 'utf8');
export const AAD_EMAIL_ERP = Buffer.from('macuxi-dbctl-email:erp:v1', 'utf8');
export const AAD_EMAIL_FDV = Buffer.from('macuxi-dbctl-email:fdv:v1', 'utf8');
export const CAMINHO_CHAVE_MESTRA_PADRAO = '/etc/macuxi/erp/dbctl-master.key';
const VERSAO_CIPHER = 1;
const TAM_IV = 12;
const TAM_TAG = 16;

/** Resolve o caminho da chave mestra do ERP (env `MACUXI_DBCTL_MASTER_KEY` ou `<configDir>/erp/dbctl-master.key`). */
export function resolverCaminhoChaveMestra(pastaConfig = '/etc/macuxi', env = process.env) {
  const viaEnv = typeof env?.MACUXI_DBCTL_MASTER_KEY === 'string' ? env.MACUXI_DBCTL_MASTER_KEY.trim() : '';
  return viaEnv || join(pastaConfig, 'erp', 'dbctl-master.key');
}

/** Lê a chave mestra (32 bytes raw ou 64 hex) sem nunca imprimir o valor. */
export function lerChaveMestraDbctl(caminhoChave = resolverCaminhoChaveMestra()) {
  const bruto = readFileSync(caminhoChave);
  if (bruto.length === 32) return bruto;
  const texto = bruto.toString('utf8').trim();
  if (/^[0-9a-fA-F]{64}$/.test(texto)) return Buffer.from(texto, 'hex');
  throw new Error('chave mestra do macuxi-erp-dbctl fora do formato (esperado 32 bytes ou 64 hex)');
}

/** Gera chave mestra de 32 bytes (64 hex) em modo 0600 somente se ainda não existir. */
export function garantirChaveMestraDbctl(caminhoChave = resolverCaminhoChaveMestra()) {
  if (existsSync(caminhoChave)) return lerChaveMestraDbctl(caminhoChave);
  mkdirSync(dirname(caminhoChave), { recursive: true, mode: 0o750 });
  const chave = randomBytes(32);
  gravarAtomico(caminhoChave, `${chave.toString('hex')}\n`, 0o600);
  return chave;
}

/** Grava arquivo de forma atômica (tmp na mesma pasta + chmod + fsync + rename). */
export function gravarAtomico(destino, conteudo, modo = 0o600) {
  const pasta = dirname(destino);
  mkdirSync(pasta, { recursive: true });
  const tmp = join(pasta, `.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`);
  const buf = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(String(conteudo), 'utf8');
  let fd;
  try {
    fd = openSync(tmp, 'wx', modo);
    writeSync(fd, buf);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    chmodSync(tmp, modo);
    renameSync(tmp, destino);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignora erro ao fechar fd
      }
    }
    try {
      unlinkSync(tmp);
    } catch {
      // ignora erro ao limpar tmp
    }
    throw err;
  }
}

/** Cifra objeto JSON de configuração de banco com AES-256-GCM e AAD fixo por produto. */
export function cifrarConfigBanco(payload, chave, aad = AAD_ERP) {
  if (!Buffer.isBuffer(chave) || chave.length !== 32) {
    throw new Error('chave AES-256-GCM inválida');
  }
  const iv = randomBytes(TAM_IV);
  const cipher = createCipheriv('aes-256-gcm', chave, iv);
  cipher.setAAD(aad);
  const claro = Buffer.from(JSON.stringify(payload), 'utf8');
  const enc = Buffer.concat([cipher.update(claro), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([VERSAO_CIPHER]), iv, tag, enc]);
}

/** Decifra payload AES-256-GCM validando versão, AAD e autenticação GCM. */
export function decifrarConfigBanco(buf, chave, aad = AAD_ERP) {
  if (!Buffer.isBuffer(chave) || chave.length !== 32) {
    throw new Error('chave AES-256-GCM inválida');
  }
  if (!Buffer.isBuffer(buf) || buf.length <= 1 + TAM_IV + TAM_TAG) {
    throw new Error('arquivo cifrado corrompido ou truncado');
  }
  if (buf[0] !== VERSAO_CIPHER) {
    throw new Error(`versão de cifra não suportada: ${buf[0]}`);
  }
  const iv = buf.subarray(1, 1 + TAM_IV);
  const tag = buf.subarray(1 + TAM_IV, 1 + TAM_IV + TAM_TAG);
  const dados = buf.subarray(1 + TAM_IV + TAM_TAG);
  const decipher = createDecipheriv('aes-256-gcm', chave, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const claro = Buffer.concat([decipher.update(dados), decipher.final()]);
  return JSON.parse(claro.toString('utf8'));
}

/**
 * Materializa `banco.env`, `admin.env` (0600) e `certs/dbaas-ca.pem` (0644, se existir) na pasta de destino
 * (`/opt/macuxierp`) a partir de `/etc/macuxi/erp/banco-gerenciado.env.enc`.
 */
export function materializarDoCofre({
  caminhoChave,
  caminhoEnc,
  pastaApp,
  aad = AAD_ERP,
}) {
  const chave = lerChaveMestraDbctl(caminhoChave);
  const enc = readFileSync(caminhoEnc);
  const cfg = decifrarConfigBanco(enc, chave, aad);

  if (!cfg || typeof cfg.host !== 'string' || typeof cfg.banco !== 'string' || typeof cfg.admin_usuario !== 'string' || typeof cfg.admin_senha !== 'string') {
    throw new Error('configuração decifrada incompleta');
  }
  const porta = Number(cfg.porta ?? 5432);
  if (!Number.isInteger(porta) || porta < 1024 || porta > 65535) {
    throw new Error('porta inválida na configuração decifrada');
  }

  const bancoEnv = `MACUXI_PG_HOST=${cfg.host}\nMACUXI_PG_PORTA=${porta}\nMACUXIERP_BANCO=${cfg.banco}\n`;
  const adminEnv = `MACUXI_PG_ADMIN_USUARIO=${cfg.admin_usuario}\nMACUXI_PG_ADMIN_SENHA=${cfg.admin_senha}\n`;

  mkdirSync(pastaApp, { recursive: true });
  gravarAtomico(join(pastaApp, 'banco.env'), bancoEnv, 0o600);
  gravarAtomico(join(pastaApp, 'admin.env'), adminEnv, 0o600);

  const pastaCerts = join(pastaApp, 'certs');
  mkdirSync(pastaCerts, { recursive: true, mode: 0o755 });
  const caminhoCa = join(pastaCerts, 'dbaas-ca.pem');
  if (typeof cfg.ca_pem === 'string' && cfg.ca_pem.trim().length > 0) {
    gravarAtomico(caminhoCa, `${cfg.ca_pem.trim()}\n`, 0o644);
  } else if (existsSync(caminhoCa)) {
    rmSync(caminhoCa, { force: true });
  }

  return {
    host: cfg.host,
    porta,
    banco: cfg.banco,
    tls_modo: typeof cfg.ca_pem === 'string' && cfg.ca_pem.trim().length > 0 ? 'verify-full' : 'require',
  };
}

/** Formata linha `NOME='valor'` (ou `"valor"` escapado) compatível com compose-go/dotenv sem quebras de linha. */
export function formatarLinhaEnvCompose(nome, valorBruto) {
  const valor = String(valorBruto ?? '');
  if (/[\r\n\0]/.test(valor)) {
    throw new Error(`valor de ${nome} contém quebra de linha`);
  }
  if (valor.includes("'") || valor.includes('\\')) {
    const escapado = valor.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
    return `${nome}="${escapado}"`;
  }
  return `${nome}='${valor}'`;
}

/** Cifra objeto JSON de configuração SMTP com AES-256-GCM e AAD fixo (`macuxi-dbctl-email:erp:v1`). */
export function cifrarConfigEmail(payload, chave, aad = AAD_EMAIL_ERP) {
  return cifrarConfigBanco(payload, chave, aad);
}

/** Decifra payload SMTP AES-256-GCM validando versão, AAD e autenticação GCM. */
export function decifrarConfigEmail(buf, chave, aad = AAD_EMAIL_ERP) {
  return decifrarConfigBanco(buf, chave, aad);
}

/**
 * Materializa `email.env` (0600) em `pastaApp` (`/opt/macuxierp`) a partir de `email-gerenciado.env.enc`.
 * Se o cofre não existir ou estiver com status `pendente`, grava `MACUXI_EMAIL_TRANSPORTE='desligado'`.
 */
export function materializarEmailDoCofre({
  caminhoChave,
  caminhoEnc,
  pastaApp,
  aad = AAD_EMAIL_ERP,
}) {
  mkdirSync(pastaApp, { recursive: true });
  const destino = join(pastaApp, 'email.env');
  if (!existsSync(caminhoEnc)) {
    gravarAtomico(destino, `${formatarLinhaEnvCompose('MACUXI_EMAIL_TRANSPORTE', 'desligado')}\n`, 0o600);
    return { status: 'pendente' };
  }
  const chave = lerChaveMestraDbctl(caminhoChave);
  const enc = readFileSync(caminhoEnc);
  const cfg = decifrarConfigEmail(enc, chave, aad);

  if (!cfg || cfg.status === 'pendente') {
    gravarAtomico(destino, `${formatarLinhaEnvCompose('MACUXI_EMAIL_TRANSPORTE', 'desligado')}\n`, 0o600);
    return { status: 'pendente' };
  }

  const porta = Number(cfg.porta);
  if (
    typeof cfg.host !== 'string' ||
    !cfg.host.trim() ||
    !Number.isInteger(porta) ||
    porta < 1 ||
    porta > 65_535 ||
    (cfg.tls !== 'starttls' && cfg.tls !== 'tls') ||
    typeof cfg.usuario !== 'string' ||
    !cfg.usuario.trim() ||
    typeof cfg.senha !== 'string' ||
    !cfg.senha ||
    typeof cfg.remetente !== 'string' ||
    !cfg.remetente.trim()
  ) {
    throw new Error('configuração SMTP decifrada incompleta');
  }

  const linhas = [
    formatarLinhaEnvCompose('MACUXI_EMAIL_TRANSPORTE', 'smtp'),
    formatarLinhaEnvCompose('MACUXI_SMTP_HOST', cfg.host.trim()),
    formatarLinhaEnvCompose('MACUXI_SMTP_PORTA', String(porta)),
    formatarLinhaEnvCompose('MACUXI_SMTP_TLS', cfg.tls),
    formatarLinhaEnvCompose('MACUXI_SMTP_USUARIO', cfg.usuario.trim()),
    formatarLinhaEnvCompose('MACUXI_SMTP_SENHA', cfg.senha),
    formatarLinhaEnvCompose('MACUXI_SMTP_REMETENTE', cfg.remetente.trim()),
  ];
  gravarAtomico(destino, `${linhas.join('\n')}\n`, 0o600);

  return {
    status: 'ativo',
    host: cfg.host.trim(),
    porta,
    tls: cfg.tls,
    usuario: cfg.usuario.trim(),
    remetente: cfg.remetente.trim(),
    escopo: cfg.escopo === 'ambos' ? 'ambos' : 'produto',
  };
}

/** Grava `email.env` (0600) em modo desligado/pendente na pasta de destino. */
export function materializarEmailPendente({ pastaApp }) {
  mkdirSync(pastaApp, { recursive: true });
  gravarAtomico(join(pastaApp, 'email.env'), `${formatarLinhaEnvCompose('MACUXI_EMAIL_TRANSPORTE', 'desligado')}\n`, 0o600);
  return { status: 'pendente' };
}

// CLI: `node dbctl-cripto.mjs materializar <chave> <enc> <pastaApp>`
//      `node dbctl-cripto.mjs materializar-email <chave> <enc> <pastaApp>`
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, caminhoChave, caminhoEnc, pastaApp] = process.argv.slice(2);
  if ((cmd !== 'materializar' && cmd !== 'materializar-email') || !caminhoChave || !caminhoEnc || !pastaApp) {
    console.error('[dbctl-cripto] uso: node dbctl-cripto.mjs materializar|materializar-email <chave> <enc> <pastaApp>');
    process.exit(2);
  }
  try {
    if (cmd === 'materializar-email') {
      const res = materializarEmailDoCofre({ caminhoChave, caminhoEnc, pastaApp });
      console.log(`[dbctl-cripto] email materializado: status=${res.status}`);
    } else {
      const res = materializarDoCofre({ caminhoChave, caminhoEnc, pastaApp });
      console.log(`[dbctl-cripto] materializado: ${res.host}:${res.porta}/${res.banco} (TLS ${res.tls_modo})`);
    }
  } catch (err) {
    console.error(`[dbctl-cripto] ERRO: ${err instanceof Error ? err.message : 'falha ao materializar'}`);
    process.exit(1);
  }
}
