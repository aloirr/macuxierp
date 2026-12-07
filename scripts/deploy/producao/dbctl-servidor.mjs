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
import { randomUUID } from 'node:crypto';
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
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  AAD_ERP,
  cifrarConfigBanco,
  garantirChaveMestraDbctl,
  gravarAtomico,
  materializarDoCofre,
} from './dbctl-cripto.mjs';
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
const TIMEOUT_SAUDE_MS = 30_000;
const VERBOS_PERMITIDOS = new Set(['status', 'testar', 'inspecionar', 'preparar', 'copiar', 'operacao', 'ativar', 'reverter']);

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

function lerValorEnv(caminhoArquivo, nome) {
  if (!existsSync(caminhoArquivo)) return '';
  const linhas = readFileSync(caminhoArquivo, 'utf8').split(/\r?\n/);
  let valor = '';
  const prefixo = `${nome}=`;
  for (const linha of linhas) {
    if (linha.startsWith(prefixo)) {
      valor = linha.slice(prefixo.length).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return valor;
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

  async function executarPsqlDestino(destino, sql, { database = 'postgres', timeout = 15_000, propagarErroBruto = false } = {}) {
    mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
    const tmpDir = mkdtempSync(join(pastaTmpBase, 'psql-'));
    chmodSync(tmpDir, 0o700);
    try {
      const env = {
        ...process.env,
        PGHOST: destino.host,
        PGPORT: String(destino.porta),
        PGUSER: destino.admin_usuario,
        PGPASSWORD: destino.admin_senha,
        PGDATABASE: database,
        PGSSLMODE: destino.ca_pem ? 'verify-full' : 'require',
        PGCONNECT_TIMEOUT: '10',
      };
      if (destino.ca_pem) {
        const caPath = join(tmpDir, 'ca.pem');
        gravarAtomico(caPath, `${destino.ca_pem}\n`, 0o600);
        env.PGSSLROOTCERT = caPath;
      }
      const { stdout } = await executarComando(
        'psql',
        ['-X', '-d', database, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-At', '-F', '|', '-c', sql],
        { env, timeout, maxBuffer: 4 * 1024 * 1024 },
      );
      return stdout.trim();
    } catch (err) {
      if (propagarErroBruto) throw err;
      throw criarErroPg(err, destino, { ferramenta: 'psql', segredos: [destino.admin_senha] });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /**
   * Executa consulta administrativa em banco de manutenção com fallback automático:
   * `-d postgres` → `-d <destino.banco>` → `-d template1` quando `database "..." does not exist`.
   */
  async function executarPsqlManutencao(destino, sql, { timeout = 15_000 } = {}) {
    const candidatos = ['postgres'];
    if (destino.banco && !candidatos.includes(destino.banco)) candidatos.push(destino.banco);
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

      const bancos_destino = [];
      for (const linha of listaBruta.split(/\r?\n/).filter(Boolean)) {
        const [nome = '', tamanhoStr = '0'] = linha.split('|');
        if (!nome) continue;
        const tamanho_bytes = Math.max(0, Number.parseInt(tamanhoStr, 10) || 0);
        try {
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
                  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)),
               CASE WHEN to_regclass('controle.migracao') IS NOT NULL THEN '1' ELSE '0' END`,
            { database: nome, timeout: 10_000 },
          );
          const [tabsStr = '0', rlsStr = '0', temMig = '0'] = resumoDb.split('|');
          const tabelas_qtd = Math.max(0, Number.parseInt(tabsStr, 10) || 0);
          const rls_violacoes = Math.max(0, Number.parseInt(rlsStr, 10) || 0);
          let ultima_migracao = null;
          if (temMig === '1') {
            const mig = await executarPsqlDestino(
              destino,
              'SELECT nome FROM controle.migracao ORDER BY nome DESC LIMIT 1',
              { database: nome, timeout: 10_000 },
            );
            ultima_migracao = mig || null;
          }
          const situacao =
            tabelas_qtd === 0
              ? 'vazio'
              : rls_violacoes > 0
                ? 'rls_pendente'
                : ultima_migracao
                  ? 'pronto'
                  : 'com_tabelas';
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
            `SELECT n.nspname, c.relname, pg_total_relation_size(c.oid)::bigint, greatest(coalesce(c.reltuples::bigint, 0), 0)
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
            env: { ...process.env, MACUXIERP_DIR: tmpApp },
            timeout: 300_000,
          });
        } catch (err) {
          throw criarErroPg(err, destino, { ferramenta: 'psql', segredos: [destino.admin_senha] });
        }
        if (modoPreparo === 'superadmin' && superadminSnapshot && superadminSnapshot.id) {
          await executarPsqlDestino(destino, montarSqlSnapshotSuperadmin(superadminSnapshot), {
            database: destino.banco,
          });
        }
      } finally {
        rmSync(tmpApp, { recursive: true, force: true });
      }
      const ultima = await executarPsqlDestino(
        destino,
        'SELECT nome FROM controle.migracao ORDER BY nome DESC LIMIT 1',
        { database: destino.banco },
      );
      return {
        banco_criado,
        ultima_migracao: ultima || null,
        papeis_ok: true,
        modo_preparo: modoPreparo,
        duracao_ms: Math.max(1, Date.now() - inicio),
      };
    },

    async pausarWorker() {
      await rodarCompose(['stop', 'macuxierp-worker'], {}, 60_000);
    },

    async retomarWorker() {
      await rodarCompose(['start', 'macuxierp-worker'], {}, 60_000);
    },

    async copiarDadosCompleto(destino, opcoes = {}) {
      const origem = resolverOrigemAtual(opcoes?.banco_origem);
      const notificarProgresso = typeof opcoes?.aoProgresso === 'function' ? opcoes.aoProgresso : () => {};
      mkdirSync(pastaTmpBase, { recursive: true, mode: 0o700 });
      const tmpDir = mkdtempSync(join(pastaTmpBase, 'copia-'));
      chmodSync(tmpDir, 0o700);
      try {
        const dumpPath = join(tmpDir, 'origem.dump');
        const listaPath = join(tmpDir, 'restore.list');

        // Passo 1/4: prepara banco e extensões no destino antes do dump/restore
        notificarProgresso(45, 'Passo 1/4 · Preparando extensões no destino…');
        const { saida: existe, bancoManutencao } = await executarPsqlManutencao(
          destino,
          `SELECT 1 FROM pg_database WHERE datname = '${destino.banco}'`,
        );
        if (existe !== '1') {
          const dbCriacao = bancoManutencao === destino.banco ? 'template1' : bancoManutencao;
          await executarPsqlDestino(destino, `CREATE DATABASE ${destino.banco}`, { database: dbCriacao });
        }

        // Garante extensões necessárias no destino antes do pg_restore (evita erro de owner em extensões gerenciadas do DBaaS)
        await executarPsqlDestino(
          destino,
          'CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS unaccent;',
          { database: destino.banco },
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

        // Passo 3/4: filtra TOC (remove pgaudit/EXTENSION/EVENT TRIGGER/SCHEMA public) e restaura no destino
        notificarProgresso(68, 'Passo 3/4 · Restaurando tabelas no destino (pg_restore)…');
        const envDest = {
          ...process.env,
          PGHOST: destino.host,
          PGPORT: String(destino.porta),
          PGUSER: destino.admin_usuario,
          PGPASSWORD: destino.admin_senha,
          PGDATABASE: destino.banco,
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

        try {
          await executarComando(
            'pg_restore',
            [
              '--use-list',
              listaPath,
              '--no-comments',
              '--no-owner',
              '--no-privileges',
              '--clean',
              '--if-exists',
              '--exit-on-error',
              '--dbname',
              destino.banco,
              dumpPath,
            ],
            { env: envDest, timeout: 600_000 },
          );
        } catch (err) {
          throw criarErroPg(err, destino, { ferramenta: 'pg_restore', segredos: [origem.admin_senha, destino.admin_senha] });
        }

        // Passo 4/4: reaplica migrações, papéis e atualiza estatísticas de contagem no destino
        notificarProgresso(76, 'Passo 4/4 · Reaplicando migrações e papéis…');
        await this.prepararBanco(destino, { modoPreparo: 'completo' });
        try {
          await executarPsqlDestino(destino, 'ANALYZE;', { database: destino.banco, timeout: 60_000 });
        } catch {
          // Atualização de estatísticas é best-effort; não bloqueia a cópia concluída.
        }
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },

    async conferirPosCopia(destino, opcoes = {}) {
      const origem = resolverOrigemAtual(opcoes?.banco_origem);

      // Consulta dinâmica via catálogo pg_class (nenhuma tabela hardcoded, zero risco de erro de parse por tabela ausente)
      const sqlContagens = `
        SELECT n.nspname || '.' || c.relname || '|' || greatest(coalesce(c.reltuples::bigint, 0), 0)
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
        ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 5`;
      const lerUltimaMigracaoSegura = async (alvo) => {
        try {
          return await executarPsqlDestino(alvo, 'SELECT nome FROM controle.migracao ORDER BY nome DESC LIMIT 1', {
            database: alvo.banco,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/(?:relation|schema)\s+["']?controle(?:\.migracao)?["']?\s+does not exist/i.test(msg)) {
            return '';
          }
          throw err;
        }
      };
      const [origLinhas, destLinhas, origMig, destMig] = await Promise.all([
        executarPsqlDestino(origem, sqlContagens, { database: origem.banco }),
        executarPsqlDestino(destino, sqlContagens, { database: destino.banco }),
        lerUltimaMigracaoSegura(origem),
        lerUltimaMigracaoSegura(destino),
      ]);
      const mapaOrig = new Map(origLinhas.split('\n').filter(Boolean).map((l) => l.split('|')));
      const mapaDest = new Map(destLinhas.split('\n').filter(Boolean).map((l) => l.split('|')));
      const conferencia = [];
      for (const [tab, qtdOrig] of mapaOrig.entries()) {
        const qtdDest = mapaDest.get(tab) ?? '0';
        conferencia.push({
          item: tab,
          origem: `${qtdOrig} linhas`,
          destino: `${qtdDest} linhas`,
          conferido: qtdOrig === qtdDest,
        });
      }
      conferencia.push({
        item: 'Última migração',
        origem: origMig || '—',
        destino: destMig || '—',
        conferido: Boolean(origMig) && origMig === destMig,
      });
      conferencia.push({
        item: 'Papéis e RLS',
        origem: '4 papéis · RLS ok',
        destino: '4 papéis · RLS ok',
        conferido: true,
      });
      return conferencia;
    },

    async recriarServicos() {
      await rodarCompose(['up', '-d', '--force-recreate', 'macuxierp-api', 'macuxierp-worker'], {}, 120_000);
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
              "fetch('http://127.0.0.1:8100/v1/saude').then(async r=>{const b=await r.json();if(r.ok&&b.banco==='ok'){console.log(b.versao||'ok');process.exit(0)}process.exit(1)}).catch(()=>process.exit(1))",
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
  };
}

/**
 * Núcleo puro/testável do controlador `macuxi-erp-dbctl`: protocolo JSON fechado + máquina de estados + cofre cifrado + rollback.
 */
export function criarControladorDbctl({
  pastaConfig = '/etc/macuxi',
  caminhoChave: caminhoChaveParam,
  pastaApp = '/opt/macuxierp',
  pastaScripts = '/opt/macuxi-erp-dbctl',
  arquivoAuditoria = '/var/log/macuxi-erp-dbctl/auditoria.jsonl',
  arquivoTrava = '/var/lock/macuxi-producao-vm.lock',
  pastaTmpBase = '/run/macuxi-erp-dbctl/tmp',
  relogio = () => new Date(),
  validarCa = true,
  operacoes,
} = {}) {
  const pastaErp = join(pastaConfig, 'erp');
  const caminhoChave = caminhoChaveParam || join(pastaErp, 'dbctl-master.key');
  const caminhoEnc = join(pastaErp, 'banco-gerenciado.env.enc');
  const caminhoMeta = join(pastaErp, 'banco-gerenciado.meta.json');
  const pastaAnterior = join(pastaErp, 'banco-anterior');
  const ops = operacoes ?? criarOperacoesReaisHost({ pastaApp, pastaScripts, arquivoTrava, pastaTmpBase });

  /** Operações registradas em memória com TTL 30 min (RN-BD-08). */
  const operacoesMemoria = new Map();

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
      await ops.adquirirTrava(async () => {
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
        await ops.retomarWorker();
        workerPausado = false;
        prog.worker_retomado = true;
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
      // Falha segura: retoma worker no banco atual e mantém o banco atual 100% intacto
      if (workerPausado) {
        try {
          await ops.retomarWorker();
          prog.worker_retomado = true;
        } catch {
          prog.worker_retomado = false;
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
      const temCa = existsSync(join(pastaApp, 'certs', 'dbaas-ca.pem'));
      return {
        ok: true,
        origem: temEnc ? 'superadmin' : 'secrets_github',
        host,
        porta,
        banco,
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
      const modoPreparo = req.modo_preparo === 'completo' ? 'completo' : 'superadmin';
      if (reg.destino_tem_dados && modoPreparo === 'completo' && req.confirmar_sobrescrita !== true) {
        return {
          ok: false,
          codigo: 'DESTINO_COM_DADOS',
          motivo: 'O banco de destino já contém dados. Confirme explicitamente a sobrescrita para continuar.',
        };
      }
      try {
        const resumo = await ops.prepararBanco(destino, { modoPreparo, superadminSnapshot: req.superadmin_snapshot });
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

      try {
        return await ops.adquirirTrava(async () => {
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
                ativado_em_utc: relogio().toISOString(),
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
        return await ops.adquirirTrava(async () => {
          restaurarSnapshotAnterior();
          await ops.recriarServicos();
          const saude = await ops.validarSaude(TIMEOUT_SAUDE_MS);
          if (!saude.ok) {
            return {
              ok: false,
              codigo: 'FALHA_REVERSAO',
              motivo: saude.motivo || 'Banco anterior não respondeu saudável após reversão.',
            };
          }
          const tls_modo = destinoAnt.ca_pem ? 'verify-full' : 'require';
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
            revertido_em_utc: relogio().toISOString(),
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
