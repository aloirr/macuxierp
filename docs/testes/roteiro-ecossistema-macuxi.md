# Roteiro do teste completo do ecossistema Macuxi

Simulador do banco do cliente → Macuxi ERP → Macuxi FDV (BKO e app Campo).
Quem executa: Alexandre, no notebook e no celular. Escrito em 30/11/2026 (Manaus), a pedido do Alexandre (J1).

| Peça | Versão no ar | Onde |
|---|---|---|
| Simulador do banco do cliente | v1.0.2 | notebook, `ABRIR_SIMULADOR.bat` (o `.exe` é bloqueado no notebook da empresa) |
| Macuxi ERP | v0.3.34 | https://erp.macuxifdv.com.br (BKO) e `/config` (portal) |
| Macuxi FDV | v1.0.43 | BKO `fdv.macuxifdv.com.br/bko`, portal `fdv.macuxifdv.com.br/config`, APKs Campo e Gestão 1.0.43 |

**Regras do teste**
- O teste é na **empresa da thathyany** (decisão de 21/11, R-20261121-230608; confirmada em 30/11: "Vou usar a thathyany sim, pq a NF é so simulador"). A filial emissora tem de estar em **Homologação**, com a NF-e simulada; se aparecer **Produção**, pare e avise o gerente. O Simulador não sobrescreve dado real do piloto sem conferência: confira antes de enviar. Atenção ao código repetido entre irmãos na árvore do catálogo (já parou a fila da AM2808).
- Só dado fictício (a massa do Simulador já é inventada). Sem CPF, nome ou telefone real nos prints.
- Fiscal: só **Homologação, sem valor fiscal** (simulador da SEFAZ e A1 de teste). Se aparecer "Produção", **pare**.
- Chave e senha não vão para print, recado ou chat. A chave aparece **uma vez**: copie direto para o destino.

---

## 1. Preparação (uma vez)

### P1. Empresa de teste (thathyany) no ERP
1. Entre em `erp.macuxifdv.com.br/config` (superadmin, login por e-mail).
2. Menu **Empresas** → abra a empresa da thathyany. Se não houver: **Nova empresa** → tela **Criar empresa**.
   - Esperado: "Empresa criada. Ligue os módulos e crie o 1º administrador."
3. Na empresa, ligue os módulos **Cadastros, Pedido, Faturamento, Fiscal e Integração FDV**. Crie o 1º administrador.
- Se der errado: a `/v1/entrada` responde 403 com módulo Cadastros sem licença ou empresa suspensa.

### P2. Chave "Sistema do cliente → ERP" (para o Simulador)
1. Na empresa, aba **Integrações** → bloco **Sistema do cliente → ERP**.
2. Em **Código**, digite um código só desta empresa (ex.: `bancocliente-teste`) → **Gerar chave** → **Copiar** → **Já copiei**.
   - O código fica preso à empresa que o usou primeiro. Se `bancocliente` já estiver preso a outra empresa, use outro.
3. No notebook, abra o Simulador (`ABRIR_SIMULADOR.bat`). Na aba **Empresa**:
   - **Endereço do ERP**: `https://erp.macuxifdv.com.br`;
   - **Código do conector**: o mesmo do passo 2;
   - cole a **chave** → **Salvar** (vai para o cofre do Windows; a tela mostra só o começo).
4. Aba **Integração** → **Testar conexão**.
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
2. No vendedor, o **Código ERP** é o código do vendedor que vem do Simulador (ex.: `THA-VEN-001`). Faça isto **depois** do passo 4 (vendedores já no FDV).
   - Confira o código no ERP: **Cadastros** → **Equipe e carteira**.
3. A carteira chega pelo cliente (vendedor responsável). Confira em **Cadastros** → **Carteira** no BKO do FDV.
- Senha: temporária por e-mail, vale 72 h, troca no 1º acesso.

