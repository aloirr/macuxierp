# T-0154 — prints reais de /termos e /privacidade (BKO)

Origem: branch `nuvem/T-0154-engenheiro-apps-paginas-legais`, head `0ea23c4`. Prints do engenheiro-apps, deviceScaleFactor 1.

| Arquivo | Mostra |
|---|---|
| `termos-1366.png` | /termos no computador: topo azul-noite com assinatura, índice lateral, texto em coluna única |
| `privacidade-1366.png` | /privacidade no computador, com a tabela "Dados que tratamos" |
| `termos-390.png` | /termos no celular: "Nesta página" recolhido, sem rolagem horizontal |
| `privacidade-390.png` | /privacidade no celular, idem |

## Conferência × simulação T1 (`erp-termos-1366.png` e `-390.png`, FDV T-0220)

- Igual: assinatura Macuxi ERP no topo, links Termos/Privacidade com a página atual marcada, índice lateral no computador, "Nesta página" recolhido no celular, [PREENCHER] em destaque, sem rolagem horizontal em 390.
- Diferença aceita: o topo usa o azul-noite do BKO; a T1 mostrava topo claro.
- Diferença: o índice não destaca a seção ativa (a T1 destacava a primeira com filete laranja).
- Diferença: a assinatura fica colada à esquerda (18 px), não alinhada à coluna do conteúdo como na T1.
- Diferença: há um aviso "Modelo de mercado... só vale depois da revisão jurídica" que a T1 não mostrava; é útil enquanto houver [PREENCHER].
- Texto: linha com cerca de 75 a 80 caracteres no 1366, um pouco acima dos ~72 da T1; fonte do índice menor que a da T1.
