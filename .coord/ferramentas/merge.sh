#!/bin/bash
# Ferramenta do gerente (Claude ou Codex). Espera o check do CI no head do PR e faz o squash com o SHA esperado.
# Uso (na raiz do repositório): bash .coord/ferramentas/merge.sh <número-do-PR> <agente-dono> [check]
#  - check padrão: "ci-ok" no ERP e no FDV; "conferir" na BAP Central (use CHECK=conferir ou o 3º argumento).
#  - O corpo do squash leva só "Agente: <dono>" (um nome só; regra do CI).
#  - Governança (.claude/**, .coord/donos.json, scripts/coord*.mjs, .github/**): só depois do "autorizo o merge do PR #N no commit <sha>" do Alexandre, e o SHA tem de ser o head.
set -u
n=$1; ag=$2; chk=${3:-${CHECK:-ci-ok}}
REPO=$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##'); R=repos/$REPO
sleep 30
for i in $(seq 1 180); do
  h=$(gh api $R/pulls/$n --jq .head.sha); st=$(gh api $R/pulls/$n --jq .state)
  [ "$st" = closed ] && { echo "#$n já fechado"; exit 0; }
  s=$(gh api "$R/commits/$h/check-runs?per_page=50" --jq "[.check_runs[]|select(.name==\"$chk\" and .conclusion!=\"skipped\")]|sort_by(.id)|last|\"\(.status) \(.conclusion)\"" 2>/dev/null)
  case "$s" in
    "completed success")
      t=$(gh api $R/pulls/$n --jq .title | sed 's/^\[PRONTO PARA MERGE\] //')
      for k in 1 2 3 4 5 6; do
        out=$(gh api -X PUT $R/pulls/$n/merge -f merge_method=squash -f sha="$h" -f commit_title="$t (#$n)" -f commit_message="Agente: $ag" --jq .sha 2>&1) && { echo "#$n merged $out"; exit 0; }
        echo "tentativa $k: $(echo "$out" | tail -1)"; sleep $((15 + RANDOM % 30))
      done; exit 1;;
    "completed failure"|"completed cancelled") echo "#$n CI $s no $h: ver o log; rerun só para falha de infraestrutura"; exit 1;;
  esac
  sleep 20
done
echo "#$n tempo esgotado"; exit 1