### P5. Faturamento de teste no ERP (BKO, admin da empresa de teste)
1. **Empresa** (Ambiente fiscal): a filial emissora em **Homologação, sem valor fiscal**.
2. **Notas fiscais** → **Bandeira da NF-e simulada**: ligue na filial emissora.
   - Sem ela a nota simulada **não volta faturada ao FDV** (RN-FAT-04).
   - A bandeira não troca o ambiente e não precisa de "aprovo produção fiscal".

### P6. APK 1.0.43 no celular
1. Portal do FDV → aba **Empresa** → cartão **Apps** → **Gerar link** (Macuxi Campo; também o Macuxi Gestão, obrigatório na 1.0.43).
2. O link vale 24 h. Confira o SHA-256 mostrado. Instale.
3. Antes do login, o app pede as **Permissões**: notificações, localização "o tempo todo", câmera e galeria.

---

## 2. Passo a passo de ponta a ponta

**1. Simulador: conferir a massa**
- Ação: aba **Dados** → **Conferir**; aba **Integração** → **Ver pendências**.
- Esperado: nada recusado; cerca de 56 mil registros pendentes (filiais, vendedores, formas e prazos, produtos, embalagens, preços, estoque, clientes e endereços).
- Se der errado: o **Conferir** mostra a linha e o campo. Corrija no Simulador ou use **Importar pasta CSV**.

**2. Simulador: enviar**
- Ação: **Integração** → **Enviar agora**. Vai em ordem, em lotes de até 5.000. Espere terminar.
- Esperado: aba **Histórico** com cada lote e as contagens, sem erro.
- Se der errado: dois cliques no lote mostram os erros por linha. Se ficou pela metade, **Enviar agora** de novo manda só o que falta.

**3. ERP: conferir o recebido**
- Ação: `/config` → **Empresas** → empresa de teste → aba **Integrações** (bloco **Sistema do cliente → ERP**) e aba **Dados**, tabela **Cadastros recebidos**.
- Esperado: cada cadastro com **Situação** carregada, **Última carga** de agora e **Com erro** = 0.
- No BKO do ERP, confira: **Cadastros** → **Clientes**, **Produtos**, **Tabelas de preço**, **Estoque**, **Condições de pagamento**, **Equipe e carteira** e **Filiais**.
- Se der errado: veja **Com erro** e use **Baixar erros**. Lote em **aguardando confirmação** é a trava de 30% de inativação: confirme no `/config`, como superadmin.

**4. ERP → FDV: descida**
- Ação: `/config` → **Integrações** → **Macuxi FDV** → **Integração** → empresa de teste. Clique **Atualizar** depois de alguns minutos.
- Esperado: **Enviados** e **Aceitos** subindo, quase iguais; no bloco **Cadastros**, cada cadastro "Em dia", com **Linhas** "aceitas de total" quase iguais.
- Se não subir: em **Ações ▾** do cadastro, use **Reenviar tudo ao FDV**, um cadastro por vez, na ordem filial → vendedor → condições → produto → preço → estoque → cliente.
- Se der errado: **Ações ▾** → **Visualizar log** do cadastro mostra os lotes; **Ver erros** no lote com erro mostra o registro (documento mascarado), o campo e o motivo. Aceitos menor que Enviados = recusa no Hub; veja o motivo no FDV (passo 5).

**5. FDV BKO: conferir**
- Ação: entre no BKO do FDV com o gestor (código da empresa + e-mail + senha). Veja:
  - **Cadastros** → **Clientes** e **Carteira**;
  - **Produtos** → **Catálogo** (com o estoque) e **Tabelas de preço**;
  - **Sistema** → **Integração ERP** (monitor).
- Esperado: as mesmas quantidades do ERP; preço e estoque nos produtos; clientes com vendedor.
- Se der errado: no monitor, veja os registros recusados (`regra_invalida`). Cliente sem tabela de preço é dado do ERP, não do FDV.

