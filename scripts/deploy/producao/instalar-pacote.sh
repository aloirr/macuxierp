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
MANIFESTO_ARQ=""
CHAVE_PUB="${MACUXI_PACOTE_ED25519_PUB:-/etc/macuxi/pacote-ed25519.pub}"
EXIGIR_ASSINATURA=0
PULAR_UP="${MACUXIERP_INSTALAR_PULAR_UP:-0}"

while [ $# -gt 0 ]; do
  case "$1" in
    --usuario) USUARIO="${2:-}"; shift 2 ;;
    --pasta) PASTA="${2:-}"; shift 2 ;;
    --config-dir) CONFIG_DIR="${2:-}"; shift 2 ;;
    --url) URL_ACESSO="${2:-}"; shift 2 ;;
    --sha256sums) SHA_EXTERNO="${2:-}"; shift 2 ;;
    --manifesto) MANIFESTO_ARQ="${2:-}"; shift 2 ;;
    --chave-publica) CHAVE_PUB="${2:-}"; shift 2 ;;
    --exigir-assinatura) EXIGIR_ASSINATURA=1; shift ;;
    --pular-up) PULAR_UP="1"; shift ;;
    -h|--help)
      echo "Uso: bash instalar-pacote.sh <macuxierp-<versao>.tar.zst|.tar.gz> [--usuario <user>] [--pasta <dir>] [--config-dir <dir>] [--url <url>] [--sha256sums <arquivo>] [--manifesto <manifesto.json>] [--chave-publica <pub>] [--exigir-assinatura]"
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

[ -n "$PACOTE" ] && [ -f "$PACOTE" ] || erro "informe o caminho de um pacote .tar.zst ou .tar.gz existente"
command -v tar >/dev/null 2>&1 || erro "tar ausente"
command -v sha256sum >/dev/null 2>&1 || erro "sha256sum ausente"
command -v docker >/dev/null 2>&1 || erro "docker ausente"
command -v node >/dev/null 2>&1 || erro "node ausente"
command -v openssl >/dev/null 2>&1 || erro "openssl ausente"

PACOTE_ABS="$(cd "$(dirname "$PACOTE")" && pwd)/$(basename "$PACOTE")"
PASTA_PACOTE="$(dirname "$PACOTE_ABS")"
NOME_PACOTE="$(basename "$PACOTE_ABS")"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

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

# 2. Extração temporária (.tar.zst ou .tar.gz) e verificação obrigatória do SHA256SUMS interno
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/macuxierp-install.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT
case "$PACOTE_ABS" in
  *.tar.zst)
    command -v zstd >/dev/null 2>&1 || erro "zstd ausente para extrair $NOME_PACOTE"
    zstd -dc "$PACOTE_ABS" | tar -xf - -C "$TMP_DIR"
    ;;
  *)
    tar -xzf "$PACOTE_ABS" -C "$TMP_DIR"
    ;;
esac

RAIZ_EXTRAIDA="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
[ -n "$RAIZ_EXTRAIDA" ] && [ -f "$RAIZ_EXTRAIDA/SHA256SUMS" ] || erro "pacote inválido: SHA256SUMS interno ausente"

log "conferindo integridade dos artefatos internos (SHA256SUMS)"
(
  cd "$RAIZ_EXTRAIDA"
  sha256sum -c SHA256SUMS >/dev/null
) || erro "falha na verificação SHA256SUMS interna do pacote: arquivos corrompidos ou adulterados"

# 2b. Validação criptográfica Ed25519 offline (obrigatória com --exigir-assinatura ou se manifesto.json.sig estiver presente)
if [ -z "$MANIFESTO_ARQ" ] && [ -f "$PASTA_PACOTE/manifesto.json" ] && [ -f "$PASTA_PACOTE/manifesto.json.sig" ]; then
  MANIFESTO_ARQ="$PASTA_PACOTE/manifesto.json"
