# T-0166 — Simulação: Plataforma › Integração (só simulação, sem código de produção)

Pedido do Alexandre (01/12/2026, ~07h35 Manaus): uma tela só com todas as integrações da empresa (sistema do cliente → ERP e ERP → FDV), "Entidades" em janela, e criação de nova integração na própria tela. HTML estático com os tokens reais do `packages/ui`; PNGs em 1366 e 390 px (2x).

| PNG | O que mostra |
|---|---|
| `integracao-*` | Tela: trilha clicável, seletor de Empresa, um bloco por integração (ficha, chave mascarada com 👁 e Copiar, barra no rodapé do bloco: Entidades, Testar conexão, Trocar chave, Revogar à direita) e "+ Nova integração" no rodapé da página. |
| `entidades-*` | Janela das entidades da integração: Entidade, Situação, Última carga, Registros, Com erro, Ações ▾ (aberto: Baixar documentação (JSON modelo), Visualizar log, Reprocessar, Reenviar tudo, Desligar/Ligar). Rodapé: Fechar. |
| `nova-*` | Janela Nova integração: Tipo, Identificador (4 colunas), Nome (8), entidades em caixas de marcar; "Gerar integração" e Cancelar juntos. |
| `chave-gerada-*` | Chave mostrada uma única vez, com Copiar e aviso de que não aparece de novo. |
| `teste-ok-*` / `teste-falhou-*` | Resultado do teste no próprio bloco: "Conexão funcionando. Resposta às 06:57." (verde, Último contato atualizado) ou "Falhou: …" (vermelho, com "Tentar de novo" e selo "Sem resposta"). |

## Decisões
- Menu Plataforma num nível só (Auditoria, Empresas, Integração, Notificações, Usuários), sem "Equipe Macuxi"; trilha "Plataforma › Integração" com o nível anterior clicável.
- Blocos de largura total (a ficha de 6 dados preenche a linha); sai a tabela Cadastros de baixo, que passa para a janela Entidades.
- Botões só na barra do rodapé de cada bloco; "Revogar" destrutivo à direita; ação da página (+ Nova integração) no rodapé da página (regra P4b: sem ação por linha, botões lado a lado).
- Tabela de entidades com "Ações ▾" (cabeçalho só para leitor de tela). Em 390 px cada linha vira cartão e a janela ocupa a tela, com rolagem interna na tela real; nos PNGs de 390 a altura foi ampliada para mostrar todo o conteúdo.
- Resultado de ação logo abaixo da barra do bloco, com ícone além da cor; nunca some sozinho.
- A chave nunca aparece inteira depois de gerada.

## Premissas
Dados fictícios. Rota sugerida `/plataforma/integracoes`. Teste mostra resultado só na tela (sem tela de log nova). O estado "Ligar" aparece no menu da entidade desligada (Condições de pagamento).
