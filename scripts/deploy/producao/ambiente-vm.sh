#!/usr/bin/env bash
# Arquivos de ambiente da produção do Macuxi ERP na VM (T-0024, ADR 0003; deploy automatizado, R-20261122-021030).
# Chamado pelo preparar-vm.sh (como root, a cada publicação). IDEMPOTENTE, nada em log além de nomes e caminhos:
#
#   bash ambiente-vm.sh <usuario-de-deploy>
#
#   1. gerados.env: senhas dos papéis, segredo do JWT, prova do BFF (MACUXIERP_SEGREDO_BFF, T-0050) e o pepper da
#      entrada (MACUXIERP_PEPPER_ENTRADA, ADR 0014, emenda de 26/11), gerados UMA vez (openssl rand), cada um só se
#      faltar; nunca regenerados;
#   2. .env: criado se faltar; MACUXIERP_CHAVE_A1, MACUXIERP_CHAVE_INTEGRACAO, MACUXIERP_CHAVE_TOTP e MACUXIERP_CHAVE_MAIL
#      geradas (openssl rand -hex 32) SÓ se faltarem ou estiverem vazias. Valor presente NUNCA é trocado (perder chave de cofre é irreversível);
#   3. banco.env, admin.env e segredos.env: copiados a cada publicação da configuração de produção do FDV, na mesma VM
#      (/opt/macuxi/{banco,admin,segredos}.env), SÓ com as variáveis de nome conhecido; a CA do DBaaS
#      (/opt/macuxi/certs/dbaas-ca.pem, opcional) vai para certs/ com 644. /opt/macuxi é SÓ LIDO (ADR 0003, item 3);
#   4. todos os *.env da pasta: dono o usuário de deploy, modo 600.
# Sentinela (.chaves-geradas, 600): o nome de cada segredo já gerado nesta VM. Se um segredo que consta nela SUMIR do
# gerados.env ou do .env, o script PARA a publicação e não gera outro: uma chave nova em silêncio quebraria o que foi
# cifrado ou assinado com a antiga (credenciais do FDV, A1, chaves da /entrada/v1, sessões). Para trocar uma chave de
# propósito: apague a linha dela no arquivo de ambiente E na sentinela, e publique.
# email.env não é gravado aqui: vem dos secrets PROD_SMTP_* pelo producao-publicar.yml (email-env.sh, T-0076), logo depois
# deste script; o passo 4 o deixa 600 nas publicações seguintes. alerta.env não é gravado (webhook desligado; o
# alerta-saude.sh aceita a falta). Lista dos arquivos e das variáveis: env.modelo.
# MACUXIERP_DIR e MACUXI_FDV_DIR trocam as pastas SÓ para teste (o sudo do workflow não os repassa).
set -euo pipefail
set +x
ORIGEM="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=comum.sh
source "$ORIGEM/comum.sh"
PASTA="${MACUXIERP_DIR:-/opt/macuxierp}"
FDV="${MACUXI_FDV_DIR:-/opt/macuxi}"
log() { echo "[ambiente-vm] $*"; }
erro() { echo "[ambiente-vm] $*" >&2; exit 1; }

USUARIO="${1:-}"
[ -n "$USUARIO" ] && id "$USUARIO" >/dev/null 2>&1 || erro "usuário de deploy '${USUARIO}' não existe (bash ambiente-vm.sh <usuario>)"
[ -d "$PASTA" ] || erro "$PASTA ausente: o preparar-vm.sh cria antes"
command -v openssl >/dev/null 2>&1 || erro "openssl ausente"
umask 077

dono_600() { chown "$USUARIO:$USUARIO" "$1"; chmod 600 "$1"; }

# ---------- 0. sentinela dos segredos gerados ----------
SENTINELA="$PASTA/.chaves-geradas"
[ -f "$SENTINELA" ] || : > "$SENTINELA"
dono_600 "$SENTINELA"
ja_gerada() { grep -qx "$1" "$SENTINELA"; }
marcar_gerada() { ja_gerada "$1" || printf '%s\n' "$1" >> "$SENTINELA"; }
sumiu() { # nome arquivo: o segredo já foi gerado e não está mais lá → para tudo, sem gerar outro
  erro "$1 já foi gerada nesta VM ($SENTINELA) e sumiu de $2: a publicação parou para não gerar outra, que quebraria os dados cifrados com a antiga. Restaure o valor do cofre; para trocar de propósito, apague a linha de $1 também na sentinela."
}

