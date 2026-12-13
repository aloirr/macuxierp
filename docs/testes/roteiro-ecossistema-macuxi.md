# Roteiro do teste completo do ecossistema Macuxi

Simulador do banco do cliente → Macuxi ERP → Macuxi FDV (BKO e app Campo).
Roteiro de Alexandre para notebook e celular, escrito em 30/11/2026 (Manaus). Preparação fiscal revisada em 12/12/2026 após ensaio local com dados fictícios.

| Peça | Versão conferida em 13/12/2026 | Onde |
|---|---|---|
| Simulador do banco do cliente | v1.0.24 | [MacuxiSimulador.zip](https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador.zip), com `MacuxiSimulador.exe` e `Iniciar Simulador.bat` para notebook que bloqueia o executável |
| Macuxi ERP | v0.3.87 | https://erp.macuxifdv.com.br (BKO) e `/config` (portal) |
| Macuxi FDV | v1.0.87 | BKO `fdv.macuxifdv.com.br/bko`, portal `fdv.macuxifdv.com.br/config` e APKs oficiais Campo e Gestão v1.0.87 |

**Regras do teste**
- O teste é na **empresa da Thathyany** (R-20261121-230608, confirmada em 30/11). Use somente os registros fictícios destinados ao ensaio. Confira o destino e os códigos antes de enviar, para preservar os dados reais do piloto. Atenção ao código repetido entre irmãos na árvore do catálogo (já parou a fila da AM2808).
- Só dado fictício (a massa do Simulador já é inventada). Sem CPF, nome ou telefone real nos prints.
- Emissão fiscal só em **Homologação, sem valor fiscal**, com o **simulador da SEFAZ**, A1 de teste e os pré-requisitos de P5 conferidos. Se aparecer **Produção** ou o destino simulado não estiver confirmado, **pare e avise o gerente**.
- Chave e senha não vão para print, recado ou chat. A chave aparece **uma vez**: copie direto para o destino.

---

## 1. Preparação (uma vez)

### P1. Empresa de teste (thathyany) no ERP
1. Entre em `erp.macuxifdv.com.br/config` (superadmin, login por e-mail).
2. Menu **Empresas** → abra a empresa da thathyany. Se não houver: **Nova empresa** → tela **Criar empresa**.
   - Esperado: "Empresa criada. Ligue os módulos e crie o 1º administrador."
3. Na empresa, ligue os módulos **Cadastros, Pedido, Faturamento, Fiscal e Integração FDV**. Crie o 1º administrador.
- Se a API responder 403, confira a licença de Cadastros e se a empresa está ativa.

### P2. Chave "Sistema do cliente → ERP" (para o Simulador)
1. Na empresa, aba **Integrações** → bloco **Sistema do cliente → ERP**.
2. Em **Código**, digite um código só desta empresa (ex.: `bancocliente-teste`) → **Gerar chave** → **Copiar** → **Já copiei**.
   - O código fica preso à empresa que o usou primeiro. Se `bancocliente` já estiver preso a outra empresa, use outro.
3. No notebook, extraia o ZIP e abra o Simulador. Use `Iniciar Simulador.bat` com Python 3.12 se o computador bloquear o executável. Na aba **Empresa**:
   - informe `https://erp.macuxifdv.com.br` em **Endereço do ERP**
   - use o código do passo 2 em **Conector**
   - cole o valor em **Chave da API** e clique em **Salvar e conectar**. A chave fica no cofre do Windows e a tela mostra só o começo.
4. Aba **Endpoints** → **Testar tudo**.
- Esperado: conexão OK. No ERP, o bloco mostra **Situação** e **Último contato** de agora.
- Se der errado: 401 = código ou chave errados (ou chave trocada); 403 = empresa inativa ou Cadastros sem licença; 503 = servidor sem o pepper da entrada (chamar o engenheiro).

