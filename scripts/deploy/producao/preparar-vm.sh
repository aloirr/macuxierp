#!/usr/bin/env bash
# Preparo do Macuxi ERP na VM de produção do FDV (T-0024, ADR 0003). IDEMPOTENTE e MÍNIMO: o workflow "producao — publicar"
# roda a cada publicação e só cria o que falta.
#
#   sudo bash preparar-vm.sh [usuario-de-deploy]      (padrão: o usuário que chamou o sudo)
#   bash preparar-vm.sh --conferir-banco              (SÓ LEITURA, como o usuário de deploy: banco.sh --so-conferir)
#
# A VM é do FDV, já preparada pelo preparar-vm.sh dele (Docker, Compose, fuso, sshd, fail2ban, atualizações automáticas,
# daemon.json com a rotação de log e as faixas de rede). Este script NÃO mexe em nada disso e NUNCA reinicia o Docker
# (derrubaria o FDV). Só:
#   1. confere root, o usuário de deploy e o docker compose;
#   2. /opt/macuxierp (dono o usuário, 750) e /opt/macuxierp/certs;
#   3. /var/lock/macuxi-producao-vm.lock (grupo docker, 660): a trava compartilhada com o FDV (ADR 0003, item 2);
#   4. arquivos de ambiente: ambiente-vm.sh (lista em env.modelo);
#   5. confere a rede do túnel do FDV (só aviso: o implantar.sh é que falha sem ela);
#   6. alerta de saúde: /opt/macuxierp/alerta-saude.sh e o timer macuxierp-alerta.timer (5 min, como o usuário de deploy).
#      Nomes próprios: os macuxi-* do FDV não são tocados;
#   7. imprime o roteiro do banco (criado pelo banco.sh no implantar.sh, sem superusuário). Este script não roda SQL.
# Quem grava cada arquivo: env.modelo. O workflow entra com PROD_SSH_KEY, PROD_HOST e PROD_USER e, depois deste script,
# grava o email.env com os PROD_SMTP_* (email-env.sh, T-0076).
set -euo pipefail
ORIGEM="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=comum.sh
source "$ORIGEM/comum.sh"
PASTA=/opt/macuxierp
TRAVA=/var/lock/macuxi-producao-vm.lock
log() { echo "[preparar-vm] $*"; }

# ---------- conferência do banco (só leitura; o mesmo caminho do banco.sh do implantar) ----------
if [ "${1:-}" = "--conferir-banco" ]; then
  for f in admin.env banco.env; do
    [ -s "$PASTA/$f" ] || { echo "[preparar-vm] $PASTA/$f ausente: o sudo bash preparar-vm.sh copia do /opt/macuxi; nada a conferir ainda" >&2; exit 1; }
  done
  MACUXIERP_DIR="$PASTA" exec bash "$ORIGEM/banco.sh" --so-conferir
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "[preparar-vm] rode com sudo" >&2
  exit 1
fi

USUARIO="${1:-${SUDO_USER:-}}"
if [ -z "$USUARIO" ] || ! id "$USUARIO" >/dev/null 2>&1; then
  echo "[preparar-vm] usuário de deploy '${USUARIO}' não existe (sudo bash preparar-vm.sh <usuario>)" >&2
  exit 1
fi

# ---------- 1. Docker e Compose (do FDV) ----------
if ! docker compose version >/dev/null 2>&1; then
  echo "[preparar-vm] docker compose ausente: a VM do FDV deve estar preparada antes (preparar-vm.sh do FDV); nada foi feito" >&2
  exit 1
fi
if ! id -nG "$USUARIO" | tr ' ' '\n' | grep -qx docker; then
  echo "[preparar-vm] $USUARIO fora do grupo docker: a VM do FDV deve estar preparada antes; nada foi feito" >&2
  exit 1
fi
command -v openssl >/dev/null 2>&1 || { echo "[preparar-vm] openssl ausente (vem com o preparo do FDV)" >&2; exit 1; }
command -v flock >/dev/null 2>&1 || { echo "[preparar-vm] flock ausente (pacote util-linux)" >&2; exit 1; }

