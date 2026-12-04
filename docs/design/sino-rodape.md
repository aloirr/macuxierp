# Sino, painel de notificações e rodapé legal (T-0153)

Componentes de `@macuxierp/ui`, sem chamada de API: o shell (`engenheiro-apps`) liga os dados. Fonte visual: simulação aprovada de 30/11/2026 (`docs/design/simulacoes/sino-rodape-download-cabecalho`, `?v=erp-sino`), igual ao sino do app (componentes.md §5.4 do FDV). O shell importa `@macuxierp/ui/botoes.css` (painel, balão do celular e rodapé em 2 linhas).

## Sino + PainelNotificacoes

```tsx
<Sino
  naoLidas={lista.nao_lidas}          // total da API; ponto Sol claro com aro, SEM número
  aberto={aberto} aoAbrir={abrir} aoFechar={fechar}
  itens={lista.itens.map((n) => ({ ...n, quando: dataCurta(n.publicado_em) }))}
  carregando={carregando}
  aoClicarItem={(id) => marcarLida(id)}   // com `link`, o clique também segue o link
  aoMarcarTodas={marcarTodas}
  hrefVerTodas="/notificacoes"
/>
```

- `ItemNotificacao` = forma de `core.notificacao@v1` (`id, tipo 'lancamento'|'versao'|'aviso', titulo, texto, link, publicado_em, lida`) mais `quando` (texto pronto: data relativa ou curta). O tipo canônico fica em `modules/core/contracts`.
- Botão 48×48, raio 12, ícone `bell` 22 de linha (kit do pacote), `aria-haspopup="dialog"`, `aria-expanded`. `aria-label`: "Notificações, N não lidas" / "…, 1 não lida" / "…, nenhuma não lida". O ponto só aparece com não lidas e é `aria-hidden`.
- Painel `role="dialog"` com `aria-labelledby` (título "Notificações"), sem abas. O foco entra no painel ao abrir e volta ao sino ao fechar; Esc e clique fora fecham (clique no sino alterna).
- Item: ícone de linha por tipo (lançamento = pacote, versão = etiqueta, aviso = informação), título, texto, `quando`. Não lida = ponto Sol laranja + título em negrito + "(não lida)" só para leitor de tela (nunca só cor). Item com `link` vira `<a>`; `https://` abre em nova aba com `rel="noopener"`.
- Vidro fosco (T-0163, S5 aprovado; `sino-vidro.md`): balão com `backdrop-filter` (branco a 84%, desfoque de 14 px, com `-webkit-`) e fallback branco opaco sem suporte; divisória leve no lugar da linha azul do título; sem sublinhado nos itens; ícone de 16 px em azul-noite; ponto de não lida de 6 px; hora (`mx-notif-quando`) em texto secundário; rodapé com "Ver todas" e "Marcar todas como lidas" lado a lado como links discretos. Tokens `--mx-vidro-*` em `tokens.css`.
- Estados: "Carregando…" e "Nenhuma notificação".
- Rodapé do painel, uma barra só (regra 12): "Ver todas" e "Marcar todas como lidas" juntos; o segundo fica desligado sem não lidas.
- Celular (≤ 640 px): balão ancorado logo abaixo do sino (sem folha no rodapé), 92vw com margem de 4vw dos dois lados, máx. 70 vh (70 dvh quando há suporte), rolagem interna, alvo de 44 px nos itens e botões. O Sino calcula `--mx-notif-direita` (T-0154; pedido de 30/11: "Notificação tem que ser um popup em cima do sino", no ERP e no FDV).
- `PainelNotificacoes` também sai sozinho, para telas que queiram o painel fixo; quem abre e fecha é o `Sino`.

## RodapeLegal

```tsx
<RodapeLegal urlTermos={cfg.termos} urlPrivacidade={cfg.privacidade} ano={ano} produto="Macuxi ERP" versao={versaoDoBuild} />
```

- `urlTermos` e `urlPrivacidade` são opcionais (`string | undefined`; string vazia conta como ausente). Sem URL, o link não aparece; com um só, aparece sem o separador interno; sem nenhum, o grupo de links e o separador entre grupos somem e o rodapé mostra só "© <ano> · <produto> v<versão>". Nunca separador solto nem link quebrado (mesma regra do RodapeLegal do FDV).
- Texto completo: "Termos de uso · Política de privacidade · © <ano> · <produto> v<versão>" (RN-CORE-51; sem repetir "Macuxi", que o produto já traz: "RODAPE aprovado", 03/12/2026). Separadores `aria-hidden`.
- Renderiza `<footer role="contentinfo">`. **Um por página**: o shell não envolve em outro `<footer>` nem repete `role="contentinfo"`; se já existir um landmark de rodapé no layout, ele é este.
- Link `https://…` abre em nova aba com `rel="noopener"`; caminho interno fica na mesma aba.
- Celular (≤ 640 px): 2 linhas (links na 1ª; © e versão na 2ª), links com alvo de 44 px.
- Faixa `azulNoite` (#1E3350) na largura toda, depois do conteúdo da página; texto em `claroNaFaixa` e links em `branco`, sublinhados, alinhados à esquerda; foco em `focoVisivelEscuro`. Só tokens (`var(--mx-*)`).

Testes: `packages/ui/src/sino-rodape.test.tsx` (sem DOM no pacote: marcação estática e funções puras `rotuloSino`, `moverFoco`, `ligarFechamento`).
