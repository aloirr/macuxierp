#!/usr/bin/env node
/**
 * Controlador local mínimo `macuxi-erp-dbctl` para o Macuxi ERP (ADR 0028, RN-BD-02..13).
 *
 * Garantias de segurança:
 * - Sem porta TCP: ouve exclusivamente em Unix domain socket (`/run/macuxi-erp-dbctl/erp.sock`, modo 0660, GID 1000);
 * - Roda como o usuário de deploy (grupo GID 1000 + `SupplementaryGroups=docker`, nunca `root`);
 * - Protocolo JSON fechado (1 linha JSON <= 128 KiB, timeout 5 s), 7 verbos fixos:
 *     status | testar | preparar | copiar | operacao | ativar | reverter
 * - Zero shell livre: toda ferramenta externa usa `execFile` com argumentos fixos e credenciais via `env` (nunca `argv`);
 * - Armazenamento cifrado AES-256-GCM (0600) em `/etc/macuxi/erp/banco-gerenciado.env.enc` com chave própria em `/etc/macuxi/erp/dbctl-master.key`;
 * - Trava global `/var/lock/macuxi-producao-vm.lock` compartilhada com `implantar.sh` (ADR 0003);
 * - Cópia completa assíncrona em 4 etapas reais com falha segura (retoma worker e mantém banco atual intacto);
 * - Rollback automático garantido em <= 30 s no `ativar` + `reverter` sob demanda enquanto o banco anterior estiver acessível;
 * - Auditoria local append-only `/var/log/macuxi-erp-dbctl/auditoria.jsonl` sem senhas nem connection strings.
 */
import { execFile } from 'node:child_process';
import { createHash, createHmac, pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  AAD_EMAIL_ERP,
  AAD_EMAIL_FDV,
  AAD_ERP,
  cifrarConfigBanco,
  cifrarConfigEmail,
  decifrarConfigBanco,
  decifrarConfigEmail,
  garantirChaveMestraDbctl,
  gravarAtomico,
  lerChaveMestraDbctl,
  materializarDoCofre,
  materializarEmailDoCofre,
  materializarEmailPendente,
} from './dbctl-cripto.mjs';
import {
  enviarEmailTesteSmtpHost,
  testarConexaoSmtpHost,
  validarConfigSmtp,
} from './dbctl-smtp.mjs';
import {
  PADRAO_IDENTIFICADOR_PG,
  conferirRotaHost,
  hashParametrosDestino,
  sanitizarSemSegredos,
  validarDestino,
} from './dbctl-validar.mjs';

const execFileAsync = promisify(execFile);

const LIMITE_LINHA_BYTES = 128 * 1024;
const TIMEOUT_SOCKET_MS = 5_000;
const TTL_OPERACAO_MS = 30 * 60 * 1000;
const TTL_TOKEN_SETUP_PADRAO_MS = 30 * 60 * 1000;
const TIMEOUT_SAUDE_MS = Number(process.env.MACUXI_DBCTL_TIMEOUT_SAUDE_MS || 90_000);
const VERBOS_PERMITIDOS = new Set([
  'status',
  'testar',
  'inspecionar',
  'preparar',
  'copiar',
  'operacao',
  'ativar',
  'reverter',
  'setup_status',
  'setup_gerar_codigo',
  'setup_consumir_codigo',
  'setup_criar_superadmin',
  'setup_concluir',
  'email_status',
  'email_testar_conexao',
  'email_enviar_teste',
  'email_salvar',
  'email_pendente',
]);

/**
 * Tabelas obrigatórias reais dos 7 schemas de domínio do Macuxi ERP (`db/migrations/`).
 * Usadas na conferência exata pós-cópia (BD-01), na inspeção (BD-05) e na validação de `primeira_instalacao`.
 */
export const TABELAS_OBRIGATORIAS_CONFERENCIA = Object.freeze([
  'plataforma.tenant',
  'plataforma.usuario',
  'plataforma.superadmin',
  'core.empresa',
  'cadastros.filial',
  'cadastros.produto',
  'cadastros.cliente',
  'pedido.pedido',
  'pedido.pedido_item',
  'faturamento.nota',
  'faturamento.titulo',
  'fiscal.regra_tributaria',
  'integracao_fdv.credencial',
]);

/**
 * Confere a existência real das 13 tabelas obrigatórias dos 7 schemas (`information_schema.tables`).
 * Impede falso sucesso quando a tabela `controle.migracao` declara aplicado mas alguma tabela obrigatória falta.
 */
export function verificarTabelasObrigatoriasSchema(tabelasPresentes) {
  const conjunto = new Set(
    Array.from(tabelasPresentes ?? [])
      .map((t) => String(t ?? '').trim().toLowerCase())
      .filter(Boolean),
  );
  const ausentes = TABELAS_OBRIGATORIAS_CONFERENCIA.filter((t) => !conjunto.has(t));
  return {
    ok: ausentes.length === 0,
    total_esperadas: TABELAS_OBRIGATORIAS_CONFERENCIA.length,
    encontradas: TABELAS_OBRIGATORIAS_CONFERENCIA.length - ausentes.length,
    ausentes,
  };
}

/**
 * Tabelas multi-tenant críticas reconciliadas por `tenant_id` (BD-01) e por checksum determinístico (BD-05).
 * Nota: o schema real do Macuxi ERP armazena usuários em `plataforma.usuario` (`0002_plataforma.sql`).
 */
export const TABELAS_MULTITENANT_CRITICAS = Object.freeze([
  'plataforma.usuario',
  'core.empresa',
  'cadastros.produto',
  'cadastros.cliente',
  'pedido.pedido',
]);

/** Tabelas verificadas no checksum determinístico (inclui `plataforma.tenant` + multi-tenant críticas). */
export const TABELAS_CHECKSUM_CRITICAS = Object.freeze([
  'plataforma.tenant',
  ...TABELAS_MULTITENANT_CRITICAS,
]);

/** Os 3 papéis obrigatórios da aplicação com senha em `gerados.env` (alinhado a `banco.sh` e `env.modelo`). */
export const PAPEIS_OBRIGATORIOS_BANCO = Object.freeze([
  { papel: 'macuxierp_app', envVar: 'MACUXIERP_SENHA_APP' },
  { papel: 'macuxierp_worker', envVar: 'MACUXIERP_SENHA_WORKER' },
  { papel: 'macuxierp_leitura', envVar: 'MACUXIERP_SENHA_LEITURA' },
]);

/** Gera verificador SCRAM-SHA-256 (PostgreSQL 16) sem expor a senha em texto puro no SQL. */
export function gerarVerificadorScramSha256(senha) {
  const iteracoes = 4096;
  const sal = randomBytes(16);
  const salgada = pbkdf2Sync(String(senha), sal, iteracoes, 32, 'sha256');
  const guardada = createHash('sha256').update(createHmac('sha256', salgada).update('Client Key').digest()).digest();
  const servidor = createHmac('sha256', salgada).update('Server Key').digest();
  return `SCRAM-SHA-256$${iteracoes}:${sal.toString('base64')}$${guardada.toString('base64')}:${servidor.toString('base64')}`;
}

/**
 * Filtra a saída de `pg_restore --list` removendo objetos privilegiados de DBaaS que exigem SUPERUSER/owner:
 * `EXTENSION`, `EVENT TRIGGER`, `COMMENT - EXTENSION` e `SCHEMA - public`.
 * Função pura: preserva comentários `;`, demais schemas (ex.: `plataforma`, `public_extra`), tabelas, triggers e dados.
 */
export function filtrarTocRestore(tocTexto) {
  const linhas = String(tocTexto ?? '').split(/\r?\n/);
  const reRemover =
    /^\s*\d+;\s+\d+\s+\d+\s+(?:EXTENSION\b|EVENT\s+TRIGGER\b|COMMENT\s+-\s+EXTENSION\b|SCHEMA\s+-\s+public(?:\s|$))/;
  const filtradas = linhas.filter((linha) => !reRemover.test(linha));
  const texto = filtradas.join('\n');
  return texto.length > 0 && !texto.endsWith('\n') ? `${texto}\n` : texto;
}

/**
 * Resolve o arquivo SQL oficial idempotente de reaplicação de GRANTs pós-restore (BD-02, #1608).
 * Nunca silencia ausência: lança `ROTINA_GRANTS_AUSENTE` se não encontrar o arquivo oficial.
 */
export function resolverSqlGrantsPosRestore(pastaScripts, caminhoExplicito) {
  const candidatos = [
    caminhoExplicito,
    pastaScripts ? join(pastaScripts, 'reaplicar-grants-pos-restore.sql') : null,
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../db/sql/reaplicar-grants-pos-restore.sql'),
  ].filter((c) => typeof c === 'string' && c.trim() !== '');
  for (const c of candidatos) {
    if (existsSync(c)) return c;
  }
  const e = new Error('Rotina SQL oficial de GRANTs pós-restore (reaplicar-grants-pos-restore.sql) não encontrada.');
  e.codigo = 'ROTINA_GRANTS_AUSENTE';
  throw e;
}

