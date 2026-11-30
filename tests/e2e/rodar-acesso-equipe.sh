#!/usr/bin/env bash
# T-0140-B (testes): e2e do menu Acesso do /config pela TELA com a API REAL (Administrador, Consulta de equipe e identidade
# de empresa), em 1366 px. Pré-requisito: Postgres local de pé (`eval "$(bash db/scripts/pg-local.sh --subir)"`). Sem Docker.
# Uso: bash tests/e2e/rodar-acesso-equipe.sh [pasta dos prints]   (portas: API 3214, web 3114)
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
# shellcheck source=tests/e2e/apoio-e2e.sh
source "$RAIZ/tests/e2e/apoio-e2e.sh"
trap encerrar_e2e EXIT
cd "$RAIZ"
rodar_roteiro_dev tests/e2e/api-acesso-equipe.ts tests/e2e/acesso-equipe.mjs "${PORTA_API:-3214}" "${PORTA_WEB:-3114}" "${1:-$TMP/prints}"
