# 02 — Módulos e requisitos (RF)

> Requisitos da v1. Cada RF tem dono (agente do módulo) e entra numa fase do doc 05. Regras de negócio no doc 03 (RN).

| Módulo | Agente | Depende de | Fase |
|---|---|---|---|
| `core` | modulo-core | — | F1 |
| `cadastros` | modulo-cadastros | core | F1 |
| `integracao-fdv` | modulo-integracao-fdv | core, cadastros, pedido | F2–F3 |
| `pedido` | modulo-pedido | core, cadastros | F3 |
| `fiscal` | modulo-fiscal | core, cadastros | F4 |
| `faturamento` | modulo-faturamento | core, cadastros, pedido, fiscal | F4 |

## Core (RF-CORE)
- **RF-CORE-01** Empresa (tenant) com dados legais, fuso e ambiente fiscal (homologação/produção) por filial emissora.
- **RF-CORE-02** Usuários do ERP, perfis (administrador, gerente, faturista, fiscal, vendedor, leitura) e permissões por ação.
- **RF-CORE-03** Licença por módulo: módulo sem licença some do menu e a API responde 403 `MODULO_INATIVO`.
- **RF-CORE-04** Certificado A1 por filial emissora: envio pelo BKO, criptografado no banco, validade exibida, alerta 30 dias antes de vencer.
- **RF-CORE-05** Auditoria de alterações sensíveis (fiscal, preço, crédito, certificado, ambiente).
- **RF-CORE-06** Exportação dos dados do tenant (LGPD) em arquivo, a qualquer hora.
- **RF-CORE-07** Arquivos no S3 com prefixo `macuxierp/<tenant>/` (XML, DANFE, anexos).

## Cadastros (RF-CAD)
- **RF-CAD-01** Clientes: CNPJ/CPF, IE (ou isento/não contribuinte), razão social, fantasia, endereço com código IBGE do município, contatos, limite de crédito, condição de pagamento, tabela de preço, filial e vendedor da carteira.
- **RF-CAD-02** Consulta de CNPJ (BrasilAPI e base aberta da Receita) e CEP (ViaCEP/BrasilAPI) para preencher o cadastro, com revisão do usuário.
- **RF-CAD-03** Situação da IE pelo webservice Consulta Cadastro da SEFAZ (com o A1 da filial).
- **RF-CAD-04** Produtos: código, descrição, NCM, CEST, unidade comercial e tributável, EAN, marca, origem da mercadoria, dados fiscais (grupo de tributação) e situação.
- **RF-CAD-05** Tabelas de preço (por filial, com vigência) e preço por tabela.
- **RF-CAD-06** Estoque simples por filial (saldo; entrada e saída manual e baixa pelo faturamento).
- **RF-CAD-07** Equipe: usuários do ERP e vendedores do FDV, com filial e carteira de clientes.
- **RF-CAD-08** Filiais: CNPJ, IE, regime tributário (CRT), endereço, série e número inicial da NF-e por série (o próximo número vem do faturamento, RN-FAT-01; D8 da T-0002).
- **RF-CAD-09** Condições de pagamento (parcelas em dias).
- **RF-CAD-10** Tabelas oficiais carregadas: NCM (Siscomex), CEST, CFOP, CST/CSOSN, municípios (IBGE), classificação tributária do IBS/CBS.
- **RF-CAD-11** Carga por entidade (pedido do Alexandre, 22/11 ~08h55, Manaus; v0.3.0): na Carga de cadastros, um botão por cadastro, na ordem do D13 do T-0026 (filial, vendedor, forma e prazo de pagamento, produto, unidade do produto, preço, estoque, cliente, endereço do cliente), cada um com o modelo CSV para baixar, validar e gravar só aquela entidade. Quando faltar a dependência no banco (`CARGA_REFERENCIA`), aviso claro dizendo qual cadastro subir antes. A carga de todos os arquivos de uma vez continua valendo.

