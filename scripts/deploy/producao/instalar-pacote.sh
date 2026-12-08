#!/usr/bin/env bash
# Instalador offline do pacote de versão do Macuxi ERP (`macuxierp-<versao>.tar.gz`).
# - ZERO dependência de internet, registry externo ou credenciais SMTP antecipadas;
# - Verifica integridade com `SHA256SUMS` (externo se presente + interno obrigatório);
# - Carrega imagens locais com `docker load`;
# - Cria diretórios e chaves com permissão `0600` (`ambiente-vm.sh` + `dbctl-master.key`);
# - Em instalação nova (sem `setup-concluido.json`): sobe em modo `primeira_configuracao`,
#   gera e exibe o código temporário único + URL de acesso;
# - Em atualização (com `setup-concluido.json` existente): atualiza SEM reabrir o setup e SEM gerar código.
#
# Uso:
#   bash instalar-pacote.sh <caminho-tar-gz> [--usuario <user>] [--pasta <dir>] [--config-dir <dir>] [--url <url>] [--sha256sums <arquivo>]
set -euo pipefail
set +x

PACOTE="${1:-}"
[ -n "$PACOTE" ] && shift || true

USUARIO="${SUDO_USER:-$(id -un)}"
PASTA="${MACUXIERP_DIR:-/opt/macuxierp}"
CONFIG_DIR="${MACUXI_DBCTL_CONFIG_DIR:-/etc/macuxi}"
URL_ACESSO="${MACUXIERP_URL_PUBLICA:-http://localhost:3100}"
SHA_EXTERNO=""
PULAR_UP="${MACUXIERP_INSTALAR_PULAR_UP:-0}"

while [ $# -gt 0 ]; do
  case "$1" in
    --usuario) USUARIO="${2:-}"; shift 2 ;;
    --pasta) PASTA="${2:-}"; shift 2 ;;
    --config-dir) CONFIG_DIR="${2:-}"; shift 2 ;;
    --url) URL_ACESSO="${2:-}"; shift 2 ;;
    --sha256sums) SHA_EXTERNO="${2:-}"; shift 2 ;;
    --pular-up) PULAR_UP="1"; shift ;;
    -h|--help)
      echo "Uso: bash instalar-pacote.sh <macuxierp-<versao>.tar.gz> [--usuario <user>] [--pasta <dir>] [--config-dir <dir>] [--url <url>] [--sha256sums <arquivo>]"
      exit 0
      ;;
    *)
      echo "[instalar-pacote] argumento desconhecido: $1" >&2
      exit 2
      ;;
  esac
done

log() { echo "[instalar-pacote] $*"; }
erro() { echo "[instalar-pacote] ERRO: $*" >&2; exit 1; }

[ -n "$PACOTE" ] && [ -f "$PACOTE" ] || erro "informe o caminho de um pacote .tar.gz existente"
command -v tar >/dev/null 2>&1 || erro "tar ausente"
command -v sha256sum >/dev/null 2>&1 || erro "sha256sum ausente"
command -v docker >/dev/null 2>&1 || erro "docker ausente"
command -v node >/dev/null 2>&1 || erro "node ausente"
command -v openssl >/dev/null 2>&1 || erro "openssl ausente"

PACOTE_ABS="$(cd "$(dirname "$PACOTE")" && pwd)/$(basename "$PACOTE")"
PASTA_PACOTE="$(dirname "$PACOTE_ABS")"
NOME_PACOTE="$(basename "$PACOTE_ABS")"

# 1. Conferência de integridade externa (se SHA256SUMS existir ao lado do tarball ou via --sha256sums)
if [ -z "$SHA_EXTERNO" ] && [ -f "$PASTA_PACOTE/SHA256SUMS" ]; then
  SHA_EXTERNO="$PASTA_PACOTE/SHA256SUMS"
fi
if [ -n "$SHA_EXTERNO" ]; then
  [ -f "$SHA_EXTERNO" ] || erro "arquivo SHA256SUMS não encontrado: $SHA_EXTERNO"
  log "conferindo integridade do pacote contra $SHA_EXTERNO"
  (
    cd "$PASTA_PACOTE"
    grep -E "[[:space:]](\\.\\/)?${NOME_PACOTE}$" "$SHA_EXTERNO" | sha256sum -c - >/dev/null
  ) || erro "falha na verificação SHA256SUMS externa de $NOME_PACOTE: instalação abortada"
fi

# 2. Extração temporária e verificação obrigatória do SHA256SUMS interno
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/macuxierp-install.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT
tar -xzf "$PACOTE_ABS" -C "$TMP_DIR"

RAIZ_EXTRAIDA="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
[ -n "$RAIZ_EXTRAIDA" ] && [ -f "$RAIZ_EXTRAIDA/SHA256SUMS" ] || erro "pacote inválido: SHA256SUMS interno ausente"