# ---------- 1-B. espaço livre em disco (evita ENOSPC com imagens Docker/apt/journal antigos) ----------
livre_mib="$(df -Pm / | awk 'NR==2 {print $4}')"
if [ "${livre_mib:-0}" -lt 3072 ]; then
  log "espaço livre em / baixo (${livre_mib:-0} MiB < 3072 MiB): limpando cache apt, journal >100M e imagens Docker ociosas"
  apt-get clean -qq 2>/dev/null || true
  journalctl --vacuum-size=100M >/dev/null 2>&1 || true
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -a -f --filter "label=org.opencontainers.image.source=https://github.com/aloirr/macuxierp" >/dev/null 2>&1 || true
  docker image prune -a -f --filter "until=48h" >/dev/null 2>&1 || true
  livre_mib="$(df -Pm / | awk 'NR==2 {print $4}')"
  if [ "${livre_mib:-0}" -lt 1536 ]; then
    docker image prune -a -f --filter "until=1h" >/dev/null 2>&1 || true
    livre_mib="$(df -Pm / | awk 'NR==2 {print $4}')"
  fi
  log "espaço livre em / após limpeza: ${livre_mib:-0} MiB"
fi

# ---------- 2. pastas ----------
install -d -m 750 -o "$USUARIO" -g "$USUARIO" "$PASTA"
# certs/: só a CA pública do DBaaS (644), lida pelo usuário node dos contêineres pelo volume ./certs:/certs:ro
install -d -m 755 -o "$USUARIO" -g "$USUARIO" "$PASTA/certs"

# ---------- 3. trava compartilhada com o FDV ----------
if [ ! -e "$TRAVA" ]; then
  install -m 660 -o root -g docker /dev/null "$TRAVA"
  log "trava $TRAVA criada (grupo docker, 660)"
else
  # se o FDV criou antes com outro modo, só garante que o grupo docker escreve (sem trocar o dono)
  [ "$(stat -c %G "$TRAVA")" = docker ] || chgrp docker "$TRAVA"
  chmod g+rw "$TRAVA"
fi

# ---------- 3-B. pré-requisitos do controlador macuxi-erp-dbctl (Node.js 22 LTS, pg-client, chave isolada) ----------
# Roda ANTES do ambiente-vm.sh porque, se o cofre /etc/macuxi/erp/banco-gerenciado.env.enc já existir, o
# ambiente-vm.sh aciona dbctl-materializar.sh (precisa de node e da chave /etc/macuxi/erp/dbctl-master.key).
# 100% idempotente e NUNCA reinicia o Docker.
node_major=0
if command -v node >/dev/null 2>&1; then
  node_major="$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
  [[ "$node_major" =~ ^[0-9]+$ ]] || node_major=0
fi
if [ "$node_major" -lt 20 ]; then
  log "dbctl: instalando Node.js 22 LTS via NodeSource (versão atual: ${node_major})"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q --no-install-recommends ca-certificates curl gnupg
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  chmod 644 /etc/apt/keyrings/nodesource.gpg
  printf 'deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main\n' \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -q
  apt-get install -y -q --no-install-recommends nodejs
fi
NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "[preparar-vm] node ausente no host após instalação do Node.js 22 LTS" >&2
  exit 1
fi
node_major="$("$NODE_BIN" -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
if ! [[ "$node_major" =~ ^[0-9]+$ ]] || [ "$node_major" -lt 20 ]; then
  echo "[preparar-vm] versão do Node.js insuficiente em $NODE_BIN (major=${node_major}, mínimo 20)" >&2
  exit 1
fi
log "dbctl: node pronto em $NODE_BIN ($("$NODE_BIN" -v))"

if ! command -v psql >/dev/null 2>&1 || ! command -v pg_dump >/dev/null 2>&1 || ! command -v pg_restore >/dev/null 2>&1; then
  log "dbctl: instalando postgresql-client-16 (fallback postgresql-client) para psql, pg_dump e pg_restore"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  if ! (apt-cache show postgresql-client-16 >/dev/null 2>&1 && apt-get install -y -q --no-install-recommends postgresql-client-16); then
    apt-get install -y -q --no-install-recommends postgresql-client
  fi
fi
for pg_bin in psql pg_dump pg_restore; do
  if ! command -v "$pg_bin" >/dev/null 2>&1; then
    echo "[preparar-vm] $pg_bin ausente no host após instalação do postgresql-client" >&2
    exit 1
  fi
done
log "dbctl: $(psql --version)"

DBCTL_ETC=/etc/macuxi
DBCTL_ERP_ETC="$DBCTL_ETC/erp"
DBCTL_KEY="$DBCTL_ERP_ETC/dbctl-master.key"
DBCTL_KEY_LEGADA="$DBCTL_ETC/dbctl-master.key"
DBCTL_OPT=/opt/macuxi-erp-dbctl
DBCTL_LOG=/var/log/macuxi-erp-dbctl
DBCTL_SOCK=/run/macuxi-erp-dbctl/erp.sock

