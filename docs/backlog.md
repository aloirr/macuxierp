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
- **Sininho de notificações, rodapé legal e página oficial de download** (Alexandre, 30/11/2026 ~15h35, literal: "Coloque no backlog um sistema de sininho no erp e no fdv igual no app fdv. lá será enviado as notificações e avisos do sistemas, lançamento dos novos apps e lançamento das novas versoes do erp, e etc. coloque também o rodapé com os avisos legais no erp e no fdv, hoje não tem. no site do fdv, quero em algum lugar ia na tela principal, um botão para ir para tela dos apps e baixar. essa nova tela terá o changelog da versão, histórico, uma area de destaque e o link para baixar as ultimas versões do macuxi campo e macuxi fdv. essa será a pagina oficial de download. voce irá tirar de onde é baixado hoje. simule tudo e mande aqui"). Resumo: (1) sininho no cabeçalho do ERP e do BKO do FDV, igual ao do app, com notificações do sistema, avisos, lançamentos de apps e versões novas do ERP e do FDV (abas Todas/Não lidas/Versões/Avisos, marcar como lidas); (2) rodapé legal em toda página do ERP e do BKO/portal do FDV ("© ano Macuxi · Termos de uso · Política de privacidade · versão"; o FDV já tem o componente RodapeLegal da T-0204/v1.0.44, o ERP precisa ganhar); (3) FDV: atalho na tela inicial do BKO para a página oficial "Apps Macuxi" (destaque da versão, changelog, histórico e download do Macuxi Campo e do Macuxi Gestão), que substitui o "Gerar link do app" atual; o download continua pela RN-CORE-67 (link temporário de 15 min, só administrador da empresa, módulo licenciado, sem rota pública). Simulação enviada em 30/11 (FDV e ERP com o sino, rodapé, página de download em 1366 e 390 px), aguardando aprovação.
- **Cabeçalho do BKO** (Alexandre, 30/11/2026 ~14h40, literal: "coloque no backlog para rodar depois dos deploys pendentes: na parte do perfil, deve ficar a empresa, e o email do colaborador e o nome dele, nao precisa do cargo. tire tambem o nome da empresa desse parte do menu e coloque: \"Segunda, 16 de setembro de 2026\", ou seja a data, no lutgar do nome da empresa. Embaixo disso, coloque onde a tela está atuamente no formato: Empresa -> Empresa -> Usuarios e Perfis, por exempo. todos clicaveis para o usuario pode voltar quando precisar. Alinhe a logomarca macuxi para ficar cobrindo a area azul, com o minimo de espaço possivel. bote em backlog, mas simule e me mande aqui agora"). Resumo: perfil com nome, e-mail e empresa, sem o cargo; no lugar do nome da empresa, a data por extenso; embaixo dela, a trilha clicável da tela (ex.: Empresa › Acesso › Usuários e perfis); logo encostado na borda, ocupando a faixa azul. Ajuste do Alexandre (30/11 ~14h45, literal): "Coloque um - e a hora atual HH:MM no formato 24Hs depois da data. tire o email e coloque a empresa embaixo do nome e embaixo do nome a Função da pessoa. feito isso, pode seguir." Versão aprovada: "Segunda, 30 de novembro de 2026 - 14:47" (hora 24 h, atualizada), trilha clicável embaixo; perfil com nome, empresa e função, sem o e-mail. Simulação SIM-CAB aprovada com esse ajuste (1366 e 390 px). Entra depois dos deploys pendentes (v0.3.36). Vale também para o FDV quando a T-0214 chegar ao menu.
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
- **T-0128 — DIFAL** (colunas da 0089, WIP em `agente/v0332-banco-0089-difal`; fiscal em `agente/v0332-fiscal-t0128`).
- **T-0046.**
- **T-0090 — MFA** (migração 0084 reservada).
- **T-0054 — Planos** (migração 0083 reservada).
- **T-0124 — Exportar** dos dados do cliente.
- **Chave de ST/IPI** por regra.

## Mandados ao backlog pelo Alexandre (pelo PO)
- 27/11 — **T-0113 — API pública e documentada de saída do ERP para qualquer força de vendas** ("49) A backlog", ~10h22, recado do PO após o R-20261127-101915). Outra força de vendas, que não o Macuxi FDV, lê os cadastros do ERP e envia os pedidos por essa API.
- **Conector para MySQL** (cenário B, ADR 0014, "a confirmar"): decisão do Alexandre "A (backlog)" às ~18h15 de 24/11 (R-20261124-181533). Só entra quando houver cliente com MySQL. Estimativa da ADR 0014 §16, com +15%: engenheiro-software 345 min, banco-dados 207 min, testes 104 min.

## Mandados ao backlog pelo Alexandre (23/11, pelo PO)
- **T-0079** — cadeia ICP-Brasil obrigatória para o A1 em produção (22h17). Hoje o upload aceita A1 autoassinado; a produção fiscal já recusa o A1 de teste (0047).
- **Fumaça em produção** (21h41) — usuário só de leitura na AM2808 e os secrets FUMACA_EMAIL, FUMACA_SENHA e FUMACA_EMPRESA_ID. O passo do #456 fica no main, desligado; a conferência das telas depois de cada publicar segue manual (PO e Alexandre).
