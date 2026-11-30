# Simulação — log da integração por cadastro (ERP e FDV)

Pedido de 30/11/2026, por volta das 10h de Manaus: "duas tabelas para a mesma coisa" vira o botão **Visualizar log**. No acréscimo, a faixa da chave passa a ser uma tabela própria.
Só simulação: nenhum código de produção foi alterado e nenhum PR foi aberto. As telas são HTML estático (`html/`) com os tokens de cada `packages/ui`: no ERP, `tokens.css`, com texto de 13 px, botão de 34 px e canto de 6/8 px; no FDV, `web/cores.ts`, com texto de 15 px, botão de 38 px e canto de 10/14 px. Renderizado no Chromium com `node gerar.js`, em escala 2.

## Arquivos
| Estado | ERP 1366 | ERP 1920 | FDV 1366 | FDV 390 |
|---|---|---|---|---|
| 1. Lista sem o bloco de envios, com o menu Ações aberto | erp-1366-1-lista.png | erp-1920-1-lista.png | fdv-1366-1-lista.png | fdv-390-1-lista.png |
| 2. Log aberto | erp-1366-2-log.png | erp-1920-2-log.png | fdv-1366-2-log.png | fdv-390-2-log.png |
| 3. Erros de um lote | erp-1366-3-erros.png | erp-1920-3-erros.png | fdv-1366-3-erros.png | fdv-390-3-erros.png |

## O que mudou
1. **Saiu** o bloco "Envios do sistema do cliente ao ERP". O botão Atualizar dele foi para a barra do bloco Cadastros.
2. Na seção "Sistema do cliente → ERP" (no FDV, "ERP do cliente → FDV") ficam **dois blocos**, sem repetir informação entre eles:
   - **Chave da API e status**: Código · Situação (selo Recebendo, Parado ou Revogada) · Último contato · Chave ("Começa com mxe_7Hk2…"). Na barra do rodapé, **Trocar chave** fica à esquerda e **Revogar chave** à direita, em vermelho. O lugar do **Copiar chave** (v0.3.36) aparece tracejado logo depois de Trocar chave, no grupo da esquerda. O selo deixa de ficar ao lado do título da seção: agora mora só nesta tabela.
   - **Cadastros**: Cadastro · Situação · Última carga · Com erro · Ações ▾. "Última carga" já existe na tela atual (`aba-dados.tsx`) e foi mantida. Para ficar só com as 4 colunas citadas no pedido, basta tirá-la.
   - Em 1920 px os dois blocos ficam lado a lado (5 e 7 colunas da grade). Em 1366 e 390 px, um embaixo do outro. A 390 px a chave vira uma ficha em 2×2.
3. **Ações ▾** traz **Visualizar log** em primeiro lugar. No ERP vêm depois Importar · Baixar modelo · Zerar cadastro…, este em vermelho e separado. No FDV vem Reprocessar, que substitui o "Histórico (n)" do menu "⋯".
4. **Janela do log**: a mesma nos dois produtos, uma janela modal que ocupa a tela inteira a 390 px. Título "Log: <Cadastro>". Subtítulo "Envios do mais novo para o mais antigo · horário de Manaus" (o fuso do tenant).
   - Colunas: Quando (dd/mm/aaaa hh:mm) · Lote (8 primeiros caracteres) · Situação (Processado ou Com erro) · Recebidos · Novos · Atualizados · Iguais · Antigos · Com erro · **Ver erros**, este só na linha com erro.
   - "Carregar mais" com a contagem "6 de 48 envios".
   - Barra do rodapé: **Exportar CSV** (principal) · **Atualizar** à esquerda, **Fechar** à direita.
   - A 390 px cada envio vira um cartão, com o "Ver erros" dentro dele.
5. **Ver erros** troca o conteúdo da **mesma janela**, sem abrir outra:
   - no topo, "← Voltar ao log · Produtos › lote 7c2e9a14";
   - o resumo do lote (Recebidos, Novos, Atualizados, Iguais, Com erro);
   - a tabela Linha · Código externo · Campo · Regra · Mensagem (a 390 px, um cartão por erro);
   - "Carregar mais" com "8 de 12 erros";
   - no rodapé, **Exportar CSV** (os erros do lote) · **Voltar ao log** · **Fechar**.
   No FDV isto substitui a gaveta `LoteDrawer`.

