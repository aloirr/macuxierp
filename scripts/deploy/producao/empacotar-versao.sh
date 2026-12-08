#!/usr/bin/env bash
# Empacota uma versão offline completa do Macuxi ERP (`macuxierp-<versao>.tar.gz` + `SHA256SUMS`).
# Conteúdo do pacote:
# - imagens Docker exportadas com `docker save` (`imagens/macuxierp-imagens.tar` + `imagens/imagens.manifest`);
# - `compose.yml`;
# - `scripts/deploy/producao/*`;
# - `db/migrations/*` e `db/sql/*` (migrações SQL e rotina de GRANTs);
# - `SHA256SUMS` interno cobrindo todos os artefatos.
#
# Uso:
#   bash empacotar-versao.sh --versao v1.0.0 --imagem-api <img-api> --imagem-web <img-web> [--saida <dir>] [--repo <dir>]
set -euo pipefail
set +x

ORIGEM="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$ORIGEM/../../.." && pwd)"
VERSAO=""
IMAGEM_API=""
IMAGEM_WEB=""
SAIDA_DIR="$(pwd)"

while [ $# -gt 0 ]; do
  case "$1" in
    --versao) VERSAO="${2:-}"; shift 2 ;;
    --imagem-api) IMAGEM_API="${2:-}"; shift 2 ;;
    --imagem-web) IMAGEM_WEB="${2:-}"; shift 2 ;;
    --saida) SAIDA_DIR="${2:-}"; shift 2 ;;
    --repo) REPO_DIR="${2:-}"; shift 2 ;;
    -h|--help)
      echo "Uso: bash empacotar-versao.sh --versao <vX.Y.Z> --imagem-api <img> --imagem-web <img> [--saida <dir>] [--repo <dir>]"
      exit 0
      ;;
    *)
      echo "[empacotar-versao] argumento desconhecido: $1" >&2
      exit 2
      ;;
  esac
done

log() { echo "[empacotar-versao] $*"; }
erro() { echo "[empacotar-versao] ERRO: $*" >&2; exit 1; }

[ -n "$VERSAO" ] || erro "informe --versao (ex.: v1.0.0)"
[[ "$VERSAO" =~ ^[A-Za-z0-9._-]+$ ]] || erro "versão fora do formato permitido: $VERSAO"
[ -n "$IMAGEM_API" ] || IMAGEM_API="macuxierp-api:${VERSAO}"
[ -n "$IMAGEM_WEB" ] || IMAGEM_WEB="macuxierp-web:${VERSAO}"

[ -f "$REPO_DIR/compose.yml" ] || erro "compose.yml não encontrado em $REPO_DIR"
[ -d "$REPO_DIR/scripts/deploy/producao" ] || erro "scripts/deploy/producao não encontrado em $REPO_DIR"
[ -d "$REPO_DIR/db/migrations" ] || erro "db/migrations não encontrado em $REPO_DIR"
command -v docker >/dev/null 2>&1 || erro "docker ausente"
command -v tar >/dev/null 2>&1 || erro "tar ausente"
command -v sha256sum >/dev/null 2>&1 || erro "sha256sum ausente"

mkdir -p "$SAIDA_DIR"
SAIDA_ABS="$(cd "$SAIDA_DIR" && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/macuxierp-pkg.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

RAIZ_PKG="$TMP_DIR/macuxierp-${VERSAO}"
mkdir -p "$RAIZ_PKG/imagens" "$RAIZ_PKG/scripts/deploy/producao" "$RAIZ_PKG/db/migrations" "$RAIZ_PKG/db/sql"

log "exportando imagens Docker via docker save ($IMAGEM_API, $IMAGEM_WEB)"
docker save -o "$RAIZ_PKG/imagens/macuxierp-imagens.tar" "$IMAGEM_API" "$IMAGEM_WEB"
[ -s "$RAIZ_PKG/imagens/macuxierp-imagens.tar" ] || erro "docker save não produziu imagens/macuxierp-imagens.tar"

cat > "$RAIZ_PKG/imagens/imagens.manifest" <<EOF
MACUXIERP_VERSAO=${VERSAO}
MACUXIERP_IMAGEM_API=${IMAGEM_API}
MACUXIERP_IMAGEM_WEB=${IMAGEM_WEB}
EOF

printf '%s\n' "$VERSAO" > "$RAIZ_PKG/versao.txt"
cp -p "$REPO_DIR/compose.yml" "$RAIZ_PKG/compose.yml"
cp -a "$REPO_DIR/scripts/deploy/producao/." "$RAIZ_PKG/scripts/deploy/producao/"
cp -a "$REPO_DIR/db/migrations/." "$RAIZ_PKG/db/migrations/"
if [ -d "$REPO_DIR/db/sql" ]; then
  cp -a "$REPO_DIR/db/sql/." "$RAIZ_PKG/db/sql/"
fi

# Gera SHA256SUMS interno cobrindo todos os arquivos do pacote
(
  cd "$RAIZ_PKG"
  find . -type f ! -name 'SHA256SUMS' | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum > SHA256SUMS
)

ARQ_TAR="$SAIDA_ABS/macuxierp-${VERSAO}.tar.gz"
tar -C "$TMP_DIR" -czf "$ARQ_TAR" "macuxierp-${VERSAO}"

(
  cd "$SAIDA_ABS"
  sha256sum "macuxierp-${VERSAO}.tar.gz" > SHA256SUMS
)

log "pacote offline gerado: $ARQ_TAR"
log "checksums gravados em: $SAIDA_ABS/SHA256SUMS"
