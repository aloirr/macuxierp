# Recado ao time do Macuxi FDV: aplicar o padrão de design do ERP

Autocontido: o time do FDV não precisa ler o repositório do ERP para entender o que fazer. Autor: `designer-ux` do Macuxi ERP · 30/11/2026. Quem decide o que entra no FDV e quando é o **dono do produto FDV**; este texto é a regra e a simulação, não uma ordem de alteração do repositório do FDV.

## 1. Decisão do Alexandre (30/11/2026, ~12h15, Manaus), texto literal
"SIM-MENU aprovado / SIM-JANELA aprovado / N1 a / N2 sim / N3 sim / N4 sim / N5 a / N6 a / N7 a / N8 a — adorei. parabéns. Coloque como padrão de design do erp e já de o recado para o fdv fazer a mesma coisa."

Leitura das letras: **N1 a** abas API e Conector nos dois produtos · **N2** perfis Supervisor e Administrativo (e Promotor no FDV) · **N3** os vendedores viram usuários sem acesso, com código e carteira · **N4** Auditoria em Acesso, só para o administrador · **N5 a** ERP v0.3.38 e FDV v1.0.46, depois do catálogo · **N6 a** coluna "Enviar" na aba Conector (liga/desliga dos cadastros enviados) · **N7 a** Carteira em Parâmetros · **N8 a** os parâmetros "a confirmar" entram com valor padrão.

## 2. Menu padrão (o mesmo do ERP)
Ordem: **itens de negócio do FDV** (Início, Vendas, Cadastros, Relatórios…; ilustrativos, o time do FDV confirma os reais) · **Empresa** (Dados cadastrais · Licenças · Integração com as abas **API | Conector**) · **Parâmetros** · **Acesso** (Usuários · Auditoria, só administrador) · **Plataforma** (só para o time Macuxi).

- **Regra: não há `/config` separado para o cliente.** O config faz parte do menu geral, quando o usuário loga. `/config` só existe para o time Macuxi, como a Plataforma. As rotas antigas `/config/*` redirecionam.
- Acordeão: só o grupo da tela atual abre. Item ativo em pílula `grafite-menu` com barra laranja; títulos de grupo em caixa-alta `solClaro`; no celular, o menu é uma gaveta sob o topo de 52 px.
- Topo do time Macuxi: grafite, selo "Plataforma" e seletor de empresa; com uma empresa escolhida o time vê só Empresa e Acesso, sem dado de negócio.

**Mapa dos itens do portal `/config` e do menu atual do FDV para os novos**

| Hoje no FDV | Passa a ser |
|---|---|
| `/config` › aba Empresa | Empresa › Dados cadastrais (o campo Fuso horário sai e vai para Parâmetros › Geral) |
| (não existia) | Empresa › Licenças (novo; módulos, situação, desde, usuários) |
| `/config` › Integração via Conector | Empresa › Integração › aba Conector |
| `/config` › Integração via API | Empresa › Integração › aba API |
| `/config` › Acesso | Acesso › Usuários |
| Equipe › Vendedores e Promotores | Acesso › Usuários (perfil, superior e aba Carteira) e Parâmetros › Carteira |
| Registros por lote, cadastros enviados e fuso (portal `/config`) | Parâmetros (ver seção 6) |
| Empresas, equipe Macuxi e demais telas do `/config` do time | Plataforma (só time Macuxi) |

