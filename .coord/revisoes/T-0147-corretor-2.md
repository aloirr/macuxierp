# T-0147 — corretor, rodada 2 (lote 2 do engenheiro-apps, cca33c0..5b89712)
9 achados: 1 🔴, 4 🟡, 4 🟢. Todos do engenheiro-apps.
- 🔴 RD-2459 `lib/telas/fiscal.ts:75`: aviso de excluir regra traz garantia em excesso ("As notas já autorizadas não mudam."). Depois: "A regra deixa de valer nas próximas notas." Ajustar `padrao-cadastro.test.ts:69`.
- 🟡 RD-2460 `?de=` lido em `tela-generica.tsx:76-84`, `tela-fiscal.tsx:50-59` e `page.tsx:86`, com dois validadores de UUID e duas chaves. Uma função `lerOrigem(caminho, schema, acesso)` em `lib/descritor/cadastro.ts` (null quando a falha não é de sessão; só `UUID_COMPLETO`).
- 🟡 RD-2461 Duplicar tem duas fontes (`duplicar: true` no `cadastroDe` e `copiaEmBranco` do formulário). O `cadastroDe` liga Duplicar quando `telaFormulario(novo)?.copia` existe; sai o `duplicar: true`.
- 🟡 RD-2462 `cadastros.ts:59` `cadastroDe` repete `rota`, `novo`, `editar` que `listaDe` já recebe. `listaDe` monta o `cadastro`; o chamador passa só `api`, `excluir`, `outras`.
- 🟡 RD-2463 `condicoes-equipe.ts:105`: Transferir carteira faz GET do vendedor só para devolver o id. Usar o `de` validado direto nos valores iniciais.
- 🟢 RD-2464 Exports mortos `NUNCA_COPIA` (`cadastro.ts:43`) e `EM_BRANCO_NA_COPIA_DA_REGRA` (`fiscal.ts:85`): tirar `export`.
- 🟢 RD-2465 `cadastroDe` e `tituloExcluir` genéricos moram em `telas/cadastros.ts`; mover para `lib/descritor/cadastro.ts`. `fiscal.ts:74` repete "TRIBUTO NCM" de `rotuloDaLinha:78`: extrair `nomeDaRegra(l)`. `core.ts:153-154` roda `acoesDoUsuario` 2 vezes por linha.
- 🟢 RD-2466 Testes repetidos: `core.test.ts:60` e `padrao-cadastro.test.ts:34` (duplicar de Usuários); `padrao-cadastro.test.ts:99,103-104` testam o literal de `emBranco`.
- 🟢 RD-2467 `page.tsx:60` filtra `ROTA_TRANSFERIR_CARTEIRA` com valor fixo no shell; a página deve declarar que a seção sai do rodapé.
Para o `testes`: `formulario-generico.tsx:59` usa chave fixa `'copia'`; de `?de=A` para `?de=B` sem recarregar mostra A (a tela fiscal usa `key={de}`, certo). Confirmar com modulo-cadastros e modulo-fiscal que `GET /:id` de outro tenant devolve 404.
Sem achado: permissões (...editar, cadastros.carteira.transferir), dados pessoais em log, Produtos inalterado.