log "conferindo integridade dos artefatos internos (SHA256SUMS)"
(
  cd "$RAIZ_EXTRAIDA"
  sha256sum -c SHA256SUMS >/dev/null
) || erro "falha na verificação SHA256SUMS interna do pacote: arquivos corrompidos ou adulterados"

[ -f "$RAIZ_EXTRAIDA/imagens/macuxierp-imagens.tar" ] || erro "imagens/macuxierp-imagens.tar ausente no pacote"
[ -f "$RAIZ_EXTRAIDA/imagens/imagens.manifest" ] || erro "imagens/imagens.manifest ausente no pacote"
[ -f "$RAIZ_EXTRAIDA/compose.yml" ] || erro "compose.yml ausente no pacote"

# 3. Carregamento offline das imagens Docker
log "carregando imagens Docker offline (docker load)"
docker load -i "$RAIZ_EXTRAIDA/imagens/macuxierp-imagens.tar"

# 4. Diretórios, chaves 0600 e artefatos de produção
umask 077
mkdir -p "$PASTA/certs" "$PASTA/scripts/deploy/producao" "$PASTA/db/migrations" "$PASTA/db/sql" "$CONFIG_DIR/erp"
chmod 750 "$PASTA" "$CONFIG_DIR/erp"

CHAVE_DBCTL="$CONFIG_DIR/erp/dbctl-master.key"
if [ ! -f "$CHAVE_DBCTL" ]; then
  openssl rand -hex 32 > "$CHAVE_DBCTL"
  chmod 600 "$CHAVE_DBCTL"
  log "chave mestra do controlador gerada em $CHAVE_DBCTL (0600)"
fi

cp -p "$RAIZ_EXTRAIDA/compose.yml" "$PASTA/compose.yml"
chmod 644 "$PASTA/compose.yml"
cp -a "$RAIZ_EXTRAIDA/scripts/deploy/producao/." "$PASTA/scripts/deploy/producao/"
cp -a "$RAIZ_EXTRAIDA/db/migrations/." "$PASTA/db/migrations/"
if [ -d "$RAIZ_EXTRAIDA/db/sql" ]; then
  cp -a "$RAIZ_EXTRAIDA/db/sql/." "$PASTA/db/sql/"
fi

# Materializa imagens.env (0600) com as imagens carregadas do pacote
cp -p "$RAIZ_EXTRAIDA/imagens/imagens.manifest" "$PASTA/imagens.env"
chmod 600 "$PASTA/imagens.env"

# Prepara .env, gerados.env e banco.env sem exigir arquivos de terceiros
MACUXIERP_DIR="$PASTA" MACUXI_DBCTL_DIR="$CONFIG_DIR" MACUXI_FDV_DIR="${MACUXI_FDV_DIR:-/opt/macuxi-inexistente}" \
  bash "$PASTA/scripts/deploy/producao/ambiente-vm.sh" "$USUARIO"

SETUP_CONCLUIDO="$CONFIG_DIR/erp/setup-concluido.json"
EH_PRIMEIRA_INSTALACAO=0
if [ ! -f "$SETUP_CONCLUIDO" ]; then
  EH_PRIMEIRA_INSTALACAO=1
fi

# 5. Sobe os serviços em modo primeira_configuracao (instalação nova) ou operação (atualização)
if [ "$PULAR_UP" != "1" ]; then
  (
    cd "$PASTA"
    ENV_ARGS=(--env-file .env --env-file gerados.env --env-file imagens.env)
    [ -f banco.env ] && ENV_ARGS+=(--env-file banco.env)
    if [ "$EH_PRIMEIRA_INSTALACAO" -eq 1 ]; then
      MACUXI_MODO_SETUP=1 MACUXIERP_SETUP_DIR="$CONFIG_DIR/erp" \
        docker compose "${ENV_ARGS[@]}" up -d
    else
      MACUXI_MODO_SETUP=0 MACUXIERP_SETUP_DIR="$CONFIG_DIR/erp" \
        docker compose "${ENV_ARGS[@]}" up -d
    fi
  )
fi

if [ "$EH_PRIMEIRA_INSTALACAO" -eq 1 ]; then
  log "instalação inicial concluída em modo primeira_configuracao"
  SAIDA_CODIGO="$(bash "$PASTA/scripts/deploy/producao/macuxi-setup.sh" codigo --produto erp --config-dir "$CONFIG_DIR" --pasta-app "$PASTA")"
  echo ""
  echo "====================================================================="
  echo "  Macuxi ERP pronto para primeira configuração"
  echo "  URL de acesso: ${URL_ACESSO%/}/setup"
  echo "  $SAIDA_CODIGO"
  echo "====================================================================="
  echo ""
else
  log "atualização concluída (setup-concluido.json preservado: primeira configuração NÃO reaberta)"
fi