function lerValorEnv(caminhoArquivo, nome) {
  if (!existsSync(caminhoArquivo)) return '';
  const linhas = readFileSync(caminhoArquivo, 'utf8').split(/\r?\n/);
  let valor = '';
  const prefixo = `${nome}=`;
  for (const linha of linhas) {
    if (linha.startsWith(prefixo)) {
      valor = linha.slice(prefixo.length).trim().replace(/^['"]|['"]$/g, '').trim();
    }
  }
  return valor;
}

function lerValorEnvComFallback(caminhoPrimario, caminhoSecundario, nome) {
  return lerValorEnv(caminhoPrimario, nome) || lerValorEnv(caminhoSecundario, nome);
}

function atualizarTlsImagensEnv(caminhoImagens, tlsModo) {
  if (!existsSync(caminhoImagens)) return;
  const nodeSsl = tlsModo === 'verify-full' ? 'verify-full' : 'no-verify';
  const libpqSsl = tlsModo === 'verify-full' ? 'verify-full' : 'require';
  const linhas = readFileSync(caminhoImagens, 'utf8')
    .split(/\r?\n/)
    .filter((l) => !l.startsWith('MACUXIERP_PG_SSL_NODE=') && !l.startsWith('MACUXIERP_PG_SSL_LIBPQ=') && l.trim() !== '');
  linhas.push(`MACUXIERP_PG_SSL_NODE=${nodeSsl}`);
  linhas.push(`MACUXIERP_PG_SSL_LIBPQ=${libpqSsl}`);
  gravarAtomico(caminhoImagens, `${linhas.join('\n')}\n`, 0o600);
}

function escapeRegex(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// eslint-disable-next-line no-control-regex
const RE_ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * Identifica linhas de progresso/ruído operacional do Docker Compose (`Container ... Creating/Created/Starting/Started/...`,
 * `Network ...`, `Volume ...`, `Image ...`, `[+] Running ...`) que nunca devem ser devolvidas como mensagem de erro.
 */
export function ehLinhaRuidoDocker(linha) {
  const s = String(linha ?? '').replace(RE_ANSI, '').trim();
  if (!s) return true;
  if (
    /^(?:[✔✓✖✗⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●•+-]\s*)?(?:Container|Network|Volume|Image)\s+\S+\s+(?:Creating|Created|Starting|Started|Stopping|Stopped|Restarting|Restarted|Recreating|Recreated|Removing|Removed|Running|Waiting|Healthy|Pulling|Pulled|Building|Built|Downloading|Extracting)\b/i.test(
      s,
    )
  ) {
    return true;
  }
  if (/^\[\+\]\s+(?:Running|Building|Pulling|Stopping|Removing)\b/i.test(s)) {
    return true;
  }
  if (/^time="[^"]*"\s+level=(?:warning|info)\b/i.test(s)) {
    return true;
  }
  return false;
}

/** Remove linhas de progresso do Docker Compose e sequências ANSI de um texto bruto. */
export function filtrarRuidoDocker(texto) {
  return String(texto ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(RE_ANSI, '').trim())
    .filter((l) => l.length > 0 && !ehLinhaRuidoDocker(l))
    .join('\n');
}

function textoDeStream(valor) {
  if (typeof valor === 'string') return valor;
  if (Buffer.isBuffer(valor)) return valor.toString('utf8');
  return '';
}

function extrairLinhaLimpaPg(stderrLimpo, msgLimpa, stdoutLimpo = '') {
  const limparLinhas = (texto) =>
    String(texto || '')
      .split(/\r?\n/)
      .map((l) => l.replace(RE_ANSI, '').trim())
      .filter(
        (l) =>
          l.length > 0 &&
          !ehLinhaRuidoDocker(l) &&
          !/^Command failed:/i.test(l) &&
          !/^(?:psql|pg_dump|pg_restore)\s+-X\b/i.test(l) &&
          !/^docker\s+compose\b/i.test(l),
      )
      .map((l) => l.replace(/Command failed:\s*[^\r\n]*/gi, '').trim())
      .filter((l) => l.length > 0 && !ehLinhaRuidoDocker(l));

  const doStderr = limparLinhas(stderrLimpo);
  const doStdout = limparLinhas(stdoutLimpo);
  const daMsg = limparLinhas(msgLimpa);

  const ehLinhaErroExplicito = (l) =>
    /\b(?:error|erro|fatal|exception|failed|falhou|denied|refused|incompatível|ausente|inválid[oa])\b/i.test(l);

  if (doStderr.length > 0) {
    const errosStdoutExtras = doStdout.filter((l) => ehLinhaErroExplicito(l) && !doStderr.includes(l));
    return [...doStderr, ...errosStdoutExtras].join(' | ');
  }
  if (doStdout.length > 0) {
    const errosStdout = doStdout.filter(ehLinhaErroExplicito);
    return (errosStdout.length > 0 ? errosStdout : doStdout.slice(-5)).join(' | ');
  }
  if (daMsg.length > 0) return daMsg.join(' | ');
  return '';
}

function ehErroBancoInexistente(err, nomeBanco) {
  const stderr = textoDeStream(err?.stderr);
  const stdout = textoDeStream(err?.stdout);
  const texto = `${stderr}\n${stdout}\n${typeof err?.message === 'string' ? err.message : ''}`;
  const alvo = escapeRegex(nomeBanco);
  return new RegExp(`database\\s+["']?${alvo}["']?\\s+does not exist`, 'i').test(texto);
}

/**
 * Traduz erros de `psql` / `pg_dump` / `pg_restore` / `docker compose` (libpq / child_process) para
 * `{ codigo, mensagem }` claros e acionáveis em português, filtrando linhas de progresso do Docker,
 * analisando `stderr` + `stdout` e nunca expondo `Command failed: ...` nem segredos.
 */
export function diagnosticarErroPsql(err, destino = {}, { ferramenta = 'psql', segredos = [] } = {}) {
  const host = destino?.host || 'destino';
  const porta = destino?.porta ?? 5432;
  const listaSegredos = [destino?.admin_senha, ...segredos].filter((s) => typeof s === 'string' && s.length > 0);

  const stderrBruto = textoDeStream(err?.stderr);
  const stdoutBruto = textoDeStream(err?.stdout);
  const msgBruta = typeof err?.message === 'string' ? err.message : '';
  const stderrLimpo = sanitizarSemSegredos(stderrBruto, listaSegredos);
  const stdoutLimpo = sanitizarSemSegredos(stdoutBruto, listaSegredos);
  const msgLimpa = sanitizarSemSegredos(msgBruta, listaSegredos);
  const textoAnalise = `${filtrarRuidoDocker(stderrLimpo)}\n${filtrarRuidoDocker(stdoutLimpo)}\n${filtrarRuidoDocker(msgLimpa)}`;

  const ehEnoentPg =
    (err?.code === 'ENOENT' && (!err?.path || /(?:^|\/)(?:psql|pg_dump|pg_restore)$/.test(String(err.path)))) ||
    /spawn\s+(?:psql|pg_dump|pg_restore)\s+ENOENT/i.test(textoAnalise) ||
    /(?:psql|pg_dump|pg_restore):\s*(?:not found|No such file or directory)/i.test(textoAnalise);
  if (ehEnoentPg) {
    return {
      codigo: 'PSQL_AUSENTE',
      mensagem: 'Cliente PostgreSQL (psql) não encontrado na VM.',
    };
  }

  if (/server does not support SSL/i.test(textoAnalise)) {
    return {
      codigo: 'TLS_NAO_SUPORTADO',
      mensagem: `O servidor PostgreSQL destino (${host}:${porta}) está com SSL/TLS desligado; ative TLS no servidor destino.`,
    };
  }

  if (/certificate verify failed|SSL error|SSL SYSCALL error|self[- ]signed certificate/i.test(textoAnalise)) {
    return {
      codigo: 'TLS_CERTIFICADO_INVALIDO',
      mensagem: 'Falha na validação do certificado TLS do servidor destino; confira o Certificado CA PEM.',
    };
  }

  if (/no pg_hba\.conf entry/i.test(textoAnalise)) {
    return {
      codigo: 'PG_HBA_BLOQUEADO',
      mensagem: 'O servidor PostgreSQL destino recusou o IP desta VM no pg_hba.conf (ou exige SSL/regra de rede).',
    };
  }

  if (/password authentication failed|role\s+["']?[^"'\r\n]+["']?\s+does not exist/i.test(textoAnalise)) {
    return {
      codigo: 'CREDENCIAIS_INVALIDAS',
      mensagem: 'Usuário ou senha admin recusados pelo servidor PostgreSQL destino.',
    };
  }

  if (/connection refused|ECONNREFUSED/i.test(textoAnalise)) {
    return {
      codigo: 'CONEXAO_RECUSADA',
      mensagem: `Conexão recusada em ${host}:${porta} (verifique se o PostgreSQL está ativo, listen_addresses e firewall/Security Group).`,
    };
  }

  if (
    err?.code === 'ETIMEDOUT' ||
    Boolean(err?.killed && err?.signal === 'SIGTERM') ||
    /timeout expired|ETIMEDOUT|timed out/i.test(textoAnalise)
  ) {
    return {
      codigo: 'TIMEOUT_CONEXAO',
      mensagem: `Tempo esgotado ao conectar em ${host}:${porta} (verifique rota privada VPC e Security Group/firewall na porta informada).`,
    };
  }

  const linhaLimpa = extrairLinhaLimpaPg(stderrLimpo, msgLimpa, stdoutLimpo);
  return {
    codigo: ferramenta === 'psql' ? 'ERRO_PSQL' : 'FALHA_COPIA',
    mensagem: linhaLimpa || `Falha ao executar ${ferramenta} no servidor PostgreSQL destino (${host}:${porta}).`,
  };
}

function criarErroPg(err, destino, opts) {
  const { codigo, mensagem } = diagnosticarErroPsql(err, destino, opts);
  const erro = new Error(mensagem);
  erro.codigo = codigo;
  return erro;
}

function criarErroCompose(err, subcomando = 'compose', segredos = []) {
  const stderrLimpo = sanitizarSemSegredos(textoDeStream(err?.stderr), segredos);
  const stdoutLimpo = sanitizarSemSegredos(textoDeStream(err?.stdout), segredos);
  const msgLimpa = sanitizarSemSegredos(typeof err?.message === 'string' ? err.message : '', segredos);
  const linhaLimpa = extrairLinhaLimpaPg(stderrLimpo, msgLimpa, stdoutLimpo);
  const erro = new Error(linhaLimpa || `Falha ao executar docker compose ${subcomando}.`);
  erro.codigo = 'FALHA_DOCKER_COMPOSE';
  return erro;
}

/**
 * Adaptador real de operações de host (docker compose / psql / pg_dump / pg_restore / flock).
 * Pode ser substituído por dublê nos testes unitários e de integração.
 */
export function criarOperacoesReaisHost({
  pastaApp,
  pastaScripts,
  arquivoTrava,
  pastaTmpBase,
  caminhoSqlGrants,
  tentativasConfirmacaoWorker = 10,
  intervaloConfirmacaoWorkerMs = 500,
  executarComando = execFileAsync,
  conferirRota = conferirRotaHost,
}) {
  const dcArgs = ['compose', '--env-file', '.env', '--env-file', 'gerados.env', '--env-file', 'banco.env', '--env-file', 'imagens.env'];

  try {
    mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
  } catch {
    // Em instanciações ociosas sem permissão no caminho padrão, a criação é refeita antes de cada mkdtempSync.
  }

  async function rodarCompose(args, envExtra = {}, timeout = 120_000) {
    try {
      const { stdout } = await executarComando('docker', [...dcArgs, ...args], {
        cwd: pastaApp,
        env: { ...process.env, ...envExtra },
        timeout,
        maxBuffer: 8 * 1024 * 1024,
      });
      return stdout;
    } catch (err) {
      throw criarErroCompose(err, args[0] || 'compose');
    }
  }

  function lerCredenciaisPapeisObrigatorios() {
    const caminhoGerados = join(pastaApp, 'gerados.env');
    const caminhoEnv = join(pastaApp, '.env');
    const faltantes = [];
    const lista = [];
    for (const { papel, envVar } of PAPEIS_OBRIGATORIOS_BANCO) {
      const senha = lerValorEnvComFallback(caminhoGerados, caminhoEnv, envVar);
      if (!senha) {
        faltantes.push(envVar);
      } else {
        lista.push({ papel, envVar, senha });
      }
    }
    if (faltantes.length > 0) {
      const e = new Error(
        `Credenciais obrigatórias dos papéis da aplicação ausentes em gerados.env/.env: ${faltantes.join(', ')}.`,
      );
      e.codigo = 'CREDENCIAIS_PAPEIS_AUSENTES';
      throw e;
    }
    // Alinhado a banco.sh e env.modelo: MACUXIERP_SENHA_CONFIG fica em .env (opcional; fallback gerados.env)
    const senhaConfig = lerValorEnvComFallback(caminhoEnv, caminhoGerados, 'MACUXIERP_SENHA_CONFIG');
    // MACUXIERP_SENHA_MAIL fica em gerados.env (opcional; fallback .env)
    const senhaMail = lerValorEnvComFallback(caminhoGerados, caminhoEnv, 'MACUXIERP_SENHA_MAIL');
    const opcionais = [];
    if (senhaConfig) {
      opcionais.push({ papel: 'macuxierp_config', envVar: 'MACUXIERP_SENHA_CONFIG', senha: senhaConfig });
    }
    if (senhaMail) {
      opcionais.push({ papel: 'macuxierp_mail', envVar: 'MACUXIERP_SENHA_MAIL', senha: senhaMail });
    }
    const todos = [...lista, ...opcionais];
    const mapa = new Map(todos.map((c) => [c.papel, c.senha]));
    const segredos = todos.map((c) => c.senha);
    return {
      obrigatorios: lista,
      todos,
      mapa,
      segredos,
      configComLogin: Boolean(senhaConfig),
      mailComLogin: Boolean(senhaMail),
    };
  }

  async function executarPsqlDestino(
    destino,
    sql,
    {
      database = 'postgres',
      timeout = 15_000,
      propagarErroBruto = false,
      usuario = destino.admin_usuario,
      senha = destino.admin_senha,
      arquivoSql = null,
      singleTransaction = false,
      segredosExtras = [],
    } = {},
  ) {
    mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
    const tmpDir = mkdtempSync(join(pastaTmpBase, 'psql-'));
    chmodSync(tmpDir, 0o700);
    const listaSegredos = [destino.admin_senha, senha, ...segredosExtras].filter(
      (s) => typeof s === 'string' && s.length > 0,
    );
    try {
      const env = {
        ...process.env,
        PGHOST: destino.host,
        PGPORT: String(destino.porta),
        PGUSER: usuario,
        PGPASSWORD: senha,
        PGDATABASE: database,
        PGSSLMODE: destino.ca_pem ? 'verify-full' : 'require',
        PGCONNECT_TIMEOUT: '10',
        PGTZ: 'UTC',
        PGCLIENTENCODING: 'UTF8',
      };
      if (destino.ca_pem) {
        const caPath = join(tmpDir, 'ca.pem');
        gravarAtomico(caPath, `${destino.ca_pem}\n`, 0o600);
        env.PGSSLROOTCERT = caPath;
      }
      const args = ['-X', '-q', '-d', database, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-At', '-F', '|'];
      if (singleTransaction) args.push('--single-transaction');
      if (arquivoSql) {
        args.push('-f', arquivoSql);
      } else {
        args.push('-c', sql);
      }
      const { stdout } = await executarComando('psql', args, { env, timeout, maxBuffer: 8 * 1024 * 1024 });
      return stdout.trim();
    } catch (err) {
      if (propagarErroBruto) throw err;
      throw criarErroPg(err, destino, { ferramenta: 'psql', segredos: listaSegredos });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /**
   * Executa consulta administrativa em banco de manutenção com fallback automático:
   * `-d postgres` → `-d <destino.banco>` → `-d template1` quando `database "..." does not exist`.
   */
  async function executarPsqlManutencao(destino, sql, { timeout = 15_000, evitarBancoDestino = false } = {}) {
    const candidatos = ['postgres'];
    if (!evitarBancoDestino && destino.banco && !candidatos.includes(destino.banco)) candidatos.push(destino.banco);
    if (!candidatos.includes('template1')) candidatos.push('template1');

    let ultimoErro;
    for (let i = 0; i < candidatos.length; i += 1) {
      const db = candidatos[i];
      try {
        const saida = await executarPsqlDestino(destino, sql, { database: db, timeout, propagarErroBruto: true });
        return { saida, bancoManutencao: db };
      } catch (err) {
        ultimoErro = err;
        const temProximo = i < candidatos.length - 1;
        if (temProximo && ehErroBancoInexistente(err, db)) {
          continue;
        }
        throw criarErroPg(err, destino, { ferramenta: 'psql', segredos: [destino.admin_senha] });
      }
    }
    throw criarErroPg(ultimoErro, destino, { ferramenta: 'psql', segredos: [destino.admin_senha] });
  }

  /** Executa a rotina SQL idempotente oficial de reaplicação de GRANTs pós-restore (BD-02, #1608). */
  async function reaplicarGrantsOficial(destino, database = destino.banco) {
    const arquivoGrants = resolverSqlGrantsPosRestore(pastaScripts, caminhoSqlGrants);
    await executarPsqlDestino(destino, null, {
      database,
      arquivoSql: arquivoGrants,
      singleTransaction: true,
      timeout: 60_000,
    });
  }

  /**
   * Aplica senhas SCRAM-SHA-256 nos papéis com credencial (`macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura`,
   * e os opcionais `macuxierp_config` e `macuxierp_mail` quando preenchidos), sem senha em texto puro no SQL.
   * Quando `MACUXIERP_SENHA_CONFIG` está vazia/ausente, fixa `macuxierp_config` como `NOLOGIN PASSWORD NULL`.
   */
  async function aplicarSenhasPapeisDestino(destino, credenciais, database = destino.banco) {
    const comandos = [];
    for (const { papel, senha } of credenciais.todos) {
      comandos.push(
        `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${papel}') THEN CREATE ROLE ${papel} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF; END $$;`,
      );
      comandos.push(`ALTER ROLE ${papel} LOGIN PASSWORD '${gerarVerificadorScramSha256(senha)}';`);
    }
    if (!credenciais.configComLogin) {
      comandos.push(
        `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'macuxierp_config') THEN CREATE ROLE macuxierp_config NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF; END $$;`,
      );
      comandos.push('ALTER ROLE macuxierp_config NOLOGIN PASSWORD NULL;');
    }
    await executarPsqlDestino(destino, comandos.join('\n'), {
      database,
      timeout: 30_000,
      segredosExtras: credenciais.segredos,
    });
  }

  /**
   * Executa verificação REAL autenticada dos papéis obrigatórios (`macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura`),
   * valida `macuxierp_config` (login próprio quando `MACUXIERP_SENHA_CONFIG` preenchida; `NOLOGIN` + `SET LOCAL ROLE`
   * via `macuxierp_app` quando vazia/ausente) e `macuxierp_mail` quando `MACUXIERP_SENHA_MAIL` presente, checa `pg_roles` /
   * `pg_auth_members` e testa isolamento RLS real como `macuxierp_app` (0 linhas sem `app.tenant_id` e entre até 2 empresas).
   */
  async function verificarPapeisERlsAutenticado(
    destino,
    credenciais,
    { validarIsolamentoRls = true, database = destino.banco } = {},
  ) {
    const falhasPapeis = [];
    let papeisAutenticados = 0;

    const papeisCatalogo = [
      ...PAPEIS_OBRIGATORIOS_BANCO.map(({ papel }) => ({ papel, esperaLogin: true })),
      { papel: 'macuxierp_config', esperaLogin: credenciais.configComLogin },
      ...(credenciais.mailComLogin ? [{ papel: 'macuxierp_mail', esperaLogin: true }] : []),
    ];
    const listaInSql = papeisCatalogo.map(({ papel }) => `'${papel}'`).join(', ');

    // 1. Confere atributos de segurança dos papéis e ausência de membresia cruzada indevida no catálogo
    try {
      const catRoles = await executarPsqlDestino(
        destino,
        `SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole
           FROM pg_roles r
          WHERE r.rolname IN (${listaInSql})
          ORDER BY r.rolname`,
        { database, timeout: 15_000, segredosExtras: credenciais.segredos },
      );
      const encontrados = new Map();
      for (const linha of catRoles.split(/\r?\n/).filter(Boolean)) {
        const [nome, login, superu, bypass, cdb, crole] = linha.split('|');
        encontrados.set(nome, { login, superu, bypass, cdb, crole });
      }
      for (const { papel, esperaLogin } of papeisCatalogo) {
        const info = encontrados.get(papel);
        const loginEsperado = esperaLogin ? 't' : 'f';
        if (!info) {
          falhasPapeis.push(`${papel} inexistente`);
        } else if (
          info.login !== loginEsperado ||
          info.superu !== 'f' ||
          info.bypass !== 'f' ||
          info.cdb !== 'f' ||
          info.crole !== 'f'
        ) {
          falhasPapeis.push(`${papel} atributos fora do padrão`);
        }
      }
      const membrosIndevidos = await executarPsqlDestino(
        destino,
        `WITH RECURSIVE cadeia(membro, papel, herda) AS (
           SELECT m.member, m.roleid, m.inherit_option FROM pg_auth_members m
           UNION
           SELECT c.membro, m.roleid, (c.herda AND m.inherit_option)
             FROM cadeia c JOIN pg_auth_members m ON m.member = c.papel
         )
         SELECT a.rolname || '->' || b.rolname
           FROM cadeia c
           JOIN pg_roles a ON a.oid = c.membro
           JOIN pg_roles b ON b.oid = c.papel
          WHERE a.rolname IN (${listaInSql})
            AND b.rolname IN (${listaInSql})
            AND NOT (a.rolname = 'macuxierp_app' AND b.rolname = 'macuxierp_config' AND c.herda = false)
          ORDER BY 1`,
        { database, timeout: 15_000, segredosExtras: credenciais.segredos },
      );
      if (membrosIndevidos) {
        falhasPapeis.push(`membresia cruzada (${membrosIndevidos.replace(/\r?\n/g, ', ')})`);
      }
    } catch (err) {
      falhasPapeis.push(`catálogo de papéis (${err instanceof Error ? err.message : 'erro'})`);
    }

    // 2. Autenticação REAL dos papéis e conferência dos privilégios mínimos (inclusive macuxierp_config e macuxierp_mail)
    const sqlSondaConfig = `SELECT current_user,
                     has_schema_privilege(current_user, 'plataforma', 'USAGE'),
                     has_function_privilege(current_user, 'plataforma.superadmin_para_login(text)', 'EXECUTE')`;
    const sondasPapeis = [
      {
        papel: 'macuxierp_app',
        usuarioLogin: 'macuxierp_app',
        singleTransaction: false,
        sql: `SELECT current_user,
                     has_schema_privilege(current_user, 'cadastros', 'USAGE'),
                     has_table_privilege(current_user, 'cadastros.produto', 'SELECT')`,
        esperado: 'macuxierp_app|t|t',
      },
      {
        papel: 'macuxierp_worker',
        usuarioLogin: 'macuxierp_worker',
        singleTransaction: false,
        sql: `SELECT current_user,
                     has_schema_privilege(current_user, 'plataforma', 'USAGE'),
                     has_table_privilege(current_user, 'plataforma.trabalho', 'SELECT')`,
        esperado: 'macuxierp_worker|t|t',
      },
      {
        papel: 'macuxierp_leitura',
        usuarioLogin: 'macuxierp_leitura',
        singleTransaction: false,
        sql: `SELECT current_user,
                     has_schema_privilege(current_user, 'cadastros', 'USAGE'),
                     has_table_privilege(current_user, 'cadastros.produto', 'SELECT'),
                     NOT has_table_privilege(current_user, 'cadastros.produto', 'INSERT')`,
        esperado: 'macuxierp_leitura|t|t|t',
      },
      {
        papel: 'macuxierp_config',
        usuarioLogin: credenciais.configComLogin ? 'macuxierp_config' : 'macuxierp_app',
        singleTransaction: !credenciais.configComLogin,
        sql: credenciais.configComLogin ? sqlSondaConfig : `SET LOCAL ROLE macuxierp_config;\n${sqlSondaConfig}`,
        esperado: 'macuxierp_config|t|t',
      },
      ...(credenciais.mailComLogin
        ? [
            {
              papel: 'macuxierp_mail',
              usuarioLogin: 'macuxierp_mail',
              singleTransaction: false,
              sql: `SELECT current_user,
                           CASE WHEN to_regnamespace('mail') IS NULL THEN true
                                ELSE has_schema_privilege(current_user, 'mail', 'USAGE') END`,
              esperado: 'macuxierp_mail|t',
            },
          ]
        : []),
    ];

    for (const sonda of sondasPapeis) {
      const senhaPapel = credenciais.mapa.get(sonda.usuarioLogin);
      try {
        const res = await executarPsqlDestino(destino, sonda.sql, {
          database,
          usuario: sonda.usuarioLogin,
          senha: senhaPapel,
          singleTransaction: sonda.singleTransaction,
          timeout: 15_000,
          segredosExtras: credenciais.segredos,
        });
        if (res === sonda.esperado) {
          papeisAutenticados += 1;
        } else {
          falhasPapeis.push(`${sonda.papel} privilégios divergentes (${res || 'vazio'})`);
        }
      } catch (err) {
        const msg = sanitizarSemSegredos(err instanceof Error ? err.message : 'falha de autenticação', [
          destino.admin_senha,
          ...credenciais.segredos,
        ]);
        falhasPapeis.push(`${sonda.papel}: ${msg}`);
      }
    }

    const totalPapeis = sondasPapeis.length;
    const papeisOk = falhasPapeis.length === 0 && papeisAutenticados === totalPapeis;

    // 3. Verificação REAL de isolamento RLS autenticado como macuxierp_app
    let rlsOk = true;
    let detalheRls = 'não solicitado';
    if (validarIsolamentoRls) {
      const falhasRls = [];
      const senhaApp = credenciais.mapa.get('macuxierp_app');
      try {
        // 3a. Sem app.tenant_id: DEVE retornar 0 linhas em todas as tabelas multi-tenant críticas
        const semTenant = await executarPsqlDestino(
          destino,
          `SELECT (SELECT count(*)::bigint FROM cadastros.produto),
                  (SELECT count(*)::bigint FROM cadastros.cliente),
                  (SELECT count(*)::bigint FROM pedido.pedido),
                  (SELECT count(*)::bigint FROM core.empresa)`,
          {
            database,
            usuario: 'macuxierp_app',
            senha: senhaApp,
            timeout: 15_000,
            segredosExtras: credenciais.segredos,
          },
        );
        if (semTenant !== '0|0|0|0') {
          falhasRls.push(`sem app.tenant_id retornou linhas (${semTenant})`);
        }

        // 3b. Isolamento entre 2 empresas reais (exclui tenant de sistema 'referencia' de 0002_plataforma.sql)
        const tenantsBruto = await executarPsqlDestino(
          destino,
          "SELECT id::text FROM plataforma.tenant WHERE situacao <> 'referencia' ORDER BY id LIMIT 2",
          { database, timeout: 15_000, segredosExtras: credenciais.segredos },
        );
        const tenants = tenantsBruto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const uuidControle = '00000000-0000-0000-0000-000000000000';
        const alvosRls = tenants.length >= 2 ? tenants.slice(0, 2) : tenants.length === 1 ? [tenants[0], uuidControle] : [];

        for (const tid of alvosRls) {
          if (!/^[0-9a-f-]{36}$/i.test(tid)) continue;
          const esperadoAdmin = await executarPsqlDestino(
            destino,
            `SELECT (SELECT count(*)::bigint FROM cadastros.produto WHERE tenant_id = '${tid}'::uuid),
                    (SELECT count(*)::bigint FROM cadastros.cliente WHERE tenant_id = '${tid}'::uuid),
                    (SELECT count(*)::bigint FROM pedido.pedido WHERE tenant_id = '${tid}'::uuid),
                    (SELECT count(*)::bigint FROM core.empresa WHERE tenant_id = '${tid}'::uuid)`,
            { database, timeout: 15_000, segredosExtras: credenciais.segredos },
          );
          const visivelApp = await executarPsqlDestino(
            destino,
            `WITH cfg AS MATERIALIZED (SELECT set_config('app.tenant_id', '${tid}', true)::uuid AS tid)
             SELECT (SELECT count(*)::bigint FROM cadastros.produto WHERE tenant_id = cfg.tid),
                    (SELECT count(*)::bigint FROM cadastros.produto WHERE tenant_id <> cfg.tid),
                    (SELECT count(*)::bigint FROM cadastros.cliente WHERE tenant_id = cfg.tid),
                    (SELECT count(*)::bigint FROM cadastros.cliente WHERE tenant_id <> cfg.tid),
                    (SELECT count(*)::bigint FROM pedido.pedido WHERE tenant_id = cfg.tid),
                    (SELECT count(*)::bigint FROM pedido.pedido WHERE tenant_id <> cfg.tid),
                    (SELECT count(*)::bigint FROM core.empresa WHERE tenant_id = cfg.tid),
                    (SELECT count(*)::bigint FROM core.empresa WHERE tenant_id <> cfg.tid)
               FROM cfg`,
            {
              database,
              usuario: 'macuxierp_app',
              senha: senhaApp,
              timeout: 15_000,
              segredosExtras: credenciais.segredos,
            },
          );
          const [pOk, pVaz, cOk, cVaz, pedOk, pedVaz, empOk, empVaz] = visivelApp.split('|');
          const [pExp, cExp, pedExp, empExp] = esperadoAdmin.split('|');
          if (pVaz !== '0' || cVaz !== '0' || pedVaz !== '0' || empVaz !== '0') {
            falhasRls.push(`vazamento entre tenants para ${tid.slice(0, 8)} (${visivelApp})`);
          } else if (`${pOk}|${cOk}|${pedOk}|${empOk}` !== `${pExp}|${cExp}|${pedExp}|${empExp}`) {
            falhasRls.push(`contagem RLS divergente para ${tid.slice(0, 8)} (app=${pOk}|${cOk}|${pedOk}|${empOk}, admin=${esperadoAdmin})`);
          }
        }

        if (falhasRls.length > 0) {
          rlsOk = false;
          detalheRls = falhasRls.join('; ');
        } else {
          rlsOk = true;
          detalheRls =
            tenants.length >= 2
              ? `0 linhas sem tenant · isolamento validado entre ${tenants.length} empresas`
              : tenants.length === 1
                ? '0 linhas sem tenant · isolamento validado (1 empresa + controle)'
                : '0 linhas sem tenant · sem empresas cadastradas';
        }
      } catch (err) {
        rlsOk = false;
        detalheRls = sanitizarSemSegredos(err instanceof Error ? err.message : 'erro ao validar RLS', [
          destino.admin_senha,
          ...credenciais.segredos,
        ]);
      }
    }

    const detalhePapeis = !papeisOk
      ? falhasPapeis.join('; ')
      : credenciais.configComLogin
        ? `${papeisAutenticados}/${totalPapeis} autenticados e íntegros`
        : `${papeisAutenticados}/${totalPapeis} verificados e íntegros (macuxierp_config NOLOGIN via SET LOCAL ROLE)`;

    return {
      papeisOk,
      papeisAutenticados,
      totalPapeis,
      detalhePapeis,
      rlsOk,
      detalheRls,
    };
  }

  function resolverOrigemAtual(bancoOrigemOpcional) {
    const origemHost = lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST');
    const origemPorta = Number(lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_PORTA') || '5432');
    const bancoPadrao =
      lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXIERP_BANCO') ||
      lerValorEnv(join(pastaApp, '.env'), 'MACUXIERP_BANCO') ||
      'macuxierp';
    let origemBanco = bancoPadrao;
    if (bancoOrigemOpcional !== undefined && bancoOrigemOpcional !== null && String(bancoOrigemOpcional).trim() !== '') {
      const candidato = String(bancoOrigemOpcional).trim();
      if (!PADRAO_IDENTIFICADOR_PG.test(candidato)) {
        const e = new Error('Banco de origem fora do padrão PostgreSQL.');
        e.codigo = 'DESTINO_INVALIDO';
        throw e;
      }
      origemBanco = candidato;
    }
    const origemUser = lerValorEnv(join(pastaApp, 'admin.env'), 'MACUXI_PG_ADMIN_USUARIO');
    const origemSenha = lerValorEnv(join(pastaApp, 'admin.env'), 'MACUXI_PG_ADMIN_SENHA');
    const origemCaPath = join(pastaApp, 'certs', 'dbaas-ca.pem');
    const origemCa = existsSync(origemCaPath) ? readFileSync(origemCaPath, 'utf8').trim() : '';
    return {
      host: origemHost,
      porta: origemPorta,
      banco: origemBanco,
      admin_usuario: origemUser,
      admin_senha: origemSenha,
      ca_pem: origemCa,
      ca_path: origemCaPath,
    };
  }

  async function listarBancosOrigem() {
    const origem = resolverOrigemAtual();
    if (!origem.host || !origem.admin_usuario || !origem.admin_senha) {
      return [origem.banco];
    }
    try {
      const { saida } = await executarPsqlManutencao(
        origem,
        'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname',
        { timeout: 10_000 },
      );
      const lista = saida
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      if (lista.length === 0) return [origem.banco];
      return lista.includes(origem.banco) ? [origem.banco, ...lista.filter((n) => n !== origem.banco)] : lista;
    } catch {
      return [origem.banco];
    }
  }

  async function descartarBancoTemporario(destino, nomeBancoTmp, bancoManutencao) {
    if (!nomeBancoTmp || !PADRAO_IDENTIFICADOR_PG.test(nomeBancoTmp)) return;
    try {
      await executarPsqlDestino(
        destino,
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${nomeBancoTmp}' AND pid <> pg_backend_pid();`,
        { database: bancoManutencao, timeout: 15_000 },
      );
    } catch {
      // ignora erro de terminação de sessões no descarte de staging
    }
    try {
      await executarPsqlDestino(destino, `DROP DATABASE IF EXISTS ${nomeBancoTmp};`, {
        database: bancoManutencao,
        timeout: 30_000,
      });
    } catch {
      // limpeza de staging é best-effort no bloco finally
    }
  }

  return {
    async adquirirTrava(fn) {
      // Serialização cooperativa no arquivo compartilhado `/var/lock/macuxi-producao-vm.lock`
      mkdirSync(dirname(arquivoTrava), { recursive: true });
      const lockScript = 'exec 9>"$1"; flock -n 9 || exit 75; echo OK';
      try {
        await executarComando('bash', ['-c', lockScript, '_', arquivoTrava], { timeout: 5_000 });
      } catch (err) {
        if (err && typeof err === 'object' && 'code' in err && err.code === 75) {
          const e = new Error('Operação em andamento na VM (trava ocupada por deploy ou outra troca).');
          e.codigo = 'OPERACAO_EM_ANDAMENTO';
          throw e;
        }
      }
      return fn();
    },

    async testarConexao(destino, tamanhoOrigemBytes = 0) {
      const inicio = Date.now();
      const rota_dev = conferirRota(destino.host);
      const { saida: info, bancoManutencao } = await executarPsqlManutencao(
        destino,
        `SELECT current_setting('server_version'), coalesce(s.ssl, false), r.rolcreatedb, r.rolcreaterole
         FROM pg_roles r
         LEFT JOIN pg_stat_ssl s ON s.pid = pg_backend_pid()
         WHERE r.rolname = current_user`,
      );
      const latencia_ms = Math.max(1, Date.now() - inicio);
      const [versao_pg = '', ssl = 'f', createdb = 'f', createrole = 'f'] = info.split('|');
      if (ssl !== 't') {
        const e = new Error('Conexão sem TLS recusada (produção exige TLS obrigatório).');
        e.codigo = 'TLS_OBRIGATORIO';
        throw e;
      }
      if (!versao_pg.startsWith('16.')) {
        const e = new Error(`Versão do PostgreSQL incompatível (${versao_pg}); exigido PostgreSQL 16.x.`);
        e.codigo = 'VERSAO_PG_INCOMPATIVEL';
        throw e;
      }
      if (createdb !== 't' || createrole !== 't') {
        const e = new Error('Usuário admin precisa dos privilégios CREATEDB e CREATEROLE.');
        e.codigo = 'PRIVILEGIOS_INSUFICIENTES';
        throw e;
      }
      const existe = await executarPsqlDestino(
        destino,
        `SELECT 1 FROM pg_database WHERE datname = '${destino.banco}'`,
        { database: bancoManutencao },
      );
      const banco_existe = existe === '1';
      let tabelas_existentes = 0;
      if (banco_existe) {
        const n = await executarPsqlDestino(
          destino,
          `SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`,
          { database: destino.banco },
        );
        tabelas_existentes = Number.parseInt(n || '0', 10) || 0;
      }
      const volumeBytes = destino.volume_gib * 1024 * 1024 * 1024;
      const espaco_livre_bytes = Math.max(0, volumeBytes);
      const espaco_suficiente = tamanhoOrigemBytes <= 0 || espaco_livre_bytes >= tamanhoOrigemBytes;
      return {
        versao_pg,
        tls: true,
        tls_verificado: Boolean(destino.ca_pem),
        latencia_ms,
        createdb: true,
        createrole: true,
        rota_dev,
        banco_existe,
        destino_tem_dados: tabelas_existentes > 0,
        tabelas_existentes,
        espaco_livre_bytes,
        tamanho_origem_bytes: tamanhoOrigemBytes,
        espaco_suficiente,
      };
    },

    async inspecionarServidor(destino, { bancoAlvo } = {}) {
      const inicio = Date.now();
      conferirRota(destino.host);
      const bancoSelecionado =
        bancoAlvo && String(bancoAlvo).trim() !== '' ? String(bancoAlvo).trim() : destino.banco;
      if (!PADRAO_IDENTIFICADOR_PG.test(bancoSelecionado)) {
        const e = new Error('Banco selecionado fora do padrão PostgreSQL.');
        e.codigo = 'DESTINO_INVALIDO';
        throw e;
      }
      const { saida: info, bancoManutencao } = await executarPsqlManutencao(
        destino,
        `SELECT current_setting('server_version'), coalesce(s.ssl, false)
         FROM pg_stat_ssl s
         WHERE s.pid = pg_backend_pid()`,
      );
      const latencia_ms = Math.max(1, Date.now() - inicio);
      const [versao_pg = '', ssl = 'f'] = info.split('|');
      if (ssl !== 't') {
        const e = new Error('Conexão sem TLS recusada (produção exige TLS obrigatório).');
        e.codigo = 'TLS_OBRIGATORIO';
        throw e;
      }

      const listaBruta = await executarPsqlDestino(
        destino,
        `SELECT d.datname, pg_database_size(d.datname)::bigint
         FROM pg_database d
         WHERE d.datistemplate = false
         ORDER BY d.datname`,
        { database: bancoManutencao },
      );

      const listaObrigatoriasSql = TABELAS_OBRIGATORIAS_CONFERENCIA.map((t) => `'${t}'`).join(', ');
      const totalObrigatorias = TABELAS_OBRIGATORIAS_CONFERENCIA.length;

      const bancos_destino = [];
      for (const linha of listaBruta.split(/\r?\n/).filter(Boolean)) {
        const [nome = '', tamanhoStr = '0'] = linha.split('|');
        if (!nome) continue;
        const tamanho_bytes = Math.max(0, Number.parseInt(tamanhoStr, 10) || 0);
        try {
          // BD-05: consulta estrutural exata sem pg_class.reltuples e seguindo o padrão 0144 (ENABLE RLS + política)
          const resumoDb = await executarPsqlDestino(
            destino,
            `SELECT
               (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')),
               (SELECT count(*)::int FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
                WHERE c.relkind IN ('r','p')
                  AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast','controle','plataforma')
                  AND (NOT c.relrowsecurity OR NOT EXISTS (
                    SELECT 1 FROM pg_policies pol WHERE pol.schemaname = n.nspname AND pol.tablename = c.relname
                  ))),
               CASE WHEN to_regclass('controle.migracao') IS NOT NULL THEN '1' ELSE '0' END,
               (SELECT count(*)::int FROM unnest(ARRAY[${listaObrigatoriasSql}]) AS ob WHERE to_regclass(ob) IS NOT NULL),
               CASE WHEN to_regclass('plataforma.tenant') IS NOT NULL THEN '1' ELSE '0' END`,
            { database: nome, timeout: 10_000 },
          );
          const [tabsStr = '0', rlsStr = '0', temMig = '0', obStr = '0', temTenant = '0'] = resumoDb.split('|');
          const tabelas_qtd = Math.max(0, Number.parseInt(tabsStr, 10) || 0);
          const rls_violacoes = Math.max(0, Number.parseInt(rlsStr, 10) || 0);
          const obrigatorias_qtd = Math.max(0, Number.parseInt(obStr, 10) || 0);

          let ultima_migracao = null;
          let situacao;

          if (tabelas_qtd === 0) {
            situacao = 'vazio';
          } else if (temMig !== '1') {
            situacao = 'outro_sistema';
          } else {
            // BD-05: NUNCA engolir erro ao ler controle.migracao — erro explícito classifica como 'historico_ilegivel'
            let historicoIlegivel = false;
            try {
              const mig = await executarPsqlDestino(
                destino,
                'SELECT nome FROM controle.migracao ORDER BY nome DESC LIMIT 1',
                { database: nome, timeout: 10_000 },
              );
              ultima_migracao = mig || null;
            } catch {
              historicoIlegivel = true;
              ultima_migracao = null;
            }

            if (historicoIlegivel) {
              situacao = 'historico_ilegivel';
            } else if (!ultima_migracao || obrigatorias_qtd < totalObrigatorias) {
              // BD-05: só controle.migracao sem schemas/tabelas obrigatórias é 'incompleto', NUNCA 'preparado'
              situacao = 'incompleto';
            } else if (rls_violacoes > 0) {
              situacao = 'rls_pendente';
            } else if (temTenant === '1') {
              // BD-05: substitui reltuples por SELECT EXISTS em plataforma.tenant (desconsiderando o tenant de sistema 'referencia')
              const temDados = await executarPsqlDestino(
                destino,
                "SELECT EXISTS (SELECT 1 FROM plataforma.tenant WHERE situacao <> 'referencia' LIMIT 1)",
                { database: nome, timeout: 10_000 },
              );
              situacao = temDados === 't' ? 'com_dados' : 'preparado';
            } else {
              situacao = 'incompleto';
            }
          }

          bancos_destino.push({
            nome,
            tamanho_bytes,
            tabelas_qtd,
            ultima_migracao,
            rls_violacoes,
            situacao,
          });
        } catch {
          bancos_destino.push({
            nome,
            tamanho_bytes,
            tabelas_qtd: 0,
            ultima_migracao: null,
            rls_violacoes: 0,
            situacao: 'inacessivel',
          });
        }
      }

      const alvoInfo = bancos_destino.find((b) => b.nome === bancoSelecionado);
      let maiores_tabelas = [];
      if (alvoInfo && alvoInfo.situacao !== 'inacessivel') {
        try {
          const tabsBruto = await executarPsqlDestino(
            destino,
            `SELECT n.nspname, c.relname, pg_total_relation_size(c.oid)::bigint, greatest(coalesce(pg_stat_get_live_tuples(c.oid), 0), 0)
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
             ORDER BY pg_total_relation_size(c.oid) DESC
             LIMIT 20`,
            { database: bancoSelecionado, timeout: 10_000 },
          );
          maiores_tabelas = tabsBruto
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => {
              const [schema = '', tabela = '', tam = '0', lin = '0'] = l.split('|');
              return {
                schema,
                tabela,
                tamanho_bytes: Math.max(0, Number.parseInt(tam, 10) || 0),
                linhas_estimadas: Math.max(0, Number.parseInt(lin, 10) || 0),
              };
            })
            .filter((t) => t.schema && t.tabela);
        } catch {
          maiores_tabelas = [];
        }
      }

      const bancos_origem = await listarBancosOrigem();
      return {
        host: destino.host,
        porta: destino.porta,
        banco_selecionado: bancoSelecionado,
        versao_pg,
        tls: true,
        tls_verificado: Boolean(destino.ca_pem),
        latencia_ms,
        bancos_destino,
        bancos_origem,
        maiores_tabelas,
      };
    },

    async prepararBanco(destino, { modoPreparo, superadminSnapshot }) {
      const inicio = Date.now();
      // BD-02: nunca engolir credenciais ausentes
      const credenciais = lerCredenciaisPapeisObrigatorios();

      const { saida: existe, bancoManutencao } = await executarPsqlManutencao(
        destino,
        `SELECT 1 FROM pg_database WHERE datname = '${destino.banco}'`,
      );
      let banco_criado = false;
      if (existe !== '1') {
        const dbCriacao = bancoManutencao === destino.banco ? 'template1' : bancoManutencao;
        await executarPsqlDestino(destino, `CREATE DATABASE ${destino.banco}`, { database: dbCriacao });
        banco_criado = true;
      }
      // Reutiliza o próprio banco.sh em pasta temporária isolada apontando para o destino
      mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
      const tmpApp = mkdtempSync(join(pastaTmpBase, 'prep-'));
      chmodSync(tmpApp, 0o700);
      try {
        for (const f of ['.env', 'gerados.env', 'imagens.env', 'compose.yml']) {
          const src = join(pastaApp, f);
          if (existsSync(src)) copyFileSync(src, join(tmpApp, f));
        }
        gravarAtomico(
          join(tmpApp, 'banco.env'),
          `MACUXI_PG_HOST=${destino.host}\nMACUXI_PG_PORTA=${destino.porta}\nMACUXIERP_BANCO=${destino.banco}\n`,
          0o600,
        );
        gravarAtomico(
          join(tmpApp, 'admin.env'),
          `MACUXI_PG_ADMIN_USUARIO=${destino.admin_usuario}\nMACUXI_PG_ADMIN_SENHA=${destino.admin_senha}\n`,
          0o600,
        );
        mkdirSync(join(tmpApp, 'certs'), { recursive: true, mode: 0o755 });
        if (destino.ca_pem) {
          gravarAtomico(join(tmpApp, 'certs', 'dbaas-ca.pem'), `${destino.ca_pem}\n`, 0o644);
        }
        atualizarTlsImagensEnv(join(tmpApp, 'imagens.env'), destino.ca_pem ? 'verify-full' : 'require');
        try {
          await executarComando('bash', [join(pastaScripts, 'banco.sh')], {
            env: { ...process.env, MACUXIERP_DIR: tmpApp, COMPOSE_FILE: 'compose.yml' },
            timeout: 300_000,
          });
        } catch (err) {
          throw criarErroPg(err, destino, {
            ferramenta: 'psql',
            segredos: [destino.admin_senha, ...credenciais.segredos],
          });
        }
        // BD-02: chama sempre a rotina oficial idempotente de GRANTs pós-restore (#1608) e aplica senhas SCRAM dos papéis
        await reaplicarGrantsOficial(destino, destino.banco);
        await aplicarSenhasPapeisDestino(destino, credenciais, destino.banco);

        if (modoPreparo === 'superadmin' && superadminSnapshot && superadminSnapshot.id) {
          await executarPsqlDestino(destino, montarSqlSnapshotSuperadmin(superadminSnapshot), {
            database: destino.banco,
          });
        }
      } finally {
        rmSync(tmpApp, { recursive: true, force: true });
      }

      const verif = await verificarPapeisERlsAutenticado(destino, credenciais, {
        validarIsolamentoRls: false,
        database: destino.banco,
      });
      if (!verif.papeisOk) {
        const e = new Error(`Falha na validação dos papéis no destino: ${verif.detalhePapeis}.`);
        e.codigo = 'FALHA_PAPEIS_RLS';
        throw e;
      }

      const ultima = await executarPsqlDestino(
        destino,
        'SELECT nome FROM controle.migracao ORDER BY nome DESC LIMIT 1',
        { database: destino.banco },
      );

      let tabelas_verificadas;
      if (modoPreparo === 'primeira_instalacao') {
        const listaSql = TABELAS_OBRIGATORIAS_CONFERENCIA.map((t) => `'${t}'`).join(', ');
        const brutoTabelas = await executarPsqlDestino(
          destino,
          `SELECT table_schema || '.' || table_name
             FROM information_schema.tables
            WHERE table_type = 'BASE TABLE'
              AND (table_schema || '.' || table_name) IN (${listaSql})`,
          { database: destino.banco, timeout: 20_000 },
        );
        const presentes = brutoTabelas
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const confSchema = verificarTabelasObrigatoriasSchema(presentes);
        if (!confSchema.ok) {
          const e = new Error(
            `Schema inconsistente após migrações: faltam ${confSchema.ausentes.length} tabela(s) obrigatória(s) (${confSchema.ausentes.join(', ')}).`,
          );
          e.codigo = 'SCHEMA_INCONSISTENTE';
          throw e;
        }
        tabelas_verificadas = confSchema.encontradas;
      }

      return {
        banco_criado,
        ultima_migracao: ultima || null,
        papeis_ok: verif.papeisOk,
        modo_preparo: modoPreparo,
        ...(tabelas_verificadas !== undefined ? { tabelas_verificadas } : {}),
        duracao_ms: Math.max(1, Date.now() - inicio),
      };
    },

    async pausarWorker() {
      await rodarCompose(['stop', 'macuxierp-worker'], {}, 60_000);
    },

    async retomarWorker() {
      await rodarCompose(['start', 'macuxierp-worker'], {}, 60_000);
      // BD-04: confirma retomada real do worker via `docker compose ps --status running --services macuxierp-worker`
      const maxTentativas = Math.max(1, Number(tentativasConfirmacaoWorker) || 1);
      const intervaloMs = Math.max(0, Number(intervaloConfirmacaoWorkerMs) || 0);
      let ultimaSaida = '';
      for (let tentativa = 1; tentativa <= maxTentativas; tentativa += 1) {
        const saida = await rodarCompose(['ps', '--status', 'running', '--services', 'macuxierp-worker'], {}, 10_000);
        ultimaSaida = String(saida ?? '').trim();
        const servicosAtivos = ultimaSaida
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (servicosAtivos.includes('macuxierp-worker')) {
          return;
        }
        if (tentativa < maxTentativas && intervaloMs > 0) {
          await new Promise((r) => setTimeout(r, intervaloMs));
        }
      }
      const e = new Error(
        `Serviço macuxierp-worker não atingiu estado running após retomada${ultimaSaida ? ` (${ultimaSaida})` : ''}.`,
      );
      e.codigo = 'FALHA_RETOMAR_WORKER';
      throw e;
    },

    async copiarDadosCompleto(destino, opcoes = {}) {
      const origem = resolverOrigemAtual(opcoes?.banco_origem);
      // BD-02: valida credenciais obrigatórias dos papéis antes de iniciar a cópia (sem engolir credenciais ausentes)
      const credenciais = lerCredenciaisPapeisObrigatorios();
      const notificarProgresso = typeof opcoes?.aoProgresso === 'function' ? opcoes.aoProgresso : () => {};
      mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
      const tmpDir = mkdtempSync(join(pastaTmpBase, 'copia-'));
      chmodSync(tmpDir, 0o700);

      let bancoStaging = null;
      let bancoBackup = null;
      let bancoManutencaoStaging = 'postgres';
      let trocaConcluida = false;

      try {
        const dumpPath = join(tmpDir, 'origem.dump');
        const listaPath = join(tmpDir, 'restore.list');

        // Passo 1/4: verifica existência, tabelas e privilégio CREATEDB; prepara staging atômico quando aplicável (BD-03)
        notificarProgresso(45, 'Passo 1/4 · Preparando extensões no destino…');
        const { saida: estadoDestBruto, bancoManutencao } = await executarPsqlManutencao(
          destino,
          `SELECT (SELECT count(*)::int FROM pg_database WHERE datname = '${destino.banco}'),
                  coalesce((SELECT r.rolcreatedb FROM pg_roles r WHERE r.rolname = current_user), false)`,
        );
        const [existeStr = '0', createdbStr = 'f'] = estadoDestBruto.split('|');
        const bancoExiste = existeStr === '1';
        const adminTemCreatedb = createdbStr === 't';

        let destinoTemTabelas = false;
        if (bancoExiste) {
          const nTabs = await executarPsqlDestino(
            destino,
            `SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`,
            { database: destino.banco },
          );
          destinoTemTabelas = (Number.parseInt(nTabs || '0', 10) || 0) > 0;
        }

        // BD-03: se o destino já existe com dados e o admin possui CREATEDB (com banco de manutenção separado),
        // restaura em banco staging temporário para nunca mutilar o destino em caso de falha ou interrupção.
        const usarStaging = bancoExiste && destinoTemTabelas && adminTemCreatedb && bancoManutencao !== destino.banco;
        let bancoAlvoRestore = destino.banco;

        if (usarStaging) {
          bancoManutencaoStaging = bancoManutencao;
          const sufixo = randomUUID().replace(/-/g, '').slice(0, 8);
          const prefixo = destino.banco.slice(0, 46);
          bancoStaging = `${prefixo}_stg_${sufixo}`;
          bancoBackup = `${prefixo}_bak_${sufixo}`;
          await executarPsqlDestino(destino, `CREATE DATABASE ${bancoStaging}`, { database: bancoManutencaoStaging });
          bancoAlvoRestore = bancoStaging;
        } else if (!bancoExiste) {
          const dbCriacao = bancoManutencao === destino.banco ? 'template1' : bancoManutencao;
          await executarPsqlDestino(destino, `CREATE DATABASE ${destino.banco}`, { database: dbCriacao });
        }

        // Garante extensões necessárias antes do pg_restore (evita erro de owner em extensões gerenciadas do DBaaS)
        await executarPsqlDestino(
          destino,
          'CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS unaccent;',
          { database: bancoAlvoRestore },
        );

        // Passo 2/4: dump lógico sem SUPERUSER (--no-owner --no-privileges --enable-row-security)
        notificarProgresso(55, 'Passo 2/4 · Gerando backup da origem (pg_dump)…');
        const envOrigem = {
          ...process.env,
          PGHOST: origem.host,
          PGPORT: String(origem.porta),
          PGUSER: origem.admin_usuario,
          PGPASSWORD: origem.admin_senha,
          PGDATABASE: origem.banco,
          PGSSLMODE: existsSync(origem.ca_path) ? 'verify-full' : 'require',
          ...(existsSync(origem.ca_path) ? { PGSSLROOTCERT: origem.ca_path } : {}),
        };
        try {
          await executarComando(
            'pg_dump',
            ['--format=custom', '--no-owner', '--no-privileges', '--enable-row-security', '-f', dumpPath],
            {
              env: envOrigem,
              timeout: 600_000,
            },
          );
        } catch (err) {
          throw criarErroPg(
            err,
            { host: origem.host, porta: origem.porta, admin_senha: origem.admin_senha },
            { ferramenta: 'pg_dump', segredos: [origem.admin_senha, destino.admin_senha] },
          );
        }

        // Passo 3/4: filtra TOC e restaura em transação única (--single-transaction, BD-03)
        notificarProgresso(68, 'Passo 3/4 · Restaurando tabelas no destino (pg_restore)…');
        const envDest = {
          ...process.env,
          PGHOST: destino.host,
          PGPORT: String(destino.porta),
          PGUSER: destino.admin_usuario,
          PGPASSWORD: destino.admin_senha,
          PGDATABASE: bancoAlvoRestore,
          PGSSLMODE: destino.ca_pem ? 'verify-full' : 'require',
        };
        if (destino.ca_pem) {
          const caPath = join(tmpDir, 'dest-ca.pem');
          gravarAtomico(caPath, `${destino.ca_pem}\n`, 0o600);
          envDest.PGSSLROOTCERT = caPath;
        }

        let tocBruto = '';
        try {
          const resLista = await executarComando('pg_restore', ['--list', dumpPath], {
            env: envDest,
            timeout: 60_000,
            maxBuffer: 16 * 1024 * 1024,
          });
          tocBruto = resLista?.stdout ?? '';
        } catch (err) {
          throw criarErroPg(err, destino, { ferramenta: 'pg_restore', segredos: [origem.admin_senha, destino.admin_senha] });
        }
        gravarAtomico(listaPath, filtrarTocRestore(tocBruto), 0o600);

        // Garante que os papéis da aplicação (macuxierp_app/worker/config) existam no servidor destino antes do pg_restore (CREATE POLICY ... TO macuxierp_app)
        await aplicarSenhasPapeisDestino(destino, credenciais, bancoAlvoRestore);

        const argsRestore = [
          '--use-list',
          listaPath,
          '--no-comments',
          '--no-owner',
          '--no-privileges',
          '--single-transaction',
          ...(!usarStaging && destinoTemTabelas ? ['--clean', '--if-exists'] : []),
          '--exit-on-error',
          '--dbname',
          bancoAlvoRestore,
          dumpPath,
        ];
        try {
          await executarComando('pg_restore', argsRestore, { env: envDest, timeout: 600_000 });
        } catch (err) {
          throw criarErroPg(err, destino, { ferramenta: 'pg_restore', segredos: [origem.admin_senha, destino.admin_senha] });
        }

        // Passo 4/4: reaplica rotina oficial de GRANTs pós-restore (#1608), migrações, papéis e promove staging atomicamente
        notificarProgresso(76, 'Passo 4/4 · Reaplicando migrações e papéis…');
        await reaplicarGrantsOficial(destino, bancoAlvoRestore);
        await aplicarSenhasPapeisDestino(destino, credenciais, bancoAlvoRestore);

        if (usarStaging && bancoStaging && bancoBackup) {
          // Promove staging -> destino.banco atomicamente com rollback automático para bancoBackup em caso de falha
          await executarPsqlDestino(
            destino,
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${destino.banco}', '${bancoStaging}') AND pid <> pg_backend_pid();`,
            { database: bancoManutencaoStaging, timeout: 15_000 },
          );
          await executarPsqlDestino(destino, `ALTER DATABASE ${destino.banco} RENAME TO ${bancoBackup};`, {
            database: bancoManutencaoStaging,
            timeout: 30_000,
          });
          try {
            await executarPsqlDestino(destino, `ALTER DATABASE ${bancoStaging} RENAME TO ${destino.banco};`, {
              database: bancoManutencaoStaging,
              timeout: 30_000,
            });
            trocaConcluida = true;
          } catch (errSwap) {
            // Reverte imediatamente o backup para o nome oficial do destino
            try {
              await executarPsqlDestino(destino, `ALTER DATABASE ${bancoBackup} RENAME TO ${destino.banco};`, {
                database: bancoManutencaoStaging,
                timeout: 30_000,
              });
            } catch {
              // preserva o erro original do swap
            }
            throw errSwap;
          }
          await descartarBancoTemporario(destino, bancoBackup, bancoManutencaoStaging);
          bancoBackup = null;
        }

        await this.prepararBanco(destino, { modoPreparo: 'completo' });
        try {
          await executarPsqlDestino(destino, 'ANALYZE;', { database: destino.banco, timeout: 60_000 });
        } catch {
          // Atualização de estatísticas é best-effort; não bloqueia a cópia concluída.
        }
      } finally {
        if (bancoStaging && !trocaConcluida) {
          await descartarBancoTemporario(destino, bancoStaging, bancoManutencaoStaging);
        }
        if (bancoBackup && trocaConcluida) {
          await descartarBancoTemporario(destino, bancoBackup, bancoManutencaoStaging);
        }
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },

    async conferirPosCopia(destino, opcoes = {}) {
      const origem = resolverOrigemAtual(opcoes?.banco_origem);
      // BD-02: credenciais obrigatórias dos papéis são exigidas na conferência pós-cópia (sem engolir ausências)
      const credenciais = lerCredenciaisPapeisObrigatorios();
      const listaObrigatoriasSql = TABELAS_OBRIGATORIAS_CONFERENCIA.map((t) => `'${t}'`).join(', ');

      // BD-01: verifica existência obrigatória de todas as tabelas dos 7 schemas na origem e no destino
      const consultarExistencia = async (alvo) => {
        const bruto = await executarPsqlDestino(
          alvo,
          `SELECT t, CASE WHEN to_regclass(t) IS NOT NULL THEN '1' ELSE '0' END
             FROM unnest(ARRAY[${listaObrigatoriasSql}]) AS t`,
          { database: alvo.banco, timeout: 20_000 },
        );
        const mapa = new Map();
        for (const linha of bruto.split(/\r?\n/).filter(Boolean)) {
          const [tab, existe] = linha.split('|');
          if (tab) mapa.set(tab, existe === '1');
        }
        return mapa;
      };

      // BD-01: COUNT(*) exato para todas as tabelas obrigatórias existentes (ZERO reltuples, ZERO LIMIT 5)
      const consultarContagensExatas = async (alvo, existentes) => {
        const tabs = TABELAS_OBRIGATORIAS_CONFERENCIA.filter((t) => existentes.get(t));
        if (tabs.length === 0) return new Map();
        const sql = tabs.map((t) => `SELECT '${t}' AS tabela, count(*)::bigint AS total FROM ${t}`).join(' UNION ALL ');
        const bruto = await executarPsqlDestino(alvo, sql, { database: alvo.banco, timeout: 60_000 });
        const mapa = new Map();
        for (const linha of bruto.split(/\r?\n/).filter(Boolean)) {
          const [tab, total] = linha.split('|');
          if (tab) mapa.set(tab, total ?? '0');
        }
        return mapa;
      };

      // BD-01: reconciliação exata por tenant_id nas tabelas multi-tenant críticas
      const consultarContagensPorTenant = async (alvo, existentes) => {
        const tabs = TABELAS_MULTITENANT_CRITICAS.filter((t) => existentes.get(t));
        if (tabs.length === 0) return new Map();
        const sql = tabs
          .map(
            (t) =>
              `SELECT '${t}' AS tabela, tenant_id::text AS tenant_id, count(*)::bigint AS total FROM ${t} GROUP BY tenant_id`,
          )
          .join(' UNION ALL ');
        const bruto = await executarPsqlDestino(
          alvo,
          `SELECT tabela, tenant_id, total FROM (${sql}) q ORDER BY tabela, tenant_id`,
          { database: alvo.banco, timeout: 60_000 },
        );
        const porTabela = new Map();
        for (const t of tabs) porTabela.set(t, new Map());
        for (const linha of bruto.split(/\r?\n/).filter(Boolean)) {
          const [tab, tid, total] = linha.split('|');
          if (!tab || !tid) continue;
          if (!porTabela.has(tab)) porTabela.set(tab, new Map());
          porTabela.get(tab).set(tid, total ?? '0');
        }
        return porTabela;
      };

      // BD-05: checksum determinístico das tabelas críticas (PGTZ=UTC + ORDER BY id)
      const consultarChecksums = async (alvo, existentes) => {
        const tabs = TABELAS_CHECKSUM_CRITICAS.filter((t) => existentes.get(t));
        if (tabs.length === 0) return new Map();
        const sql = tabs
          .map(
            (t) =>
              `SELECT '${t}' AS tabela, md5(coalesce(string_agg(md5(row_to_json(r)::text), '' ORDER BY r.id), '')) AS hash FROM ${t} r`,
          )
          .join(' UNION ALL ');
        const bruto = await executarPsqlDestino(alvo, sql, { database: alvo.banco, timeout: 60_000 });
        const mapa = new Map();
        for (const linha of bruto.split(/\r?\n/).filter(Boolean)) {
          const [tab, hash] = linha.split('|');
          if (tab) mapa.set(tab, hash || '');
        }
        return mapa;
      };

      // BD-05: políticas RLS (pg_policies + pg_class.relrowsecurity)
      const consultarPoliticasRls = async (alvo) => {
        const bruto = await executarPsqlDestino(
          alvo,
          `SELECT count(*)::int,
                  md5(coalesce(string_agg(
                    schemaname || '.' || tablename || '|' || policyname || '|' || permissive || '|' || cmd || '|' ||
                    coalesce(array_to_string(roles, ','), '') || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                    E'\\n' ORDER BY schemaname, tablename, policyname
                  ), '')),
                  (SELECT count(*)::int
                     FROM pg_class c
                     JOIN pg_namespace n ON n.oid = c.relnamespace
                     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
                    WHERE c.relkind IN ('r','p')
                      AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast','controle','plataforma')
                      AND NOT c.relrowsecurity)
             FROM pg_policies
            WHERE schemaname NOT IN ('pg_catalog','information_schema')`,
          { database: alvo.banco, timeout: 20_000 },
        );
        const [qtdStr = '0', hash = '', semRlsStr = '0'] = bruto.split('|');
        return {
          qtd: Number.parseInt(qtdStr, 10) || 0,
          hash,
          semRls: Number.parseInt(semRlsStr, 10) || 0,
        };
      };

      // BD-05: leitura estrita de controle.migracao — nunca confunde erro com sucesso, e null === null é sempre false
      const lerUltimaMigracaoEstrita = async (alvo) => {
        try {
          const mig = await executarPsqlDestino(alvo, 'SELECT nome FROM controle.migracao ORDER BY nome DESC LIMIT 1', {
            database: alvo.banco,
            timeout: 15_000,
          });
          return { valor: mig || null, erro: null };
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/(?:relation|schema)\s+["']?controle(?:\.migracao)?["']?\s+does not exist/i.test(msg)) {
            return { valor: null, erro: 'ausente' };
          }
          return { valor: null, erro: 'historico_ilegivel' };
        }
      };

      const [existOrig, existDest, origMigRes, destMigRes, rlsPolOrig, rlsPolDest] = await Promise.all([
        consultarExistencia(origem),
        consultarExistencia(destino),
        lerUltimaMigracaoEstrita(origem),
        lerUltimaMigracaoEstrita(destino),
        consultarPoliticasRls(origem),
        consultarPoliticasRls(destino),
      ]);

      const [contOrig, contDest, tenantOrig, tenantDest, chkOrig, chkDest] = await Promise.all([
        consultarContagensExatas(origem, existOrig),
        consultarContagensExatas(destino, existDest),
        consultarContagensPorTenant(origem, existOrig),
        consultarContagensPorTenant(destino, existDest),
        consultarChecksums(origem, existOrig),
        consultarChecksums(destino, existDest),
      ]);

      const conferencia = [];

      // 1. Contagens exatas COUNT(*) de todas as tabelas obrigatórias (ausência => conferido: false)
      for (const tab of TABELAS_OBRIGATORIAS_CONFERENCIA) {
        const temOrig = existOrig.get(tab) === true;
        const temDest = existDest.get(tab) === true;
        const qtdOrig = temOrig ? (contOrig.get(tab) ?? '0') : null;
        const qtdDest = temDest ? (contDest.get(tab) ?? '0') : null;
        conferencia.push({
          item: tab,
          origem: temOrig ? `${qtdOrig} linhas` : 'ausente',
          destino: temDest ? `${qtdDest} linhas` : 'ausente',
          conferido: temOrig && temDest && qtdOrig === qtdDest,
        });
      }

      // 2. Reconciliação exata por tenant_id nas tabelas multi-tenant críticas
      for (const tab of TABELAS_MULTITENANT_CRITICAS) {
        const temOrig = existOrig.get(tab) === true;
        const temDest = existDest.get(tab) === true;
        const mOrig = tenantOrig.get(tab) ?? new Map();
        const mDest = tenantDest.get(tab) ?? new Map();
        const todosTenants = [...new Set([...mOrig.keys(), ...mDest.keys()])].sort();
        const bateTenants =
          temOrig &&
          temDest &&
          mOrig.size === mDest.size &&
          todosTenants.every((tid) => (mOrig.get(tid) ?? null) === (mDest.get(tid) ?? null));
        const resumir = (m, existe) => {
          if (!existe) return 'ausente';
          if (m.size === 0) return '0 tenants';
          const soma = [...m.values()].reduce((acc, v) => acc + Number(v), 0);
          return `${m.size} tenant(s) · ${soma} linhas`;
        };
        conferencia.push({
          item: `Reconciliação tenant · ${tab}`,
          origem: resumir(mOrig, temOrig),
          destino: resumir(mDest, temDest),
          conferido: bateTenants,
        });
      }

      // 3. Checksum determinístico das tabelas críticas (BD-05)
      const todasChkPresentes = TABELAS_CHECKSUM_CRITICAS.every((t) => existOrig.get(t) === true && existDest.get(t) === true);
      const digestOrig = createHash('sha256')
        .update(TABELAS_CHECKSUM_CRITICAS.map((t) => `${t}=${chkOrig.get(t) ?? 'AUSENTE'}`).join('\n'))
        .digest('hex')
        .slice(0, 16);
      const digestDest = createHash('sha256')
        .update(TABELAS_CHECKSUM_CRITICAS.map((t) => `${t}=${chkDest.get(t) ?? 'AUSENTE'}`).join('\n'))
        .digest('hex')
        .slice(0, 16);
      conferencia.push({
        item: 'Checksum determinístico (tabelas críticas)',
        origem: todasChkPresentes ? `sha256:${digestOrig}` : 'incompleto',
        destino: todasChkPresentes ? `sha256:${digestDest}` : 'incompleto',
        conferido:
          todasChkPresentes &&
          TABELAS_CHECKSUM_CRITICAS.every((t) => Boolean(chkOrig.get(t)) && chkOrig.get(t) === chkDest.get(t)),
      });

      // 4. Última migração (BD-05: proibido null === null dar conferido: true)
      const rotuloMig = (r) => (r.erro === 'historico_ilegivel' ? 'histórico ilegível' : r.valor || '—');
      conferencia.push({
        item: 'Última migração',
        origem: rotuloMig(origMigRes),
        destino: rotuloMig(destMigRes),
        conferido:
          origMigRes.erro === null &&
          destMigRes.erro === null &&
          Boolean(origMigRes.valor) &&
          origMigRes.valor === destMigRes.valor,
      });

      // 5. Políticas RLS (BD-05)
      const rlsPoliticasOk =
        rlsPolOrig.qtd > 0 &&
        rlsPolOrig.qtd === rlsPolDest.qtd &&
        Boolean(rlsPolOrig.hash) &&
        rlsPolOrig.hash === rlsPolDest.hash &&
        rlsPolOrig.semRls === 0 &&
        rlsPolDest.semRls === 0;
      conferencia.push({
        item: 'Políticas RLS',
        origem: `${rlsPolOrig.qtd} políticas · ${rlsPolOrig.hash.slice(0, 12) || '—'}${rlsPolOrig.semRls > 0 ? ` (${rlsPolOrig.semRls} sem RLS)` : ''}`,
        destino: `${rlsPolDest.qtd} políticas · ${rlsPolDest.hash.slice(0, 12) || '—'}${rlsPolDest.semRls > 0 ? ` (${rlsPolDest.semRls} sem RLS)` : ''}`,
        conferido: rlsPoliticasOk,
      });

      // 6. BD-02: verificação REAL autenticada dos papéis + isolamento RLS entre 2 empresas (ZERO conferido: true fixo!)
      const verif = await verificarPapeisERlsAutenticado(destino, credenciais, {
        validarIsolamentoRls: true,
        database: destino.banco,
      });
      const origemPapeis = credenciais.configComLogin
        ? credenciais.mailComLogin
          ? '5 papéis (app, worker, leitura, config, mail)'
          : '4 papéis (app, worker, leitura, config)'
        : credenciais.mailComLogin
          ? '4 papéis com login + macuxierp_config NOLOGIN'
          : '3 papéis obrigatórios + macuxierp_config NOLOGIN';
      conferencia.push({
        item: `Papéis autenticados (${verif.totalPapeis})`,
        origem: origemPapeis,
        destino: verif.detalhePapeis,
        conferido: verif.papeisOk,
      });
      conferencia.push({
        item: 'Isolamento RLS (macuxierp_app)',
        origem: '0 linhas sem tenant · isolamento entre tenants',
        destino: verif.detalheRls,
        conferido: verif.rlsOk,
      });

      return conferencia;
    },

    async recriarServicos() {
      await rodarCompose(['up', '-d', '--force-recreate', 'macuxierp-api', 'macuxierp-worker'], {}, 120_000);
    },

    async recriarApi() {
      await rodarCompose(['up', '-d', '--force-recreate', 'macuxierp-api'], {}, 120_000);
    },

    async criarPrimeiroSuperadmin(destino, { nome, email, senha_hash }) {
      const id = randomUUID();
      const sqlEsc = (v) => `'${String(v).replace(/'/g, "''")}'`;
      const sql = `
        WITH upd AS (
          UPDATE plataforma.superadmin
             SET nome = ${sqlEsc(nome)},
                 senha_hash = ${sqlEsc(senha_hash)},
                 perfil = 'superadmin',
                 ativo = true,
                 deve_trocar_senha = false,
                 updated_at = now()
           WHERE lower(email) = lower(${sqlEsc(email)})
          RETURNING id
        ), ins AS (
          INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, perfil, ativo, deve_trocar_senha)
          SELECT ${sqlEsc(id)}, ${sqlEsc(email.trim().toLowerCase())}, ${sqlEsc(nome)}, ${sqlEsc(senha_hash)}, 'superadmin', true, false
          WHERE NOT EXISTS (SELECT 1 FROM upd)
          RETURNING id
        )
        SELECT id FROM upd UNION ALL SELECT id FROM ins LIMIT 1;
      `;
      const out = await executarPsqlDestino(destino, sql, { database: destino.banco, timeout: 20_000 });
      return { id: out.trim() || id };
    },

    async validarSaude(timeoutMs = TIMEOUT_SAUDE_MS) {
      const prazo = Date.now() + timeoutMs;
      while (Date.now() < prazo) {
        try {
          const out = await rodarCompose(
            [
              'exec',
              '-T',
              'macuxierp-api',
              'node',
              '-e',
              "fetch('http://127.0.0.1:8100/v1/saude').then(async r=>{const b=await r.json();if(r.ok&&(b.banco==='ok'||b.modo==='primeira_configuracao')){console.log(b.versao||'ok');process.exit(0)}process.exit(1)}).catch(()=>process.exit(1))",
            ],
            {},
            5_000,
          );
          const workerPs = await rodarCompose(['ps', '--status', 'running', '--services', 'macuxierp-worker'], {}, 5_000);
          if (out.trim() && workerPs.includes('macuxierp-worker')) {
            return { ok: true, versao: out.trim() };
          }
        } catch {
          // tenta novamente até estourar 30s
        }
        await new Promise((r) => setTimeout(r, 2_000));
      }
      return { ok: false, motivo: 'Validação de /v1/saude e worker excedeu 30 s.' };
    },

    async validarSaudeApi(timeoutMs = TIMEOUT_SAUDE_MS) {
      const prazo = Date.now() + timeoutMs;
      while (Date.now() < prazo) {
        try {
          const out = await rodarCompose(
            [
              'exec',
              '-T',
              'macuxierp-api',
              'node',
              '-e',
              "fetch('http://127.0.0.1:8100/v1/saude').then(async r=>{const b=await r.json();if(r.ok&&(b.banco==='ok'||b.modo==='primeira_configuracao')){console.log(b.versao||'ok');process.exit(0)}process.exit(1)}).catch(()=>process.exit(1))",
            ],
            {},
            5_000,
          );
          if (out.trim()) {
            return { ok: true, versao: out.trim() };
          }
        } catch {
          // tenta novamente até estourar timeout
        }
        await new Promise((r) => setTimeout(r, 2_000));
      }
      return { ok: false, motivo: 'Validação de /v1/saude da API excedeu o tempo limite.' };
    },

    async testarConexaoSmtp(cfg) {
      return await testarConexaoSmtpHost(cfg);
    },

    async enviarEmailTesteSmtp(cfg, destinatario) {
      return await enviarEmailTesteSmtpHost(cfg, destinatario);
    },
  };
}

/** Normaliza código temporário de primeira configuração para comparação determinística. */
function normalizarCodigoSetup(codigo) {
  return String(codigo ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/** Gera código temporário de alta entropia (120 bits) legível para digitação do operador. */
function gerarCodigoSetupLegivel() {
  const bruto = randomBytes(15).toString('hex').toUpperCase();
  return `MX-${bruto.slice(0, 6)}-${bruto.slice(6, 12)}-${bruto.slice(12, 18)}-${bruto.slice(18, 24)}`;
}

/**
 * Núcleo puro/testável do controlador `macuxi-erp-dbctl`: protocolo JSON fechado + máquina de estados + cofre cifrado + rollback.
 */
export function criarControladorDbctl({
  pastaConfig = '/etc/macuxi',
  caminhoChave: caminhoChaveParam,
  pastaApp = '/opt/macuxierp',
  pastaAppFdv = '/opt/macuxi',
  pastaScripts = '/opt/macuxi-erp-dbctl',
  arquivoAuditoria = '/var/log/macuxi-erp-dbctl/auditoria.jsonl',
  arquivoTrava = '/var/lock/macuxi-producao-vm.lock',
  pastaTmpBase = '/run/macuxi-erp-dbctl/tmp',
  relogio = () => new Date(),
  validarCa = true,
  operacoes,
} = {}) {
  const pastaErp = join(pastaConfig, 'erp');
  const pastaFdvConfig = join(pastaConfig, 'fdv');
  const caminhoChave = caminhoChaveParam || join(pastaErp, 'dbctl-master.key');
  const caminhoEnc = join(pastaErp, 'banco-gerenciado.env.enc');
  const caminhoMeta = join(pastaErp, 'banco-gerenciado.meta.json');
  const caminhoEmailEnc = join(pastaErp, 'email-gerenciado.env.enc');
  const caminhoEmailMeta = join(pastaErp, 'email-gerenciado.meta.json');
  const caminhoSetupConcluido = join(pastaErp, 'setup-concluido.json');
  const caminhoSetupToken = join(pastaErp, 'setup-token.json');
  const caminhoUltimaVirada = join(pastaErp, 'ultima-virada.json');
  const pastaAnterior = join(pastaErp, 'banco-anterior');
  const ops = operacoes ?? criarOperacoesReaisHost({ pastaApp, pastaScripts, arquivoTrava, pastaTmpBase });

  /** Operações registradas em memória com TTL 30 min (RN-BD-08). */
  const operacoesMemoria = new Map();
  let operacoesVmAtivas = 0;
  let operacaoVmEmAndamento = false;
  let ultimaViradaMemoria = null;

  function lerSetupConcluido() {
    if (!existsSync(caminhoSetupConcluido)) return null;
    try {
      return JSON.parse(readFileSync(caminhoSetupConcluido, 'utf8'));
    } catch {
      return { produto: 'erp', concluido_em_utc: null };
    }
  }

  function lerEmailMeta() {
    if (!existsSync(caminhoEmailMeta)) return null;
    try {
      return JSON.parse(readFileSync(caminhoEmailMeta, 'utf8'));
    } catch {
      return null;
    }
  }

  function montarStatusSmtpPublico() {
    const meta = lerEmailMeta();
    const temEnc = existsSync(caminhoEmailEnc);
    if (!meta) {
      return {
        status: 'pendente',
        tem_senha: temEnc,
        escopo: 'produto',
      };
    }
    const status = meta.status === 'ativo' ? 'ativo' : 'pendente';
    return {
      status,
      ...(typeof meta.host === 'string' && meta.host ? { host: meta.host } : {}),
      ...(Number.isInteger(meta.porta) ? { porta: meta.porta } : {}),
      ...(meta.tls === 'starttls' || meta.tls === 'tls' ? { tls: meta.tls } : {}),
      ...(typeof meta.usuario === 'string' && meta.usuario ? { usuario: meta.usuario } : {}),
      tem_senha: Boolean(meta.tem_senha || temEnc),
      ...(typeof meta.remetente === 'string' && meta.remetente ? { remetente: meta.remetente } : {}),
      escopo: meta.escopo === 'ambos' ? 'ambos' : 'produto',
      ...(typeof meta.atualizado_em === 'string' && meta.atualizado_em ? { atualizado_em: meta.atualizado_em } : {}),
      ...(meta.ultimo_teste && typeof meta.ultimo_teste === 'object' ? { ultimo_teste: meta.ultimo_teste } : {}),
    };
  }

  function lerSenhaSmtpSalva() {
    if (!existsSync(caminhoEmailEnc) || !existsSync(caminhoChave)) return null;
    try {
      const chave = lerChaveMestraDbctl(caminhoChave);
      const dec = decifrarConfigEmail(readFileSync(caminhoEmailEnc), chave, AAD_EMAIL_ERP);
      return typeof dec?.senha === 'string' && dec.senha.length > 0 ? dec.senha : null;
    } catch {
      return null;
    }
  }

  function registrarUltimoTesteEmail(tipo, resultado) {
    const metaAtual = lerEmailMeta();
    if (!metaAtual) return;
    const novoMeta = {
      ...metaAtual,
      ultimo_teste: {
        tipo,
        ok: Boolean(resultado.ok),
        categoria: String(resultado.categoria || 'rede_porta'),
        mensagem: String(resultado.mensagem || ''),
        em: relogio().toISOString(),
      },
    };
    delete novoMeta.senha;
    try {
      mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
      gravarAtomico(caminhoEmailMeta, `${JSON.stringify(novoMeta, null, 2)}\n`, 0o640);
    } catch {
      // telemetria do último teste não derruba resposta
    }
  }

  function salvarSnapshotEmail(pastaSnap) {
    mkdirSync(pastaSnap, { recursive: true, mode: 0o700 });
    const copiar = (orig, nome) => {
      const dest = join(pastaSnap, nome);
      if (existsSync(orig)) {
        copyFileSync(orig, dest);
        chmodSync(dest, 0o600);
      }
    };
    copiar(caminhoEmailEnc, 'email-gerenciado.env.enc');
    copiar(caminhoEmailMeta, 'email-gerenciado.meta.json');
    copiar(join(pastaApp, 'email.env'), 'email.env');
  }

  function restaurarSnapshotEmail(pastaSnap) {
    const restaurar = (nome, dest, modo) => {
      const orig = join(pastaSnap, nome);
      if (existsSync(orig)) {
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(orig, dest);
        chmodSync(dest, modo);
      } else if (existsSync(dest)) {
        rmSync(dest, { force: true });
      }
    };
    restaurar('email-gerenciado.env.enc', caminhoEmailEnc, 0o600);
    restaurar('email-gerenciado.meta.json', caminhoEmailMeta, 0o640);
    restaurar('email.env', join(pastaApp, 'email.env'), 0o600);
  }

  async function executarComTravaVm(fn) {
    return await ops.adquirirTrava(async () => {
      operacoesVmAtivas += 1;
      operacaoVmEmAndamento = true;
      try {
        return await fn();
      } finally {
        operacoesVmAtivas = Math.max(0, operacoesVmAtivas - 1);
        operacaoVmEmAndamento = operacoesVmAtivas > 0;
      }
    });
  }

  function auditar(registro) {
    try {
      mkdirSync(dirname(arquivoAuditoria), { recursive: true, mode: 0o750 });
      const linha = JSON.stringify({
        timestamp_utc: relogio().toISOString(),
        produto: 'erp',
        ...registro,
      });
      appendFileSync(arquivoAuditoria, `${linha}\n`, { mode: 0o640 });
    } catch {
      // falha de log não derruba resposta de controle
    }
  }

  function lerMeta() {
    if (!existsSync(caminhoMeta)) return null;
    try {
      return JSON.parse(readFileSync(caminhoMeta, 'utf8'));
    } catch {
      return null;
    }
  }

  function lerUltimaVirada() {
    if (ultimaViradaMemoria) return ultimaViradaMemoria;
    if (!existsSync(caminhoUltimaVirada)) return null;
    try {
      const parsed = JSON.parse(readFileSync(caminhoUltimaVirada, 'utf8'));
      if (
        parsed &&
        typeof parsed === 'object' &&
        (parsed.tipo === 'ativar' || parsed.tipo === 'reverter') &&
        (parsed.resultado === 'ok' || parsed.resultado === 'rollback_executado' || parsed.resultado === 'falhou') &&
        typeof parsed.host === 'string' &&
        typeof parsed.porta === 'number' &&
        Number.isInteger(parsed.porta) &&
        typeof parsed.banco === 'string' &&
        typeof parsed.concluida_em_utc === 'string'
      ) {
        ultimaViradaMemoria = {
          tipo: parsed.tipo,
          resultado: parsed.resultado,
          host: parsed.host,
          porta: parsed.porta,
          banco: parsed.banco,
          motivo: typeof parsed.motivo === 'string' ? parsed.motivo : null,
          concluida_em_utc: parsed.concluida_em_utc,
        };
        return ultimaViradaMemoria;
      }
      return null;
    } catch {
      return null;
    }
  }

  function registrarUltimaVirada({ tipo, resultado, host, porta, banco, motivo = null, segredos = [], concluidaEmUtc }) {
    const registro = {
      tipo,
      resultado,
      host: String(host || ''),
      porta: Number.isInteger(Number(porta)) ? Number(porta) : 5432,
      banco: String(banco || ''),
      motivo: typeof motivo === 'string' && motivo.trim() ? sanitizarSemSegredos(motivo.trim(), segredos) : null,
      concluida_em_utc: concluidaEmUtc || relogio().toISOString(),
    };
    ultimaViradaMemoria = registro;
    try {
      mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
      gravarAtomico(caminhoUltimaVirada, `${JSON.stringify(registro, null, 2)}\n`, 0o640);
    } catch {
      // falha ao gravar telemetria de virada não interrompe a resposta
    }
    return registro;
  }

  function lerAnteriorMeta() {
    const arq = join(pastaAnterior, 'anterior-meta.json');
    if (!existsSync(arq)) return null;
    try {
      return JSON.parse(readFileSync(arq, 'utf8'));
    } catch {
      return null;
    }
  }

  function salvarSnapshotAnterior(metaAtual) {
    mkdirSync(pastaAnterior, { recursive: true, mode: 0o700 });
    const copiarSeExistir = (orig, nomeDest, modo = 0o600) => {
      const dest = join(pastaAnterior, nomeDest);
      if (existsSync(orig)) {
        copyFileSync(orig, dest);
        chmodSync(dest, modo);
      } else if (existsSync(dest)) {
        rmSync(dest, { force: true });
      }
    };
    copiarSeExistir(caminhoEnc, 'banco-gerenciado.env.enc', 0o600);
    copiarSeExistir(caminhoMeta, 'banco-gerenciado.meta.json', 0o640);
    copiarSeExistir(join(pastaApp, 'banco.env'), 'banco.env', 0o600);
    copiarSeExistir(join(pastaApp, 'admin.env'), 'admin.env', 0o600);
    copiarSeExistir(join(pastaApp, 'imagens.env'), 'imagens.env', 0o600);
    copiarSeExistir(join(pastaApp, 'certs', 'dbaas-ca.pem'), 'dbaas-ca.pem', 0o644);

    const host = metaAtual?.host || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST') || 'desconhecido';
    const porta = Number(metaAtual?.porta || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_PORTA') || 5432);
    const banco =
      metaAtual?.banco ||
      lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXIERP_BANCO') ||
      lerValorEnv(join(pastaApp, '.env'), 'MACUXIERP_BANCO') ||
      'macuxierp';
    gravarAtomico(
      join(pastaAnterior, 'anterior-meta.json'),
      `${JSON.stringify({ host, porta, banco, tinha_enc: existsSync(caminhoEnc), salvo_em_utc: relogio().toISOString() }, null, 2)}\n`,
      0o600,
    );
  }

  function restaurarSnapshotAnterior() {
    const restaurar = (nomeSnap, dest, modo = 0o600) => {
      const orig = join(pastaAnterior, nomeSnap);
      if (existsSync(orig)) {
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(orig, dest);
        chmodSync(dest, modo);
      } else if (existsSync(dest)) {
        rmSync(dest, { force: true });
      }
    };
    restaurar('banco-gerenciado.env.enc', caminhoEnc, 0o600);
    restaurar('banco-gerenciado.meta.json', caminhoMeta, 0o640);
    restaurar('banco.env', join(pastaApp, 'banco.env'), 0o600);
    restaurar('admin.env', join(pastaApp, 'admin.env'), 0o600);
    restaurar('imagens.env', join(pastaApp, 'imagens.env'), 0o600);
    restaurar('dbaas-ca.pem', join(pastaApp, 'certs', 'dbaas-ca.pem'), 0o644);
  }

  function limparExpiradas() {
    const agoraMs = relogio().getTime();
    for (const [id, reg] of operacoesMemoria.entries()) {
      if (reg.expira_em_ms < agoraMs && reg.progresso?.status !== 'em_andamento') {
        operacoesMemoria.delete(id);
      }
    }
  }

  function montarEtapasIniciais() {
    return [
      { numero: 1, titulo: 'Validar destino', status: 'pendente', detalhe: null, iniciado_em_utc: null, concluido_em_utc: null },
      { numero: 2, titulo: 'Pausar workers', status: 'pendente', detalhe: null, iniciado_em_utc: null, concluido_em_utc: null },
      { numero: 3, titulo: 'Papéis e cópia', status: 'pendente', detalhe: null, iniciado_em_utc: null, concluido_em_utc: null },
      { numero: 4, titulo: 'Conferência pós-cópia', status: 'pendente', detalhe: null, iniciado_em_utc: null, concluido_em_utc: null },
    ];
  }

  async function executarCopiaAssincrona(reg, destino, tamanhoOrigemBytes, { bancoOrigem, confirmarSobrescrita = false } = {}) {
    const inicio = Date.now();
    const prog = reg.progresso;
    const etapas = prog.etapas;
    let workerPausado = false;
    const marcar = (idx, status, detalhe, pct) => {
      const agoraIso = relogio().toISOString();
      etapas[idx].status = status;
      if (detalhe !== undefined) etapas[idx].detalhe = detalhe;
      if (status === 'em_andamento') etapas[idx].iniciado_em_utc = agoraIso;
      if (status === 'concluida' || status === 'falhou') etapas[idx].concluido_em_utc = agoraIso;
      if (typeof pct === 'number' && Number.isFinite(pct)) {
        prog.progresso_pct = Math.max(0, Math.min(100, Math.round(pct)));
      }
      prog.etapa_atual = idx + 1;
      prog.atualizado_em_utc = agoraIso;
    };

    try {
      await executarComTravaVm(async () => {
        // Etapa 1: Validar destino (TLS, PG 16, privilégios, espaço livre, proteção contra sobrescrita)
        marcar(0, 'em_andamento', 'Conferindo TLS, PostgreSQL 16, privilégios e espaço livre', 10);
        const diag = await ops.testarConexao(destino, tamanhoOrigemBytes);
        if (diag.destino_tem_dados && !confirmarSobrescrita) {
          reg.destino_tem_dados = true;
          const e = new Error('O banco de destino já contém dados. Confirme explicitamente a sobrescrita para continuar.');
          e.codigo = 'DESTINO_COM_DADOS';
          throw e;
        }
        if (!diag.espaco_suficiente) {
          const e = new Error('Espaço livre no banco de destino é menor que o tamanho do banco atual.');
          e.codigo = 'ESPACO_INSUFICIENTE';
          throw e;
        }
        marcar(0, 'concluida', `TLS · PG ${diag.versao_pg} · ${destino.volume_gib} GiB`, 20);

        // Etapa 2: Pausar workers de escrita
        marcar(1, 'em_andamento', 'Pausando worker de escrita no banco atual', 25);
        await ops.pausarWorker();
        workerPausado = true;
        marcar(1, 'concluida', 'Escrita pausada com segurança', 35);

        // Etapa 3: Papéis e cópia completa (pg_dump --no-owner --no-privileges --enable-row-security / pg_restore --use-list)
        marcar(2, 'em_andamento', 'Copiando dados e configurando papéis no destino', 40);
        const aoProgresso = (pct, detalhe) => {
          if (typeof pct === 'number' && Number.isFinite(pct)) {
            prog.progresso_pct = Math.max(0, Math.min(100, Math.round(pct)));
          }
          if (typeof detalhe === 'string' && detalhe.length > 0) {
            etapas[2].detalhe = detalhe;
          }
          prog.atualizado_em_utc = relogio().toISOString();
        };
        const opcoesOrigem = bancoOrigem ? { banco_origem: bancoOrigem } : undefined;
        const opcoesCopia = { ...(opcoesOrigem ?? {}), aoProgresso };
        await ops.copiarDadosCompleto(destino, opcoesCopia);
        marcar(2, 'concluida', '100% copiado', 85);

        // Etapa 4: Conferência pós-cópia (contagens, última migração, papéis)
        marcar(3, 'em_andamento', 'Comparando tabelas, migrações e papéis origem × destino', 90);
        const conferencia = await (opcoesOrigem ? ops.conferirPosCopia(destino, opcoesOrigem) : ops.conferirPosCopia(destino));
        const divergencias = conferencia.filter((c) => !c.conferido);
        prog.conferencia = conferencia;
        if (divergencias.length > 0) {
          const e = new Error(`Divergência na conferência pós-cópia: ${divergencias.map((d) => d.item).join(', ')}.`);
          e.codigo = 'CONFERENCIA_DIVERGENTE';
          throw e;
        }
        marcar(3, 'concluida', 'Origem × Destino idênticos', 95);
      });

      if (workerPausado) {
        workerPausado = false;
        try {
          await ops.retomarWorker();
          prog.worker_retomado = true;
          prog.erro_worker = null;
        } catch (errWorker) {
          prog.worker_retomado = false;
          const msgWorkerSan = sanitizarSemSegredos(
            errWorker instanceof Error ? errWorker.message : 'Falha ao retomar o serviço macuxierp-worker.',
            [destino.admin_senha],
          );
          prog.erro_worker = extrairLinhaLimpaPg('', msgWorkerSan) || 'Falha ao retomar o serviço macuxierp-worker.';
          throw errWorker;
        }
      }

      prog.status = 'concluida';
      prog.progresso_pct = 100;
      prog.pronto_para_ativar = true;
      prog.duracao_ms = Math.max(1, Date.now() - inicio);
      prog.atualizado_em_utc = relogio().toISOString();
      reg.copiado_ok = true;
      reg.destino_tem_dados = true;
      reg.pronto_para_ativar = true;
      reg.expira_em_ms = relogio().getTime() + TTL_OPERACAO_MS;

      auditar({
        acao: 'copiar',
        ator_id: reg.ator_id,
        request_id: reg.request_id,
        resultado: 'ok',
        host: destino.host,
        porta: destino.porta,
        banco: destino.banco,
        ...(bancoOrigem ? { banco_origem: bancoOrigem } : {}),
        duracao_ms: prog.duracao_ms,
      });
    } catch (err) {
      // Falha segura: retoma worker no banco atual e mantém o banco atual 100% intacto; registra erro_worker em falha dupla (BD-04)
      if (workerPausado) {
        workerPausado = false;
        try {
          await ops.retomarWorker();
          prog.worker_retomado = true;
          prog.erro_worker = null;
        } catch (errWorker) {
          prog.worker_retomado = false;
          const msgWorkerSan = sanitizarSemSegredos(
            errWorker instanceof Error ? errWorker.message : 'Falha ao retomar o serviço macuxierp-worker.',
            [destino.admin_senha],
          );
          prog.erro_worker = extrairLinhaLimpaPg('', msgWorkerSan) || 'Falha ao retomar o serviço macuxierp-worker.';
        }
      }
      const idxFalha = etapas.findIndex((e) => e.status === 'em_andamento');
      const erroSanitizado = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao copiar banco.', [destino.admin_senha]);
      const motivoLimpo = extrairLinhaLimpaPg('', erroSanitizado) || 'Falha ao copiar banco.';
      if (idxFalha >= 0) marcar(idxFalha, 'falhou', motivoLimpo);
      prog.status = 'falhou';
      prog.pronto_para_ativar = false;
      prog.erro_codigo = (err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string') ? err.codigo : 'FALHA_COPIA';
      prog.erro_mensagem = motivoLimpo;
      prog.duracao_ms = Math.max(1, Date.now() - inicio);
      prog.atualizado_em_utc = relogio().toISOString();

      auditar({
        acao: 'copiar',
        ator_id: reg.ator_id,
        request_id: reg.request_id,
        resultado: 'erro',
        codigo: prog.erro_codigo,
        ...(typeof prog.worker_retomado === 'boolean' ? { worker_retomado: prog.worker_retomado } : {}),
        ...(prog.erro_worker ? { erro_worker: prog.erro_worker } : {}),
        host: destino.host,
        porta: destino.porta,
        banco: destino.banco,
        ...(bancoOrigem ? { banco_origem: bancoOrigem } : {}),
        duracao_ms: prog.duracao_ms,
      });
    }
  }

  async function processarRequisicao(req) {
    limparExpiradas();
    if (!req || typeof req !== 'object' || !VERBOS_PERMITIDOS.has(req.verbo)) {
      return { ok: false, codigo: 'VERBO_INVALIDO', motivo: 'Verbo fora do protocolo fechado.' };
    }

    const request_id = typeof req.request_id === 'string' ? req.request_id : randomUUID();
    const ator_id = typeof req.ator_id === 'string' ? req.ator_id : null;

    if (req.verbo === 'status') {
      const meta = lerMeta();
      const anterior = lerAnteriorMeta();
      const temEnc = existsSync(caminhoEnc);
      const host = meta?.host || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST') || '127.0.0.1';
      const porta = Number(meta?.porta || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_PORTA') || 5432);
      const banco =
        meta?.banco ||
        lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXIERP_BANCO') ||
        lerValorEnv(join(pastaApp, '.env'), 'MACUXIERP_BANCO') ||
        'macuxierp';
      const adminUsuarioBruto = lerValorEnv(join(pastaApp, 'admin.env'), 'MACUXI_PG_ADMIN_USUARIO');
      const admin_usuario = PADRAO_IDENTIFICADOR_PG.test(adminUsuarioBruto) ? adminUsuarioBruto : undefined;
      const temCa = existsSync(join(pastaApp, 'certs', 'dbaas-ca.pem'));
      return {
        ok: true,
        origem: temEnc ? 'superadmin' : 'secrets_github',
        host,
        porta,
        banco,
        ...(admin_usuario ? { admin_usuario } : {}),
        tls_modo: temCa ? 'verify-full' : 'require',
        volume_gib: Number(meta?.volume_gib ?? 20),
        backup: {
          ultimo_em_utc: meta?.ultimo_backup_utc ?? null,
          situacao: meta?.ultimo_backup_utc ? 'ok' : 'indisponivel',
        },
        reversao_disponivel: Boolean(anterior && existsSync(join(pastaAnterior, 'banco.env'))),
        banco_anterior: anterior
          ? { host: anterior.host, porta: anterior.porta, banco: anterior.banco, salvo_em_utc: anterior.salvo_em_utc ?? null }
          : null,
        operacao_vm_em_andamento: Boolean(operacaoVmEmAndamento),
        ultima_virada: lerUltimaVirada(),
        atualizado_em_utc: relogio().toISOString(),
      };
    }

    if (req.verbo === 'operacao') {
      const id = typeof req.operacao_id === 'string' ? req.operacao_id : '';
      const reg = operacoesMemoria.get(id);
      if (!reg || !reg.progresso) {
        return { ok: false, codigo: 'OPERACAO_NAO_ENCONTRADA', motivo: 'Operação não encontrada ou expirada.' };
      }
      return { ok: true, progresso: reg.progresso };
    }

    if (req.verbo === 'inspecionar') {
      const inicio = Date.now();
      let destino;
      try {
        destino = validarDestino(req.destino, { validarCa });
      } catch (err) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: sanitizarSemSegredos(err.message, [req.destino?.admin_senha]) };
      }
      const bancoAlvoBruto = typeof req.banco_alvo === 'string' ? req.banco_alvo.trim() : '';
      if (bancoAlvoBruto && !PADRAO_IDENTIFICADOR_PG.test(bancoAlvoBruto)) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: 'Banco selecionado fora do padrão PostgreSQL.' };
      }
      if (typeof ops.inspecionarServidor !== 'function') {
        return { ok: false, codigo: 'FALHA_CONEXAO', motivo: 'Inspeção multibanco indisponível neste controlador.' };
      }
      try {
        const res = await ops.inspecionarServidor(destino, { bancoAlvo: bancoAlvoBruto || destino.banco });
        auditar({
          acao: 'inspecionar',
          ator_id,
          request_id,
          resultado: 'ok',
          host: destino.host,
          porta: destino.porta,
          banco: res.banco_selecionado,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return {
          ok: true,
          ...res,
          atualizado_em_utc: relogio().toISOString(),
        };
      } catch (err) {
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao inspecionar servidor.', [destino.admin_senha]);
        const codigo = (err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string') ? err.codigo : 'FALHA_CONEXAO';
        auditar({
          acao: 'inspecionar',
          ator_id,
          request_id,
          resultado: 'erro',
          codigo,
          host: destino.host,
          porta: destino.porta,
          banco: bancoAlvoBruto || destino.banco,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return { ok: false, codigo, motivo };
      }
    }

    if (req.verbo === 'testar') {
      const inicio = Date.now();
      let destino;
      try {
        destino = validarDestino(req.destino, { validarCa });
      } catch (err) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: sanitizarSemSegredos(err.message, [req.destino?.admin_senha]) };
      }
      try {
        const tamanhoOrigem = Number(req.tamanho_origem_bytes ?? 0);
        const diagnostico = await ops.testarConexao(destino, tamanhoOrigem);
        let bancos_destino;
        let bancos_origem;
        let maiores_tabelas;
        if (typeof ops.inspecionarServidor === 'function') {
          try {
            const insp = await ops.inspecionarServidor(destino, { bancoAlvo: destino.banco });
            bancos_destino = insp.bancos_destino;
            bancos_origem = insp.bancos_origem;
            maiores_tabelas = insp.maiores_tabelas;
          } catch {
            // Inspeção multibanco complementar não bloqueia o resultado principal do testar
          }
        }
        const operacao_id = randomUUID();
        const expira_em_ms = relogio().getTime() + TTL_OPERACAO_MS;
        operacoesMemoria.set(operacao_id, {
          operacao_id,
          ator_id,
          request_id,
          hash_destino: hashParametrosDestino(destino),
          destino_tem_dados: diagnostico.destino_tem_dados,
          testado_ok: true,
          preparado_ok: false,
          copiado_ok: false,
          pronto_para_ativar: true, // RN: ativar habilitado após testar ou copiar bem-sucedido para aquele host/banco
          expira_em_ms,
        });
        auditar({
          acao: 'testar',
          ator_id,
          request_id,
          resultado: 'ok',
          host: destino.host,
          porta: destino.porta,
          banco: destino.banco,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return {
          ok: true,
          operacao_id,
          expira_em_utc: new Date(expira_em_ms).toISOString(),
          diagnostico,
          ...(bancos_destino ? { bancos_destino } : {}),
          ...(bancos_origem ? { bancos_origem } : {}),
          ...(maiores_tabelas ? { maiores_tabelas } : {}),
        };
      } catch (err) {
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao testar conexão.', [destino.admin_senha]);
        const codigo = (err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string') ? err.codigo : 'FALHA_CONEXAO';
        auditar({
          acao: 'testar',
          ator_id,
          request_id,
          resultado: 'erro',
          codigo,
          host: destino.host,
          porta: destino.porta,
          banco: destino.banco,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return { ok: false, codigo, motivo };
      }
    }

    if (req.verbo === 'preparar') {
      const inicio = Date.now();
      let destino;
      try {
        destino = validarDestino(req.destino, { validarCa });
      } catch (err) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: sanitizarSemSegredos(err.message, [req.destino?.admin_senha]) };
      }
      const reg = operacoesMemoria.get(req.operacao_id);
      if (!reg || !reg.testado_ok || reg.expira_em_ms < relogio().getTime()) {
        return { ok: false, codigo: 'OPERACAO_INVALIDA', motivo: 'Execute o teste de conexão novamente antes de preparar.' };
      }
      if (reg.hash_destino !== hashParametrosDestino(destino)) {
        return { ok: false, codigo: 'PARAMETROS_ALTERADOS', motivo: 'Os parâmetros do destino mudaram desde o teste. Teste novamente.' };
      }
      const modoPreparo =
        req.modo_preparo === 'completo'
          ? 'completo'
          : req.modo_preparo === 'primeira_instalacao'
            ? 'primeira_instalacao'
            : 'superadmin';
      if (modoPreparo === 'primeira_instalacao' && lerSetupConcluido()) {
        return {
          ok: false,
          codigo: 'SETUP_ENCERRADO',
          motivo: 'A primeira configuração já foi concluída definitivamente neste servidor.',
        };
      }
      if (reg.destino_tem_dados && modoPreparo === 'completo' && req.confirmar_sobrescrita !== true) {
        return {
          ok: false,
          codigo: 'DESTINO_COM_DADOS',
          motivo: 'O banco de destino já contém dados. Confirme explicitamente a sobrescrita para continuar.',
        };
      }
      try {
        const resumo = await ops.prepararBanco(destino, {
          modoPreparo,
          superadminSnapshot: modoPreparo === 'primeira_instalacao' ? undefined : req.superadmin_snapshot,
        });
        if (modoPreparo === 'primeira_instalacao' && Array.isArray(resumo?.tabelas_presentes)) {
          const conf = verificarTabelasObrigatoriasSchema(resumo.tabelas_presentes);
          if (!conf.ok) {
            const e = new Error(
              `Schema inconsistente após migrações: faltam ${conf.ausentes.length} tabela(s) obrigatória(s) (${conf.ausentes.join(', ')}).`,
            );
            e.codigo = 'SCHEMA_INCONSISTENTE';
            throw e;
          }
        }
        reg.preparado_ok = true;
        reg.destino_tem_dados = true;
        reg.pronto_para_ativar = true;
        reg.expira_em_ms = relogio().getTime() + TTL_OPERACAO_MS;
        auditar({
          acao: 'preparar',
          ator_id,
          request_id,
          resultado: 'ok',
          modo_preparo: modoPreparo,
          host: destino.host,
          porta: destino.porta,
          banco: destino.banco,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return { ok: true, operacao_id: reg.operacao_id, preparo_ok: true, pronto_para_ativar: true, resumo };
      } catch (err) {
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao preparar o banco.', [destino.admin_senha]);
        const codigo = (err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string') ? err.codigo : 'FALHA_PREPARO';
        auditar({
          acao: 'preparar',
          ator_id,
          request_id,
          resultado: 'erro',
          codigo,
          host: destino.host,
          porta: destino.porta,
          banco: destino.banco,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return { ok: false, codigo, motivo };
      }
    }

    if (req.verbo === 'copiar') {
      let destino;
      try {
        destino = validarDestino(req.destino, { validarCa });
      } catch (err) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: sanitizarSemSegredos(err.message, [req.destino?.admin_senha]) };
      }
      const bancoOrigem = typeof req.banco_origem === 'string' && req.banco_origem.trim() !== '' ? req.banco_origem.trim() : undefined;
      if (bancoOrigem && !PADRAO_IDENTIFICADOR_PG.test(bancoOrigem)) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: 'Banco de origem fora do padrão PostgreSQL.' };
      }
      const reg = operacoesMemoria.get(req.operacao_id);
      if (!reg || !reg.testado_ok || reg.expira_em_ms < relogio().getTime()) {
        return { ok: false, codigo: 'OPERACAO_INVALIDA', motivo: 'Teste a conexão do destino antes de iniciar a cópia.' };
      }
      if (reg.hash_destino !== hashParametrosDestino(destino)) {
        return { ok: false, codigo: 'PARAMETROS_ALTERADOS', motivo: 'Os parâmetros do destino mudaram desde o teste. Teste novamente.' };
      }
      if (reg.destino_tem_dados && req.confirmar_sobrescrita !== true) {
        return {
          ok: false,
          codigo: 'DESTINO_COM_DADOS',
          motivo: 'O banco de destino já contém dados. Confirme explicitamente a sobrescrita (confirmar_sobrescrita: true).',
        };
      }
      if (reg.progresso?.status === 'em_andamento') {
        return { ok: true, progresso: reg.progresso };
      }

      const agoraCopiaIso = relogio().toISOString();
      reg.ator_id = ator_id;
      reg.request_id = request_id;
      reg.pronto_para_ativar = false;
      reg.progresso = {
        operacao_id: reg.operacao_id,
        tipo: 'copiar',
        status: 'em_andamento',
        etapa_atual: 1,
        total_etapas: 4,
        progresso_pct: 5,
        iniciada_em_utc: agoraCopiaIso,
        etapas: montarEtapasIniciais(),
        pronto_para_ativar: false,
        atualizado_em_utc: agoraCopiaIso,
      };

      const tamanhoOrigemBytes = Number(req.tamanho_origem_bytes ?? 0);
      // Dispara em segundo plano (assíncrono); testes podem aguardar com `reg._promessa` ou polling via `operacao`
      reg._promessa = executarCopiaAssincrona(reg, destino, tamanhoOrigemBytes, {
        bancoOrigem,
        confirmarSobrescrita: req.confirmar_sobrescrita === true,
      });
      return { ok: true, progresso: reg.progresso };
    }

    if (req.verbo === 'ativar') {
      const inicio = Date.now();
      let destino;
      try {
        destino = validarDestino(req.destino, { validarCa });
      } catch (err) {
        return { ok: false, codigo: 'DESTINO_INVALIDO', motivo: sanitizarSemSegredos(err.message, [req.destino?.admin_senha]) };
      }
      const reg = operacoesMemoria.get(req.operacao_id);
      if (!reg || !reg.pronto_para_ativar || reg.expira_em_ms < relogio().getTime()) {
        return {
          ok: false,
          codigo: 'OPERACAO_NAO_VALIDADA',
          motivo: 'Ativação bloqueada: execute e conclua o teste de conexão ou a cópia para este destino antes de ativar.',
        };
      }
      if (reg.hash_destino !== hashParametrosDestino(destino)) {
        return {
          ok: false,
          codigo: 'PARAMETROS_ALTERADOS',
          motivo: 'Os parâmetros do destino mudaram desde a validação. Teste ou copie novamente antes de ativar.',
        };
      }

      let ativacaoIniciada = false;
      try {
        return await executarComTravaVm(async () => {
          ativacaoIniciada = true;
          const metaAtual = lerMeta();
          salvarSnapshotAnterior(metaAtual);

          const chave = garantirChaveMestraDbctl(caminhoChave);
          const tls_modo = destino.ca_pem ? 'verify-full' : 'require';
          const enc = cifrarConfigBanco(
            {
              host: destino.host,
              porta: destino.porta,
              banco: destino.banco,
              volume_gib: destino.volume_gib,
              admin_usuario: destino.admin_usuario,
              admin_senha: destino.admin_senha,
              ca_pem: destino.ca_pem,
            },
            chave,
            AAD_ERP,
          );
          mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
          gravarAtomico(caminhoEnc, enc, 0o600);
          gravarAtomico(
            caminhoMeta,
            `${JSON.stringify(
              {
                origem: 'superadmin',
                host: destino.host,
                porta: destino.porta,
                banco: destino.banco,
                volume_gib: destino.volume_gib,
                tls_modo,
                atualizado_em_utc: relogio().toISOString(),
                ator_id,
              },
              null,
              2,
            )}\n`,
            0o640,
          );
          materializarDoCofre({ caminhoChave, caminhoEnc, pastaApp, aad: AAD_ERP });
          atualizarTlsImagensEnv(join(pastaApp, 'imagens.env'), tls_modo);

          let falhaVirada = null;
          try {
            await ops.recriarServicos();
            const saude = await ops.validarSaude(TIMEOUT_SAUDE_MS);
            if (!saude.ok) {
              falhaVirada = saude.motivo || 'Serviço não respondeu saudável em até 30 s.';
            } else {
              operacoesMemoria.delete(reg.operacao_id);
              const ativadoEmUtc = relogio().toISOString();
              registrarUltimaVirada({
                tipo: 'ativar',
                resultado: 'ok',
                host: destino.host,
                porta: destino.porta,
                banco: destino.banco,
                motivo: null,
                concluidaEmUtc: ativadoEmUtc,
              });
              auditar({
                acao: 'ativar',
                ator_id,
                request_id,
                resultado: 'ok',
                host: destino.host,
                porta: destino.porta,
                banco: destino.banco,
                tls_modo,
                duracao_ms: Math.max(1, Date.now() - inicio),
              });
              return {
                ok: true,
                ativado_em_utc: ativadoEmUtc,
                rollback_executado: false,
                versao_saude: saude.versao ?? 'ok',
                host: destino.host,
                porta: destino.porta,
                banco: destino.banco,
                tls_modo,
                reversao_disponivel: true,
              };
            }
          } catch (err) {
            falhaVirada = sanitizarSemSegredos(err instanceof Error ? err.message : 'Erro ao recriar serviços.', [destino.admin_senha]);
          }

          // Rollback automático garantido em <= 30 s (RN-BD-11)
          restaurarSnapshotAnterior();
          await ops.recriarServicos();
          await ops.validarSaude(45_000);
          const motivoLimpo = sanitizarSemSegredos(falhaVirada || 'Falha na validação pós-virada.', [destino.admin_senha]);
          registrarUltimaVirada({
            tipo: 'ativar',
            resultado: 'rollback_executado',
            host: destino.host,
            porta: destino.porta,
            banco: destino.banco,
            motivo: motivoLimpo,
            segredos: [destino.admin_senha],
          });
          auditar({
            acao: 'rollback',
            ator_id,
            request_id,
            resultado: 'rollback_executado',
            host: destino.host,
            porta: destino.porta,
            banco: destino.banco,
            motivo: motivoLimpo,
            duracao_ms: Math.max(1, Date.now() - inicio),
          });
          return {
            ok: false,
            codigo: 'ROLLBACK_EXECUTADO',
            rollback_executado: true,
            motivo: `Virada falhou (${motivoLimpo}). O banco anterior foi restaurado automaticamente.`,
          };
        });
      } catch (err) {
        const codigo = (err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string') ? err.codigo : 'FALHA_ATIVACAO';
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha na ativação.', [destino.admin_senha]);
        if (ativacaoIniciada && codigo !== 'OPERACAO_EM_ANDAMENTO') {
          registrarUltimaVirada({
            tipo: 'ativar',
            resultado: 'falhou',
            host: destino.host,
            porta: destino.porta,
            banco: destino.banco,
            motivo,
            segredos: [destino.admin_senha],
          });
        }
        return { ok: false, codigo, motivo };
      }
    }

    if (req.verbo === 'reverter') {
      const inicio = Date.now();
      const anterior = lerAnteriorMeta();
      if (!anterior || !existsSync(join(pastaAnterior, 'banco.env')) || !existsSync(join(pastaAnterior, 'admin.env'))) {
        return { ok: false, codigo: 'SEM_BANCO_ANTERIOR', motivo: 'Não há snapshot de banco anterior disponível para reversão.' };
      }
      const destinoAnt = {
        host: lerValorEnv(join(pastaAnterior, 'banco.env'), 'MACUXI_PG_HOST'),
        porta: Number(lerValorEnv(join(pastaAnterior, 'banco.env'), 'MACUXI_PG_PORTA') || 5432),
        banco:
          lerValorEnv(join(pastaAnterior, 'banco.env'), 'MACUXIERP_BANCO') ||
          anterior.banco ||
          'macuxierp',
        volume_gib: 20,
        admin_usuario: lerValorEnv(join(pastaAnterior, 'admin.env'), 'MACUXI_PG_ADMIN_USUARIO'),
        admin_senha: lerValorEnv(join(pastaAnterior, 'admin.env'), 'MACUXI_PG_ADMIN_SENHA'),
        ca_pem: existsSync(join(pastaAnterior, 'dbaas-ca.pem'))
          ? readFileSync(join(pastaAnterior, 'dbaas-ca.pem'), 'utf8').trim()
          : '',
      };

      try {
        // Confere se o banco anterior ainda está acessível em TLS antes de virar
        await ops.testarConexao(destinoAnt, 0);
        return await executarComTravaVm(async () => {
          restaurarSnapshotAnterior();
          await ops.recriarServicos();
          const saude = await ops.validarSaude(TIMEOUT_SAUDE_MS);
          if (!saude.ok) {
            const motivoFalha = sanitizarSemSegredos(
              saude.motivo || 'Banco anterior não respondeu saudável após reversão.',
              [destinoAnt.admin_senha],
            );
            registrarUltimaVirada({
              tipo: 'reverter',
              resultado: 'falhou',
              host: destinoAnt.host,
              porta: destinoAnt.porta,
              banco: destinoAnt.banco,
              motivo: motivoFalha,
              segredos: [destinoAnt.admin_senha],
            });
            return {
              ok: false,
              codigo: 'FALHA_REVERSAO',
              motivo: motivoFalha,
            };
          }
          const tls_modo = destinoAnt.ca_pem ? 'verify-full' : 'require';
          const revertidoEmUtc = relogio().toISOString();
          registrarUltimaVirada({
            tipo: 'reverter',
            resultado: 'ok',
            host: destinoAnt.host,
            porta: destinoAnt.porta,
            banco: destinoAnt.banco,
            motivo: null,
            concluidaEmUtc: revertidoEmUtc,
          });
          auditar({
            acao: 'reverter',
            ator_id,
            request_id,
            resultado: 'ok',
            host: destinoAnt.host,
            porta: destinoAnt.porta,
            banco: destinoAnt.banco,
            tls_modo,
            duracao_ms: Math.max(1, Date.now() - inicio),
          });
          return {
            ok: true,
            revertido_em_utc: revertidoEmUtc,
            versao_saude: saude.versao ?? 'ok',
            host: destinoAnt.host,
            porta: destinoAnt.porta,
            banco: destinoAnt.banco,
            tls_modo,
          };
        });
      } catch (err) {
        const codigo = (err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string') ? err.codigo : 'BANCO_ANTERIOR_INDISPONIVEL';
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Banco anterior inacessível.', [destinoAnt.admin_senha]);
        if (codigo !== 'OPERACAO_EM_ANDAMENTO') {
          registrarUltimaVirada({
            tipo: 'reverter',
            resultado: 'falhou',
            host: destinoAnt.host,
            porta: destinoAnt.porta,
            banco: destinoAnt.banco,
            motivo,
            segredos: [destinoAnt.admin_senha],
          });
        }
        auditar({
          acao: 'reverter',
          ator_id,
          request_id,
          resultado: 'erro',
          codigo,
          host: destinoAnt.host,
          porta: destinoAnt.porta,
          banco: destinoAnt.banco,
          duracao_ms: Math.max(1, Date.now() - inicio),
        });
        return { ok: false, codigo, motivo };
      }
    }

    if (req.verbo === 'setup_status') {
      const concluido = lerSetupConcluido();
      const metaBanco = lerMeta();
      const hostBanco = metaBanco?.host || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_HOST') || '';
      const bancoConfigurado = Boolean(existsSync(caminhoEnc) || hostBanco.trim());
      const smtp = montarStatusSmtpPublico();
      return {
        ok: true,
        produto: 'erp',
        concluido: Boolean(concluido),
        concluido_em_utc: concluido?.concluido_em_utc ?? null,
        token_existe: existsSync(caminhoSetupToken),
        banco_configurado: bancoConfigurado,
        banco_ativo: bancoConfigurado,
        banco_resumo: bancoConfigurado
          ? {
              host: hostBanco,
              porta: Number(metaBanco?.porta || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXI_PG_PORTA') || 5432),
              banco: metaBanco?.banco || lerValorEnv(join(pastaApp, 'banco.env'), 'MACUXIERP_BANCO') || 'macuxierp',
              tls_modo: existsSync(join(pastaApp, 'certs', 'dbaas-ca.pem')) ? 'verify-full' : 'require',
            }
          : null,
        smtp,
      };
    }

    if (req.verbo === 'setup_gerar_codigo') {
      if (lerSetupConcluido()) {
        return {
          ok: false,
          codigo: 'SETUP_ENCERRADO',
          motivo: 'A primeira configuração já foi concluída definitivamente neste servidor.',
        };
      }
      const ttlMin = Number(req.ttl_minutos ?? 30);
      const ttlMs =
        Number.isFinite(ttlMin) && ttlMin >= 1 && ttlMin <= 240 ? Math.round(ttlMin * 60 * 1000) : TTL_TOKEN_SETUP_PADRAO_MS;
      const codigo = gerarCodigoSetupLegivel();
      const hash_sha256 = createHash('sha256').update(normalizarCodigoSetup(codigo)).digest('hex');
      const expira_em = new Date(relogio().getTime() + ttlMs).toISOString();
      mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
      gravarAtomico(
        caminhoSetupToken,
        `${JSON.stringify({ hash_sha256, expira_em, usado_em: null }, null, 2)}\n`,
        0o600,
      );
      auditar({ acao: 'setup_gerar_codigo', ator_id, request_id, resultado: 'ok', expira_em });
      return { ok: true, codigo, expira_em };
    }

    if (req.verbo === 'setup_consumir_codigo') {
      if (lerSetupConcluido()) {
        return {
          ok: false,
          codigo: 'SETUP_ENCERRADO',
          motivo: 'A primeira configuração já foi concluída definitivamente neste servidor.',
        };
      }
      if (!existsSync(caminhoSetupToken)) {
        return { ok: false, codigo: 'CODIGO_INVALIDO', motivo: 'Nenhum código temporário ativo. Gere um novo código na VM.' };
      }
      let token;
      try {
        token = JSON.parse(readFileSync(caminhoSetupToken, 'utf8'));
      } catch {
        return { ok: false, codigo: 'CODIGO_INVALIDO', motivo: 'Token de configuração corrompido. Gere um novo código na VM.' };
      }
      if (token.usado_em) {
        return { ok: false, codigo: 'CODIGO_JA_USADO', motivo: 'Este código temporário já foi utilizado. Gere um novo código na VM.' };
      }
      const expiraMs = Date.parse(String(token.expira_em || ''));
      if (!Number.isFinite(expiraMs) || expiraMs <= relogio().getTime()) {
        return { ok: false, codigo: 'CODIGO_EXPIRADO', motivo: 'Código temporário expirado. Gere um novo código na VM.' };
      }
      const norm = normalizarCodigoSetup(req.codigo);
      if (norm.length < 6 || typeof token.hash_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(token.hash_sha256)) {
        return { ok: false, codigo: 'CODIGO_INVALIDO', motivo: 'Código temporário inválido.' };
      }
      const hashRecebido = createHash('sha256').update(norm).digest();
      const hashEsperado = Buffer.from(token.hash_sha256, 'hex');
      if (hashRecebido.length !== hashEsperado.length || !timingSafeEqual(hashRecebido, hashEsperado)) {
        auditar({ acao: 'setup_consumir_codigo', ator_id, request_id, resultado: 'erro', codigo: 'CODIGO_INVALIDO' });
        return { ok: false, codigo: 'CODIGO_INVALIDO', motivo: 'Código temporário inválido.' };
      }
      const usado_em = relogio().toISOString();
      gravarAtomico(
        caminhoSetupToken,
        `${JSON.stringify({ hash_sha256: token.hash_sha256, expira_em: token.expira_em, usado_em }, null, 2)}\n`,
        0o600,
      );
      auditar({ acao: 'setup_consumir_codigo', ator_id, request_id, resultado: 'ok' });
      return { ok: true, consumido_em_utc: usado_em };
    }

    if (req.verbo === 'setup_criar_superadmin') {
      if (lerSetupConcluido()) {
        return {
          ok: false,
          codigo: 'SETUP_ENCERRADO',
          motivo: 'A primeira configuração já foi concluída definitivamente neste servidor.',
        };
      }
      const nome = String(req.nome ?? '').trim();
      const email = String(req.email ?? '').trim().toLowerCase();
      const senha_hash = String(req.senha_hash ?? '').trim();
      if (!nome || !email || !senha_hash.startsWith('$argon2id$')) {
        return { ok: false, codigo: 'VALIDACAO', motivo: 'Dados inválidos para criação do primeiro Superadmin.' };
      }
      if (!existsSync(caminhoEnc)) {
        return { ok: false, codigo: 'BANCO_NAO_ATIVO', motivo: 'Configure e ative o banco de dados antes de criar o primeiro Superadmin.' };
      }
      try {
        const chave = lerChaveMestraDbctl(caminhoChave);
        const cfgBanco = decifrarConfigBanco(readFileSync(caminhoEnc), chave, AAD_ERP);
        const criado = await ops.criarPrimeiroSuperadmin(cfgBanco, { nome, email, senha_hash });
        auditar({ acao: 'setup_criar_superadmin', ator_id, request_id, resultado: 'ok' });
        return { ok: true, superadmin_id: criado.id };
      } catch (err) {
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao criar o primeiro Superadmin.', [senha_hash]);
        auditar({ acao: 'setup_criar_superadmin', ator_id, request_id, resultado: 'erro' });
        return { ok: false, codigo: 'FALHA_BANCO', motivo };
      }
    }

    if (req.verbo === 'setup_concluir') {
      if (lerSetupConcluido()) {
        return {
          ok: false,
          codigo: 'SETUP_ENCERRADO',
          motivo: 'A primeira configuração já foi concluída definitivamente neste servidor.',
        };
      }
      const concluido_em_utc = relogio().toISOString();
      mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
      const registro = {
        produto: 'erp',
        concluido_em_utc,
        ...(typeof req.superadmin_email === 'string' && req.superadmin_email.trim()
          ? { superadmin_email_hash: createHash('sha256').update(req.superadmin_email.trim().toLowerCase()).digest('hex') }
          : {}),
      };
      gravarAtomico(caminhoSetupConcluido, `${JSON.stringify(registro, null, 2)}\n`, 0o640);
      if (existsSync(caminhoSetupToken)) {
        rmSync(caminhoSetupToken, { force: true });
      }
      if (req.recriar_servicos === true && typeof ops.recriarServicos === 'function') {
        setTimeout(() => {
          ops.recriarServicos().catch(() => {});
        }, 600);
      }
      auditar({ acao: 'setup_concluir', ator_id, request_id, resultado: 'ok' });
      return { ok: true, concluido: true, concluido_em_utc };
    }

    if (req.verbo === 'email_status') {
      return { ok: true, smtp: montarStatusSmtpPublico() };
    }

    if (req.verbo === 'email_testar_conexao') {
      const cfgBruta = req.config && typeof req.config === 'object' ? req.config : req;
      const senhaInformada = typeof cfgBruta.senha === 'string' && cfgBruta.senha.length > 0 ? cfgBruta.senha : null;
      const senhaResolvida = senhaInformada ?? lerSenhaSmtpSalva();
      if (!senhaResolvida) {
        return {
          ok: false,
          codigo: 'VALIDACAO',
          categoria: 'validacao',
          motivo: 'Informe a senha SMTP.',
          mensagem: 'Informe a senha SMTP.',
          latencia_ms: 0,
        };
      }
      const cfg = {
        host: String(cfgBruta.host ?? '').trim(),
        porta: Number(cfgBruta.porta),
        tls: cfgBruta.tls,
        usuario: String(cfgBruta.usuario ?? '').trim(),
        senha: senhaResolvida,
        remetente: String(cfgBruta.remetente ?? '').trim(),
        escopo: cfgBruta.escopo === 'ambos' ? 'ambos' : 'produto',
      };
      const erroVal = validarConfigSmtp(cfg, { exigirSenha: true });
      if (erroVal) {
        return { ok: false, codigo: 'VALIDACAO', categoria: 'validacao', motivo: erroVal, mensagem: erroVal, latencia_ms: 0 };
      }
      const testarFn = typeof ops.testarConexaoSmtp === 'function' ? ops.testarConexaoSmtp : testarConexaoSmtpHost;
      const res = await testarFn(cfg);
      const mensagemLimpa = sanitizarSemSegredos(res.mensagem || '', [senhaResolvida]);
      const resultadoLimpo = {
        ok: Boolean(res.ok),
        categoria: res.categoria || (res.ok ? 'ok' : 'rede_porta'),
        mensagem: mensagemLimpa,
        latencia_ms: Math.max(0, Math.round(Number(res.latencia_ms ?? 0))),
      };
      registrarUltimoTesteEmail('conexao', resultadoLimpo);
      auditar({
        acao: 'email_testar_conexao',
        ator_id,
        request_id,
        resultado: resultadoLimpo.ok ? 'ok' : 'erro',
        categoria: resultadoLimpo.categoria,
        host: cfg.host,
        porta: cfg.porta,
        latencia_ms: resultadoLimpo.latencia_ms,
      });
      return { ok: true, resultado: resultadoLimpo };
    }

    if (req.verbo === 'email_enviar_teste') {
      const cfgBruta = req.config && typeof req.config === 'object' ? req.config : req;
      const destinatario = typeof req.destinatario === 'string' ? req.destinatario.trim().toLowerCase() : String(cfgBruta.destinatario ?? '').trim().toLowerCase();
      const senhaInformada = typeof cfgBruta.senha === 'string' && cfgBruta.senha.length > 0 ? cfgBruta.senha : null;
      const senhaResolvida = senhaInformada ?? lerSenhaSmtpSalva();
      if (!senhaResolvida) {
        return {
          ok: false,
          codigo: 'VALIDACAO',
          categoria: 'validacao',
          motivo: 'Informe a senha SMTP.',
          mensagem: 'Informe a senha SMTP.',
          aceita_pelo_servidor: false,
          latencia_ms: 0,
        };
      }
      const cfg = {
        host: String(cfgBruta.host ?? '').trim(),
        porta: Number(cfgBruta.porta),
        tls: cfgBruta.tls,
        usuario: String(cfgBruta.usuario ?? '').trim(),
        senha: senhaResolvida,
        remetente: String(cfgBruta.remetente ?? '').trim(),
        escopo: cfgBruta.escopo === 'ambos' ? 'ambos' : 'produto',
      };
      const erroVal = validarConfigSmtp(cfg, { exigirSenha: true });
      if (erroVal) {
        return {
          ok: false,
          codigo: 'VALIDACAO',
          categoria: 'validacao',
          motivo: erroVal,
          mensagem: erroVal,
          aceita_pelo_servidor: false,
          latencia_ms: 0,
        };
      }
      const enviarFn = typeof ops.enviarEmailTesteSmtp === 'function' ? ops.enviarEmailTesteSmtp : enviarEmailTesteSmtpHost;
      const res = await enviarFn(cfg, destinatario);
      const mensagemLimpa = sanitizarSemSegredos(res.mensagem || '', [senhaResolvida]);
      const resultadoLimpo = {
        ok: Boolean(res.ok),
        categoria: res.categoria || (res.ok ? 'ok' : 'rede_porta'),
        mensagem: mensagemLimpa,
        aceita_pelo_servidor: Boolean(res.aceita_pelo_servidor && res.ok),
        latencia_ms: Math.max(0, Math.round(Number(res.latencia_ms ?? 0))),
      };
      registrarUltimoTesteEmail('envio', resultadoLimpo);
      auditar({
        acao: 'email_enviar_teste',
        ator_id,
        request_id,
        resultado: resultadoLimpo.ok ? 'ok' : 'erro',
        categoria: resultadoLimpo.categoria,
        host: cfg.host,
        porta: cfg.porta,
        latencia_ms: resultadoLimpo.latencia_ms,
      });
      return { ok: true, resultado: resultadoLimpo };
    }

    if (req.verbo === 'email_salvar') {
      const inicio = Date.now();
      const cfgBruta = req.config && typeof req.config === 'object' ? req.config : req;
      const senhaInformada = typeof cfgBruta.senha === 'string' && cfgBruta.senha.length > 0 ? cfgBruta.senha : null;
      const senhaResolvida = senhaInformada ?? lerSenhaSmtpSalva();
      if (!senhaResolvida) {
        return { ok: false, codigo: 'VALIDACAO', motivo: 'Informe a senha SMTP.' };
      }
      const cfg = {
        status: 'ativo',
        host: String(cfgBruta.host ?? '').trim(),
        porta: Number(cfgBruta.porta),
        tls: cfgBruta.tls,
        usuario: String(cfgBruta.usuario ?? '').trim(),
        senha: senhaResolvida,
        remetente: String(cfgBruta.remetente ?? '').trim(),
        escopo: cfgBruta.escopo === 'ambos' ? 'ambos' : 'produto',
      };
      const erroVal = validarConfigSmtp(cfg, { exigirSenha: true });
      if (erroVal) {
        return { ok: false, codigo: 'VALIDACAO', motivo: erroVal };
      }

      try {
        return await executarComTravaVm(async () => {
          mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
          const snapDir = mkdtempSync(join(pastaTmpBase, 'email-snap-'));
          chmodSync(snapDir, 0o700);
          try {
            salvarSnapshotEmail(snapDir);
            const chave = garantirChaveMestraDbctl(caminhoChave);
            const atualizado_em = relogio().toISOString();
            const enc = cifrarConfigEmail(cfg, chave, AAD_EMAIL_ERP);
            mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
            gravarAtomico(caminhoEmailEnc, enc, 0o600);
            const metaAnterior = lerEmailMeta();
            const metaSemSenha = {
              status: 'ativo',
              host: cfg.host,
              porta: cfg.porta,
              tls: cfg.tls,
              usuario: cfg.usuario,
              tem_senha: true,
              remetente: cfg.remetente,
              escopo: cfg.escopo,
              atualizado_em,
              ...(metaAnterior?.ultimo_teste ? { ultimo_teste: metaAnterior.ultimo_teste } : {}),
            };
            gravarAtomico(caminhoEmailMeta, `${JSON.stringify(metaSemSenha, null, 2)}\n`, 0o640);
            materializarEmailDoCofre({ caminhoChave, caminhoEnc: caminhoEmailEnc, pastaApp, aad: AAD_EMAIL_ERP });

            let escopo_fdv_aplicado = false;
            if (cfg.escopo === 'ambos') {
              const chaveFdvPath = join(pastaFdvConfig, 'dbctl-master.key');
              if (existsSync(chaveFdvPath)) {
                const chaveFdv = lerChaveMestraDbctl(chaveFdvPath);
                const encFdvPath = join(pastaFdvConfig, 'email-gerenciado.env.enc');
                const metaFdvPath = join(pastaFdvConfig, 'email-gerenciado.meta.json');
                gravarAtomico(encFdvPath, cifrarConfigEmail(cfg, chaveFdv, AAD_EMAIL_FDV), 0o600);
                gravarAtomico(metaFdvPath, `${JSON.stringify(metaSemSenha, null, 2)}\n`, 0o640);
                if (existsSync(pastaAppFdv)) {
                  materializarEmailDoCofre({
                    caminhoChave: chaveFdvPath,
                    caminhoEnc: encFdvPath,
                    pastaApp: pastaAppFdv,
                    aad: AAD_EMAIL_FDV,
                  });
                }
                escopo_fdv_aplicado = true;
              }
            }

            if (req.aplicar !== false) {
              const recriar = typeof ops.recriarApi === 'function' ? () => ops.recriarApi() : () => ops.recriarServicos();
              const validar =
                typeof ops.validarSaudeApi === 'function'
                  ? (ms) => ops.validarSaudeApi(ms)
                  : (ms) => ops.validarSaude(ms);
              let falha = null;
              try {
                await recriar();
                const saude = await validar(TIMEOUT_SAUDE_MS);
                if (!saude.ok) falha = saude.motivo || 'API não respondeu saudável após aplicar SMTP.';
              } catch (err) {
                falha = sanitizarSemSegredos(err instanceof Error ? err.message : 'Erro ao recriar macuxierp-api.', [senhaResolvida]);
              }
              if (falha) {
                restaurarSnapshotEmail(snapDir);
                await recriar().catch(() => {});
                await validar(TIMEOUT_SAUDE_MS).catch(() => {});
                auditar({
                  acao: 'email_salvar',
                  ator_id,
                  request_id,
                  resultado: 'rollback_executado',
                  host: cfg.host,
                  porta: cfg.porta,
                  duracao_ms: Math.max(1, Date.now() - inicio),
                });
                return {
                  ok: false,
                  codigo: 'ROLLBACK_EXECUTADO',
                  rollback_executado: true,
                  motivo: sanitizarSemSegredos(`Falha ao aplicar SMTP (${falha}). A configuração anterior foi restaurada.`, [senhaResolvida]),
                };
              }
            }

            auditar({
              acao: 'email_salvar',
              ator_id,
              request_id,
              resultado: 'ok',
              host: cfg.host,
              porta: cfg.porta,
              escopo: cfg.escopo,
              escopo_fdv_aplicado,
              duracao_ms: Math.max(1, Date.now() - inicio),
            });
            return { ok: true, smtp: montarStatusSmtpPublico(), escopo_fdv_aplicado };
          } finally {
            rmSync(snapDir, { recursive: true, force: true });
          }
        });
      } catch (err) {
        const codigo = err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string' ? err.codigo : 'FALHA_EMAIL_SALVAR';
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao salvar configuração SMTP.', [senhaResolvida]);
        return { ok: false, codigo, motivo };
      }
    }

    if (req.verbo === 'email_pendente') {
      const inicio = Date.now();
      try {
        return await executarComTravaVm(async () => {
          mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
          const snapDir = mkdtempSync(join(pastaTmpBase, 'email-pend-'));
          chmodSync(snapDir, 0o700);
          try {
            salvarSnapshotEmail(snapDir);
            const atualizado_em = relogio().toISOString();
            const metaAnterior = lerEmailMeta();
            const metaPendente = {
              ...(metaAnterior && typeof metaAnterior === 'object' ? metaAnterior : {}),
              status: 'pendente',
              tem_senha: existsSync(caminhoEmailEnc),
              escopo: metaAnterior?.escopo === 'ambos' ? 'ambos' : 'produto',
              atualizado_em,
            };
            delete metaPendente.senha;
            mkdirSync(pastaErp, { recursive: true, mode: 0o750 });
            gravarAtomico(caminhoEmailMeta, `${JSON.stringify(metaPendente, null, 2)}\n`, 0o640);
            materializarEmailPendente({ pastaApp });

            if (req.aplicar !== false) {
              const recriar = typeof ops.recriarApi === 'function' ? () => ops.recriarApi() : () => ops.recriarServicos();
              const validar =
                typeof ops.validarSaudeApi === 'function'
                  ? (ms) => ops.validarSaudeApi(ms)
                  : (ms) => ops.validarSaude(ms);
              let falha = null;
              try {
                await recriar();
                const saude = await validar(TIMEOUT_SAUDE_MS);
                if (!saude.ok) falha = saude.motivo || 'API não respondeu saudável após desativar SMTP.';
              } catch (err) {
                falha = sanitizarSemSegredos(err instanceof Error ? err.message : 'Erro ao recriar macuxierp-api.');
              }
              if (falha) {
                restaurarSnapshotEmail(snapDir);
                await recriar().catch(() => {});
                await validar(TIMEOUT_SAUDE_MS).catch(() => {});
                return {
                  ok: false,
                  codigo: 'ROLLBACK_EXECUTADO',
                  rollback_executado: true,
                  motivo: `Falha ao aplicar SMTP pendente (${falha}). Configuração anterior restaurada.`,
                };
              }
            }

            auditar({
              acao: 'email_pendente',
              ator_id,
              request_id,
              resultado: 'ok',
              duracao_ms: Math.max(1, Date.now() - inicio),
            });
            return { ok: true, smtp: montarStatusSmtpPublico() };
          } finally {
            rmSync(snapDir, { recursive: true, force: true });
          }
        });
      } catch (err) {
        const codigo = err && typeof err === 'object' && 'codigo' in err && typeof err.codigo === 'string' ? err.codigo : 'FALHA_EMAIL_PENDENTE';
        const motivo = sanitizarSemSegredos(err instanceof Error ? err.message : 'Falha ao marcar SMTP como pendente.');
        return { ok: false, codigo, motivo };
      }
    }

    return { ok: false, codigo: 'VERBO_INVALIDO', motivo: 'Verbo não suportado.' };
  }

  return { processarRequisicao, operacoesMemoria };
}

/**
 * Monta o SQL idempotente de persistência do snapshot do Master em `plataforma.superadmin`,
 * preservando as 4 colunas de 2FA/TOTP (`totp_segredo_cifrado`, `totp_ativado_em`,
 * `totp_ultimo_passo`, `recuperacao_hashes`).
 */
export function montarSqlSnapshotSuperadmin(snap) {
  const esc = (v) => String(v).replace(/'/g, "''");

  let sqlTotpSegredo = 'NULL';
  const seg = snap.totp_segredo_cifrado;
  if (seg != null) {
    let hex = null;
    if (Buffer.isBuffer(seg) || seg instanceof Uint8Array) {
      hex = Buffer.from(seg).toString('hex');
    } else if (typeof seg === 'object' && seg.type === 'Buffer' && Array.isArray(seg.data)) {
      hex = Buffer.from(seg.data).toString('hex');
    } else if (typeof seg === 'string') {
      const limpo = seg.trim();
      if (/^\\x[0-9a-fA-F]+$/.test(limpo)) {
        hex = limpo.slice(2);
      } else if (limpo.length > 0) {
        hex = Buffer.from(limpo, 'base64').toString('hex');
      }
    }
    if (hex !== null) {
      sqlTotpSegredo = `decode('${hex}', 'hex')`;
    }
  }

  let sqlTotpAtivadoEm = 'NULL';
  if (snap.totp_ativado_em != null) {
    const iso = snap.totp_ativado_em instanceof Date ? snap.totp_ativado_em.toISOString() : String(snap.totp_ativado_em).trim();
    if (iso) sqlTotpAtivadoEm = `'${esc(iso)}'::timestamptz`;
  }

  let sqlTotpUltimoPasso = 'NULL';
  if (snap.totp_ultimo_passo != null && String(snap.totp_ultimo_passo).trim() !== '') {
    const passo = String(snap.totp_ultimo_passo).trim();
    if (/^-?\d+$/.test(passo)) {
      sqlTotpUltimoPasso = `${passo}::bigint`;
    }
  }

  let sqlRecuperacaoHashes = 'NULL';
  const recuperacaoHashes = snap.recuperacao_hashes ?? snap.totp_codigos_recuperacao_hash;
  if (Array.isArray(recuperacaoHashes)) {
    sqlRecuperacaoHashes =
      recuperacaoHashes.length === 0
        ? 'ARRAY[]::text[]'
        : `ARRAY[${recuperacaoHashes.map((h) => `'${esc(h)}'`).join(', ')}]::text[]`;
  }

  return `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, perfil, ativo, deve_trocar_senha, totp_segredo_cifrado, totp_ativado_em, totp_ultimo_passo, recuperacao_hashes)
VALUES ('${esc(snap.id)}', '${esc(snap.email)}', '${esc(snap.nome)}', '${esc(snap.senha_hash)}', 'superadmin', true, false, ${sqlTotpSegredo}, ${sqlTotpAtivadoEm}, ${sqlTotpUltimoPasso}, ${sqlRecuperacaoHashes})
ON CONFLICT (id) DO UPDATE SET
  email = EXCLUDED.email,
  nome = EXCLUDED.nome,
  senha_hash = EXCLUDED.senha_hash,
  perfil = EXCLUDED.perfil,
  ativo = EXCLUDED.ativo,
  deve_trocar_senha = EXCLUDED.deve_trocar_senha,
  totp_segredo_cifrado = EXCLUDED.totp_segredo_cifrado,
  totp_ativado_em = EXCLUDED.totp_ativado_em,
  totp_ultimo_passo = EXCLUDED.totp_ultimo_passo,
  recuperacao_hashes = EXCLUDED.recuperacao_hashes`;
}

/** Inicia o servidor Unix socket (sem porta TCP). */
export function iniciarServidorUnixDbctl({
  caminhoSocket = '/run/macuxi-erp-dbctl/erp.sock',
  modoSocket = 0o660,
  timeoutLeituraMs = TIMEOUT_SOCKET_MS,
  controlador,
}) {
  mkdirSync(dirname(caminhoSocket), { recursive: true });
  if (existsSync(caminhoSocket)) unlinkSync(caminhoSocket);

  const servidor = createServer((conn) => {
    conn.setTimeout(timeoutLeituraMs);
    const chunks = [];
    let total = 0;
    let respondido = false;

    const responder = (obj) => {
      if (respondido || conn.destroyed) return;
      respondido = true;
      conn.end(`${JSON.stringify(obj)}\n`);
    };

    conn.on('timeout', () => responder({ ok: false, codigo: 'TIMEOUT', motivo: 'Tempo limite de leitura excedido.' }));

    conn.on('data', (chunk) => {
      if (respondido) return;
      total += chunk.length;
      if (total > LIMITE_LINHA_BYTES) {
        responder({ ok: false, codigo: 'PAYLOAD_MUITO_GRANDE', motivo: 'Requisição excede o limite de 128 KiB.' });
        return;
      }
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      const nl = buf.indexOf(0x0a);
      if (nl === -1) return;
      // Payload completo recebido: desliga timeout de leitura para não derrubar psql/banco.sh/docker compose longos
      conn.setTimeout(0);
      const linha = buf.subarray(0, nl).toString('utf8');
      let parsed;
      try {
        parsed = JSON.parse(linha);
      } catch {
        responder({ ok: false, codigo: 'JSON_INVALIDO', motivo: 'Payload JSON inválido.' });
        return;
      }
      void controlador
        .processarRequisicao(parsed)
        .then((res) => responder(res))
        .catch((err) =>
          responder({
            ok: false,
            codigo: 'ERRO_INTERNO',
            motivo: sanitizarSemSegredos(err instanceof Error ? err.message : 'Erro interno do controlador.'),
          }),
        );
    });
  });

  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(caminhoSocket, () => {
      try {
        chmodSync(caminhoSocket, modoSocket);
      } catch {
        // em ambientes restritos ignora erro de chmod
      }
      resolve(servidor);
    });
  });
}

// Execução direta via systemd (`node /opt/macuxi-erp-dbctl/dbctl-servidor.mjs`)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const caminhoSocket = process.env.MACUXI_DBCTL_SOCKET || '/run/macuxi-erp-dbctl/erp.sock';
  const pastaConfig = process.env.MACUXI_DBCTL_CONFIG_DIR || '/etc/macuxi';
  const caminhoChave = process.env.MACUXI_DBCTL_MASTER_KEY || join(pastaConfig, 'erp', 'dbctl-master.key');
  const pastaApp = process.env.MACUXIERP_DIR || '/opt/macuxierp';
  const pastaScripts = process.env.MACUXI_DBCTL_SCRIPTS_DIR || dirname(fileURLToPath(import.meta.url));
  const arquivoAuditoria = process.env.MACUXI_DBCTL_AUDIT || '/var/log/macuxi-erp-dbctl/auditoria.jsonl';
  const arquivoTrava = process.env.MACUXI_DBCTL_LOCK || '/var/lock/macuxi-producao-vm.lock';
  const pastaTmpBase = process.env.MACUXI_DBCTL_TMP || '/run/macuxi-erp-dbctl/tmp';
  mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });

  const controlador = criarControladorDbctl({
    pastaConfig,
    caminhoChave,
    pastaApp,
    pastaScripts,
    arquivoAuditoria,
    arquivoTrava,
    pastaTmpBase,
  });

  iniciarServidorUnixDbctl({ caminhoSocket, controlador })
    .then((servidor) => {
      console.log(`[macuxi-erp-dbctl] ouvindo em ${caminhoSocket}`);
      for (const sig of ['SIGTERM', 'SIGINT']) {
        process.once(sig, () => {
          servidor.close(() => process.exit(0));
        });
      }
    })
    .catch((err) => {
      console.error(`[macuxi-erp-dbctl] falha ao iniciar: ${sanitizarSemSegredos(err.message)}`);
      process.exit(1);
    });
}
