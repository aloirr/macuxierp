2026-11-21 — T-0005 — shell do BKO em apps/web (Next 16): login, empresa/filial, menu pelos manifestos, licenças só leitura, API falsa até a T-0004; PR [PRONTO PARA MERGE] T-0005.
2026-11-21 — T-0005 — correções RD-1..RD-9
2026-11-21 — T-0005 — merge do main, EuResposta, marca e RD-10. (coord caixa/enviar: 403 no repositório de recados, ignorado.)
2026-11-21 — T-0005 — RD-11 (menu pela API), mensagem do 429 e ajustes da marca. (coord caixa/enviar: 403 no repositório de recados, ignorado.)
2026-11-22 — T-0011 — tela Integração FDV no shell (monitor, credencial, lotes), testes e prints
2026-11-22 — T-0021 — telas do faturamento ligadas no shell do BKO
2026-11-22 — T-0021 — shell do faturamento adaptado ao head f1e1628 do #213: páginas e rótulos do módulo, selos com dica, DANFE desabilitado, inutilizar na barra de notas, diálogo destrutivo, testes de render
2026-11-22 — T-0021 — shell no head d597599 do #213: CSV pelo /exportar da API, detalhe do título e Rejeições do módulo, histórico da nota (/eventos), sem vermelho (confirmar com texto da ação), chave em linha inteira, menu marca a lista de origem, diálogos num padrão só
2026-11-22 — T-0021 — parecer do design-de-marca no shell do faturamento: linha Ambiente nas confirmações (RN-FAT-04), minúscula após "O que fazer:", contador de caracteres, coluna # estreita
2026-11-22 — T-0021 — shell do faturamento pós-merge do #213: DANFE habilitado e principal, ambienteDaConfirmacao no Emitir/Reenviar, cancelamento_pendente no detalhe, exports de volta (páginas, rótulos, BASE_API, textoDoAmbiente); testes atualizados
2026-11-22 — T-0021 — shell: colunas Pedido e Filial de volta na lista de notas e no cabeçalho do detalhe (acompanha o #251)
2026-11-22 — T-0021 — ajustes do shell: hover, btn-sec, 1024 px, números à direita, h1, loading, filtros, "Todas", lista vazia, selo de status, rotuloDoCliente (LGPD), total do pedido, R$ sem quebra, diálogo 15 px, testTimeout
2026-11-22 — T-0021 — ajustes B do shell sobre o #242: botoes.css (mx-botao/mx-botao-secundario no lugar de .btn), AssinaturaErp no topo (invólucro cliente), favicon no metadata, bordaCampo nos campos, legenda "Itens do pedido", DialogoMotivo com rotuloFechar/destrutivo ("Manter a nota"), testes de identidade e prints; corretor RD-0749 a RD-0752 (semEspacoDuro, CSS de link e disabled, testes negativos), hover provisório com token e testTimeout de 15 s só em api.http e listas
2026-11-22 — T-0021 — shell: nota parcial, ambiente no inutilizar, foco do Sair, tabelas em 1024 e ui (marca, ícones, hover); assinatura C no login e na seleção de filial (header azul-noite, área de proteção no padding); correção do milhar no campo da nota parcial (saldoCampo); corretor RD-0779, RD-0781 a RD-0784
2026-11-22 — T-0021 — nota parcial com a regra do PO (vazio = fora; botão desligado sem itens), ponto de troca no validarParcial (R-20261122-055826)
2026-11-22 — T-0021 — shell: formularioParcial do módulo, urlDaConfiguracaoDaFilial, vazio com e sem filtro, assinatura C 100 px, rádio azul-noite e textos da parcial
2026-11-22 — T-0021 — PR D, 2º commit: aviso da parcial sem "(ou 0)", lista só conta filtro real (limite preservado no Limpar filtros), RD do corretor (testes repetidos, FUSO, erro do item)
2026-11-22 — T-0021 — 3º push do PR #265: junta o main (#264) e mostra o erro do item como vem do formularioParcial; testes comparam com a saída do módulo
2026-11-22 — T-0021 — 4º push do PR #265: erro de saldo da nota parcial sem o número do item duplicado (descrição crua no ItemDoDialogo, rótulo separado)
2026-11-22 — T-0021 — shell v0.2.1: vazio das páginas, hora do módulo, erro da parcial junto do campo e coluna de ações no diálogo
2026-11-22 — T-0021 — shell: nota de fuso onde há horário (inclusive nas baixas do título), erro da parcial sem o rótulo na tela (errosPartes) e IdLista do módulo
2026-11-22 — T-0021 — shell: redirects com Location relativo (defeito do ERR_FAILED atrás do túnel) e origem do envio-carga
2026-11-23 — T-0021 — #275: nota de fuso no detalhe da nota e nas listas com horário; coluna Item fixa na parcial
2026-11-23 — T-0021 — shell: topo e cabeçalho do cartão com .mx-fundo-escuro (regra .topo duplicada removida)
2026-11-22 — T-0021 — shell: redirects com Location relativo (defeito do ERR_FAILED atrás do túnel) e origem do envio-carga e tela de filial sem filiais
2026-11-23 — T-0051 — shell: carga por entidade (botões na ordem do D13, modelo, prévia com erros por linha e dependência)
2026-11-23 — T-0051 — rodada final F2: proxyDeDownload único, rótulos do cadastros, timeout de 130 s na carga, CARGA_GRANDE_DEMAIS, input desligado enviando.
2026-11-23 — T-0051 — 2º push do PR #297: atalho da dependência pelo entidade_faltante do cadastros (#296); regex do nome do campo removida (cadastros sempre preenche); junta o main
2026-11-23 — T-0051 — shell: teste de perfis da carga lê a matriz (pronto para o analista)
2026-11-23 — T-0051 — shell: ajustes de marca na carga, RegiaoErros única e .mx-radio na filial
2026-11-23 — T-0051 — revisões do shell: região de erros do cabeçalho com itens (paliativo), textarea com aria, coluna Arquivo fora da tabela de erros, concordância dos omitidos.
2026-11-23 — T-0051 — região de erros única com temErroExterno do FormularioItens (#302); paliativo removido; errosIniciais mantida (único jeito de testar SSR sem DOM)
2026-11-23 — T-0050 — shell do portal /config (E4): sessão de superadmin, empresas, módulos, 1º admin, suspender/reativar e redefinir senha Revisão final: cookie Strict, Sair por POST (GET encerrar só apaga com 401 confirmado), guarda em empresas/nova, buscarNaApi comum, CSS sobre .conteudo/.topo.
2026-11-23 — T-0050 — 2º push do PR #310: linha da lista de empresas vira link para /config/empresas/:id (slug) e tabela com sombra de rolagem em 390 px.
2026-11-23 — T-0050 — 3º push do #310: marca (C 24 px, senha 20 px/600, títulos de cartão, borda de tabela), DialogoMotivo semTexto, Carregar mais acumulado (#309); mx-checkbox ainda não existe no main
2026-11-23 — T-0050 — 4º push: checkboxes de módulo do detalhe da empresa com .mx-checkbox (#311), teste de render
2026-11-23 — T-0051 — shell: teste do menu do analista, margem do login em 390 px e token do menu lateral, e Código no lugar de slug no portal
2026-11-23 — T-0051 — corretor: RD-1007 (menu.test) e RD-1008 (regex do CSS em identidade.test); RD-1006 é do designer-ux
2026-11-23 — T-0050 — portal /config: dados da empresa, e-mail do 1º admin mascarado com "Mostrar" auditado
2026-11-23 — T-0050 — revisões RD-1025 e RD-1026: revelação pelo resultado do executarConfig, 404 próprio do e-mail, testes sem repetição
2026-11-23 — T-0058 — aba Cargas no /config (Adicionar e Substituir tudo), carga fora do BKO (v0.3.5a); contrato provisório em lib/config/cargas-provisorio.ts
2026-11-23 — T-0058 — Zerar dados no /config (botão, janela com frase, rota) e "Nenhum cadastro ligado" na Integração (v0.3.5b)
2026-11-23 — T-0058 — Zerar com escolha de cadastros (RN-CAD-10: prévia por seleção, leva junto, mantidos, anulados, bloqueios, 422/409) e RDs 1206-1208 (ConfirmarComFrase comum) (v0.3.6)
2026-11-23 — T-0058 — v0.3.7: Zerar dados com aviso fixo no rodapé do Dialogo, .mx-checkbox, 409 do zerar pelos 4 códigos
2026-11-23 — T-0058 — v0.3.7: web com a lista de 8 cadastros do SDK (sem dependência entre cargas, ROTULO_ZERAR do nome do SDK, CODIGOS_ESTADO_MUDOU_ZERAR do SDK) e RDs 1255-1257
2026-11-23 — T-0070 — v0.3.8: endereços inativados no Substituir tudo de clientes (confirmação, "e nenhum cliente" e resultado; tipos do SDK) e RDs 1278-1280
2026-11-24 — T-0086 — /config: Monitor, Reprocessar, Zerar por cadastro, Log, Atualizar e aba Dados (apps/web)
2026-11-24 — T-0099 — botão Ações (MenuAcoes) nas linhas do BKO e do /config (#619)
2026-11-25 — T-0101 — aba Empresa do /config com a ficha da Receita (Atualizar pela Receita, Revelar e-mail/telefone, erros da fonte)
2026-11-25 — T-0101/T-0093 — ajustes dos prints da v0.3.14 (cidade/UF, vazio único, zerar com N=0)
2026-11-25 — T-0101 — v0.3.15: cidade/UF só no bloco Dados (RD-2200) e ficha consultada sem dados (RD-2201)
2026-11-25 — T-0106 — CNAE com descrição e nome do município na ficha; 3 estados da ficha; prévia vazia do zerar
2026-11-25 — T-0109 — Log: legenda dos registros não enviados ao FDV e Corrigir cadastro (2b)
2026-11-26 — T-0111 — conta bloqueada, Recuperar a senha e Conta desbloqueada na entrada
2026-11-26 — T-0111 — login: conta bloqueada só no 423/CODIGO_CONTA_BLOQUEADA do SDK; 429 volta a Muitas tentativas
2026-11-26 — T-0111 — /config: 423 vira ConfigContaBloqueada (mesmo ponto de login-regras); 429 segue Muitas tentativas
2026-11-26 — T-0110 — Log: seção Recebidos do FDV e saída da seção antiga de clientes recebidos
2026-11-26 — T-0111 — logos do e-mail servidos como estáticos em /email/ (public/email) com teste de existência, assinatura PNG e ausência de middleware
2026-11-26 — T-0057 A1 — bloco 'Integração via API' no /config (chave uma vez, trocar/revogar, lotes recebidos), lib pura e testes
2026-11-27 — v0.3.18 — ResultadoAcao logo abaixo do botão em todas as telas do apps/web (36 A): /config, login, esqueci/troca de senha, formulário e ações do BKO; pendências do #758 (licença)
2026-11-27 — v0.3.19 — sobras da aba Integração: RD-2338/2339, respiro Log/Ações, textos de retorno no formato do README
2026-11-27 — v0.3.28 — web: shell no padrão da marca (MC-0201 a MC-0210, decisão 54); MC-0212 sem tabela a converter
2026-11-27 — v0.3.28 — tela de Clientes ligada no BKO (lista, novo, edição por PATCH) e h1 a 4 px da saudação (MC-0216)
2026-11-28 — T-0134 — lista de Empresas: coluna Macuxi FDV, Ações ▾ (suspender/reativar, redefinir senha), busca, CNAE sem duplicata, Nova empresa/Criar/Salvar
2026-11-28 — T-0135 — selos de Integrações (4 situações), selo da licença com o vocabulário do core, temFdv sem cast, um botão por linha, coluna Cadastro, marca ERP → Macuxi FDV, Nova empresa à esquerda
2026-11-28 — T-0126 — Editar pedido no shell: PUT com If-Match, itens preenchidos, 412/409/422 com Recarregar, Editar no detalhe e na linha da lista; 3 testes de rota ajustados
2026-11-28 — v0.3.32 itens web — e2e config-usuarios com o texto do contrato e sem corpo no log; Salvar/Criar sem repetir o h1 (RD-2429); CNAE principal uma vez (RD-2425); frase única sem chave no ERP→FDV (RD-2423)
2026-11-28 — T-0131 — aba Integrações: contadores Enviados e Aceitos (sem Gravados), histórico de envios (até 50, com aviso de corte) e cabeçalho do Contato pela leitura lerLigacoesFdv(); sem a leitura a aba segue como antes
2026-11-28 — T-0129 — Formulário só leitura quando paginaEditavel é falso (campos em texto, selo, só Voltar) e 403 da API com a mensagem da rota
2026-11-28 — v0.3.32 apps-3 core telas — T-0125: Empresa renderiza a fichaEmpresa() do core com o Ambiente fiscal como bloco (oculto no menu); colunasSe do cadastros lido de forma tolerante; exportação segue sem tela
2026-11-28 — T-0131 — ressalvas da marca: título Envios do sistema do cliente ao ERP, selos na Situação, coluna Com erro, Código sem quebra
2026-11-28 — T-0131 — PO: tira a coluna Com erro da tabela de cadastros da ligação ERP → FDV (o erro fica nos Envios ao Macuxi FDV)
2026-11-28 — T-0140 — Config com menu lateral em acordeão (Empresas, Integrações > Macuxi FDV > Integração e acesso), Meu perfil em colunas, aba de integração (ordem cliente → FDV, "Com erro", "Sem contato", diálogo de reenvio RD-2443)
2026-11-28 — v0.3.33 apps-B — RD-2437, 2439, 2441, item 5 da Qual regra vale, If-Match no DELETE da regra; RD-2440 pendente do designer-ux
2026-11-28 — T-0140 — Correção da marca: aba da empresa só com Cliente → ERP; FDV em Integrações > Macuxi FDV > Integração e acesso (empresa escolhida); nomes iguais, Salvar principal, rótulos em caixa-alta, chave sem fonte de código
2026-11-28 — T-0140 — Marca R1 a R3: nomes da carga em Envios ao FDV, código sem fonte de código, Registros por lote em 2 colunas
2026-11-28 — T-0140 — Item do menu e título passam a "Integração" (Integração · Macuxi FDV)
2026-11-30 — T-0140-B — rodada de correção da web (RD-2457 a 2467, MC-A/B/C/E, W1 a W3)
2026-11-30 — T-0147 — padrão de cadastro na lista genérica: TelaLista.cadastro (Editar + Ações ▾ com Duplicar e Excluir/Inativar), "+ Novo" no rodapé, /config (empresas e equipe) no mesmo padrão
2026-11-30 — T-0147 (lote 2) — padrão de cadastro nas listas de Clientes, Tabelas de preço, Filiais, Condições, Equipe, Usuários e Regras fiscais (Editar, Ações ▾, Duplicar só nas aprovadas) e pré-preenchimento por ?de=<id> no formulário de novo; Transferir carteira passa ao menu da linha da Equipe
2026-11-30 — T-0147 — correções da rodada 1 do corretor (RD-2445/46/48/49/50/51/54/55/56) e encaminhamentos ao testes (diálogo Excluir, permissoes obrigatório, Suspender por último)
2026-11-30 — T-0147 — corretor rodada 2 (lote 2): RD-2459 a RD-2467 e a key do formulário por origem (?de=); merge do origin/main sem conflito
2026-11-30 — T-0147 — janela do cadastro (lote v0.3.37): Editar, + Novo e Duplicar abrem o formulário numa janela sobre a lista (?editar=, ?novo=1, &de=), só em Clientes, Filiais e Condições; Tabelas de preço, regras fiscais, Equipe e Usuários seguem na página
2026-11-30 — T-0147 — janela, rodada 3 do corretor: RD-2468 a 2473 (Cancelar é link, fechar com back, tamanho por campos, um nome por cadastro, liberada única, testes), registro inexistente fecha com aviso, foco devolvido ao abridor
2026-11-30 — T-0145a — tela da Integração com o Macuxi FDV: blocos Chave da API e status + Cadastros (tabela única por cadastro), Visualizar log com Ver erros na mesma janela; remove a tabela Envios ao Macuxi FDV
2026-11-30 — T-0152 — menu único do BKO: grupos Empresa, Parâmetros e Acesso (Plataforma para o time), rotas /empresa, /acesso e /parametros sobre as telas dos módulos (lib/rotas-bko), abas API | Conector em Empresa › Integração (?aba=), redirecionamentos 308 das rotas antigas e casca de Parâmetros; Conta e Configuração saíram
2026-11-30 — T-0152 — etapa 2 do shell: portal /config vira /plataforma (308 com ?, cookie mx_config Path=/plataforma, destinos do menu em lista fechada, grupo Plataforma com Empresas, Integrações FDV, Equipe Macuxi e Auditoria); página /parametros/[secao] com painéis por descritor (tipo mínimo no apps/web, registro vazio até os módulos donos), PUT parcial só com os campos alterados, faixa de bloqueio sem licença, Descartar · Salvar no rodapé; globals.css com os tokens do designer-ux (sombra flutuante, sinal de rolagem); menu a 390 px em gaveta, topo 52 px e itens 44 px.
2026-11-30 — T-0149 — cabeçalho do BKO: logo C na altura da faixa (64 px), data e hora 24 h no fuso do tenant, trilha clicável derivada do menu, perfil com nome, empresa e função (celular: só o avatar, empresa e função no menu); lib data-topo e trilha, relógio e trilha no cliente, testes e prints 1366/390
2026-11-30 — T-0152 — merge do origin/main (T-0149): casca com grupos do menu único e trilha nas rotas públicas (/empresa, /acesso, /parametros), sem o grupo Conta; /core/licencas fora das telas da trilha
2026-11-30 — T-0143 (etapa 6) — telas Copiar chave nas ligações do /config: CopiarChave, diálogo de senha, ações de servidor (entrada e FDV)
2026-11-30 — T-0151 — telas de usuário (ADR 0025): lista com Superior, Gerente herdado, Acessa o sistema e filtros; janela do usuário em abas Dados cadastrais e Carteira (hierarquia, sem acesso sem e-mail, carteira com busca, '6 de 14' e histórico); Transferir carteira reutilizável (lib/telas/transferir-carteira.ts + components/carteira) no Ações ▾; tela Equipe e carteira removida (rota fica para a T-0152); contratos da carteira e do resumo de usuários vindos de @macuxierp/cadastros/contracts e @macuxierp/core/contracts (sem tipo local); menu: o item aposentado "Equipe e carteira" some mesmo em licença antiga
2026-11-30 — T-0150 — rótulo do produto por id em toda linha (Itens de preço, listas e formulários), seletor com busca (produto e cliente) e varredura dos selects com limite 200
2026-11-30 — T-0153 — sino no cabeçalho (painel, folha no celular, Ver todas), rodapé legal em toda página (sem versão: só o nome do produto), publicação de comunicados na Plataforma (/config/notificacoes) e MACUXI_VERSAO no build; prints 1366 e 390 com dados de exemplo
2026-11-30 — T-0143 — passada final das telas de Copiar chave: campo em 8 colunas, aviso da senha, rótulo (começa com X), objeto=chave; prints -v2
2026-11-30 — T-0151 — usuario-janela.ts troca opcoesDePerfilHierarquia() por opcoesDePerfil(PERFIS); alias no core fica para o próximo lote
2026-11-30 — T-0152 — merge do origin/main (T-0149 e trilha pública) na etapa 2; trilha do grupo Plataforma (agruparMenu com acessoConfig), slugs canônicos de Parâmetros (vendas-e-pedido, faturamento-e-nfe) com 308 dos antigos, .dialogo-cortina em var(--mx-cor-veu)
2026-11-30 — T-0152 — Parâmetros › Carteira (/parametros/carteira, PR 10b): busca de vendedor, tabela com seleção, janela de transferência reutilizada da T-0151 (components/carteira), janelas Acrescentar e Retirar, histórico; Server Actions próprias para ler, acrescentar e retirar; /cadastros/equipe redireciona 308 para /parametros/carteira; testes com fakes e permissões; prints 1366, 1920 e 390 px
2026-11-30 — T-0161 — aba Integrações da empresa no padrão do FDV (bloco Chave da API e status enxuto em seis colunas, Cadastros com Visualizar log) e prints 1366/390
2026-11-30 — T-0161 — 3ª etapa: ficha da entrada (Código, Último contato, Chave) e tabela Cadastros do FDV com as colunas da entrada; Registros por lote na barra do rodapé; roteiro de prints sem caminho fora do pacote; prints refeitos

2026-11-30 — T-0155/T-0157 — Produtos com Editar e Ações; itens de preço na página da tabela (barra única); listas com Código e nome/CNPJ em colunas próprias; 1ª coluna fixa no celular
2026-11-30 — T-0155/T-0157/T-0160 (rodada 3) — ordem alfabética (menu, seletores, tabelas), Códigos fiscais em Parâmetros, Conector com colunas próprias, Código fixo e filtros de data em largura cheia no celular
2026-11-30 — T-0155 (lote C) — logo do topo a 32 px (faixa 20–32 do manual); 1ª coluna fixa do celular pelo conteúdo (máx. 8rem, reticências, à esquerda) com encaixe de rolagem na borda da coluna
2026-11-30 — T-0155 — lote D: tabela de preço (cabeçalho 6+2+2, duas barras, Ações, campos do sistema, 390 com Produto) e 1ª coluna fixa com quebra de linha
2026-11-30 — T-0158 — grade do formulário da condição: 6 campos em 12 colunas (2+2+2+2+2+2), sem campo sozinho na 2ª linha; teste da soma e prints 1366/390 refeitos
2026-11-30 — T-0158 — condição: Código 2, Descrição 3, Forma 2, Dias 2, Prazo 2, Financ. (%) 1; janela grande só por tamanho: 'grande' do descritor (regra global revertida); input alinhado no pé do campo
2026-11-30 — T-0158 (etapa 5, shell) — telas do pedido no BKO: lista com TabelaFixa de 18 colunas e filtros em 12 colunas, novo pedido (Pedido 8 + Resumo 4 + Itens), detalhe 3×3 com Resumo e botões no rodapé; nomes por id do cadastros; testes e prints reais em 1366 e 390
2026-11-30 — T-0158 — correções da tela do pedido: preço base (RN-PED-10) preenchido e null quando não editado, + Novo pedido no rodapé à direita, coluna Número 76 px
2026-11-30 — T-0158 — menu Ações abre por clique de mouse (scroll do clique fechava o menu; ignorarRolagemDoClique) e preço base vem de @macuxierp/pedido/web
2026-12-01 — T-0159 — menu único: Plataforma na casca do BKO (fonte única menu-config), logo-link no topo do menu, ativo único, hover color-mix, aviso 'Entrar de novo'; testes e prints em apps/web/prints/T-0159
2026-12-01 — T-0159 — correção dos 2 vermelhos da revisão: celular 390 no S4 (logo e empresa na gaveta, barra de 1 linha, Trocar filial após Início) e sessão do portal (mesma pessoa, Sair do BKO encerra o portal)
2026-12-01 — T-0159 — menu único por perfil × empresa (montarMenuCasca), avatar e perfil sempre do BKO, /plataforma/perfil redireciona, sem Sair da Plataforma; prints em apps/web/prints/T-0159-perfil (v0.3.41, TST-0016)
2026-12-01 — T-0159 A2 — "Ações ▾" em toda tabela com ação por linha: Carteira (Editar como principal), Log da Integração FDV no BKO (Visualizar log) e Corrigir cadastro, Remover do item do pedido e Ver erros dos logs do portal; testes web e prints do menu aberto em 1366 e 390.
2026-12-01 — T-0159 A2 (correção pós-revisão, branch -b) — cabeçalho AÇÕES visível e à direita nos itens do pedido (coluna 12 do grid com largura mínima, dentro do cartão em 1366) e nos logs do portal e da integração (no celular, 2ª coluna); constante TITULO_COLUNA_ACOES coberta por teste; print do pedido regerado em 1366 e 390.
2026-12-01 — T-0159 — carteira a 390 em cartão de linha (nome inteiro, código e cidade/UF abaixo, ações no fim), prints da carteira e do log do portal a 390; roteiro do log rola a tabela e clica pelo mouse
2026-12-01 — T-0159 — botão do menu só com ☰ (BM1; aria-label Abrir/Fechar menu, alvo 44 px, foco visível) e trilha da Plataforma com o nível Equipe Macuxi (da mesma árvore do menu); um só estilo de trilha; prints em apps/web/prints/T-0159-bm1
2026-12-01 — T-0159 — logo compacto (só o símbolo) na barra do celular, link para o Início, ao lado do ☰; some no desktop e com a gaveta aberta
2026-12-01 — T-0158 — troca do preco-do-item.ts do shell pelo de @macuxierp/pedido/web e remoção do campo morto itens.rotuloProduto do descritor; lista.ts do shell segue (genérica, sem equivalente no módulo)
2026-12-01 — T-0159 — Plataforma com um nível só (sai Equipe Macuxi e o suporte a subgrupo); trilha Plataforma › Usuários/Auditoria; testes e prints atualizados
2026-12-01 — T-0165 — onda C: Plataforma > Usuários e Perfis (matriz, janela, senha temporária), menu pela matriz, 9 testes e typecheck corrigidos, prints 1366/390 em apps/web/prints/T-0165
- 2026-12-02 — T-0165, onda D. A lista Usuários do BKO mostra o e-mail completo em 390 px e conserva Editar e Ações na rolagem. Sete capturas do BKO com PostgreSQL efêmero em apps/web/prints/T-0165; 88 testes focais passaram no consolidado.

2026-12-01 — T-0166 — fase 1 lote (a): tela única Plataforma › Integração (blocos, janela Entidades, Testar conexão, Nome editável)
2026-12-01 — T-0166 — fase 1 lote (b): ligação dos campos novos (nome, ultimo_uso_em, janela/log/erros da entrada, envio_parado_motivo e situação do domínio, Aguardando 1ª nota, ENTIDADES_DA_JANELA), Revogar do FDV, Zerar limpo, IN1/IN3, Árvore do catálogo; painel-fdv.tsx e envio-fdv.tsx removidos
2026-12-01 — T-0166 — fase 1 rodada c: um caminho só para situação/selo/tom/data (funções do integracao-fdv), Zerar pedidos limpo, Revogar só no bloco da entrada, exports mortos fora, FRASE_ZERAR_DADOS nos testes, Ainda não integrado (TS2) e prints 390