### P3. Chave do FDV (Hub) para o ERP
1. No portal do FDV (`fdv.macuxifdv.com.br/config`), entre com o admin do **tenant de teste do FDV**. Vá a **Empresas** → a empresa → aba **Integração**.
2. Lado **Integração via API** → **Gerar credencial**.
   - Marque **"Envia os pedidos aprovados ao ERP"**: vem **desmarcado**, e sem ele o ERP não recebe pedido (403).
3. Copie o **Código do conector** e a **chave** (começa com `mxc_`). A chave aparece uma vez.
4. No `/config` do ERP: menu **Integrações** → **Macuxi FDV** → **Integração** → escolha a empresa de teste.
5. Preencha **Código**, **Chave** e **Ambiente** → **Salvar chave** → **Testar conexão**.
6. No bloco **Cadastros**, ligue cada cadastro (**Ações ▾** → **Ligar** → confirmar).
- Esperado: Situação "Em dia" (ou "Enviando…" durante a carga) em todos e contato OK no bloco **Chave da API e status**.
- Se der errado: chave do lado "via Conector" em vez de "via API"; chave gerada de novo no FDV (a antiga para na hora); ambiente errado.

### P4. Usuários do FDV (BKO do tenant de teste)
1. BKO do FDV → **Acesso** → **Usuários** → **Novo usuário**:
   - um **gestor** (para aprovar pedido);
   - um **vendedor** (perfil Vendedor), com e-mail fictício de teste.
2. No vendedor, o **Código ERP** é o código do vendedor que vem do Simulador. Confira o `external_id` em `vendedor.csv` e faça a ligação **depois** do passo 4 (vendedores já no FDV).
   - Confira o código no ERP: **Cadastros** → **Equipe e carteira**.
3. A carteira chega pelo cliente (vendedor responsável). Confira em **Cadastros** → **Carteira** no BKO do FDV.
- Senha: temporária por e-mail, vale 72 h, troca no 1º acesso.

### P5. Faturamento de teste no ERP (BKO, admin da empresa de teste)

Faça a checagem depois de as filiais chegarem ao ERP (passo 3) e repita a conferência do ambiente antes de emitir (passo 12).

1. **Empresa → Ambiente fiscal** → localize a filial emissora de teste no quadro e confirme **Homologação**. Confirme com o gerente que o destino da emissão é o **simulador da SEFAZ**. Se aparecer **Produção**, pare.
2. **Cadastros → Filiais** → abra a filial emissora do pedido e confira **Inscrição estadual**, UF, município, CRT e o regime de PIS/COFINS quando o CRT exigir. O `filial.csv` do ZIP **v1.0.24 não inclui IE**. Preencha essa inscrição somente com o valor válido da massa fictícia aprovada para a filial de ensaio. Em **Parâmetros → Faturamento e NF-e**, confira **Emite NF-e**, a série e a numeração inicial configuradas para a filial.
3. **Empresa → Certificado A1** → selecione a mesma filial, envie o **A1 de teste válido**, em `.pfx` ou `.p12`, e confira que está ativo. O certificado deve corresponder ao CNPJ fictício da filial. Use **Enviar certificado** na tela do ERP, sem compartilhar arquivo ou senha.
4. **Regras fiscais → Qual regra vale** → consulte com NCM, CFOP, UF de origem e destino, tipo de cliente e CRT do pedido. Confira uma regra **vigente e compatível** para ICMS, PIS e COFINS e para os demais tributos aplicáveis. Se aparecer **Sem regra**, peça ao responsável fiscal a configuração fictícia do ensaio antes de repetir. Não aplique ao piloto as alíquotas de uma massa de teste.
5. **Notas fiscais → Bandeira da NF-e simulada** → na mesma filial, confirme **Ligada** para **Faturamento real com NF-e simulada**. Essa opção faz a nota simulada contar como faturamento para o FDV (RN-FAT-04) e mantém o ambiente fiscal em homologação. Use a bandeira apenas no cenário de ensaio autorizado.