install -d -m 750 -o "$USUARIO" -g "$USUARIO" "$DBCTL_ETC" "$DBCTL_ERP_ETC" "$DBCTL_LOG"
install -d -m 755 -o root -g root "$DBCTL_OPT"
if [ ! -s "$DBCTL_KEY" ]; then
  if [ -s "$DBCTL_KEY_LEGADA" ]; then
    cp -p "$DBCTL_KEY_LEGADA" "$DBCTL_KEY"
    chown "$USUARIO:$USUARIO" "$DBCTL_KEY"
    chmod 600 "$DBCTL_KEY"
    log "dbctl: chave mestra migrada de $DBCTL_KEY_LEGADA para $DBCTL_KEY (0600)"
  else
    (
      umask 077
      openssl rand -hex 32 > "$DBCTL_KEY"
    )
    chown "$USUARIO:$USUARIO" "$DBCTL_KEY"
    chmod 600 "$DBCTL_KEY"
    log "dbctl: chave mestra gerada em $DBCTL_KEY (0600)"
  fi
else
  chown "$USUARIO:$USUARIO" "$DBCTL_KEY"
  chmod 600 "$DBCTL_KEY"
fi

# ---------- 4. arquivos de ambiente (gerados, chaves do .env e configuração do FDV) ----------
bash "$ORIGEM/ambiente-vm.sh" "$USUARIO"

# ---------- 5. rede do túnel do FDV ----------
REDE_TUNEL="$(rede_tunel "$PASTA")"
if docker network inspect "$REDE_TUNEL" >/dev/null 2>&1; then
  log "rede do túnel do FDV: $REDE_TUNEL"
else
  echo "::warning::rede do túnel do FDV '$REDE_TUNEL' não existe (FDV fora do ar ou outro nome: MACUXIERP_REDE_TUNEL no .env)"
fi

# ---------- 6. alerta de saúde ----------
gravar_unidade() { # caminho conteúdo: grava só se mudou; devolve 0 se gravou
  if [ "$(cat "$1" 2>/dev/null)" != "$2" ]; then
    printf '%s\n' "$2" > "$1"; chmod 644 "$1"; return 0
  fi
  return 1
}
if [ -f "$ORIGEM/alerta-saude.sh" ]; then
  if ! cmp -s "$ORIGEM/alerta-saude.sh" "$PASTA/alerta-saude.sh" 2>/dev/null; then
    install -m 755 -o root -g root "$ORIGEM/alerta-saude.sh" "$PASTA/alerta-saude.sh"
    log "alerta: $PASTA/alerta-saude.sh atualizado"
  fi
else
  echo "::warning::alerta: $ORIGEM/alerta-saude.sh ausente (o workflow copia junto)"
fi
mudou=0
gravar_unidade /etc/systemd/system/macuxierp-alerta.service "# Gerado por scripts/deploy/producao/preparar-vm.sh do Macuxi ERP (T-0024). Não edite à mão.
[Unit]
Description=Macuxi ERP producao: alerta de saude (/v1/saude de dentro do conteiner da api)
ConditionPathExists=$PASTA/alerta-saude.sh

[Service]
Type=oneshot
User=$USUARIO
Group=$USUARIO
Environment=MACUXIERP_ALERTA_ENV=$PASTA/alerta.env
Environment=MACUXIERP_ALERTA_ESTADO=$PASTA/.alerta.estado
ExecStart=$PASTA/alerta-saude.sh
TimeoutStartSec=60" && mudou=1
gravar_unidade /etc/systemd/system/macuxierp-alerta.timer "# Gerado por scripts/deploy/producao/preparar-vm.sh do Macuxi ERP (T-0024). Não edite à mão.
[Unit]
Description=Macuxi ERP producao: alerta de saude a cada 5 minutos

[Timer]
OnBootSec=4min
OnUnitActiveSec=5min
AccuracySec=30s

[Install]
WantedBy=timers.target" && mudou=1
if [ "$mudou" = 1 ]; then
  systemctl daemon-reload || echo "::warning::systemctl daemon-reload falhou"
  log "alerta: unidades gravadas"
fi
if ! systemctl is-enabled --quiet macuxierp-alerta.timer || ! systemctl is-active --quiet macuxierp-alerta.timer; then
  systemctl enable --now macuxierp-alerta.timer >/dev/null 2>&1 \
    && log "macuxierp-alerta.timer ligado" \
    || echo "::warning::não consegui ligar o macuxierp-alerta.timer (systemctl status macuxierp-alerta.timer)"
elif [ "$mudou" = 1 ]; then
  systemctl restart macuxierp-alerta.timer || echo "::warning::restart do macuxierp-alerta.timer falhou"
