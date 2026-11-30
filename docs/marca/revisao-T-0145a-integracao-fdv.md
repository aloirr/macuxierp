# Revisão de marca e UX — tela /config/integracoes/fdv (T-0145a)

> Autor: design-de-marca · 30/11/2026, 16h35 (Manaus) · Tarefa T-0145a · rodada única.
> Branch `nuvem/T-0145a-tela-integracao-fdv`, head `81766161`. Base: os 6 prints de `docs/testes/prints/T-0145a/` (1366 e 390: tela, Visualizar log, Ver erros), a SIM-LOG (`origin/nuvem/simulacao-log-integracao`, `docs/design/simulacoes/log-integracao/`, ERP 1366) e o Monitor do FDV.
> O parecer fica em `docs/marca/`, o caminho da marca (`.coord/donos.json`); `docs/design/` é do designer-ux.
> **Veredito: SEGURA**, por um 🔴 (MC-0219). Os 🟡 e 🟢 vão para o lote do fim do dia (decisão do Alexandre).

## 1. Aprovado
- Só tokens do `packages/ui`: cartões, `TabelaDensa`, cabeçalho em `rotuloDestaque` (caixa-alta, Azul noite), selos `SeloTom`, botão principal em Azul noite e destrutivo com contorno vermelho. Nenhum hex novo nos prints.
- Regra 11: o bloco "Chave da API e status" ocupa a largura em 5 colunas a 1366; a tabela Cadastros usa a largura toda; "Registros por lote" é campo curto (2 colunas). A 390, ficha em 2 colunas e tabela reduzida a Cadastro · Situação · Ações.
- Regra 12: uma barra por bloco, no rodapé. Na barra de Cadastros, Salvar (principal) · Atualizar à esquerda e **Zerar pedidos…** (destrutivo) à direita. Nas janelas, as ações juntas à esquerda e Fechar à direita.
- Monitor do FDV: Cadastro · Última carga · Situação · Linhas · menu Ações, com Visualizar log. A ordem é a mesma do FDV.
- Ver erros troca o conteúdo da **mesma janela** e oferece "← Voltar ao log", como na SIM-LOG. O registro aparece mascarado (`***8901`).
- O tom de voz está em português, com acento ("Concluído", "Referência ausente", "Condições de pagamento").

## 2. Achados

| ID | Grav. | Onde | Fere | Correção | Dono |
|---|---|---|---|---|---|
| **MC-0219** | 🔴 alta | Janela Visualizar log: selo da coluna Situação (`packages/platform-sdk/src/portal-integracao-operacao.ts:155`) × selo da Situação do cadastro (`modules/integracao-fdv/web/rotulos.ts:71`) | Checklist A (cada cor no seu papel) e rótulos da SIM-LOG ("Com erro" substitui "Com falha") | O mesmo fato aparece com dois nomes e duas cores: "Com falha" em **vermelho** na tabela e "Com erro" em **amarelo** no log. Na mesma tabela do log, "Com erro" ainda tem dois tons: `com_erros` usa `aviso` e `falhou` usa `erro`. O amarelo é o tom de atenção (Atrasado, Parado); erro é vermelho. **Depois:** `com_erros: { texto: 'Com erro', tom: 'erro' }` (:155) e `com_falha: { texto: 'Com erro', tom: 'erro' }` (:71). O texto e a cor do erro ficam iguais nas duas telas e no FDV. | engenheiro-software (SDK) · modulo-integracao-fdv (rótulos) |
| MC-0220 | 🟡 média | Cabeçalho do bloco "Chave da API e status": selo "Sem contato" fora do cartão (`apps/web/src/lib/config/ligacoes.ts:44`) e, dentro, "Último contato —" | Regra 11 (sem redundância); SIM-LOG §2 ("o selo mora só nesta tabela") | Tirar o selo do título da seção e deixar a Situação como item da ficha (selo "Sem contato" no lugar do traço do Último contato, ou o item "Situação" antes de "Último contato"). Assim a informação aparece uma vez só. | engenheiro-apps |
| MC-0221 | 🟡 média | Ficha da chave: "Fila: 1 lote" em texto de apoio solto entre as linhas (`apps/web/src/lib/config/ligacoes.ts:73`) | Regra 11 (grade; o dado de leitura entra como item) | Virar item da ficha, "FILA" · "1 lote", na mesma linha de Enviados e Aceitos (3 itens numa linha de 5 colunas). Também resolve o buraco vazio da 2ª linha. | engenheiro-apps |
| MC-0222 | 🟡 média | Tabela Cadastros, linha Produtos: frase "Há registros com erro neste cadastro. Corrija…" dentro da célula | Regra 11 (aviso de status vira selo, sem repetir); padrão do Monitor do FDV | O selo de Situação já diz o estado, e o caminho é Ações › Visualizar log. Tirar a frase da linha (a 390 ela ocupa 6 linhas). Se ela precisar ficar, que vá como `title`/dica do selo. | engenheiro-apps |
| MC-0223 | 🟡 média | Janela Visualizar log: duas tabelas, "Envios recentes" e "Erros abertos: 3" | SIM-LOG §4 (uma tabela de envios; os erros só em Ver erros); o pedido original era "duas tabelas para a mesma coisa" | Tirar "Erros abertos" da janela. Os erros ficam no Ver erros de cada lote, e o "Baixar erros (.csv)" passa para a vista Ver erros, como "Exportar CSV". | engenheiro-apps |
| MC-0224 | 🟡 baixa | Rodapé das duas vistas da janela | SIM-LOG §4 e §5 (a ação principal é Exportar CSV; Fechar fica secundário) | **Fechar** sai do botão principal (Azul noite cheio) para o secundário. Principal: "Exportar CSV". Rótulo único: "Exportar CSV" no lugar de "Baixar erros (.csv)". | engenheiro-apps |
| MC-0225 | 🟢 baixa | Título da janela: "Visualizar log: Produtos" e "Erros do lote: Produtos" | SIM-LOG §4 | "Log: Produtos", com o subtítulo "Envios do mais novo para o mais antigo · horário de Manaus". No Ver erros, "Log: Produtos" com o subtítulo "Erros do lote · 30/11/2026 15:44". O título é o mesmo nas duas vistas porque a janela é uma só. | engenheiro-apps |
| MC-0226 | 🟢 baixa | Barra de Cadastros: "Zerar pedidos…" dentro do bloco **Cadastros** | Clareza da ação destrutiva | Conferir com o PO se a ação zera os pedidos ou o cadastro. Se for por cadastro, a ação vai para o menu Ações da linha ("Zerar cadastro…", separado e em vermelho, como na SIM-LOG). | PO · engenheiro-apps |
| MC-0227 | 🟢 baixa | Cartão da chave a 1366: sobra de cerca de 40 px abaixo da barra de botões | Tokens de espaçamento iguais em todas as páginas | Usar o mesmo respiro do rodapé do cartão Cadastros (token de espaçamento do cartão). | engenheiro-apps |

Fora do escopo da marca (encaminhar ao `testes`): na massa, "Clientes" aparece como **Desligado** com "2 lotes · 48 de 50". O estado parece contraditório e precisa ser conferido.

## 3. Para liberar
O MC-0219 corrigido e o reteste no print do Visualizar log (1366) e da tabela Cadastros. O 🔴 é só troca de rótulo e de tom, sem layout novo.
