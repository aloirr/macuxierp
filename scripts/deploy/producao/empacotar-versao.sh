#!/usr/bin/env bash
# Empacota uma versão offline completa do Macuxi ERP (`macuxierp-<versao>.tar.zst` ou `.tar.gz` + `SHA256SUMS`).
# Conteúdo do pacote:
# - imagens Docker exportadas com `docker save` (`imagens/macuxierp-imagens.tar` + `imagens/imagens.manifest`,
#   e opcionalmente `imagens/macuxierp-mail.tar` + `compose.mail.yml` quando `--imagem-mail` é informado);
# - `compose.yml`;
# - `scripts/deploy/producao/*`;
# - `db/migrations/*` e `db/sql/*` (migrações SQL e rotina de GRANTs);
# - `SHA256SUMS` interno cobrindo todos os artefatos;
# - `manifesto-base.json` externo com metadados (pronto para assinatura Ed25519 na promoção S3).
#
# Uso:
#   bash empacotar-versao.sh --versao v1.0.0 --imagem-api <img-api> --imagem-web <img-web> \
#     [--imagem-mail <img-mail>] [--sha <sha40>] [--formato gz|zst] [--saida <dir>] [--repo <dir>]
set -euo pipefail
set +x

ORIGEM="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$ORIGEM/../../.." && pwd)"
VERSAO=""
IMAGEM_API=""
IMAGEM_WEB=""
IMAGEM_MAIL=""
SHA_COMMIT=""
FORMATO="gz"
SAIDA_DIR="$(pwd)"

while [ $# -gt 0 ]; do
  case "$1" in
    --versao) VERSAO="${2:-}"; shift 2 ;;
    --imagem-api) IMAGEM_API="${2:-}"; shift 2 ;;
    --imagem-web) IMAGEM_WEB="${2:-}"; shift 2 ;;
    --imagem-mail) IMAGEM_MAIL="${2:-}"; shift 2 ;;
    --sha) SHA_COMMIT="${2:-}"; shift 2 ;;
    --formato) FORMATO="${2:-}"; shift 2 ;;
    --saida) SAIDA_DIR="${2:-}"; shift 2 ;;
    --repo) REPO_DIR="${2:-}"; shift 2 ;;
    -h|--help)
      echo "Uso: bash empacotar-versao.sh --versao <vX.Y.Z> --imagem-api <img> --imagem-web <img> [--imagem-mail <img>] [--sha <sha40>] [--formato gz|zst] [--saida <dir>] [--repo <dir>]"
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
[[ "$FORMATO" == "gz" || "$FORMATO" == "zst" ]] || erro "--formato deve ser gz ou zst (recebido: $FORMATO)"
[ -n "$IMAGEM_API" ] || IMAGEM_API="macuxierp-api:${VERSAO}"
[ -n "$IMAGEM_WEB" ] || IMAGEM_WEB="macuxierp-web:${VERSAO}"

[ -f "$REPO_DIR/compose.yml" ] || erro "compose.yml não encontrado em $REPO_DIR"
[ -d "$REPO_DIR/scripts/deploy/producao" ] || erro "scripts/deploy/producao não encontrado em $REPO_DIR"
[ -d "$REPO_DIR/db/migrations" ] || erro "db/migrations não encontrado em $REPO_DIR"
command -v docker >/dev/null 2>&1 || erro "docker ausente"
command -v tar >/dev/null 2>&1 || erro "tar ausente"
command -v sha256sum >/dev/null 2>&1 || erro "sha256sum ausente"
if [ "$FORMATO" = "zst" ]; then
  command -v zstd >/dev/null 2>&1 || erro "zstd ausente para --formato zst"
fi

mkdir -p "$SAIDA_DIR"
SAIDA_ABS="$(cd "$SAIDA_DIR" && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/macuxierp-pkg.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

RAIZ_PKG="$TMP_DIR/macuxierp-${VERSAO}"
mkdir -p "$RAIZ_PKG/imagens" "$RAIZ_PKG/scripts/deploy/producao" "$RAIZ_PKG/db/migrations" "$RAIZ_PKG/db/sql"

log "exportando imagens Docker obrigatórias via docker save ($IMAGEM_API, $IMAGEM_WEB)"
docker save -o "$RAIZ_PKG/imagens/macuxierp-imagens.tar" "$IMAGEM_API" "$IMAGEM_WEB"
[ -s "$RAIZ_PKG/imagens/macuxierp-imagens.tar" ] || erro "docker save não produziu imagens/macuxierp-imagens.tar"

MAIL_INCLUIDO="false"
if [ -n "$IMAGEM_MAIL" ]; then
  [ -f "$REPO_DIR/compose.mail.yml" ] || erro "compose.mail.yml obrigatório quando --imagem-mail é informado"
  log "exportando imagem satélite Macuxi Mail ($IMAGEM_MAIL)"
  docker save -o "$RAIZ_PKG/imagens/macuxierp-mail.tar" "$IMAGEM_MAIL"
  [ -s "$RAIZ_PKG/imagens/macuxierp-mail.tar" ] || erro "docker save não produziu imagens/macuxierp-mail.tar"
  cp -p "$REPO_DIR/compose.mail.yml" "$RAIZ_PKG/compose.mail.yml"
  MAIL_INCLUIDO="true"
fi

