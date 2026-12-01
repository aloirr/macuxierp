# T-0166 — Simulação: Plataforma › Integração (só simulação, sem código de produção)

Pedido do Alexandre (01/12/2026, ~07h35 Manaus): uma tela só com todas as integrações da empresa (sistema do cliente → ERP e ERP → FDV), "Entidades" em janela, e criação de nova integração na própria tela. HTML estático com os tokens reais do `packages/ui`; PNGs em 1366 e 390 px (2x).

| PNG | O que mostra |
|---|---|
| `integracao-*` | Tela: trilha clicável, seletor de Empresa, um bloco por integração (ficha, chave mascarada com 👁 e Copiar, barra no rodapé do bloco: Entidades, Testar conexão, Trocar chave, Revogar à direita) e "+ Nova integração" no rodapé da página. |
| `entidades-*` | Janela das entidades da integração ERP → Macuxi FDV: Cadastro, Situação, Última carga (só data e hora), Lotes, Registros (aceitos de total, ex.: 1.279 de 1.284), Com erro, Ações ▾; linhas Clientes, Produtos, Estoque, Tabelas de preço, Condições de pagamento, Filiais, Vendedores e Árvore do catálogo (aberto: Baixar documentação (JSON modelo), Visualizar log, Reprocessar, Reenviar tudo, Desligar/Ligar). Cabeçalho "AÇÕES" visível na coluna do Ações ▾ (também nos cartões de 390). Janela só com a altura do conteúdo. Rodapé: Fechar, "↻ Atualizar" e "Atualizado às 06:58". Sem "‹ Voltar" em 390 (a saída é o Fechar). Situações, por precedência: Desligado > Com erro > Envio parado > Enviando… > Em dia. "Com erro" só quando Com erro > 0 (Produtos: 12). "Envio parado" (âmbar, com ícone ⚠) quando o envio está pausado ou falhou e Com erro = 0, com o motivo curto sob o nome (Tabelas de preço: "Pausado: chave trocada"). Em 390 o botão "Ações ▾" fica na linha do título do cartão, sem o rótulo "AÇÕES". `entidades-enviando-*`: mesma janela sem menu, com a linha Enviando. |
| `nova-*` | Janela Nova integração: Tipo, Identificador (4 colunas), Nome (8), entidades em caixas de marcar; "Gerar integração" e Cancelar juntos. |
| `chave-gerada-*` | Chave mostrada uma única vez, com Copiar e aviso de que não aparece de novo. |
| `teste-ok-*` / `teste-falhou-*` | Resultado do teste no próprio bloco: "Conexão funcionando. Resposta às 06:57." (verde, Último contato atualizado) ou "Falhou: …" (vermelho, numa faixa só (ícone ✕ e a frase, sem "Tentar de novo": o "Testar conexão" da barra já repete o teste) e selo "Sem resposta"). |
| `zerar-*` / `zerar-digitado-*` | Janela "Zerar Filiais" limpa (confirmação destrutiva de mercado), sobre a Integração escurecida: título sem ✕ (a saída é o Cancelar), uma frase ("Apaga filiais, vendedores, tabelas de preço, estoque e clientes no ERP e inativa no Macuxi FDV."), uma linha de exceção ("1 filial com nota fiscal fica."), campo "Digite ZERAR para confirmar" e rodapé com Cancelar à esquerda e Zerar (vermelho) à direita, desligado até digitar. Saíram as caixas amarelas (vão para o Log), o conselho de exportar e a caixa vermelha. Gerado por `gerar-zerar.mjs`. |

## Decisões
- Menu lateral da equipe da plataforma (EQ1): só Início e Plataforma (Auditoria, Empresas, Integração, Notificações, Usuários); canto superior direito com o nome e o perfil "Administrador" (T-0165), sem "Equipe Macuxi"; trilha "Plataforma › Integração" com o nível anterior clicável.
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