## Pedido (RF-PED)
- **RF-PED-01** Receber os pedidos aprovados no FDV (via integração), idempotente pelo UUID do FDV.
- **RF-PED-02** Lançar pedido manual no BKO.
- **RF-PED-03** Validar preço, desconto, crédito, estoque e condição de pagamento; mostrar as pendências.
- **RF-PED-04** Aprovar ou recusar, com motivo; devolver o status ao FDV.
- **RF-PED-05** Lista de pedidos com filtros (status, cliente, vendedor, data, filial) e exportação CSV.

## Fiscal (RF-FIS)
- **RF-FIS-01** Regras tributárias por NCM, CFOP, CST/CSOSN, UF de origem e destino, regime e tipo de cliente.
- **RF-FIS-02** Cálculo de ICMS, ICMS-ST (MVA), IPI, PIS e COFINS com o arredondamento do Manual da NF-e.
- **RF-FIS-03** Grupos IBS, CBS e IS (NT 2025.002-RTC vigente), com a classificação tributária oficial.
- **RF-FIS-04** Carga tributária aproximada (IBPT, Lei 12.741) no DANFE.

## Faturamento (RF-FAT)
- **RF-FAT-01** Gerar NF-e 55 a partir do pedido aprovado (total ou parcial), com prévia dos impostos.
- **RF-FAT-02** Autorizar na SEFAZ-AM (homologação e produção por tenant e filial emissora), consultar retorno e protocolo.
- **RF-FAT-03** DANFE em PDF; envio por e-mail ao cliente com o XML.
- **RF-FAT-04** Cancelamento, carta de correção (CC-e) e inutilização de faixa.
- **RF-FAT-05** Contingência (SVC) quando a SEFAZ estiver fora.
- **RF-FAT-06** Guarda do XML autorizado, imutável, por no mínimo 5 anos, com download.
- **RF-FAT-07** Títulos a receber simples: parcelas pela condição de pagamento, baixa manual.
- **RF-FAT-08** Painel de rejeições com a mensagem da SEFAZ e a ação sugerida.

## Integração e API REST (RF-INF)
> Nota de transição (`T-0168` · ADR 0027 · `ERP-REST aprovado`, Alexandre 04/12/2026 07h08 Manaus, R-20261204-110927-gerente-projetos): `RF-INF-01` a `RF-INF-05` permanecem documentados como **"Conexão legada (Hub FDV)"** até a conclusão da Fase 6 (`contract`).

- **RF-INF-01** Publicar no Hub do FDV: filiais, vendedores, clientes, produtos, preços, estoque, títulos e notas, na ordem de dependência do Hub.
- **RF-INF-02** Carga inicial completa por entidade e depois delta por cursor.
- **RF-INF-03** Buscar os pedidos pendentes do FDV e devolver o retorno (número no ERP, status, nota).
- **RF-INF-04** Monitor no BKO: último envio por entidade, erros por linha, fila, sinal de vida.
- **RF-INF-05** Integração FDV — configuração e acompanhamento. A configuração fica no portal /config, ficha da empresa, só com o superadmin: código e chave do conector, ambiente, testar conexão, ligar e desligar cada cadastro enviado, carga completa e retomar. O BKO da empresa mostra, só para leitura, por cadastro: Ligada ou Desligada, último envio e envio com falha (motivo e ação). 'Ligada' = credencial ativa e o cadastro habilitado. Molde: o portal config e o monitor de integração do Macuxi FDV. *(Texto do PO, 23/11 12h43, T-0056/v0.3.4.)*
  - Continua valendo o texto anterior: a credencial do conector do FDV fica guardada criptografada por tenant.
  - Regra de operação até o TOTP do superadmin: trocar conector ou ambiente de empresa em produção pelo /config só com o ok escrito do PO, registrado em recado (ADR 0013).
