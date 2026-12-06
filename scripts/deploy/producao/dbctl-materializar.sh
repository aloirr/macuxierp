#!/usr/bin/env bash
# Materializa banco.env, admin.env (0600) e certs/dbaas-ca.pem (0644) de /etc/macuxi/erp/banco-gerenciado.env.enc
# para /opt/macuxierp (ADR 0028 §2.5, RN-BD-12). Chamado pelo ambiente-vm.sh quando o banco é gerenciado pelo Superadmin.
# Nunca imprime segredos em stdout/stderr.
set -euo pipefail
set +x

ORIGEM="$(cd "$(dirname "$0")" && pwd)"
PASTA_APP="${MACUXIERP_DIR:-/opt/macuxierp}"
PASTA_DBCTL="${MACUXI_DBCTL_DIR:-/etc/macuxi}"
CHAVE="${MACUXI_DBCTL_MASTER_KEY:-${PASTA_DBCTL}/erp/dbctl-master.key}"
ENC="${PASTA_DBCTL}/erp/banco-gerenciado.env.enc"
USUARIO="${1:-}"

[ -s "$CHAVE" ] || { echo "[dbctl-materializar] chave mestra ausente em $CHAVE" >&2; exit 1; }
[ -s "$ENC" ] || { echo "[dbctl-materializar] cofre cifrado ausente em $ENC" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "[dbctl-materializar] node ausente" >&2; exit 1; }

umask 077
node "$ORIGEM/dbctl-cripto.mjs" materializar "$CHAVE" "$ENC" "$PASTA_APP"

if [ -n "$USUARIO" ] && id "$USUARIO" >/dev/null 2>&1; then
  chown "$USUARIO:$USUARIO" "$PASTA_APP/banco.env" "$PASTA_APP/admin.env"
  chmod 600 "$PASTA_APP/banco.env" "$PASTA_APP/admin.env"
  if [ -f "$PASTA_APP/certs/dbaas-ca.pem" ]; then
    chown "$USUARIO:$USUARIO" "$PASTA_APP/certs/dbaas-ca.pem"
    chmod 644 "$PASTA_APP/certs/dbaas-ca.pem"
  fi
fi