fi
if [ "$EXIGIR_ASSINATURA" -eq 1 ] || [ -n "$MANIFESTO_ARQ" ]; then
  [ -n "$MANIFESTO_ARQ" ] && [ -f "$MANIFESTO_ARQ" ] || erro "manifesto.json obrigatório ausente para verificação Ed25519"
  VERIFICADOR_MANIFESTO="$SCRIPT_DIR/manifesto-pacote.mjs"
  [ -f "$VERIFICADOR_MANIFESTO" ] || VERIFICADOR_MANIFESTO="$RAIZ_EXTRAIDA/scripts/deploy/producao/manifesto-pacote.mjs"
  [ -f "$VERIFICADOR_MANIFESTO" ] || erro "manifesto-pacote.mjs ausente"
  log "validando assinatura Ed25519 offline contra $CHAVE_PUB"
  node "$VERIFICADOR_MANIFESTO" verificar \
    --manifesto "$MANIFESTO_ARQ" \
    --sig "${MANIFESTO_ARQ}.sig" \
    --chave-publica "$CHAVE_PUB" \
    --pacote "$PACOTE_ABS" \
    --sha256sums-interno "$RAIZ_EXTRAIDA/SHA256SUMS" \
    --produto erp >/dev/null || erro "assinatura Ed25519 do pacote inválida: instalação abortada"
fi

[ -f "$RAIZ_EXTRAIDA/imagens/macuxierp-imagens.tar" ] || erro "imagens/macuxierp-imagens.tar ausente no pacote"
[ -f "$RAIZ_EXTRAIDA/imagens/imagens.manifest" ] || erro "imagens/imagens.manifest ausente no pacote"
[ -f "$RAIZ_EXTRAIDA/compose.yml" ] || erro "compose.yml ausente no pacote"

# 3. Carregamento offline das imagens Docker
log "carregando imagens Docker offline (docker load)"
docker load -i "$RAIZ_EXTRAIDA/imagens/macuxierp-imagens.tar"
MAIL_NO_PACOTE=0
if [ -f "$RAIZ_EXTRAIDA/imagens/macuxierp-mail.tar" ]; then
  log "carregando imagem satélite macuxierp-mail offline (docker load)"
  docker load -i "$RAIZ_EXTRAIDA/imagens/macuxierp-mail.tar"
  MAIL_NO_PACOTE=1
fi

# 4. Diretórios, chaves 0600 e artefatos de produção
umask 077
SOCK_GRP="root"
if [ "$(id -u)" -eq 0 ]; then
  SOCK_GRP="$(getent group 1000 | cut -d: -f1 || true)"
  if [ -z "$SOCK_GRP" ]; then
    groupadd -g 1000 macuxi-erp-sock
    SOCK_GRP=macuxi-erp-sock
  fi
  if [ "$USUARIO" != "root" ] && id "$USUARIO" >/dev/null 2>&1; then
    usermod -aG "$SOCK_GRP" "$USUARIO" 2>/dev/null || true
    usermod -aG docker "$USUARIO" 2>/dev/null || true
  fi
fi

mkdir -p "$PASTA/certs" "$PASTA/scripts/deploy/producao" "$PASTA/db/migrations" "$PASTA/db/sql" "$CONFIG_DIR/erp"
chmod 755 "$CONFIG_DIR"
chmod 750 "$PASTA" "$CONFIG_DIR/erp" "$PASTA/certs"
if [ "$(id -u)" -eq 0 ]; then
  chown "$USUARIO:$SOCK_GRP" "$PASTA" "$PASTA/certs" "$CONFIG_DIR/erp" 2>/dev/null || true
fi

CHAVE_DBCTL="$CONFIG_DIR/erp/dbctl-master.key"
if [ ! -f "$CHAVE_DBCTL" ]; then
  openssl rand -hex 32 > "$CHAVE_DBCTL"
  chmod 600 "$CHAVE_DBCTL"
  [ "$(id -u)" -eq 0 ] && chown "$USUARIO:$SOCK_GRP" "$CHAVE_DBCTL" 2>/dev/null || true
  log "chave mestra do controlador gerada em $CHAVE_DBCTL (0600)"
fi

cp -p "$RAIZ_EXTRAIDA/compose.yml" "$PASTA/compose.yml"
chmod 644 "$PASTA/compose.yml"
if [ "$MAIL_NO_PACOTE" -eq 1 ] && [ -f "$RAIZ_EXTRAIDA/compose.mail.yml" ]; then
  cp -p "$RAIZ_EXTRAIDA/compose.mail.yml" "$PASTA/compose.mail.yml"
  chmod 644 "$PASTA/compose.mail.yml"
