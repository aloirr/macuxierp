#!/usr/bin/env bash
# CLI local de Primeira Configuração do Macuxi ERP (`macuxi-setup codigo|status --produto erp`).
# - `codigo`: gera um código temporário de uso único (hash SHA-256 gravado em 0600; código exibido só no stdout).
#   Recusa com `SETUP_ENCERRADO` se `setup-concluido.json` já existir.
# - `status`: exibe o estado atual de primeira configuração, banco e SMTP (sem nunca imprimir senhas).
set -euo pipefail
set +x

ORIGEM="$(cd "$(dirname "$0")" && pwd)"
ACAO="${1:-}"
[ -n "$ACAO" ] && shift || true

PRODUTO="erp"
TTL_MIN="30"
CONFIG_DIR="${MACUXI_DBCTL_CONFIG_DIR:-/etc/macuxi}"
PASTA_APP="${MACUXIERP_DIR:-/opt/macuxierp}"
SOCKET="${MACUXI_DBCTL_SOCKET:-/run/macuxi-erp-dbctl/erp.sock}"

while [ $# -gt 0 ]; do
  case "$1" in
    --produto)
      PRODUTO="${2:-}"
      shift 2
      ;;
    --ttl)
      TTL_MIN="${2:-30}"
      shift 2
      ;;
    --config-dir)
      CONFIG_DIR="${2:-}"
      shift 2
      ;;
    --pasta-app)
      PASTA_APP="${2:-}"
      shift 2
      ;;
    --socket)
      SOCKET="${2:-}"
      shift 2
      ;;
    -h|--help)
      echo "Uso: macuxi-setup codigo|status [--produto erp] [--ttl <min>] [--config-dir <dir>] [--socket <path>]"
      exit 0
      ;;
    *)
      echo "[macuxi-setup] argumento desconhecido: $1" >&2
      exit 2
      ;;
  esac
done

if [ "$PRODUTO" != "erp" ]; then
  echo "[macuxi-setup] produto não suportado por este script: $PRODUTO (use --produto erp)" >&2
  exit 2
fi

if [ "$ACAO" != "codigo" ] && [ "$ACAO" != "status" ]; then
  echo "Uso: macuxi-setup codigo|status --produto erp" >&2
  exit 2
fi

command -v node >/dev/null 2>&1 || { echo "[macuxi-setup] node ausente no ambiente" >&2; exit 1; }

DBCTL_MOD="$ORIGEM/dbctl-servidor.mjs"
[ -f "$DBCTL_MOD" ] || DBCTL_MOD="/opt/macuxi-erp-dbctl/dbctl-servidor.mjs"
[ -f "$DBCTL_MOD" ] || { echo "[macuxi-setup] dbctl-servidor.mjs não encontrado" >&2; exit 1; }

MACUXI_SETUP_ACAO="$ACAO" \
MACUXI_SETUP_TTL="$TTL_MIN" \
MACUXI_SETUP_CONFIG_DIR="$CONFIG_DIR" \
MACUXI_SETUP_PASTA_APP="$PASTA_APP" \
MACUXI_SETUP_SOCKET="$SOCKET" \
MACUXI_SETUP_DBCTL_MOD="$DBCTL_MOD" \
node --input-type=module -e '
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { pathToFileURL } from "node:url";

const acao = process.env.MACUXI_SETUP_ACAO;
const ttl = Number(process.env.MACUXI_SETUP_TTL || "30");
const configDir = process.env.MACUXI_SETUP_CONFIG_DIR;
const pastaApp = process.env.MACUXI_SETUP_PASTA_APP;
const socketPath = process.env.MACUXI_SETUP_SOCKET;
const dbctlMod = process.env.MACUXI_SETUP_DBCTL_MOD;

const req = acao === "codigo"
  ? { verbo: "setup_gerar_codigo", ttl_minutos: ttl, ator_id: "cli-macuxi-setup" }
  : { verbo: "setup_status", ator_id: "cli-macuxi-setup" };

function tentarSocket() {
  return new Promise((resolve, reject) => {
    if (!socketPath || !existsSync(socketPath)) return reject(new Error("SEM_SOCKET"));
    const conn = createConnection(socketPath);
    const chunks = [];
    const timer = setTimeout(() => {
      conn.destroy();
      reject(new Error("TIMEOUT"));
    }, 5000);
    conn.once("connect", () => conn.write(`${JSON.stringify(req)}\n`));
    conn.on("data", (c) => {
      chunks.push(c);
      const b = Buffer.concat(chunks);
      const nl = b.indexOf(0x0a);
      if (nl !== -1) {
        clearTimeout(timer);
        conn.destroy();
        try {
          resolve(JSON.parse(b.subarray(0, nl).toString("utf8")));
        } catch (err) {
          reject(err);
        }
      }
    });
    conn.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

let res;
try {
  res = await tentarSocket();
} catch {
  const { criarControladorDbctl } = await import(pathToFileURL(dbctlMod).href);
  const ctrl = criarControladorDbctl({ pastaConfig: configDir, pastaApp });
  res = await ctrl.processarRequisicao(req);
}

if (!res || !res.ok) {
  console.error(`[macuxi-setup] ERRO (${res?.codigo || "FALHA"}): ${res?.motivo || "Operação recusada."}`);
  process.exit(1);
}

if (acao === "codigo") {
  console.log(`Código temporário de primeira configuração (uso único): ${res.codigo}`);
  console.log(`Válido até (UTC): ${res.expira_em}`);
} else {
  const modo = res.concluido ? (res.banco_configurado ? "operacao" : "manutencao_banco") : "primeira_configuracao";
  console.log(JSON.stringify({
    produto: "erp",
    modo,
    setup_concluido: Boolean(res.concluido),
    concluido_em_utc: res.concluido_em_utc ?? null,
    banco_configurado: Boolean(res.banco_configurado),
    smtp_status: res.smtp?.status || "pendente",
  }, null, 2));
}
'