- **RF-INF-06** Gestão unificada de Integrações e Chaves de API *(T-0168, ADR 0027; Alexandre, 04/12/2026 07h08, "ERP-REST aprovado", R-20261204-110927-gerente-projetos)*: no portal `/config` (`Plataforma › Integração`), a equipe da plataforma cria, renomeia, rotaciona, copia (pela RN-CORE-42) e revoga integrações da empresa ativa **sem campo "Sentido"** e **sem redundância de "Nome"**. Cada integração possui: `conector_id` (único na plataforma), `nome` obrigatório e único na empresa (rótulo legível), prefixo da chave (8 caracteres), data de criação, último uso, escopos configurados e situação (`ativa` ou `revogada`). A criação oferece **atalhos de seleção (presets)** — ex.: *Macuxi FDV*, *ERP legado / Simulador*, *BI somente leitura* — apenas para preencher os checkboxes da matriz, sem gravar um tipo ou sentido rígido.
- **RF-INF-07** Matriz de Endpoints e Permissões por Chave *(T-0168, ADR 0027)*: cada Chave de API possui uma matriz explícita de permissões por recurso × ação (`ler`, `escrever`, `lote`, `webhook`) cobrindo os 14 recursos oficiais da API REST. Recursos de módulos não licenciados para a empresa aparecem desabilitados na matriz com aviso claro, e a API bloqueia qualquer chamada fora dos escopos ativos ou da licença vigente.
- **RF-INF-08** API REST Central (`/v1/<recurso>`) — Unitário, Delta e Lotes *(T-0168, ADR 0027)*: o ERP expõe uma API REST padronizada sob `/v1/...` para 10 recursos de cadastros (`filiais`, `vendedores`, `catalogo`, `formas-pagamento`, `prazos-pagamento`, `produtos`, `precos`, `estoque`, `clientes`, `enderecos`) e 4 recursos operacionais (`pedidos`, `pre-cadastros`, `titulos`, `notas-fiscais`), suportando:
  - CRUD unitário (`GET`, `POST`, `PUT`, `PATCH`, `DELETE` lógico) onde permitido pelas regras de negócio e fiscais;
  - sincronização incremental (delta) paginada por cursor estável (`alterado_desde`, `incluir_inativos=true`, `cursor`, `limite`);
  - ingestão assíncrona em lotes (`POST /v1/<recurso>/lotes`, `GET /v1/lotes/:id`, `GET /v1/cursores/:entidade`) com até 5.000 registros por lote e trava de carga completa.
- **RF-INF-09** Webhooks de Saída, Outbox, Teste de Conexão e Reprocessamento *(T-0168, ADR 0027)*: cada integração com escopo `<recurso>:webhook` pode cadastrar uma ou mais assinaturas HTTPS para receber notificações quase em tempo real dos eventos de domínio do ERP, assinadas com HMAC-SHA256. A tela `Plataforma › Integração` oferece: cadastro/edição da URL, seleção de eventos, rotação de segredo com janela dupla, botão **Testar conexão (Webhook)** com retorno imediato de status HTTP e latência, monitoramento de entregas recentes, visualização de erros sem dados pessoais e reprocessamento manual da fila de falhas (DLQ).
- **RF-INF-10** Documentação Viva OpenAPI 3.1 *(T-0168, ADR 0027)*: o ERP publica a especificação oficial **OpenAPI 3.1** em `GET /v1/openapi.json`, gerada deterministicamente a partir dos schemas Zod canônicos do `@macuxierp/platform-sdk` e validada no CI contra divergências (*drift*). A tela `Plataforma › Integração` exibe o link direto para consulta e download da especificação.
- **RF-INF-11** Isolamento e Desligamento da "Conexão legada (Hub FDV)" *(T-0168, ADR 0027)*: na tela `Plataforma › Integração`, o fluxo antigo de *push* do ERP para o Hub do FDV (`integracao_fdv`) fica isolado em um bloco secundário claramente rotulado como **"Conexão legada (Hub FDV)"**, exibido apenas para empresas que ainda possuem credencial legada ativa ou histórico em transição, permitindo virada controlada empresa a empresa sem interromper clientes em produção.