fi
cp -a "$RAIZ_EXTRAIDA/scripts/deploy/producao/." "$PASTA/scripts/deploy/producao/"
cp -a "$RAIZ_EXTRAIDA/db/migrations/." "$PASTA/db/migrations/"
if [ -d "$RAIZ_EXTRAIDA/db/sql" ]; then
  cp -a "$RAIZ_EXTRAIDA/db/sql/." "$PASTA/db/sql/"
fi
if [ "$(id -u)" -eq 0 ]; then
  chown -R "$USUARIO:$SOCK_GRP" "$PASTA/db" "$PASTA/scripts" "$PASTA/certs" 2>/dev/null || true
fi

# Overlay standalone de portas locais (preserva compose.yml compatível com ADR 0003)
cat > "$PASTA/compose.standalone.yml" <<'STANDALONE'
services:
  macuxierp-api:
    ports:
      - '${MACUXIERP_HTTP_BIND:-127.0.0.1}:${MACUXIERP_API_PORTA_HOST:-8100}:8100'
  macuxierp-web:
    ports:
      - '${MACUXIERP_HTTP_BIND:-127.0.0.1}:${MACUXIERP_WEB_PORTA_HOST:-3100}:3100'
STANDALONE
chmod 644 "$PASTA/compose.standalone.yml"

# Materializa imagens.env (0600) com as imagens carregadas do pacote
cp -p "$RAIZ_EXTRAIDA/imagens/imagens.manifest" "$PASTA/imagens.env"
chmod 600 "$PASTA/imagens.env"
[ "$(id -u)" -eq 0 ] && chown "$USUARIO:$SOCK_GRP" "$PASTA/imagens.env" 2>/dev/null || true
if [ "$MAIL_NO_PACOTE" -eq 1 ]; then
  MAIL_IMG="$(grep -E '^MACUXIERP_IMAGEM_MAIL=' "$PASTA/imagens.env" | tail -n1 | cut -d= -f2- | tr -d '\r' || true)"
  MAIL_VER="$(grep -E '^MACUXIERP_VERSAO_MAIL=' "$PASTA/imagens.env" | tail -n1 | cut -d= -f2- | tr -d '\r' || true)"
  [ -z "$MAIL_VER" ] && MAIL_VER="$(grep -E '^MACUXIERP_VERSAO=' "$PASTA/imagens.env" | tail -n1 | cut -d= -f2- | tr -d '\r' || true)"
  if [ -n "$MAIL_IMG" ]; then
    printf 'MACUXIERP_IMAGEM_MAIL=%s\nMACUXIERP_VERSAO_MAIL=%s\n' "$MAIL_IMG" "${MAIL_VER:-dev}" > "$PASTA/imagens.mail.env"
    chmod 600 "$PASTA/imagens.mail.env"
    [ "$(id -u)" -eq 0 ] && chown "$USUARIO:$SOCK_GRP" "$PASTA/imagens.mail.env" 2>/dev/null || true
  fi
fi

# Prepara .env, gerados.env e banco.env sem exigir arquivos de terceiros
MACUXIERP_DIR="$PASTA" MACUXI_DBCTL_DIR="$CONFIG_DIR" MACUXI_FDV_DIR="${MACUXI_FDV_DIR:-/opt/macuxi-inexistente}" \
  bash "$PASTA/scripts/deploy/producao/ambiente-vm.sh" "$USUARIO"

# Instala controlador local macuxi-erp-dbctl.service e wrapper unificado /usr/local/bin/macuxi-setup
if [ "$(id -u)" -eq 0 ]; then
  DBCTL_OPT="/opt/macuxi-erp-dbctl"
  DBCTL_LOG="/var/log/macuxi-erp-dbctl"
  TRAVA_VM="/var/lock/macuxi-producao-vm.lock"
  install -d -m 755 "$DBCTL_OPT"
  install -d -m 750 -o "$USUARIO" -g "$SOCK_GRP" "$DBCTL_LOG"
  touch "$TRAVA_VM"
  chown "root:$SOCK_GRP" "$TRAVA_VM" 2>/dev/null || true
  chmod 660 "$TRAVA_VM" 2>/dev/null || true
  for arq in dbctl-servidor.mjs dbctl-cripto.mjs dbctl-validar.mjs dbctl-smtp.mjs dbctl-materializar.sh macuxi-setup.sh; do
    if [ -f "$PASTA/scripts/deploy/producao/$arq" ]; then
      install -m 755 "$PASTA/scripts/deploy/producao/$arq" "$DBCTL_OPT/$arq"
    fi
  done
  if [ -f "$PASTA/db/sql/reaplicar-grants-pos-restore.sql" ]; then
    install -m 644 "$PASTA/db/sql/reaplicar-grants-pos-restore.sql" "$DBCTL_OPT/reaplicar-grants-pos-restore.sql"
    install -m 644 "$PASTA/db/sql/reaplicar-grants-pos-restore.sql" "$PASTA/scripts/deploy/producao/reaplicar-grants-pos-restore.sql"
  fi
  cat > /usr/local/bin/macuxi-setup <<'WRAP'