# ---------- 1. gerados.env ----------
GERADOS="$PASTA/gerados.env"
[ -f "$GERADOS" ] || : > "$GERADOS"
acrescentar() { # nome valor: só se a variável ainda não existir (nunca regenera)
  if grep -q "^$1=" "$GERADOS"; then marcar_gerada "$1"; return 0; fi
  ja_gerada "$1" && sumiu "$1" "$GERADOS"
  printf '%s=%s\n' "$1" "$2" >> "$GERADOS"; marcar_gerada "$1"; log "gerado $1 (gerados.env)"
}
acrescentar MACUXIERP_SENHA_APP "$(openssl rand -hex 32)"
acrescentar MACUXIERP_SENHA_WORKER "$(openssl rand -hex 32)"
acrescentar MACUXIERP_SENHA_LEITURA "$(openssl rand -hex 32)"
acrescentar MACUXIERP_SENHA_MAIL "$(openssl rand -hex 32)"
acrescentar MACUXIERP_JWT_SEGREDO "$(openssl rand -hex 48)"
acrescentar MACUXIERP_SEGREDO_BFF "$(openssl rand -hex 32)"
acrescentar MACUXIERP_PEPPER_ENTRADA "$(openssl rand -hex 32)"
dono_600 "$GERADOS"

# ---------- 2. .env: chaves mestras ----------
ENVF="$PASTA/.env"
if [ ! -f "$ENVF" ]; then
  printf '# Gerado pelo preparar-vm.sh (ambiente-vm.sh) do Macuxi ERP. Lista das variáveis: env.modelo.\n' > "$ENVF"
  log "criado $ENVF"
fi
dono_600 "$ENVF"
chave_se_faltar() { # nome: gera só se ausente ou vazia; presente (válida ou não) nunca é tocada
  local nome="$1"
  if [ -n "$(valor_env "$ENVF" "$nome")" ]; then marcar_gerada "$nome"; return 0; fi
  ja_gerada "$nome" && sumiu "$nome" "$ENVF"
  # linhas "NOME=" vazias saem (senão o compose leria a vazia ou a duplicada); valor presente nunca chega aqui
  grep -vE "^$nome=[\"' "$'\r'"]*$" "$ENVF" > "$ENVF.tmp" || :
  [ -n "$(valor_env "$ENVF.tmp" "$nome")" ] && { rm -f "$ENVF.tmp"; return 0; }
  printf '%s=%s\n' "$nome" "$(openssl rand -hex 32)" >> "$ENVF.tmp"
  dono_600 "$ENVF.tmp"
  mv -f "$ENVF.tmp" "$ENVF"
  marcar_gerada "$nome"
  log "gerado $nome (.env)"
}
chave_se_faltar MACUXIERP_CHAVE_A1
chave_se_faltar MACUXIERP_CHAVE_INTEGRACAO
chave_se_faltar MACUXIERP_CHAVE_TOTP
chave_se_faltar MACUXIERP_CHAVE_MAIL
chave_se_faltar MACUXIERP_CHAVE_IA
# Interruptor (não é segredo, fora da sentinela): grava o padrão só se ausente; o valor que o operador pôs nunca é trocado.
interruptor_se_faltar() { # nome padrão
  [ -n "$(valor_env "$ENVF" "$1")" ] && return 0
  grep -vE "^$1=[\"' "$'\r'"]*$" "$ENVF" > "$ENVF.tmp" || :
  printf '%s=%s\n' "$1" "$2" >> "$ENVF.tmp"
  dono_600 "$ENVF.tmp"
  mv -f "$ENVF.tmp" "$ENVF"
  log "gravado $1=$2 (.env)"
}
interruptor_se_faltar MACUXIERP_COMPLETAR_PRAZO_MEDIO ligado

# ---------- 3. banco (cofre do Superadmin prevalece sobre /opt/macuxi; ADR 0028, RN-BD-12) + S3 opcional do FDV ----------
copiar_do_fdv() { # arquivo "NOME1|NOME2" "obrigatórios separados por espaço"
  local arq="$1" nomes="$2" obrig="$3" origem="$FDV/$1" destino="$PASTA/$1" n
  if [ ! -f "$origem" ]; then
    log "$origem ausente: prosseguindo em modo standalone (sem herdar $arq do FDV)"
    return 1
  fi
  [ -r "$origem" ] || erro "$origem sem permissão de leitura: nada foi publicado"
  grep -E "^($nomes)=" "$origem" | tr -d '\r' > "$destino.tmp" || :
  for n in $obrig; do
    [ -n "$(valor_env "$destino.tmp" "$n")" ] || { rm -f "$destino.tmp"; erro "$origem sem $n: nada foi publicado"; }
  done
  dono_600 "$destino.tmp"
  mv -f "$destino.tmp" "$destino"
  log "$arq copiado de $origem"
  return 0
}

