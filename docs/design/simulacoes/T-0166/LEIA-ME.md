# T-0166 — Simulação: Plataforma › Integração (só simulação, sem código de produção)

Pedido do Alexandre (01/12/2026, ~07h35 Manaus): uma tela só com todas as integrações da empresa (sistema do cliente → ERP e ERP → FDV), "Entidades" em janela, e criação de nova integração na própria tela. HTML estático com os tokens reais do `packages/ui`; PNGs em 1366 e 390 px (2x).

| PNG | O que mostra |
|---|---|
| `integracao-*` | Tela: trilha clicável, seletor de Empresa, um bloco por integração (ficha, chave só mascarada, sem 👁 nem Copiar (IN1), barra no rodapé do bloco: Entidades, Editar, Testar conexão, Trocar chave, Revogar à direita) e "+ Nova integração" no rodapé da página. |
| `entidades-*` | Janela das entidades da integração ERP → Macuxi FDV: Entidade, Situação, Última carga (só data e hora), Lotes, Registros (aceitos de total, ex.: 1.279 de 1.284), Com erro, Ações ▾; linhas Clientes, Produtos, Estoque, Tabelas de preço, Condições de pagamento, Filiais, Vendedores e Árvore do catálogo (aberto: Baixar documentação (JSON modelo), Visualizar log, Reprocessar, Reenviar tudo, Desligar/Ligar). Cabeçalho "AÇÕES" visível na coluna do Ações ▾ (também nos cartões de 390). Janela só com a altura do conteúdo. Rodapé: Fechar, "↻ Atualizar" e "Atualizado às 06:58". Sem "‹ Voltar" em 390 (a saída é o Fechar). Situações, por precedência: Desligado > Com erro > Envio parado > Enviando… > Em dia. "Com erro" só quando Com erro > 0 (Produtos: 12). "Envio parado" (âmbar, com ícone ⚠) quando o envio está pausado ou falhou e Com erro = 0, com o motivo curto sob o nome (Tabelas de preço: "Pausado: chave trocada"). Em 390 o botão "Ações ▾" fica na linha do título do cartão, sem o rótulo "AÇÕES". `entidades-enviando-*`: mesma janela sem menu, com a linha Enviando. | Larguras de coluna fixas e iguais em todas as janelas Entidades (cabeçalhos numa linha só em 1366); seletor de Versão na altura de campo do token.
| `nova-*` | Janela Nova integração: Tipo, Código (4 colunas; é o código mostrado no bloco, ex.: loja-matriz; dica "Letras minúsculas, números e hífen."), Nome (8), entidades em caixas de marcar; "Gerar integração" e Cancelar juntos. |
| `chave-gerada-*` | Chave mostrada uma única vez, com Copiar e aviso de que não aparece de novo. |
| `teste-ok-*` / `teste-falhou-*` | Resultado do teste no próprio bloco: "Conexão funcionando. Último uso da chave às 06:57." (IN2) (verde, Último contato atualizado) ou "Falhou: …" (vermelho, numa faixa só (ícone ✕ e a frase, sem "Tentar de novo": o "Testar conexão" da barra já repete o teste) e selo "Sem resposta"). |
| `zerar-*` / `zerar-digitado-*` | Janela "Zerar Filiais" limpa (confirmação destrutiva de mercado), sobre a Integração escurecida: título sem ✕ (a saída é o Cancelar), uma frase ("Apaga filiais, vendedores, tabelas de preço, estoque e clientes no ERP e inativa no Macuxi FDV."), uma linha de exceção ("1 filial com nota fiscal fica."), campo "Digite ZERAR para confirmar" e rodapé com Cancelar à esquerda e Zerar (vermelho) à direita, desligado até digitar. Saíram as caixas amarelas (vão para o Log), o conselho de exportar e a caixa vermelha. Gerado por `gerar-zerar.mjs`. |

## Decisões
- Menu lateral da equipe da plataforma (EQ1): só Início e Plataforma (Auditoria, Empresas, Entidades, Integração, Notificações, Usuários); canto superior direito com o nome e o perfil "Administrador" (T-0165), sem "Equipe Macuxi"; trilha "Plataforma › Integração" com o nível anterior clicável.
- Blocos de largura total (a ficha de 6 dados preenche a linha); sai a tabela Cadastros de baixo, que passa para a janela Entidades.
- Botões só na barra do rodapé de cada bloco; "Revogar" destrutivo à direita; ação da página (+ Nova integração) no rodapé da página (regra P4b: sem ação por linha, botões lado a lado).
- Tabela de entidades com "Ações ▾" e cabeçalho "Ações" visível, igual em todas as tabelas. Em 390 px cada linha vira cartão e a janela ocupa a tela, com rolagem interna na tela real; nos PNGs de 390 a altura foi ampliada para mostrar todo o conteúdo.
- Em 390 px, "Revogar" fica em linha própria, à direita, abaixo dos outros três botões.
- Resultado de ação logo abaixo da barra do bloco, com ícone além da cor; nunca some sozinho.
- A chave nunca aparece inteira depois de gerada.
- Janela Entidades, comportamento (não aparece na imagem): "Atualizar" recarrega Situação, Última carga, Registros e Com erro sem fechar a janela; "Atualizado às HH:MM" mostra a hora da última leitura. Enquanto alguma entidade estiver "Enviando", a janela se atualiza sozinha a cada 15 s.
- Coerência: a Situação vem da mesma conta da coluna; nenhuma frase repetida sob as linhas (só o motivo do Envio parado).

## Premissas
Dados fictícios. Rota sugerida `/plataforma/integracoes`. Teste mostra resultado só na tela (sem tela de log nova). O estado "Ligar" aparece no menu da entidade desligada (Condições de pagamento).