## Banco de Dados no Superadmin (RF-BD, Frente D, ADR 0028)
- **RF-BD-01** Acesso exclusivo ao Master: exibir o item **Banco de Dados** no grupo **Plataforma** do menu lateral (em ordem alfabética, após `Auditoria`) apenas para sessões com perfil Master (`superadmin`). Demais perfis não veem o item e recebem `403` na API.
- **RF-BD-02** Aba Monitoramento — KPIs: exibir 4 cartões KPI em linha única preenchendo 100% da largura (`MENOS É MAIS`): (1) **Conexão** (`Conectado · X ms` em texto limpo, sem badge verde; selo só na exceção); (2) **Servidor atual** (`host:porta`, banco, versão PG, TLS); (3) **Espaço e Conexões** (`uso / volume GiB (%)` + conexões ativas/máximo); (4) **Migrações e Backup** (última migração aplicada e último backup).
- **RF-BD-03** Tabela de maiores tabelas/schemas: exibir na aba Monitoramento a Tabela Modelo 1 com até 15 maiores tabelas dos schemas da aplicação (`Schema`, `Tabela`, `Tamanho`, `Linhas estimadas` em `tabular-nums`).
- **RF-BD-04** Tabela de papéis e integridade: exibir na aba Monitoramento a Tabela Modelo 1 conferindo `macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura` e `macuxierp_config` (`LOGIN`, ausência de `SUPERUSER`/`BYPASSRLS`/`CREATEDB`/`CREATEROLE` e ausência de filiação cruzada proibida em `pg_auth_members`).
- **RF-BD-05** Atualização manual da leitura: botão **`Atualizar`** na barra única do rodapé da aba Monitoramento para consultar em tempo real o banco e o controlador `macuxi-dbctl` (`Cache-Control: no-store`).
- **RF-BD-06** Aba Configurar e trocar servidor — Formulário: formulário em grade de 12 colunas (`MENOS É MAIS`), **sem presets**, contendo Host/IP privado, Porta (padrão `5432`), Nome do banco (`macuxierp`), Volume (GiB), Usuário admin, Senha admin (mascarada, nunca reexibida após envio) e Certificado CA PEM opcional.
- **RF-BD-07** Ações unificadas no rodapé: barra única no rodapé com os botões juntos **`Testar conexão`**, **`Preparar novo banco`**, **`Copiar banco atual → novo banco`**, **`Ativar novo banco`** (habilitado somente após `Testar conexão` ou `Copiar banco atual → novo banco` bem-sucedido para os mesmos parâmetros) e **`Reverter para banco anterior`** (à direita, enquanto o banco anterior estiver acessível).
- **RF-BD-08** Aviso de prevalência na VM: informar de modo curto e objetivo que a configuração salva na VM prevalece sobre os Secrets do GitHub em deploys futuros.
- **RF-BD-09** Confirmação reforçada antes de escrita crítica: modal de confirmação exibindo resumo origem → destino e exigindo **Senha atual do Master + código 2FA/TOTP (6 dígitos)** para `Copiar banco atual → novo banco`, `Ativar novo banco`, `Reverter para banco anterior` e `Preparar novo banco` (modo completo), além de checkbox explícito de sobrescrita quando o destino já contiver dados.
- **RF-BD-10** Cópia completa assíncrona em 4 etapas e conferência pós-cópia: executar `Copiar banco atual → novo banco` com progresso consultável (`GET /v1/plataforma/banco/operacoes/:id`) em 4 etapas reais (1. Validar destino, 2. Pausar workers, 3. Papéis e cópia via `pg_dump --no-owner --no-privileges` / `pg_restore`, 4. Conferência pós-cópia com mini-tabela Origem × Destino).
- **RF-BD-11** Virada com rollback automático (≤ 30 s) e reversão sob demanda: `Ativar novo banco` valida `/v1/saude` + worker em até 30 s e restaura automaticamente o banco anterior em qualquer falha; `Reverter para banco anterior` permite reversão sob demanda enquanto o banco anterior estiver acessível.
- **RF-BD-12** Auditoria completa e dupla: registrar toda operação (`status`, `testar`, `preparar`, `copiar`, `ativar`, `reverter`, `rollback`) em `plataforma.auditoria` (`plataforma.bd_auditar`) e no log local `/var/log/macuxi-dbctl/auditoria.jsonl`, sem senhas nem strings de conexão.
- **RF-BD-13** Padrão visual e responsividade: seguir `MENOS É MAIS`, Tabela Modelo 1, abas com sublinhado Azul Noite (zero laranja), **Selo só na exceção** (zero badge verde), **Botões sempre embaixo e juntos** e zero overflow em 1920 px, 1366 px e 390 px.
- **RF-BD-14** Independência de marca: tela identificada exclusivamente como **Macuxi ERP** sem botão de aplicativo mobile no rodapé legal.

