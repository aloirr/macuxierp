# Parecer de marca — T-0152, véu e sombras por token (30/11/2026, 15h45 Manaus)

Entrega: `origin/nuvem/T-0152-designer-ux-tokens`, head `1b2414ce9db124a07db0979444b59769189ab24c` (designer-ux).
Fonte: [padrao-cadastro.md](../padrao-cadastro.md) §3 e §5, [decisoes.md](../decisoes.md) (SIM-JANELA, 30/11/2026).

**Parecer: liberado.** Nenhuma cor nova: as três camadas são o grafite `#16202A` da paleta com transparência, gerado de `cores.grafite`.

| Item | Situação | Nota |
|---|---|---|
| 1. `--mx-cor-veu` (grafite 45%) em todo `Dialogo` | ok | É o valor aprovado na SIM-JANELA. Um véu só é consistência. Véu não carrega texto, então contraste não se aplica (sobre branco resulta em #969B9F). O diálogo simples de 480 px já cobria a tela toda antes; a regra "topo e assinatura fora do véu" (§3.1) vale para a janela de cadastro, não para a confirmação. |
| 2. `--mx-cor-sinal-rolagem` (grafite 22%) | ok, com pendência fora do escopo | Troca o preto solto pelo grafite com a mesma opacidade. Ainda não é consumido: `apps/web/src/app/globals.css:82` usa `rgb(0 0 0 / 0.22)` → `var(--mx-cor-sinal-rolagem)`, e `:154` (`.dialogo-cortina`) usa grafite com `opacity: .55` → `background: var(--mx-cor-veu)` sem opacity. Dono: engenheiro-apps (o designer-ux já pediu). |
| 3. `MenuAcoes` com `--mx-sombra-flutuante` (`0 6px 16px`, grafite 18%) | ok | É exatamente o papel aprovado ("menu Ações ▾"), igual ao menu do usuário. |

Reteste: quando o engenheiro-apps aplicar os dois tokens no `globals.css`, conferir no print de 1366 e 1920 px.
