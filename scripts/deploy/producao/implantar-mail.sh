#!/usr/bin/env bash
# Deploy independente do contêiner satélite `macuxierp-mail` (ADR 0029).
# - Respeita a mesma trava global da VM (`flock /var/lock/macuxi-producao-vm.lock`, ADR 0003).
# - Sobe/atualiza APENAS o serviço `macuxierp-mail` (compose.mail.yml), sem reiniciar ERP (`macuxierp-api`,
#   `macuxierp-worker`, `macuxierp-web`) nem `/opt/macuxi` (FDV).
# - Uso: bash implantar-mail.sh <imagem_por_digest> [versao]
set -euo pipefail
set +x

ORIGEM="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=comum.sh
source "$ORIGEM/comum.sh"

IMAGEM="${1:-}"
VERSAO="${2:-dev}"
PASTA="${MACUXIERP_DIR:-/opt/macuxierp}"
TRAVA="${MACUXI_TRAVA_VM:-/var/lock/macuxi-producao-vm.lock}"

[ -n "$IMAGEM" ] || { echo "[implantar-mail] uso: bash implantar-mail.sh <ghcr.io/.../macuxierp-mail@sha256:...> [versao]" >&2; exit 2; }
[ -d "$PASTA" ] || { echo "[implantar-mail] pasta $PASTA ausente" >&2; exit 2; }

exec 9>"$TRAVA"
flock -w 300 9 || { echo "[implantar-mail] outra publicação em andamento ($TRAVA)" >&2; exit 1; }

cd "$PASTA"
for f in .env gerados.env banco.env compose.mail.yml; do
  [ -f "$f" ] || { echo "[implantar-mail] $PASTA/$f ausente" >&2; exit 2; }
done

REDE_TUNEL="${MACUXIERP_REDE_TUNEL:-$(valor_env .env MACUXIERP_REDE_TUNEL)}"
REDE_TUNEL="${REDE_TUNEL:-macuxi-prod_macuxi}"

SSL_NODE="no-verify"
if [ -s "$PASTA/certs/dbaas-ca.pem" ]; then
  SSL_NODE="verify-full"
fi

umask 077
[ -f "$PASTA/imagens.mail.env" ] && cp -a "$PASTA/imagens.mail.env" "$PASTA/imagens.mail.env.bak" || rm -f "$PASTA/imagens.mail.env.bak"
cat > "$PASTA/imagens.mail.env.tmp" <<EOF
MACUXIERP_IMAGEM_MAIL=$IMAGEM
MACUXIERP_VERSAO_MAIL=$VERSAO
MACUXIERP_PG_SSL_NODE=$SSL_NODE
MACUXIERP_REDE_TUNEL=$REDE_TUNEL
EOF
mv -f "$PASTA/imagens.mail.env.tmp" "$PASTA/imagens.mail.env"

ENV_FILES=(
  --env-file "$PASTA/.env"
  --env-file "$PASTA/gerados.env"
  --env-file "$PASTA/banco.env"
)
if [ -f "$PASTA/segredos.env" ]; then
  ENV_FILES+=(--env-file "$PASTA/segredos.env")
fi
ENV_FILES+=(--env-file "$PASTA/imagens.mail.env")

docker image inspect "$IMAGEM" >/dev/null 2>&1 || docker pull "$IMAGEM"

subir_mail() {
  MACUXIERP_REDE_TUNEL="$REDE_TUNEL" \
  docker compose \
    --project-name macuxierp-mail \
    -f "$PASTA/compose.mail.yml" \
    "${ENV_FILES[@]}" \
    up -d --no-deps --remove-orphans macuxierp-mail
}

rollback_mail() {
  echo "[implantar-mail] ERRO: macuxierp-mail falhou — restaurando snapshot anterior" >&2
  if [ -f "$PASTA/imagens.mail.env.bak" ]; then
    mv -f "$PASTA/imagens.mail.env.bak" "$PASTA/imagens.mail.env"
    subir_mail || true
  fi
  exit 1
}

subir_mail || rollback_mail

for i in $(seq 1 30); do
  cid="$(MACUXIERP_REDE_TUNEL="$REDE_TUNEL" docker compose --project-name macuxierp-mail -f "$PASTA/compose.mail.yml" "${ENV_FILES[@]}" ps -q macuxierp-mail | head -n 1)"
  if [ -n "$cid" ] && docker exec "$cid" node -e "fetch('http://127.0.0.1:8200/saude').then(r=>r.json()).then(d=>{if(d.ok===true&&d.banco==='ok'&&(process.argv[1]==='dev'||d.versao===process.argv[1]))process.exit(0);process.exit(1)}).catch(()=>process.exit(1))" "$VERSAO" >/dev/null 2>&1; then
    rm -f "$PASTA/imagens.mail.env.bak"
    echo "[implantar-mail] macuxierp-mail saudável (versao=$VERSAO, sem reiniciar ERP/FDV)"
    exit 0
  fi
  sleep 2
done

echo "[implantar-mail] ERRO: macuxierp-mail não respondeu /saude em 60 s" >&2
rollback_mail