## 3. Regra da janela: Editar e + Novo
Vale para toda tela de **cadastro com lista**.
- A tela abre na **lista** (colunas que identificam o registro e busca acima). Na linha: **Editar** à vista e **Ações ▾** (Duplicar onde fizer sentido; traço; Excluir ou Inativar em vermelho, por último). **+ Novo** na barra do rodapé da página, com esse texto exato.
- **Editar e + Novo abrem uma janela sobre a lista**, com véu que começa abaixo do topo (o topo nunca escurece) e cobre o rodapé da página. Título "Editar <registro> · <nome>" ou "Novo <registro>"; `role="dialog"` e `aria-modal="true"`.
- **Abas dentro da janela** só quando houver mais de 2 grupos de campos; a primeira aba se chama **"Dados cadastrais"**; aba ativa com sublinhado laranja e peso 600; aba ainda indisponível (por exemplo, Carteira de usuário novo) desabilitada com cadeado e a dica "Disponível depois de salvar".
- **Rodapé próprio e sempre à vista**: **Salvar** à esquerda e **Cancelar**; **X**, **Esc** (e "← Voltar" no celular) fecham sem gravar. Foco preso na janela e devolvido ao botão de origem; foco inicial no 1º campo. Dentro da janela não abre outra janela.
- **Tamanhos**: média **640 px** (formulário curto, até 1 grupo ou 6 campos, e diálogos com campo) e grande **960 px** (com abas); altura máxima 88vh; rolagem só no corpo. **No 390 px, tela cheia abaixo do topo de 52 px**, com "← Voltar", botões no rodapé e alvos de 44 px.
- **Ao salvar**: a janela fecha, a lista mostra a linha atualizada (realce leve em `nevoa` com filete lateral) e o aviso "<Registro> salvo." (`role="status"`). Se falhar, a janela continua aberta com o erro.
- **Endereço direto**: `?editar=<id>` e `?novo=1` abrem a janela por cima da lista; o Voltar do navegador fecha a janela.
- **Ficam como página** (sem janela): listas de documentos (Pedidos, Notas fiscais e semelhantes) e telas de configuração (Dados cadastrais da empresa, Licenças, Integração, Parâmetros). Parâmetros › Carteira reaproveita a janela só no "Transferir".

## 4. Empresa › Integração: abas API e Conector
- **No FDV**: **Conector** = o Conector on-premise (baixar, credencial, bases); **API** = o ERP falando direto com o Hub. (No ERP o sentido é outro: API = o sistema do cliente falando com o ERP; Conector = ERP → Macuxi FDV. O nome é o mesmo, o subtítulo curto do bloco diz o sentido.)
- **Ficha "Chave e status"**, simples: **Código** · **Situação** (selo Ativa / Parada / Revogada) · **Último contato** · **Chave começa com…**. A barra do bloco, no rodapé do bloco: **Trocar chave** · **Copiar chave** · **Revogar chave**.
- **Tabela "Cadastros"**, uma linha por endpoint: **Cadastro** · **Endpoint** · **Situação** · **Último envio** · **Com erro** · **Ações ▾**, com **"Visualizar log"** sempre como primeiro item do menu da linha.
- **Aba Conector: coluna "Enviar"** (N6), caixa liga/desliga por cadastro enviado ao outro lado. Isso substitui qualquer painel "Cadastros enviados" em Parâmetros › Integração; os PNG anexos (tela 14) ainda mostram o painel antigo, e a regra vale sobre o PNG.

## 5. Usuários e hierarquia
- **Vendedor é usuário.** Um cadastro só em **Acesso › Usuários**: nome, e-mail, **perfil**, **superior imediato**, **gerente** (herdado do superior, só leitura) e **"Acessa o sistema"** (usa 1 licença; quem não acessa não precisa de e-mail nem de licença). Exemplo: usuário "Fulano de Tal", perfil Vendedor, superior "Supervisor X" (perfil Supervisor), que tem o gerente "Y": o vendedor tem automaticamente o gerente Y. Sem ciclo; o superior precisa ter o perfil certo.
- **Perfis** (N2): Vendedor, **Supervisor**, **Administrativo** e **Promotor** (no FDV) além dos que já existem (gerente, administrador e os demais).
- **Aba Carteira** no usuário (dentro da janela grande): clientes do vendedor, com Transferir selecionados · Acrescentar cliente · Retirar selecionados; histórico com data. A carteira é o campo "vendedor" do cliente.
- **Parâmetros › Carteira** (N7): busca de qualquer vendedor, tabela com seleção, "Transferir selecionados" (janela média, campo "Para"), acrescentar e retirar, histórico.
- **Vendedores existentes** (N3) viram usuários **sem acesso** (sem e-mail e sem licença), com código e carteira. Pedido, nota e meta gravam vendedor, supervisor e gerente **do momento**.
- **Lista de usuários**: Nome · Perfil · Superior · Gerente · Acessa o sistema · Situação; **Auditoria** em Acesso só para o administrador (N4).