DBCTL_DIR="${MACUXI_DBCTL_DIR:-/etc/macuxi}"
DBCTL_ENC="$DBCTL_DIR/erp/banco-gerenciado.env.enc"
install -d -m 755 -o "$USUARIO" -g "$USUARIO" "$PASTA/certs"

if [ -s "$DBCTL_ENC" ]; then
  MATERIALIZAR="${MACUXI_DBCTL_MATERIALIZAR:-/opt/macuxi-erp-dbctl/dbctl-materializar.sh}"
  [ -x "$MATERIALIZAR" ] || MATERIALIZAR="$ORIGEM/dbctl-materializar.sh"
  [ -f "$MATERIALIZAR" ] || erro "dbctl-materializar.sh ausente com $DBCTL_ENC presente: nada foi publicado"
  MACUXIERP_DIR="$PASTA" MACUXI_DBCTL_DIR="$DBCTL_DIR" bash "$MATERIALIZAR" "$USUARIO"
  log "banco gerenciado pelo Superadmin ($DBCTL_ENC): banco.env, admin.env e CA do FDV ignorados"
else
  if copiar_do_fdv banco.env 'MACUXI_PG_HOST|MACUXI_PG_PORTA' 'MACUXI_PG_HOST'; then
    porta="$(valor_env "$PASTA/banco.env" MACUXI_PG_PORTA)"
    [ -z "$porta" ] || [[ "$porta" =~ ^[0-9]{1,5}$ ]] || erro "$FDV/banco.env com MACUXI_PG_PORTA fora do formato (só dígitos)"
  elif [ ! -f "$PASTA/banco.env" ]; then
    : > "$PASTA/banco.env"
    dono_600 "$PASTA/banco.env"
    log "banco.env inicializado vazio (modo primeira configuração)"
  fi

  if copiar_do_fdv admin.env 'MACUXI_PG_ADMIN_USUARIO|MACUXI_PG_ADMIN_SENHA' 'MACUXI_PG_ADMIN_USUARIO MACUXI_PG_ADMIN_SENHA'; then
    [[ "$(valor_env "$PASTA/admin.env" MACUXI_PG_ADMIN_USUARIO)" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] \
      || erro "$FDV/admin.env com MACUXI_PG_ADMIN_USUARIO fora do formato (identificador do PostgreSQL)"
  fi

  # CA do DBaaS: pública (644), opcional como no FDV; sem ela o implantar.sh usa TLS sem conferir o certificado
  if [ -s "$FDV/certs/dbaas-ca.pem" ]; then
    if ! cmp -s "$FDV/certs/dbaas-ca.pem" "$PASTA/certs/dbaas-ca.pem"; then
      install -m 644 -o "$USUARIO" -g "$USUARIO" "$FDV/certs/dbaas-ca.pem" "$PASTA/certs/dbaas-ca.pem"
      log "CA do DBaaS copiada de $FDV/certs/dbaas-ca.pem (TLS verify-full)"
    else
      chown "$USUARIO:$USUARIO" "$PASTA/certs/dbaas-ca.pem"; chmod 644 "$PASTA/certs/dbaas-ca.pem"
    fi
  elif [ -f "$PASTA/certs/dbaas-ca.pem" ] && [ -d "$FDV" ]; then
    rm -f "$PASTA/certs/dbaas-ca.pem"
    echo "::warning::$FDV/certs/dbaas-ca.pem ausente: TLS com o DBaaS sem conferir o certificado"
  fi
fi

# S3: opcional; copiado do FDV somente se o arquivo existir
copiar_do_fdv segredos.env 'MACUXI_S3_CHAVE_ID|MACUXI_S3_SEGREDO' '' || true

# ---------- 4. demais *.env (imagens.env...): dono o usuário de deploy, 600 ----------
for f in "$PASTA"/.env "$PASTA"/*.env; do
  if [ -f "$f" ]; then dono_600 "$f"; fi
done
log "pronto: arquivos de ambiente de $PASTA (600, dono $USUARIO)"