### P6. APK oficial no celular
1. No celular, abra o [download do Campo](https://api.macuxifdv.com.br/v1/apps/baixar/campo). Baixe também o [Gestão](https://api.macuxifdv.com.br/v1/apps/baixar/gestao) se a aprovação do pedido for feita pelo app.
2. Se a equipe de publicação disponibilizar o SHA-256 para a versão e o app baixados, compare com o do arquivo antes de instalar. Após instalar, confira a versão no app. A versão publicada conferida para os dois apps é **v1.0.87**.

---

## 2. Passo a passo de ponta a ponta

**1. Simulador: conferir a massa**
- Ação: aba **Empresa** → **Carregar pasta CSV…** → confira a pasta e selecione **Confirmar e ir para Endpoints**. Em **Endpoints**, use **Ações ▾ → Conferir formato** e **Atualizar pendências**.
- Esperado: nada recusado. A massa completa tem cerca de 56 mil registros nos oito cadastros, com embalagens no produto e endereços no cliente.
- Se der errado: a conferência mostra o arquivo, a linha e o campo. Corrija a massa fictícia antes de importar ou enviar.

**2. Simulador: enviar**
- Ação: **Endpoints → Enviar tudo**, em modo delta. Vai em ordem, em lotes de até 5.000. Espere terminar.
- Esperado: o **Log** mostra cada lote e as contagens, sem erro.
- Se der errado: abra os detalhes do lote no **Log**. Depois de corrigir, execute **Enviar tudo** novamente para enviar o delta pendente.

**3. ERP: conferir o recebido**
- Ação: `/config` → **Empresas** → empresa de teste → aba **Integrações** (bloco **Sistema do cliente → ERP**) e aba **Dados**, tabela **Cadastros recebidos**.
- Esperado: cada cadastro com **Situação** carregada, **Última carga** de agora e **Com erro** = 0.
- No BKO do ERP, confira: **Cadastros** → **Clientes**, **Produtos**, **Tabelas de preço**, **Estoque**, **Condições de pagamento**, **Equipe e carteira** e **Filiais**.
- Se der errado: veja **Com erro** e use **Baixar erros**. Se o lote estiver **aguardando confirmação** por causa da trava de 30% de inativação, pare e confira o modo delta e a massa antes de continuar.

**4. ERP → FDV: descida**
- Ação: `/config` → **Integrações** → **Macuxi FDV** → **Integração** → empresa de teste. Clique **Atualizar** depois de alguns minutos.
- Esperado: **Enviados** e **Aceitos** subindo, quase iguais; no bloco **Cadastros**, cada cadastro "Em dia", com **Linhas** "aceitas de total" quase iguais.
- Se não subir: em **Ações ▾** do cadastro, use **Reenviar tudo ao FDV**, um cadastro por vez, na ordem filial → vendedor → condições → produto → preço → estoque → cliente.
- Se der errado: **Ações ▾** → **Visualizar log** do cadastro mostra os lotes; **Ver erros** no lote com erro mostra o registro (documento mascarado), o campo e o motivo. Aceitos menor que Enviados = recusa no Hub; veja o motivo no FDV (passo 5).

**5. FDV BKO: conferir**
- Ação: entre no BKO do FDV com o **e-mail e a senha** do gestor da empresa de teste. Veja:
  - **Cadastros** → **Clientes** e **Carteira**;
  - **Produtos** → **Catálogo** (com o estoque) e **Tabelas de preço**;
  - **Sistema** → **Integração ERP** (monitor).
- Esperado: as mesmas quantidades do ERP; preço e estoque nos produtos; clientes com vendedor.
- Se der errado: no monitor, veja os registros recusados (`regra_invalida`). Cliente sem tabela de preço é dado do ERP, não do FDV.

**6. FDV BKO: ligar o vendedor**
- Ação: faça o passo P4.2 (Código ERP do vendedor).
- Esperado: o vendedor vê a carteira dele.

**7. App Campo: login e sincronização**
- Ação: abra o Campo e entre com **e-mail e senha** do vendedor de teste. A empresa vem da conta. Se o app pedir código da empresa, confira a versão instalada (P6).
- Esperado: a 1ª carga vai até **"Tudo pronto!"**. Depois, **Sincronizar** no Início.
- Se der errado: vendedor sem carteira = Código ERP errado (P4.2) ou cliente sem vendedor na massa.

**8. App: cliente e catálogo**
- Ação: abra um cliente da carteira. Depois **Mais** → **Catálogo** → um produto.
- Esperado: **"Preço para este cliente"** e **Estoque** com a hora, pela filial do cliente. Os valores batem com o ERP.
- Se der errado: sem preço = preço sem tabela ou filial do cliente; sem estoque = estoque de outra filial.

**9. App: fazer o pedido**
- Ação: na ficha do cliente → **Novo pedido**. Preencha as abas Venda · Itens · Entrega · Resumo → **Salvar e enviar pedido**. Anote o número do pedido no app.
- Esperado: o pedido aparece em **Pedidos** com o histórico **Enviado** / **Em aprovação**.
- Se der errado: offline, o pedido fica na fila. Use **Perfil** → **Fila do aparelho** → **Enviar agora**.

**10. FDV: aprovar o pedido**
- Ação: o gestor aprova no FDV (BKO **Operação** → **Pedidos**, ou app Gestão).
- Esperado: status **Aprovado**. Só o pedido aprovado vai ao ERP.
- A aprovação é do FDV: no ERP **não há botão Aprovar** para pedido do FDV.

**11. ERP: o pedido chega**
- Ação: BKO do ERP → **Pedidos**. Espere de 1 a 2 minutos e filtre a origem FDV.
- Esperado:
  - o pedido aparece com o número do ERP;
  - o detalhe mostra **"Aprovado no Macuxi FDV em …"**;
  - itens, quantidades e total iguais aos do app;
  - no app, o histórico mostra **Recebido no ERP**.
- Se der errado:
  - não chegou = "Envia os pedidos aprovados ao ERP" desmarcado no FDV (P3.2);
  - recusado (`rejeitado_erp`) = cadastro ausente ou prazo acima do prazo médio do cliente (RN-PED-07). Essa recusa é final no Hub: faça outro pedido.

**12. ERP: faturar (NF-e em homologação)**
- Ação: confira a filial do pedido e a preparação P5. Em **Pedidos a faturar**, selecione o pedido → **Emitir**. Confirme a operação só depois de o diálogo mostrar **Ambiente: Homologação, sem valor fiscal**. Se mostrar **Produção**, pare.
- Se a API recusar com **400** e a mensagem **Cadastre a inscrição estadual da filial emissora**, confira a IE na mesma filial (P5.2). Em caso de erro de certificado, confira P5.3. A recusa **422 / RN-FIS-01** indica que falta uma regra aplicável ou que há conflito na seleção. Confira a consulta de P5.4 antes de repetir.

**13. ERP: a nota**
- Ação: **Notas fiscais** → **Atualizar** até a nota sair de "Em processamento" → abra a nota → **Baixar DANFE**.
- Esperado:
  - nota **Autorizada**, com o selo de Homologação;
  - número e série na sequência da filial;
  - chave de 44 dígitos;
  - no XML autorizado, `tpAmb=2` e `cStat=100`;
  - o DANFE com "sem valor fiscal" e a mesma chave.
- Anote o número, a série e a chave. O pedido no ERP fica **Faturado**.
- Se der errado: a nota rejeitada aparece em **Rejeições**.

**14. FDV: o status e a chave voltam**
- Ação: no app Campo → **Pedidos** → o pedido → **Sincronizar**. No BKO do FDV → **Operação** → **Pedidos** → abra a gaveta do pedido.
- Esperado:
  - histórico **Faturado**;
  - seção **Faturamento** com o número da NF e a **mesma chave** do passo 13 (botão copiar);
  - na gaveta do BKO, a coluna **Faturado** e a tabela **Nota**.
- Se a chave estiver ausente, confira se a bandeira estava ligada **na emissão** (P5.5, RN-FAT-04).
- No ensaio local com as versões da tabela, a NF-e foi autorizada com a bandeira ligada e a coleta do FDV retornou `sem_novidade`. Para confirmar a correção, repita este passo no piloto autorizado com as versões corrigidas do ERP e do FDV e confira **Faturado**, o número da nota e a chave. Se ainda não aparecerem, anote a hora e o número do pedido e mande ao gerente.

---

## 3. Riscos conhecidos (o que ainda não foi validado)

1. **Alcance da prova fiscal em 12/12/2026.** No ensaio local com dados fictícios, houve recusa com IE ausente e, após preencher IE e enviar o A1 de teste, nova recusa sem regra ICMS. Depois de configurar a regra vigente compatível e ligar a bandeira em homologação, o simulador da SEFAZ autorizou a NF-e com `tpAmb=2` e `cStat=100`. O XML passou no XSD e o DANFE foi gerado. Confirme os passos 11 a 14 no piloto autorizado separadamente.
2. **Sem tela do retorno no ERP (L-1).** A volta do status e da chave só se vê no FDV.
3. **Regra fiscal depende do cenário.** A nota fictícia confirma a emissão daquele pedido em homologação. Confira a vigência e a compatibilidade na data da nova emissão (P5.4).
4. **ST e IPI fora da evidência deste ensaio.** Para testar esses tributos, valide um pedido com regras específicas e confira o resultado no ERP e no FDV.
5. **Campos fiscais da entrada.** Depois do passo 3, confira o CRT, o regime de PIS/COFINS e a IE da filial, além do NCM e do CEST dos produtos quando aplicável.
6. **Pedido recusado por cadastro ausente é final no Hub** e não se reprocessa.
7. **Carga grande** (cerca de 56 mil registros, mais de 30 mil preços). Pode levar tempo no Hub. No FDV, a T-0118 (pool de conexões trava com pushes de pedido simultâneos) segue aberta.
8. **FDV, catálogo:** código repetido entre irmãos na árvore já parou a fila da AM2808. Se enviar produtos com árvore embutida, confira o monitor de integração.
9. **FDV, T-0120 aberta:** de-para da condição de pagamento e vínculo cliente → tabela de preço vindos do ERP. Cliente sem preço no app pode ser isso.
10. **FDV, login:** confirme o perfil vinculado ao e-mail de teste antes de sincronizar ou aprovar um pedido.
11. **Endereços do FDV em transição** (ADR 0071). Os antigos `bko.` e `config.` ainda respondem. A T-0202 e a T-0194 mudam onde se gera a chave.
12. **ERP, T-0061 aberta:** carga completa com a parte final vazia não pode ir ao Hub. Se o "Reenviar tudo" travar em um cadastro, é candidato.
13. **Filial do Simulador:** o CNPJ fictício (raiz 11222333) não é o da filial da thathyany. A nota sai com o emitente da filial emissora do ERP; confira qual filial o pedido usou.

---

## 4. Folha de anotação

Data: ____/____/2026 · Início: ____h____ · Fim: ____h____ (Manaus)

| Passo | OK / Erro | Hora | Print (nome do arquivo) | Observação |
|---|---|---|---|---|
| P1 Empresa de teste | | | | |
| P2 Chave Simulador → ERP | | | | |
| P3 Chave FDV → ERP | | | | |
| P4 Usuários FDV | | | | |
| P5 Homologação, IE, A1, regra e bandeira | | | | |
| P6 APK oficial | | | | |
| 1 Conferir massa | | | | |
| 2 Enviar | | | | |
| 3 Recebido no ERP | | | | |
| 4 Descida ao FDV | | | | |
| 5 BKO do FDV | | | | |
| 6 Vendedor ligado | | | | |
| 7 Login e sync no app | | | | |
| 8 Cliente e catálogo | | | | |
| 9 Pedido no app | | | | |
| 10 Aprovação no FDV | | | | |
| 11 Pedido no ERP | | | | |
| 12 Emitir | | | | |
| 13 Nota autorizada | | | | |
| 14 Status e chave no FDV | | | | |

Nos prints, não mostre senha, chave nem dado pessoal.