- Bloco ERP → Macuxi FDV: Tipo "API do Hub" e Ligado a "Conta FDV 0042" (fictícia; não repete "Macuxi FDV").

Premissa T-0166 (01/12): a janela passou a mostrar o envio ao FDV (Vendedores e Árvore do catálogo só existem nessa direção); `gerar-tabela-entidades.py` reescreve a tabela e `gerar-entidades.mjs` regera os PNGs (inclui nova e chave-gerada).

- Nova integração: só cabe 1 integração FDV por empresa; como esta já tem, a opção "ERP → Macuxi FDV · já existe" aparece desabilitada.

## Entidades da plataforma (pedido de 01/12/2026; EN1 a EN4 e IN1 a IN3 aprovadas)
Pedido: o nome da integração é editável; as entidades são uma lista pré-criada no menu Plataforma › Entidades, criadas com nome e modelo JSON; ligam as conexões aos bancos e, sem as tabelas e os campos criados pelo administrador do banco, não funcionam. Gerado por `gerar-entidades-plataforma.py` e `gerar-entidades-plataforma.mjs`.

| PNG | O que mostra |
|---|---|
| `plat-entidades-*` | Lista Nome, Versão, Situação (selo "Publicada" ou "Rascunho"), Em uso, Ações ▾; os 11 cadastros padrão (sem selo) (Clientes v2 e Produtos v3 publicadas) mais "Pedidos de devolução" v1 em Rascunho com o selo "Personalizada" (só a exceção é marcada), sem uso; "+ Nova entidade" no rodapé da página. |
| `plat-entidades-acoes-*` | Ações ▾ do rascunho (Pedidos de devolução): Editar, Publicar, Baixar JSON e Excluir rascunho (vermelho, separado); abre para baixo e cobre só os botões Ações das linhas seguintes. Versão publicada: Ver, Nova versão, Baixar JSON (sem Editar nem Desativar: publicada não muda, EI1). |
| `nova-entidade-*` | Janela com Nome e modelo JSON (monoespaçado), "✓ JSON válido"; rodapé "Salvar rascunho" e Cancelar (a entidade nasce como rascunho v1). |
| `ver-entidade-publicada-*` | Clientes · v2: "Publicada em 28/11/2026 · em uso em 3 integrações", JSON só para leitura (área desabilitada, selo "Somente leitura"); rodapé "Nova versão" (principal) e Fechar. |
| `nova-versao-rascunho-*` | Clientes · v3 (rascunho): JSON editável, "✓ JSON válido", "Depois de publicada, a v3 não pode mais ser editada."; rodapé Publicar (principal), Salvar rascunho e Cancelar. |
| `trocar-versao-*` | Janela Entidades da integração com a coluna "Versão" (seletor "v2 ▾" por entidade). Aberto em Produtos: "v3" e "✓ v2 · em uso". |
| `trocar-versao-testar-*` | Depois de escolher v3: a linha mostra o link "Testar na v3 antes de trocar" sob o nome, "Em uso: v2" sob o seletor e "Testar na v3" como 1º item do Ações ▾ (aberto em 1366; fechado em 390); a troca só liga depois do teste verde. Botões da janela juntos no rodapé. |
| `nova-*` | Nova integração com Nome editável e entidades da lista em caixas de marcar. |
| `editar-integracao-*` | Janela Editar integração: Código só leitura (loja-matriz, igual ao do bloco) (texto) e Nome editável; abre pelo "Editar" da barra do bloco. |
| `entidades-sem-tabela-*` | Situação "Falta no banco" (aviso, com ícone; coluna "Recebido em") e, sob o nome, "Falta: tabela ..." ou "Falta: campo ..." (EN4). |

Regras (fora das imagens): só Master e Administrador criam e editam entidades (EN2); o Analista vê Entidades, Visualizar log, Baixar documentação, Atualizar e Testar conexão; Administrador e Master fazem tudo (IN3). A chave aparece uma vez, ao gerar ou trocar (IN1).

## Versões de entidade (contraproposta EI1 a EI4, aguardando o Alexandre; EN1 a EN4 aprovadas)
Princípio do Alexandre: "uma entidade nunca pode ser trocada em produção". Versão publicada é imutável; v1, v2... vivem dentro da mesma entidade; o rascunho é editável enquanto nenhuma integração o usa; cada integração só troca de versão depois do "Testar conexão" passar na versão nova. O que mudou nesta rodada:
- Entidades (plataforma): colunas Nome, Versão, Situação, Em uso, Ações ▾. Saiu `editar-entidade-versao-*` (editar entidade publicada não existe mais); entraram `ver-entidade-publicada-*` e `nova-versao-rascunho-*`.
- Janelas Entidades da integração (`entidades-*`, `entidades-enviando-*`, `entidades-sem-tabela-*`): coluna Versão com seletor; `trocar-versao-*` e `trocar-versao-testar-*` mostram a troca. Em `entidades-sem-tabela-*` e `nova-*`, "Pedidos de devolução" saiu (rascunho não é ligado a integração; entrou "Carteira" na sem-tabela).
- Menu novo (Auditoria, Empresas, Entidades, Integração, Notificações, Usuários) e perfil "Administrador" regerados em `entidades`, `entidades-enviando`, `chave-gerada`, `zerar`, `zerar-digitado` e nos fundos de todos os PNGs; Editar na barra do bloco, sem olho nem Copiar.
- Geradores: `gerar-tabela-entidades.py` (janelas e fundo), `gerar-entidades-plataforma.py`, depois `gerar-entidades-plataforma.mjs`, `gerar-entidades.mjs` e `gerar-zerar.mjs` (NODE_PATH com o playwright).