### 10. Plataforma › E-mail e Webmail Macuxi Mail (`https://mail.macuxifdv.com.br`, Frente E, ADR 0029)
- **RF-MAIL-01** Acesso exclusivo Master no Superadmin: tela **`Plataforma › E-mail`** (`/plataforma/email`) listada em ordem alfabética e acessível apenas ao perfil Master (`superadmin`), com 3 abas (`Contas e caixas`, `Domínio e Resend`, `Entregas`).
- **RF-MAIL-02** Gestão de contas pessoais `@macuxifdv.com.br`: criar, editar nome/assinatura, redefinir senha temporária (exibida uma única vez com `no-store`) e inativar/reativar contas corporativas.
- **RF-MAIL-03** Gestão de caixas compartilhadas: criar, editar nome/assinatura, inativar/reativar e gerenciar membros (`suporte@`, `financeiro@`, `comercial@`) com papéis `envio` ou `leitura`.
- **RF-MAIL-04** Assinatura padrão institucional: configurar assinatura padrão aplicada automaticamente às contas sem assinatura própria.
- **RF-MAIL-05** Configuração Resend cifrada no cofre: salvar domínio, Chave API Resend, Segredo do webhook (Svix) e e-mail opcional de aviso externo; exibir apenas máscaras (`re_••••8f2a`), testar conexão com a API de domínios do Resend e revogar chaves.
- **RF-MAIL-06** Painel de entregas e bounces: 4 KPIs (`Domínio`, `Envios hoje`, `Envios no mês`, `Entregas`) + histórico filtrável por situação e busca.
- **RF-MAIL-07** Autenticação isolada no webmail (`mail.macuxifdv.com.br`): login por e-mail corporativo e senha (Argon2id), troca obrigatória no 1º acesso, 2FA TOTP opcional e cookie `mx_mail` isolado (funcionário nunca acessa `/plataforma` nem o BKO do ERP).
- **RF-MAIL-08** Webmail 3 painéis (desktop 1366/1920 px) e PWA mobile (390 px): seletor de caixa pessoal e caixas compartilhadas autorizadas com contadores, 5 pastas (`Caixa de Entrada`, `Enviados`, `Rascunhos`, `Arquivados`, `Lixeira`), filtro `Todas` / `Não lidas`, busca por assunto/remetente/anexo e leitura encadeada de threads.
- **RF-MAIL-09** Envio, rascunhos, respostas e anexos seguros: modal `Novo e-mail` com `De/Para/Cc/Cco/Assunto`, assinatura automática, anexos até 15 MB/arquivo e 25 MB/e-mail, cabeçalhos RFC 5322 (`Message-ID`, `In-Reply-To`, `References`) e barra única no rodapé (`Enviar`, `Salvar rascunho`, `Anexar` | `Descartar`).
- **RF-MAIL-10** Privacidade e segurança na leitura: HTML sanitizado por allowlist (bloqueio de XSS) e imagens externas bloqueadas por padrão até clique explícito em **`Carregar imagens`**.

