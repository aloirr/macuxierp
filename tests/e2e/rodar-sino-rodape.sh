#!/usr/bin/env bash
# T-0153: e2e do sino de notificações e do rodapé legal do BKO (RN-CORE-48 a 51), em duas rodadas: sem os links legais
# configurados (T-0154: os links apontam para /termos e /privacidade, as páginas públicas do BKO) e com MACUXI_URL_TERMOS_USO e
# MACUXI_URL_PRIVACIDADE (os dois links, com o endereço da configuração). O next dev herda o ambiente de cada rodada;
# MACUXI_VERSAO fixa a versão do rodapé (apps/web/next.config.ts), para não depender das tags do clone.
# Pré-requisito: Postgres local de pé (`eval "$(bash db/scripts/pg-local.sh --subir)"`). Sem Docker, sem rede.
# Uso: bash tests/e2e/rodar-sino-rodape.sh [pasta dos prints]   (portas: API 3215/3216, web 3115/3116)
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
SAIDA="${1:-}"
cd "$RAIZ"

# rodada <porta API> <porta web> <nome>: um par API + web, encerrado no fim da própria rodada (subshell).
rodada() (
  TMP="$(mktemp -d)"
  # shellcheck source=tests/e2e/apoio-e2e.sh
  source "$RAIZ/tests/e2e/apoio-e2e.sh"
  trap encerrar_e2e EXIT
  rodar_roteiro_dev tests/e2e/api-sino-rodape.ts tests/e2e/sino-rodape.mjs "$1" "$2" "${SAIDA:-$TMP/prints}/$3"
)

export MACUXI_VERSAO="${MACUXI_VERSAO:-9.9.9}"
codigo=0
(
  unset MACUXI_URL_TERMOS_USO MACUXI_URL_PRIVACIDADE
  export MACUXI_E2E_RODAPE_URLS=0
  rodada 3215 3115 sem-urls
) || codigo=1
(
  export MACUXI_URL_TERMOS_USO='https://exemplo.invalid/termos-de-uso'
  export MACUXI_URL_PRIVACIDADE='https://exemplo.invalid/privacidade'
  export MACUXI_E2E_RODAPE_URLS=1
  rodada 3216 3116 com-urls
) || codigo=1
exit "$codigo"
