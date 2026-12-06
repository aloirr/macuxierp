# Backlog — Macuxi ERP

> Só entra aqui o que o Alexandre mandou para o backlog com a palavra "backlog" (chat ou recado). Dono: gerente-projetos.

## Fora da v1 (prompt de abertura, seção 1) — entram só com "backlog" escrito do Alexandre
- Compras
- Contas a pagar completo
- Contabilidade
- SPED
- NFC-e
- NFS-e
- Produção
- App mobile
- Notas recebidas (Distribuição DF-e) — citada como fase 2 no prompt de abertura
- Telegram no repositório de recados (como o do FDV)

## Mandados ao backlog pelo Alexandre (30/11)
- **Cabeçalho do BKO**: virou T-0149 (v0.3.37), 30/11. O texto literal do pedido e a especificação estão em `.coord/tarefas/T-0149.md`.
- **Páginas de Termos de uso e Política de privacidade** (Alexandre, 30/11/2026 ~16h00, literal: "Coloque no BACKLOG a criação da pagina do termos de uso e politica de privacidade. elas virão com o padrão do mercado para ERP e para FDV, sistemas SAAS e empresas de software no brasil."). **Entregue no Macuxi ERP em 06/12/2026** (`T-0153`, `T-0154`, `T-0235`, PR #1536 `3f2f77dc`): rotas públicas `/termos` e `/privacidade` no padrão SaaS/LGPD Brasil (operadora × controladora, direitos do titular, retenção fiscal de 5 anos para XMLs, cookies essenciais, data de vigência e histórico de versões), layout MENOS É MAIS com barra única de ações no rodapé e links ativos no `RodapeLegal` (`RodapePagina`). A revisão jurídica final pelo Alexandre/advogado segue livre antes da publicação comercial; a contraparte do Macuxi FDV segue no repositório do FDV.
- **Pacote comum `@macuxi/comum`** (decisão "P3 backlog", 30/11/2026, na T-0144): tokens, componentes e textos de uso comum entre o ERP e o FDV num pacote só. Até lá, o ERP segue a escala do FDV pelos tokens do `packages/ui` (P1 a) e a regra 12 chega ao FDV aos poucos (P2 sim).

## 🟡 do lote seguinte (fechamento da v0.3.35, 30/11)
> Não é backlog do Alexandre: é a fila de ajustes menores da T-0140-B para a próxima versão, registrada aqui para não se perder.
- API: `request_id` vindo do `x-request-id`.
- ADR 0012:362 com o `email_em_uso`.
- Comentário "sem deadlock" da 0093.
- Aviso no rollback da 0093 sobre reativar ex-Consulta.
- `acoes-cliente.ts:32`.
- RD-2462, RD-2464, RD-2465, RD-2472, RD-2473 e RD-2474.
- `entrada-rotas` do cadastros sem `detalhes.codigo`.
- Tolerância `entraNaT0140B` do `fumaca-telas`.

## Mandados ao backlog pelo Alexandre (28/11, pelo PO)
> Alexandre, 28/11 ~07h32 (Manaus), literal: "Tudo relacionado a utilização efetiva em produção deve ir para backlog. ainda nem apresentei a diretoria o projeto. quero que tudo que precise relacionado a tela, simulação, visuais, integrações esteja rodando antes de ir para essa parte de regras fiscais etc." Às 07h40: "finalize entao essa parte que ja estava no main em paralelo e siga com o que alinhamos".
- **Ativação do fiscal em produção (T-0127):** as telas, as regras e o "Qual regra vale" estão no main desde a v0.3.32 (#980–#982, #991, #999, #1004, #1014, #1017–#1021) e ficam inertes em produção, com a seed de exemplo só em dev e e2e. Ligar em produção, com regras reais do cliente, fica no backlog.
- ~~**T-0128 — DIFAL**~~ — **Entregue na Onda 2 em 06/12/2026** (PR #1538 `b71fc6c1` migração `0138`, PR #1539 `9c3913fd` motor `calcularDifal` + `documento.ts` `RN-FIS-06`, PR #1541 `5356e9f0` testes XSD `PL_010g` no `nfe-emissor`).
- **T-0046.**
- **T-0124 — Exportar** dos dados do cliente.
- *(Retiradas do backlog pelo Alexandre em 04/12/2026 e entregues: **T-0090 — MFA/TOTP** e **T-0054 — Planos A+D + Piloto**, PRs #1410–#1416.)*
- **Chave de ST/IPI** por regra.
- **Relatórios > Vendas** (Alexandre, 30/11/2026 ~19h25, literal: "R1 backlog"). Os 9 relatórios: vendas por período; por vendedor (com supervisor/gerente); por cliente (curva ABC, quem parou de comprar); por produto (ABC); por filial/UF; pedidos por situação; faturamento (notas emitidas, canceladas e devolvidas, por CFOP); descontos e acréscimos; positivação. Todos com filtro de período, filial e vendedor, exportação para Excel e PDF e escopo da hierarquia (T-0151).
- **Rotina de atualização de NCM, CEST e CFOP** a partir da fonte oficial (Alexandre, 30/11/2026 ~19h25, literal: "TO1 backlog"). Até lá, Códigos fiscais fica somente leitura, com a carga de 20/09/2026 (TO2 sim, T-0155).

## Mandados ao backlog pelo Alexandre (pelo PO)
- 27/11 — **T-0113 — API pública e documentada de saída do ERP para qualquer força de vendas** ("49) A backlog", ~10h22, recado do PO após o R-20261127-101915). Outra força de vendas, que não o Macuxi FDV, lê os cadastros do ERP e envia os pedidos por essa API.
- **Conector para MySQL** (cenário B, ADR 0014, "a confirmar"): decisão do Alexandre "A (backlog)" às ~18h15 de 24/11 (R-20261124-181533). Só entra quando houver cliente com MySQL. Estimativa da ADR 0014 §16, com +15%: engenheiro-software 345 min, banco-dados 207 min, testes 104 min.

## Mandados ao backlog pelo Alexandre (23/11, pelo PO)
- ~~**T-0079** — cadeia ICP-Brasil obrigatória para o A1 em produção (22h17).~~ **Entregue na Onda 2 em 06/12/2026** (PR #1541 `5356e9f0` validador `validarCadeiaIcpBrasil` em `@macuxierp/platform-sdk` + `abrirA1` em `@macuxierp/nfe-emissor`; PR #1542 `6e702b76` extração da cadeia no `LeitorPfxTls` e trava no upload `POST /v1/core/certificados` em produção, preservando compatibilidade com autoassinado em homologação).
- **Fumaça em produção** (21h41) — usuário só de leitura na AM2808 e os secrets FUMACA_EMAIL, FUMACA_SENHA e FUMACA_EMPRESA_ID. O passo do #456 fica no main, desligado; a conferência das telas depois de cada publicar segue manual (PO e Alexandre).
