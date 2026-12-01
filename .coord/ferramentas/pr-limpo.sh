#!/bin/bash
# Ferramenta do gerente (Claude ou Codex). Monta um PR limpo por cherry-pick sobre o origin/main, abre o PR e chama o merge.sh.
# Uso (na raiz do repositório): bash .coord/ferramentas/pr-limpo.sh <branch-novo> <agente-dono> "<título>" "<corpo>" <commit>...
#  - <agente-dono>: um nome só (vai no trailer "Agente:" do squash).
#  - Conflito em diário, quadro, backlog, catálogo de docs, índice de ADR e regras: une os dois lados.
#  - Pareceres e relatórios do corretor: fica a versão do branch.
#  - Diário de outro agente volta ao estado do main (evita violação de dono no CI).
#  - CHECK=<nome do check do CI> (padrão: ci-ok no ERP/FDV, conferir na BAP Central).
set -u
B=$1; A=$2; TIT=$3; BODY=$4; shift 4
RAIZ=$(git rev-parse --show-toplevel); cd "$RAIZ"
REPO=$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')
git fetch -q origin main && for c in "$@"; do git cat-file -e "$c" 2>/dev/null || git fetch -q origin "$c" 2>/dev/null || { echo "COMMIT AUSENTE $c (faça git fetch do branch)"; exit 1; }; done
W=$(mktemp -d)/wt; git worktree add -q --detach "$W" origin/main && cd "$W" || exit 1
UNIAO='^\.coord/diario/|catalogo\.md$|^docs/marca/[a-z-]*\.md$|^docs/produto/03-regras[a-z-]*\.md$|^docs/decisoes/README\.md$|^\.coord/quadro\.md$|^docs/backlog\.md$'
for c in "$@"; do
  if ! git cherry-pick "$c" >/dev/null 2>&1; then
    for f in $(git diff --name-only --diff-filter=U | grep -E '/pareceres/|^docs/qualidade/redundancias/20'); do git checkout -q --theirs -- "$f"; git add "$f"; done
    U=$(git diff --name-only --diff-filter=U)
    if [ -n "$U" ] && echo "$U" | grep -qvE "$UNIAO"; then echo "CONFLITO em $c: $U"; cd "$RAIZ"; git worktree remove --force "$W"; exit 1; fi
    for f in $U; do sed -i -e '/^<<<<<<< /d' -e '/^=======$/d' -e '/^>>>>>>> /d' "$f"; git add "$f"; done
    GIT_EDITOR=true git cherry-pick --continue >/dev/null 2>&1 || { git diff --cached --quiet && git cherry-pick --skip >/dev/null 2>&1; } || { echo "CONTINUE FALHOU $c"; exit 1; }
  fi
done
for f in $(git diff --name-only origin/main HEAD -- .coord/diario/ .coord/lidos/ 2>/dev/null); do
  [ "$f" = ".coord/diario/$A.md" ] || git checkout -q origin/main -- "$f" 2>/dev/null || git rm -q -f "$f"
done
git diff --cached --quiet || git commit -q -m "diários de outros agentes ficam como no main

Agente: $A"
git push -q origin "HEAD:refs/heads/$B"; cd "$RAIZ"; git worktree remove --force "$W"
n=$(gh api "repos/$REPO/pulls" -f head="$B" -f base=main -f title="$TIT" -f body="$BODY

Agente: $A" --jq .number) || exit 1
echo "PR $n"; bash "$RAIZ/.coord/ferramentas/merge.sh" "$n" "$A"