## 6. Menu Parâmetros e a revisão no FDV
O FDV já tem Parâmetros por seção, cada uma gravando só os parâmetros do próprio módulo. A revisão, com a mesma ideia aplicada ao ERP (nomes do FDV ilustrativos, o time confirma):
- **Geral** (recebe o **fuso**, que sai de Empresa › Dados cadastrais) · **Clientes** (Farol) · **Metas e RV** (plano de RV) · **Pesquisa** (**bloqueada sem licença**: só o título e a faixa "Módulo Pesquisa não licenciado · Fale com a Macuxi", sem campos nem rodapé) · **Alertas do gestor** · **Integração** · **Carteira**.
- **Sai do portal `/config` para Parâmetros › Integração**: **Registros por lote** (editável pelo administrador, dentro do teto) e, se existir, a frequência de busca. **Cadastros enviados** vai para a coluna "Enviar" da aba Conector (N6). **Fuso** vai para Parâmetros › Geral.
- Cada seção: painéis lado a lado na grade de 12 colunas, **Descartar · Salvar** na barra do rodapé, um só campo por parâmetro (sem duplicar o fuso em empresa e em parâmetro).
- **Parâmetros "a confirmar" entram com valor padrão** (N8): o padrão é o comportamento de hoje, então nada muda até o administrador editar.

## 7. Regras de design (valem para os dois produtos)
- **Tokens do ERP valem para os dois** (`packages/ui/src/tokens.css`): nenhuma cor, tamanho ou sombra solta. A janela traz tokens novos, decididos, que o ERP publica na implementação: `--mx-cor-veu`, `--mx-sombra-janela`, `--mx-sombra-flutuante`, `--mx-sombra-rodape`, `--mx-janela-media` (640 px), `--mx-janela-grande` (960 px) e `--mx-medida-canto-controle` (6 px).
- **Grade de 12 colunas**, a página preenche a largura antes de descer; campo curto em 1 a 2 colunas; cartões lado a lado (mínimo 280 px; um embaixo do outro só abaixo de 768 px). Conferência no print em 1366 e 1920 px.
- **Botões embaixo e juntos**: uma barra de botões por bloco, no rodapé do bloco; as ações da página, na barra do rodapé da página; fora dela só a busca e os links de linha.
- **Ações ▾** para as ações secundárias da linha; o destrutivo por último, em vermelho `#A8261B`, com o rótulo dizendo "Excluir" ou "Inativar".
- **Alvo de toque de 44 px** no 390 px. **Texto de 13 px no desktop** (como no ERP) e **15 px de base no celular**.
- Dado só de leitura vira texto; aviso de status vira selo; o destaque nunca depende só da cor; sem texto redundante.

## 8. Estimativa do FDV (tempo do dono + 15%)
Soma dos totais por frente das simulações do ERP (menu Empresa/Acesso; hierarquia; parâmetros; janela). **Só por pedido do dono do produto FDV.**

| Frente | Integração web | Integração Hub | Padronização | Testes | Total (dono → com 15%, min) |
|---|---|---|---|---|---|
| Menu Empresa e Acesso | 360 → 414 | 120 → 138 | 90 → 104 | 90 → 104 | 660 → 760 |
| Hierarquia de usuários e carteira | 240 → 276 | 90 → 104 | n/a | 90 → 104 | 420 → 484 |
| Parâmetros | 360 → 414 | 150 → 173 | 60 → 69 | 120 → 138 | 690 → 794 |
| Janela de cadastro | 240 → 276 | n/a | 60 → 69 | 80 → 92 | 380 → 437 |
| **Total** | **1.200 → 1.380** | **360 → 415** | **210 → 242** | **380 → 438** | **2.150 → 2.475 (≈ 41h15)** |

Somas conferidas: por frente, 360+120+90+90 = 660, 240+90+90 = 420, 360+150+60+120 = 690 e 240+60+80 = 380; com 15%, 414+138+104+104 = 760, 276+104+104 = 484, 414+173+69+138 = 794 e 276+69+92 = 437. Totais por coluna: 1.200 + 360 + 210 + 380 = 2.150 e 1.380 + 415 + 242 + 438 = 2.475. Cada valor com 15% é arredondado ao minuto inteiro, por isso 2.475 e não 2.472,5. Os números de esforço vêm do ERP e são premissa: o time do FDV refaz com o tempo do próprio dono. A mudança do N6 (coluna "Enviar" no lugar de um painel) não altera o total.

## 9. Versão
**FDV v1.0.46, depois do catálogo** (ERP v0.3.38).

