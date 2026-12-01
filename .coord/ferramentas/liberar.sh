#!/bin/bash
# Ferramenta do gerente (ERP e FDV). Espera o CI de PUSH do SHA no main ficar verde e dispara o "producao — liberar".
# Uso: bash .coord/ferramentas/liberar.sh <versão vX.Y.Z> <sha-do-main>
#  - Não faça merge no main enquanto o CI de push desse SHA roda: o push novo cancela o anterior.
#  - Depois do liberar verde: comentar "aprovado vX.Y.Z" na issue "Aprovar deploy vX.Y.Z", só com o "aprovo deploy vX.Y.Z" do Alexandre.
#  - O producao-publicar roda a partir da tag; confira no log "publicado: vX.Y.Z" e a /v1/saude no ar.
#  - Workflows do ambiente PRODUCAO só rodam a partir de tag de versão (ref=vX.Y.Z), nunca do main.
set -u
V=$1; SHA=$2; REPO=$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')
for i in $(seq 1 90); do
  st=$(gh api "repos/$REPO/actions/runs?head_sha=$SHA&event=push&per_page=20" --jq '[.workflow_runs[]|select(.name|test("^ci";"i"))][0]|"\(.status) \(.conclusion)"' 2>/dev/null)
  case "$st" in "completed success") echo "push verde"; break;; "completed "*) echo "PUSH FALHOU: $st"; exit 1;; esac; sleep 30
done
gh api -X POST "repos/$REPO/actions/workflows/producao-liberar.yml/dispatches" -f ref=main -f "inputs[versao]=$V" -f "inputs[sha]=$SHA" && echo "liberar disparado $V $SHA"