fi

# ---------- 6-B. controlador local macuxi-erp-dbctl (ADR 0028, RN-BD-02..04, isolamento ERP/FDV) ----------
falhar_dbctl() {
  echo "[preparar-vm] ERRO (macuxi-erp-dbctl): $1" >&2
  systemctl status macuxi-erp-dbctl.service --no-pager >&2 || true
  journalctl -u macuxi-erp-dbctl.service -n 40 --no-pager >&2 || true
  exit 1
}

# Grupo com GID 1000 para o usuário `node` (UID 1000 / GID 1000) do contêiner macuxierp-api ler/escrever o socket 0660
dbctl_mudou=0
SOCK_GRP="$(getent group 1000 | cut -d: -f1 || true)"
if [ -z "$SOCK_GRP" ]; then
  groupadd -g 1000 macuxi-erp-sock
  SOCK_GRP=macuxi-erp-sock
  dbctl_mudou=1
  log "dbctl: grupo $SOCK_GRP (GID 1000) criado para o socket do contêiner macuxierp-api"
fi
if ! id -nG "$USUARIO" | tr ' ' '\n' | grep -qx "$SOCK_GRP"; then
  usermod -aG "$SOCK_GRP" "$USUARIO"
  dbctl_mudou=1
  log "dbctl: usuário $USUARIO adicionado ao grupo $SOCK_GRP (GID 1000)"
fi

# Desabilita e remove a unit legada (evita colisão com o FDV na mesma VM)
if [ -f /etc/systemd/system/macuxi-dbctl.service ]; then
  systemctl disable --now macuxi-dbctl.service >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/macuxi-dbctl.service
  dbctl_mudou=1
  log "dbctl: unidade legada macuxi-dbctl.service desabilitada e removida"
fi

for arq in dbctl-servidor.mjs dbctl-cripto.mjs dbctl-validar.mjs dbctl-materializar.sh; do
  if [ -f "$ORIGEM/$arq" ]; then
    if ! cmp -s "$ORIGEM/$arq" "$DBCTL_OPT/$arq" 2>/dev/null; then
      install -m 755 -o root -g root "$ORIGEM/$arq" "$DBCTL_OPT/$arq"
      dbctl_mudou=1
    fi
  else
    falhar_dbctl "arquivo obrigatório $ORIGEM/$arq ausente"
  fi
done
GRANTS_SQL_ORIG=""
if [ -f "$ORIGEM/reaplicar-grants-pos-restore.sql" ]; then
  GRANTS_SQL_ORIG="$ORIGEM/reaplicar-grants-pos-restore.sql"
elif [ -f "$ORIGEM/../../../db/sql/reaplicar-grants-pos-restore.sql" ]; then
  GRANTS_SQL_ORIG="$ORIGEM/../../../db/sql/reaplicar-grants-pos-restore.sql"
fi
if [ -n "$GRANTS_SQL_ORIG" ]; then
  if ! cmp -s "$GRANTS_SQL_ORIG" "$DBCTL_OPT/reaplicar-grants-pos-restore.sql" 2>/dev/null; then
    install -m 644 -o root -g root "$GRANTS_SQL_ORIG" "$DBCTL_OPT/reaplicar-grants-pos-restore.sql"
    dbctl_mudou=1
  fi
fi
gravar_unidade /etc/systemd/system/macuxi-erp-dbctl.service "# Gerado por scripts/deploy/producao/preparar-vm.sh do Macuxi ERP (ADR 0028). Não edite à mão.
[Unit]
Description=Macuxi ERP: controlador local de banco gerenciado (Unix socket sem TCP)
After=docker.service network.target
ConditionPathExists=$DBCTL_OPT/dbctl-servidor.mjs

[Service]
Type=simple
User=$USUARIO
Group=$SOCK_GRP
SupplementaryGroups=docker
RuntimeDirectory=macuxi-erp-dbctl macuxi-erp-dbctl/tmp
RuntimeDirectoryMode=0750
Environment=MACUXI_DBCTL_SOCKET=$DBCTL_SOCK
Environment=MACUXI_DBCTL_CONFIG_DIR=$DBCTL_ETC
Environment=MACUXI_DBCTL_MASTER_KEY=$DBCTL_KEY
Environment=MACUXIERP_DIR=$PASTA
Environment=MACUXI_DBCTL_SCRIPTS_DIR=$ORIGEM
Environment=MACUXI_DBCTL_AUDIT=$DBCTL_LOG/auditoria.jsonl
Environment=MACUXI_DBCTL_LOCK=$TRAVA
Environment=MACUXI_DBCTL_TMP=/run/macuxi-erp-dbctl/tmp
ExecStart=$NODE_BIN $DBCTL_OPT/dbctl-servidor.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=$DBCTL_ERP_ETC $PASTA $TRAVA $DBCTL_LOG /run/macuxi-erp-dbctl
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK

