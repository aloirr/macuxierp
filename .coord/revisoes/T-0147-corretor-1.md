# T-0147 — corretor, rodada 1 (30/11/2026)
Branches: nuvem/T-0147-designer-ux-abas (754b7b2), agente/T-0147-engenheiro-apps (cca33c0), agente/T-0147-design-de-marca (02735a1). 14 achados: 3 🔴, 6 🟡, 5 🟢.

## 🔴
- RD-2445 `apps/web/src/lib/descritor/cadastro.ts:11` (engenheiro-apps): aviso do Excluir explica o interno. Depois: "Tem pedidos ou notas: será inativado, não apagado."
- RD-2446 `app/config/(portal)/acesso/lista-equipe.tsx:39` (engenheiro-apps): nome ainda é link e "Editar" abre o mesmo caminho. Nome em texto simples; ajustar comentário das linhas 16–18.
- RD-2447 `docs/marca/padrao-cadastro.md:13` (design-de-marca): diz que o item vira "Inativar" com movimento; o item é sempre "Excluir" e o diálogo confirma "Inativar" (design §4).

## 🟡
- RD-2448 `ui-cliente.tsx:40` e `lib/telas/cadastros.ts` rotuloLinha (engenheiro-apps): nome acessível "Ações de Abrir cliente X". Usar o nome do registro.
- RD-2449 `lista-generica.tsx:122`, `lista-empresas.tsx:146`, `lista-equipe.tsx:80` (engenheiro-apps): `title` repete `aria-label`; "Criar empresa" não contém o rótulo visível "+ Novo" (WCAG 2.5.3). Tirar os dois.
- RD-2450 `lista-generica.tsx:75` (engenheiro-apps): duas fontes de verdade (`cadastro` e prefixo `/v1/cadastros/`). Só `tela.cadastro !== undefined`.
- RD-2451 `lista-equipe.tsx:46` (engenheiro-apps): cabeçalho da coluna de ações `''` aqui e "Ações" visível no ui-cliente. Um formato: "Ações" só para leitor de tela.
- RD-2452 `docs/design/abas.md:21-42` (designer-ux): regra e tokens repetidos em 3 docs. Deixar API e comportamento; linkar design §6 e marca §3.
- RD-2453 `docs/marca/padrao-cadastro.md` §2.1 e §2.6 (design-de-marca): repetem UX do doc de design. Virar link.

## 🟢
- RD-2454 `cadastro.ts:42` (engenheiro-apps): `novaChave` duplicada; importar de `lib/telas/comum.ts`.
- RD-2455 `lista-empresas.tsx:105` (engenheiro-apps): comentário desatualizado; Suspender deve ficar por último e com `perigo`.
- RD-2456 testes repetidos (engenheiro-apps): tirar o teste da constante; permissão no unitário, render só ordem e rodapé.
- RD-2457 `packages/ui/src/index.ts:25` (designer-ux): `TeclaAba` exportado sem uso.
- RD-2458 `packages/ui/src/estilos.ts` (designer-ux): juntar seletores `.mx-aba` com `.mx-acoes-*` e regenerar `botoes.css`.

## Para o `testes` (não são redundância)
1. Título do diálogo sempre "Excluir este registro?" e botão sempre "Inativar", mesmo sem movimento (design §4 diz apagar).
2. Sem `permissoes`, as ações aparecem para todo perfil; tornar `permissoes` obrigatório.
3. `CadastroDaLista` não permite Excluir desligado com motivo (ex.: tabela de preço padrão).
4. `itensAcaoEmpresa`: Suspender sem `perigo` e fora do último lugar.
5. DELETE de cadastro checa tenant e licença na API (modulo-cadastros): conferir.
