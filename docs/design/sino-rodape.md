# Sino, painel de notificações e rodapé legal (T-0153)

Componentes de `@macuxierp/ui`, sem chamada de API: o shell (`engenheiro-apps`) liga os dados. Fonte visual: simulação aprovada de 30/11/2026 (`docs/design/simulacoes/sino-rodape-download-cabecalho`, `?v=erp-sino`), igual ao sino do app (componentes.md §5.4 do FDV). O shell importa `@macuxierp/ui/botoes.css` (painel, folha do celular e rodapé em 2 linhas).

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
- Estados: "Carregando…" e "Nenhuma notificação".
- Rodapé do painel, uma barra só (regra 12): "Ver todas" e "Marcar todas como lidas" juntos; o segundo fica desligado sem não lidas.
- Celular (≤ 640 px): folha de baixo para cima, máx. 80 vh (80 dvh quando há suporte), alvo de 44 px nos itens e botões.
- `PainelNotificacoes` também sai sozinho, para telas que queiram o painel fixo; quem abre e fecha é o `Sino`.

## RodapeLegal

```tsx
<RodapeLegal urlTermos={cfg.termos} urlPrivacidade={cfg.privacidade} ano={ano} produto="Macuxi ERP" versao={versaoDoBuild} />
```

- `urlTermos` e `urlPrivacidade` são opcionais (`string | undefined`; string vazia conta como ausente). Sem URL, o link não aparece; com um só, aparece sem o separador interno; sem nenhum, o grupo de links e o separador entre grupos somem e o rodapé mostra só "© <ano> Macuxi · <produto> v<versão>". Nunca separador solto nem link quebrado (mesma regra do RodapeLegal do FDV).
- Texto completo: "Termos de uso · Política de privacidade · © <ano> Macuxi · <produto> v<versão>" (RN-CORE-51). Separadores `aria-hidden`.
- Renderiza `<footer role="contentinfo">`. **Um por página**: o shell não envolve em outro `<footer>` nem repete `role="contentinfo"`; se já existir um landmark de rodapé no layout, ele é este.
- Link `https://…` abre em nova aba com `rel="noopener"`; caminho interno fica na mesma aba.
- Celular (≤ 640 px): 2 linhas (links na 1ª; © e versão na 2ª), links com alvo de 44 px.
- Só tokens (texto pequeno, `textoSecundario`, links em `azulNoite`).

Testes: `packages/ui/src/sino-rodape.test.tsx` (sem DOM no pacote: marcação estática e funções puras `rotuloSino`, `moverFoco`, `ligarFechamento`).