#!/usr/bin/env bash
set -euo pipefail
PROD=""
PREV=""
for a in "$@"; do
  if [ "$PREV" = "--produto" ]; then PROD="$a"; break; fi
  PREV="$a"
done
if [ "$PROD" = "erp" ] && [ -x /opt/macuxi-erp-dbctl/macuxi-setup.sh ]; then
  exec /opt/macuxi-erp-dbctl/macuxi-setup.sh "$@"
fi
if [ "$PROD" = "fdv" ] && [ -x /opt/macuxi-fdv-dbctl/macuxi-setup.sh ]; then
  exec /opt/macuxi-fdv-dbctl/macuxi-setup.sh "$@"
fi
if [ -x /opt/macuxi-erp-dbctl/macuxi-setup.sh ]; then
  exec /opt/macuxi-erp-dbctl/macuxi-setup.sh "$@"
fi
if [ -x /opt/macuxi-fdv-dbctl/macuxi-setup.sh ]; then
  exec /opt/macuxi-fdv-dbctl/macuxi-setup.sh "$@"
fi
echo "[macuxi-setup] nenhum produto instalado." >&2
exit 1
WRAP
  chmod 755 /usr/local/bin/macuxi-setup

  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    NODE_BIN="$(command -v node)"
    cat > /etc/systemd/system/macuxi-erp-dbctl.service <<UNIT
# Gerado por scripts/deploy/producao/instalar-pacote.sh do Macuxi ERP.
[Unit]
Description=Macuxi ERP: controlador local de banco e SMTP (Unix socket sem TCP)
After=docker.service network.target
ConditionPathExists=${DBCTL_OPT}/dbctl-servidor.mjs

[Service]
Type=simple
User=${USUARIO}
Group=${SOCK_GRP}
SupplementaryGroups=docker
RuntimeDirectory=macuxi-erp-dbctl macuxi-erp-dbctl/tmp
RuntimeDirectoryMode=0750
RuntimeDirectoryPreserve=yes
Environment=MACUXI_DBCTL_SOCKET=/run/macuxi-erp-dbctl/erp.sock
Environment=MACUXI_DBCTL_CONFIG_DIR=${CONFIG_DIR}
Environment=MACUXI_DBCTL_MASTER_KEY=${CHAVE_DBCTL}
Environment=MACUXIERP_DIR=${PASTA}
Environment=MACUXI_DBCTL_SCRIPTS_DIR=${PASTA}/scripts/deploy/producao
Environment=MACUXI_DBCTL_AUDIT=${DBCTL_LOG}/auditoria.jsonl
Environment=MACUXI_DBCTL_LOCK=${TRAVA_VM}
Environment=MACUXI_DBCTL_TMP=/run/macuxi-erp-dbctl/tmp
Environment=COMPOSE_FILE=compose.yml:compose.standalone.yml
ExecStart=${NODE_BIN} ${DBCTL_OPT}/dbctl-servidor.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT
    systemctl daemon-reload
    systemctl enable --now macuxi-erp-dbctl.service
    systemctl restart macuxi-erp-dbctl.service
    for _ in $(seq 1 20); do
      [ -S /run/macuxi-erp-dbctl/erp.sock ] && break
      sleep 0.5
    done
  fi
