#!/usr/bin/env bash
# v0.3.33 (e2e das telas fiscais no liberar, decisão 137 A): Regras fiscais do BKO (criar, editar, excluir com If-Match e
# aplicar do catálogo) com as telas reais (next dev) e a API real (tests/e2e/api-regras-fiscais.ts, banco efêmero, sem dublê).
# Pré-requisito: Postgres local de pé (`eval "$(bash db/scripts/pg-local.sh --subir)"`). Sem Docker, sem rede.
# Uso: bash tests/e2e/rodar-regras-fiscais.sh [pasta dos prints]   (portas: API 3206, web 3106)
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
# shellcheck source=tests/e2e/apoio-e2e.sh
source "$RAIZ/tests/e2e/apoio-e2e.sh"
trap encerrar_e2e EXIT
cd "$RAIZ"
rodar_roteiro_dev tests/e2e/api-regras-fiscais.ts tests/e2e/regras-fiscais.mjs "${PORTA_API:-3206}" "${PORTA_WEB:-3106}" "${1:-$TMP/prints}"