cat > "$RAIZ_PKG/imagens/imagens.manifest" <<EOF
MACUXIERP_VERSAO=${VERSAO}
MACUXIERP_IMAGEM_API=${IMAGEM_API}
MACUXIERP_IMAGEM_WEB=${IMAGEM_WEB}
EOF
if [ "$MAIL_INCLUIDO" = "true" ]; then
  printf 'MACUXIERP_IMAGEM_MAIL=%s\n' "$IMAGEM_MAIL" >> "$RAIZ_PKG/imagens/imagens.manifest"
  printf 'MACUXIERP_VERSAO_MAIL=%s\n' "$VERSAO" >> "$RAIZ_PKG/imagens/imagens.manifest"
fi

printf '%s\n' "$VERSAO" > "$RAIZ_PKG/versao.txt"
cp -p "$REPO_DIR/compose.yml" "$RAIZ_PKG/compose.yml"
cp -a "$REPO_DIR/scripts/deploy/producao/." "$RAIZ_PKG/scripts/deploy/producao/"
cp -a "$REPO_DIR/db/migrations/." "$RAIZ_PKG/db/migrations/"
if [ -d "$REPO_DIR/db/sql" ]; then
  cp -a "$REPO_DIR/db/sql/." "$RAIZ_PKG/db/sql/"
fi

# Descobre migração HEAD do pacote
MIGRACAO_HEAD="$(find "$RAIZ_PKG/db/migrations" -maxdepth 1 -type f -name '*.sql' -printf '%f\n' | LC_ALL=C sort | tail -n 1)"
MIGRACAO_HEAD="${MIGRACAO_HEAD:-nenhuma}"

# Gera SHA256SUMS interno obrigatório cobrindo todos os arquivos do pacote
(
  cd "$RAIZ_PKG"
  find . -type f ! -name 'SHA256SUMS' | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum > SHA256SUMS
)
SUMS_INTERNO_SHA="$(sha256sum "$RAIZ_PKG/SHA256SUMS" | awk '{print $1}')"

if [ "$FORMATO" = "zst" ]; then
  NOME_ARQ="macuxierp-${VERSAO}.tar.zst"
  ARQ_TAR="$SAIDA_ABS/$NOME_ARQ"
  tar -C "$TMP_DIR" -cf - "macuxierp-${VERSAO}" | zstd -T0 -3 -f -q -o "$ARQ_TAR"
else
  NOME_ARQ="macuxierp-${VERSAO}.tar.gz"
  ARQ_TAR="$SAIDA_ABS/$NOME_ARQ"
  tar -C "$TMP_DIR" -czf "$ARQ_TAR" "macuxierp-${VERSAO}"
fi

PACOTE_SHA="$(sha256sum "$ARQ_TAR" | awk '{print $1}')"

IMG_API_ID="$(docker image inspect "$IMAGEM_API" --format '{{.Id}}' 2>/dev/null || printf 'local:%s' "$IMAGEM_API")"
IMG_WEB_ID="$(docker image inspect "$IMAGEM_WEB" --format '{{.Id}}' 2>/dev/null || printf 'local:%s' "$IMAGEM_WEB")"
IMG_MAIL_ID=""
if [ "$MAIL_INCLUIDO" = "true" ]; then
  IMG_MAIL_ID="$(docker image inspect "$IMAGEM_MAIL" --format '{{.Id}}' 2>/dev/null || printf 'local:%s' "$IMAGEM_MAIL")"
fi

if [ -z "$SHA_COMMIT" ]; then
  SHA_COMMIT="$(git -C "$REPO_DIR" rev-parse HEAD 2>/dev/null || printf '%040d' 0)"
fi

# Grava manifesto-base.json externo para assinatura Ed25519 na promoção S3
VERSAO="$VERSAO" SHA_COMMIT="$SHA_COMMIT" NOME_ARQ="$NOME_ARQ" PACOTE_SHA="$PACOTE_SHA" \
  SUMS_INTERNO_SHA="$SUMS_INTERNO_SHA" IMG_API_ID="$IMG_API_ID" IMG_WEB_ID="$IMG_WEB_ID" \
  IMG_MAIL_ID="$IMG_MAIL_ID" MAIL_INCLUIDO="$MAIL_INCLUIDO" MIGRACAO_HEAD="$MIGRACAO_HEAD" \
  node -e '
const fs = require("node:fs");
const digests = { api: process.env.IMG_API_ID, web: process.env.IMG_WEB_ID };
if (process.env.MAIL_INCLUIDO === "true") digests.mail = process.env.IMG_MAIL_ID;
const obj = {
  produto: "erp",
  versao: process.env.VERSAO,
  sha: process.env.SHA_COMMIT,
  pacote_arquivo: process.env.NOME_ARQ,
  pacote_sha256: process.env.PACOTE_SHA,
  sha256sums_interno_sha256: process.env.SUMS_INTERNO_SHA,
  imagens_digests: digests,
  mail_incluido: process.env.MAIL_INCLUIDO === "true",
  migracao_head: process.env.MIGRACAO_HEAD,
};
fs.writeFileSync(process.argv[1], JSON.stringify(obj, null, 2) + "\n");
' "$SAIDA_ABS/manifesto-base.json"

(
  cd "$SAIDA_ABS"
  sha256sum "$NOME_ARQ" manifesto-base.json > SHA256SUMS
)

log "pacote offline gerado: $ARQ_TAR"
log "checksums externos gravados em: $SAIDA_ABS/SHA256SUMS"
log "manifesto base gravado em: $SAIDA_ABS/manifesto-base.json"