[Install]
WantedBy=multi-user.target" && dbctl_mudou=1
if [ "$dbctl_mudou" = 1 ]; then
  systemctl daemon-reload || falhar_dbctl "systemctl daemon-reload falhou"
fi
if ! systemctl is-enabled --quiet macuxi-erp-dbctl.service || ! systemctl is-active --quiet macuxi-erp-dbctl.service; then
  systemctl enable --now macuxi-erp-dbctl.service || falhar_dbctl "não consegui ligar o macuxi-erp-dbctl.service"
elif [ "$dbctl_mudou" = 1 ]; then
  systemctl restart macuxi-erp-dbctl.service || falhar_dbctl "restart do macuxi-erp-dbctl.service falhou"
fi

# Aguarda até 10 s o socket aparecer, confere serviço ativo, GID 1000 e sonda JSON status real
sock_pronto=0
for _ in $(seq 1 20); do
  if [ -S "$DBCTL_SOCK" ] && systemctl is-active --quiet macuxi-erp-dbctl.service; then
    sock_pronto=1
    break
  fi
  sleep 0.5
done
[ "$sock_pronto" = 1 ] || falhar_dbctl "socket $DBCTL_SOCK não apareceu em 10 s ou serviço inativo"
systemctl is-active --quiet macuxi-erp-dbctl.service || falhar_dbctl "macuxi-erp-dbctl.service não está ativo"
sock_gid="$(stat -c '%g' "$DBCTL_SOCK" 2>/dev/null || echo '')"
[ "$sock_gid" = "1000" ] || falhar_dbctl "socket $DBCTL_SOCK com GID '${sock_gid}' (esperado 1000 para o usuário node do contêiner macuxierp-api)"

if ! DBCTL_SOCK="$DBCTL_SOCK" "$NODE_BIN" -e '
  const net = require("node:net");
  const sock = process.env.DBCTL_SOCK;
  const c = net.createConnection(sock);
  let buf = "";
  const t = setTimeout(() => { console.error("timeout no status do macuxi-erp-dbctl"); process.exit(1); }, 5000);
  c.once("connect", () => c.write(JSON.stringify({ verbo: "status", request_id: "preparar-vm" }) + "\n"));
  c.on("data", (d) => {
    buf += d.toString("utf8");
    const nl = buf.indexOf("\n");
    if (nl === -1) return;
    clearTimeout(t);
    c.destroy();
    try {
      const r = JSON.parse(buf.slice(0, nl));
      if (r && r.ok === true) process.exit(0);
      console.error("resposta inesperada do macuxi-erp-dbctl:", JSON.stringify({ ok: r && r.ok, codigo: r && r.codigo }));
    } catch {
      console.error("JSON inválido do macuxi-erp-dbctl");
    }
    process.exit(1);
  });
  c.once("error", (e) => { clearTimeout(t); console.error("erro no socket:", e.code || e.message); process.exit(1); });
'; then
  falhar_dbctl "sonda JSON status em $DBCTL_SOCK falhou"
fi
log "macuxi-erp-dbctl.service ativo e respondendo status em $DBCTL_SOCK (grupo $SOCK_GRP, GID 1000)"

log "pronto: $PASTA (dono $USUARIO), trava $TRAVA, compose $(docker compose version --short)"

# ---------- 7. roteiro do banco (nada é executado aqui; sem senha em argv ou log) ----------
conferir="bash ~/macuxierp-deploy/preparar-vm.sh --conferir-banco   (só leitura, como $USUARIO)"
cat <<ROTEIRO
[preparar-vm] banco do ERP no DBaaS do FDV, sem superusuário:
  1. o admin do DBaaS (o mesmo do FDV: /opt/macuxi/admin.env → admin.env) precisa de CREATEDB e CREATEROLE, NOSUPERUSER;
  2. o banco.sh, chamado pelo implantar.sh, cria o banco macuxierp se faltar, aplica as migrações (a 0001 cria
     macuxierp_app, macuxierp_worker e macuxierp_leitura) e aplica as senhas do gerados.env por verificador SCRAM;
  3. conferir: $conferir
     ou, no psql como o admin: SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname LIKE 'macuxierp_%';
ROTEIRO