**6. FDV BKO: ligar o vendedor**
- Ação: faça o passo P4.2 (Código ERP do vendedor).
- Esperado: o vendedor vê a carteira dele.

**7. App Campo: login e sincronização**
- Ação: abra o Campo e entre com **código da empresa + e-mail + senha**.
  - Na 1.0.43 **ainda pede o código da empresa**. O login só com e-mail é da 1.0.44 (T-0209).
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
- Ação: **Pedidos a faturar** → o pedido → **Emitir**.
- Esperado: o diálogo mostra **"Ambiente: Homologação, sem valor fiscal"**. Se mostrar Produção, **pare**.

**13. ERP: a nota**
- Ação: **Notas fiscais** → **Atualizar** até a nota sair de "Em processamento" → abra a nota → **Baixar DANFE**.
- Esperado:
  - nota **Autorizada**, com o selo de Homologação;
  - número e série na sequência da filial;
  - chave de 44 dígitos;
  - o DANFE com "sem valor fiscal" e a mesma chave.
- Anote o número, a série e a chave. O pedido no ERP fica **Faturado**.
- Se der errado: a nota rejeitada aparece em **Rejeições**.

**14. FDV: o status e a chave voltam**
- Ação: no app Campo → **Pedidos** → o pedido → **Sincronizar**. No BKO do FDV → **Operação** → **Pedidos** → abra a gaveta do pedido.
- Esperado:
  - histórico **Faturado**;
  - seção **Faturamento** com o número da NF e a **mesma chave** do passo 13 (botão copiar);
  - na gaveta do BKO, a coluna **Faturado** e a tabela **Nota**.
- Se der errado:
  - sem a chave = bandeira desligada (P5.2), que é a regra RN-FAT-04, não defeito;
  - com a bandeira ligada e sem a chave = achado novo. Anote a hora e o número do pedido e mande ao gerente. O ERP não tem tela do retorno (lacuna L-1 da T-0089); a conferência é feita pela equipe.

---

## 3. Riscos conhecidos (o que ainda não foi validado)

1. **T-0089 aberta.** A jornada do pedido do FDV até a NF-e e a volta ao FDV nunca foi fotografada em produção. Ela dependia da bandeira (P5.2). O teste de hoje é a primeira prova real dos passos 11 a 14.
2. **Sem tela do retorno no ERP (L-1).** A volta do status e da chave só se vê no FDV.
3. **Regras fiscais inertes em produção** (T-0127). Sem carga em `fiscal.regra_tributaria`, o cálculo sai "sem regra" e os campos são omitidos. Os impostos da nota de teste **não** provam o cálculo fiscal.
4. **ST e IPI ao FDV desligados.** A lista de tenants está vazia e espera a v1.0.44 do FDV (T-0208 lá). O pedido no app sai sem ST e IPI.
5. **Campos fiscais da entrada** (Simulador v1.0.2, T-0057: CRT da filial, NCM, CEST, regime de PIS/COFINS) estão corrigidos, mas **sem piloto**. Confira um produto e uma filial no ERP depois do passo 3.
6. **Pedido recusado por cadastro ausente é final no Hub** e não se reprocessa.
7. **Carga grande** (cerca de 56 mil registros, mais de 30 mil preços). Pode levar tempo no Hub. No FDV, a T-0118 (pool de conexões trava com pushes de pedido simultâneos) segue aberta.
8. **FDV, catálogo:** código repetido entre irmãos na árvore já parou a fila da AM2808. A massa do Simulador não manda árvore, mas fique atento a "outbox parada" no monitor.
9. **FDV, T-0120 aberta:** de-para da condição de pagamento e vínculo cliente → tabela de preço vindos do ERP. Cliente sem preço no app pode ser isso.
10. **FDV, login:** na 1.0.43 o app e o BKO ainda pedem o código da empresa. O login só com e-mail é da 1.0.44 (T-0209).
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
| P5 Homologação e bandeira | | | | |
| P6 APK 1.0.43 | | | | |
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