## O que a API precisa para a mensagem legível
Hoje, em `modules/cadastros/domain/entrada/lote.ts`, `errosDoLote()` converte o `ErroLinha` (que tem `codigo` = RN e `motivo`) em `ErroGuardado` com **só** o código do Hub. Com isso, `RN-CAD-04` e `RN-FIS-02` viram `regra_invalida` e a mensagem sai como "Regra de negócio violada".
1. **ErroGuardado** ganha `regra` (a RN, ou `CARGA_*`/`D8`) e `motivo`. O `motivo` vem do catálogo fixo (`MOTIVOS` de `carga/erros.ts` e mensagens do domain). Nunca leva o valor digitado: a única exceção são os códigos fiscais NCM/CEST, já aceita para RN-CAD-04 e RN-FIS-02 (decisão do PO de 23/11; RN-CORE-07, LGPD). O `codigo` do Hub continua igual.
2. **Contrato aditivo** no `@macuxierp/platform-sdk`: `regra?` e `motivo?` no erro por linha da `/v1/entrada` e da leitura do portal. `MENSAGENS.regra_invalida` passa a ser só o texto de reserva, usado quando a regra não tiver motivo. Como é aditivo, fica na @v1; registrar no ADR 0014.
3. **Banco** (cadastros): as colunas `regra` e `motivo` nos erros do lote. Lotes antigos ficam com nulo e mostram o texto de reserva.
4. **Rotas do portal**, todas checando perfil, tenant e licença:
   - `GET .../entrada/lotes?entidade=&cursor=`, paginada, com novos/atualizados/iguais/antigos;
   - `GET .../entrada/lotes/:id/erros?cursor=`;
   - `GET .../entrada/lotes/:id/erros.csv`.
   Hoje o portal recebe só os 50 últimos lotes, sem os erros.
5. **FDV (Hub `/integracao/v1`)**: o mesmo par `regra`/`motivo` no erro por linha do lote, aditivo no contrato do doc 06. Assim a vista de erros mostra o motivo, não só o código.

## Estimativa por dono (tempo do dono + 15%)
**ERP (aloirr/macuxierp)**

| Dono | Trabalho | min | +15% |
|---|---|---|---|
| engenheiro-software | contrato aditivo no SDK (regra/motivo, paginação), nota no ADR 0014, revisão final | 60 | 69 |
| banco-dados | migração das colunas regra/motivo e índice (tenant, entidade, recebido_em) | 40 | 46 |
| modulo-cadastros | guardar regra/motivo em `errosDoLote`, rotas de lotes, erros e CSV, testes db | 120 | 138 |
| engenheiro-apps | separar Chave/Cadastros, tirar `EnviosRecentes`, Visualizar log (reusa `Dialogo` e o molde de `log-cadastro.tsx`), Ver erros na mesma janela, CSV, testes | 150 | 173 |
| designer-ux | revisão de UX em 1366/1920 e textos | 30 | 35 |
| testes | e2e da janela, multi-tenant e licença | 45 | 52 |
| corretor-redundancias | rodada única | 20 | 23 |
| **Total ERP** | | **465** | **536 (≈ 8h56)** |

**FDV (aloirr/macuxifdv: time do FDV, só por pedido do dono do produto)**

| Frente | Trabalho | min | +15% |
|---|---|---|---|
| integracao (Hub) | regra/motivo no erro por linha (aditivo), novos/atualizados/iguais/antigos no lote se faltar | 90 | 104 |
| integracao (web) | tabela "Chave da API e status" a partir dos conectores, "Histórico (n)" → Visualizar log, `LoteDrawer` → vista Ver erros na mesma janela, Atualizar no rodapé | 180 | 207 |
| testes | unitários e e2e em 1366/390 | 60 | 69 |
| **Total FDV** | | **330** | **380 (≈ 6h20)** |

## Premissas e decisões pendentes
- **FDV, Trocar e Revogar chave no BKO**: hoje elas ficam só no portal `/config` do FDV (`components/portal/aba-integracao.tsx`). A simulação as traz para o BKO, como foi pedido ("vale igual"). Falta decidir se ficam no BKO (só para o perfil admin) ou se a barra do BKO mostra só a tabela.
- **FDV, botões no rodapé**: segue a regra 12 do ERP. No diagnóstico (D7), essa regra ainda depende de decisão para o FDV.
- Os rótulos são os mesmos nos dois produtos: Cadastro (no FDV era "Entidade"), Com erro ("Com falha"), Visualizar log ("Histórico"), Ver erros, Exportar CSV, Carregar mais.
- Os números, códigos e o lote são fictícios. A chave mostra só o prefixo.