## 10. O que o time do FDV confirma
- Os **nomes dos itens de negócio do menu e dos módulos de licença** do FDV nas telas são ilustrativos (não houve acesso ao repositório do FDV para a simulação).
- Os **perfis que já existem** no FDV e como ficam Vendedor, Supervisor, Gerente e Promotor hoje; se há mais algum.
- As **seções de Parâmetros do FDV** e os nomes dos painéis (Clientes › Farol, Metas e RV, Alertas do gestor).
- Os caminhos dos endpoints e os números e nomes das telas são fictícios.
- Qual tela do FDV usa janela média ou grande e quais são de documento (ficam como página).

## 11. O que o time do FDV NÃO deve alterar sem o dono do produto
- A **regra de negócio e as permissões** do FDV (perfil, licença do módulo, tenant e a API do Hub): a mudança de menu e de janela não muda regra nem contrato.
- A **hierarquia e a carteira**, a migração dos vendedores e o snapshot em pedido, nota e meta: decisão e RN do dono do produto.
- **Contratos de integração com o ERP** (API do Hub `/integracao/v1`) e a **marca**: cor nova só com o `design-de-marca`.
- O que está **fora** deste padrão: telas de documento, telas de consulta e o app Android.
- Nada de copiar código do ERP: copia-se a regra.

## 12. Anexos (PNG da simulação, para o time do FDV abrir)
Caminhos em `docs/design/simulacoes/menu-empresa-acesso/` do repositório do ERP: `fdv-1366-1-menu.png` a `fdv-1366-18-condicao-nova.png` (computador) e `fdv-390-1-menu.png` a `fdv-390-18-condicao-nova.png` (celular). Principais:

| Tela | Computador | Celular |
|---|---|---|
| 1 Menu | `fdv-1366-1-menu.png` | `fdv-390-1-menu.png` |
| 2 Dados cadastrais | `fdv-1366-2-dados-cadastrais.png` | `fdv-390-2-dados-cadastrais.png` |
| 3 Licenças | `fdv-1366-3-licencas.png` | `fdv-390-3-licencas.png` |
| 4 Integração › API | `fdv-1366-4-integracao-api.png` | `fdv-390-4-integracao-api.png` |
| 5 Integração › Conector | `fdv-1366-5-integracao-conector.png` | `fdv-390-5-integracao-conector.png` |
| 6 Acesso › Usuários | `fdv-1366-6-acesso-usuarios.png` | `fdv-390-6-acesso-usuarios.png` |
| 7 Plataforma | `fdv-1366-7-plataforma-time-macuxi.png` | `fdv-390-7-plataforma-time-macuxi.png` |
| 8 Editar usuário (janela) | `fdv-1366-8-usuario-editar.png` | `fdv-390-8-usuario-editar.png` |
| 9 Editar usuário › Carteira | `fdv-1366-9-usuario-editar-carteira.png` | `fdv-390-9-usuario-editar-carteira.png` |
| 10 Parâmetros › Carteira | `fdv-1366-10-parametros-carteira.png` | `fdv-390-10-parametros-carteira.png` |
| 11 Transferir selecionados (janela) | `fdv-1366-11-parametros-carteira-transferir.png` | `fdv-390-11-parametros-carteira-transferir.png` |
| 12 Parâmetros › Clientes | `fdv-1366-12-parametros-clientes.png` | `fdv-390-12-parametros-clientes.png` |
| 13 Parâmetros › Pesquisa (bloqueada) | `fdv-1366-13-parametros-pesquisa.png` | `fdv-390-13-parametros-pesquisa.png` |
| 14 Parâmetros › Integração (painel "Cadastros enviados" desatualizado: vale o N6) | `fdv-1366-14-parametros-integracao.png` | `fdv-390-14-parametros-integracao.png` |
| 15 Novo usuário (janela) | `fdv-1366-15-usuario-novo.png` | `fdv-390-15-usuario-novo.png` |
| 16 Usuário salvo | `fdv-1366-16-usuario-salvo.png` | `fdv-390-16-usuario-salvo.png` |
| 17 Editar cliente (janela com abas) | `fdv-1366-17-cliente-editar.png` | `fdv-390-17-cliente-editar.png` |
| 18 Nova condição (janela média; item de menu ilustrativo) | `fdv-1366-18-condicao-nova.png` | `fdv-390-18-condicao-nova.png` |

Regra completa da janela: `docs/design/padrao-cadastro.md`; menu: `docs/design/padrao-navegacao.md` (ambos do repositório do ERP).