fi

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
    if [ "$EH_PRIMEIRA_INSTALACAO" -eq 0 ] && [ -s "$PASTA/banco.env" ] && [ -s "$PASTA/admin.env" ]; then
      log "aplicando migrações pendentes no banco do Macuxi ERP..."
      for t in 1 2 3; do
        if docker compose -f compose.yml -f compose.standalone.yml "${ENV_ARGS[@]}" --profile ferramentas run --rm --no-deps -T migrar; then
          break
        fi
        [ "$t" = 3 ] && { echo "[instalar] ERRO: migrações do Macuxi ERP falharam 3 vezes" >&2; exit 1; }
        log "migração falhou (tentativa $t); tentando novamente em 5 s..."
        sleep 5
      done
      log "reaplicando GRANTs idempotentes pós-migração (BD-02)..."
      docker compose -f compose.yml -f compose.standalone.yml "${ENV_ARGS[@]}" --profile ferramentas run --rm --no-deps -T migrar db/src/cli/reaplicar-grants.ts
    fi
    if [ "$EH_PRIMEIRA_INSTALACAO" -eq 1 ]; then
      MACUXI_MODO_SETUP=1 MACUXIERP_SETUP_DIR="$CONFIG_DIR/erp" \
        docker compose -f compose.yml -f compose.standalone.yml "${ENV_ARGS[@]}" up -d
    else
      MACUXI_MODO_SETUP=0 MACUXIERP_SETUP_DIR="$CONFIG_DIR/erp" \
        docker compose -f compose.yml -f compose.standalone.yml "${ENV_ARGS[@]}" up -d
    fi
    if [ "$MAIL_NO_PACOTE" -eq 1 ] && [ -f compose.mail.yml ] && [ -f banco.env ] && [ "$EH_PRIMEIRA_INSTALACAO" -eq 0 ]; then
      log "atualizando serviço satélite macuxierp-mail sem derrubar API/Web/Worker"
      MAIL_COMPOSE=(-f compose.mail.yml)
      if [ "${MACUXIERP_REDE_TUNEL_EXTERNA:-false}" != "true" ]; then
        cat > "$PASTA/compose.mail.standalone.yml" <<'MAILSA'
services:
  macuxierp-mail:
    ports:
      - '${MACUXIERP_HTTP_BIND:-127.0.0.1}:${MACUXIERP_MAIL_PORTA_HOST:-8300}:8200'
networks:
  tunel:
    external: false
    name: ${MACUXIERP_REDE_TUNEL:-macuxierp_tunel}
MAILSA
        chmod 644 "$PASTA/compose.mail.standalone.yml"
        MAIL_COMPOSE+=(-f compose.mail.standalone.yml)
      fi
      MAIL_ENV_ARGS=(--env-file .env --env-file gerados.env --env-file imagens.env)
      [ -f imagens.mail.env ] && MAIL_ENV_ARGS+=(--env-file imagens.mail.env)
      [ -f banco.env ] && MAIL_ENV_ARGS+=(--env-file banco.env)
      # Remove containers legados/anteriores antes de subir sob --project-name macuxierp-mail para evitar conflito na porta 8300 (3A-01).
      docker rm -f macuxierp-mail macuxierp-macuxierp-mail-1 macuxierp-mail-macuxierp-mail-1 2>/dev/null || true
      MACUXIERP_REDE_TUNEL="${MACUXIERP_REDE_TUNEL:-macuxierp_tunel}" \
        docker compose --project-name macuxierp-mail "${MAIL_COMPOSE[@]}" "${MAIL_ENV_ARGS[@]}" up -d --no-deps --force-recreate macuxierp-mail
    fi
  )
fi

if [ "$EH_PRIMEIRA_INSTALACAO" -eq 1 ]; then
  log "instalação inicial concluída em modo primeira_configuracao"
  SAIDA_CODIGO="$(bash "$PASTA/scripts/deploy/producao/macuxi-setup.sh" codigo --produto erp --config-dir "$CONFIG_DIR" --pasta-app "$PASTA")"
  [ "$(id -u)" -eq 0 ] && chown "$USUARIO:$SOCK_GRP" "$CONFIG_DIR/erp/setup-token.json" 2>/dev/null || true
  echo ""
  echo "====================================================================="
  echo "  Macuxi ERP pronto para primeira configuração"
  echo "  URL de acesso: ${URL_ACESSO%/}/primeira-configuracao"
  echo "  $SAIDA_CODIGO"
  echo "====================================================================="
  echo ""
else
  log "atualização concluída (setup-concluido.json preservado: primeira configuração NÃO reaberta)"
fi
