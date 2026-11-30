# T-0147 — corretor, rodada 3 (lote da janela, `nuvem/T-0147-engenheiro-apps-janela` 81afffa)
6 achados: 0 🔴, 4 🟡, 2 🟢. Todos do engenheiro-apps.
- 🟡 RD-2468 `formulario-generico.tsx:146,176`: ternário de sair repetido; Cancelar/Fechar na janela viram `<button onClick>` sem efeito sem JS. Um `SairDoFormulario({ rotulo })`; na janela, `<Link href={urlDaLista} replace scroll={false}>`.
- 🟡 RD-2469 `janela-cadastro.tsx:33`: `fechar` com `replace` após `push` deixa duas entradas iguais no histórico. Aberta pela lista: `router.back()`; por URL direta: `replace`.
- 🟡 RD-2470 `tipos.ts:299`: `TelaFormulario.abas` morto (nenhum formulário declara); "grande" nunca ocorre. Declarar `abas` onde há abas, ou tirar o campo e a regra.
- 🟡 RD-2471 `condicoes-equipe.ts:67`: dois nomes na mesma janela ("Editar condição de pagamento" e "Nova condição"). Um nome só.
- 🟢 RD-2472 permissão escrita em 3 lugares (`janela-do-cadastro.tsx:21-22`, `lista-generica.tsx:76`, `liberada` em `cadastro.ts:17`); `!tela.novo` exigido até no Editar. Exportar `liberada`; tirar `!tela.novo` do Editar.
- 🟢 RD-2473 testes repetidos: literal de `EVENTO_CADASTRO_SALVO` (`janela-cadastro.test.tsx:32-33`); "média" testado 3 vezes; `data-aviso-cadastro` só para o teste (usar `role="status"`).
Para o `testes`: (1) `?editar=<id>` inexistente/de outro tenant: o 404 troca a lista inteira pela página 404 (`tela-generica.tsx:68,70`), o comentário promete "só a lista"; (2) doc diz "média" até 6 campos e Cliente tem mais (abre 640 px); (3) foco não volta ao botão que abriu quando o Duplicar sai do menu Ações ▾; (4) ordem de merge: `Dialogo` do designer-ux antes (já no main, #1118).
