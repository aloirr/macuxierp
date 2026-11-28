# T-0140-B — Simulação do menu Acesso

Simulação para aprovação de Alexandre. A versão em uso continua com a equipe em leitura. A proposta separa os perfis da plataforma dos perfis de empresa. O primeiro administrador e a recuperação de emergência seguem pelo operador. [Proposta da emenda da ADR 0012](../../desenho/T-0140-B-acesso-superadmin.md)

Abra [simulacao.html](simulacao.html) no navegador a partir da pasta do repositório e use o seletor de cenários. O seletor é exclusivo da simulação. Os dados de exemplo ficam em memória e voltam ao estado inicial ao recarregar a página. O protótipo carrega a assinatura e os tokens de interface do repositório, sem chamadas ao ERP.

## Cenários para aprovar

| Cenário | Resultado simulado | Capturas |
|---|---|---|
| Administração | A lista mostra os perfis. O administrador pode abrir uma conta para edição ou usar **Novo usuário** no rodapé. | [1366 × 900](administracao-1366x900.png) · [1920 × 1080](administracao-1920x1080.png) |
| Cadastro | Preencha nome, e-mail e um dos dois perfis. Use `helena@example.com` para conferir a mensagem de e-mail já em uso. | [1366 × 900](novo-1366x900.png) · [1920 × 1080](novo-1920x1080.png) |
| Edição e perfil | Abra Luana Exemplo e mude o perfil. O e-mail aparece como dado fixo nesta proposta, para evitar alterar o vínculo de acesso com o BKO. | [1366 × 900](editar-luana-1366x900.png) · [1920 × 1080](editar-luana-1920x1080.png) |
| Auditoria | Apenas o administrador vê o menu. A lista usa exemplos de eventos com horário, ação e identificadores fictícios de ator e alvo. | [1366 × 900](auditoria-1366x900.png) · [1920 × 1080](auditoria-1920x1080.png) |
| Consulta de equipe | A lista tem nome, e-mail, situação e último acesso, com busca. As ações de criação e edição ficam ausentes. | [1366 × 900](consulta-1366x900.png) · [1920 × 1080](consulta-1920x1080.png) |
| Último administrador ativo | Tentar mudar o perfil ou inativar a única administradora ativa mostra o motivo da recusa e mantém o cadastro. | [1366 × 900](ultimo-admin-1366x900.png) · [1920 × 1080](ultimo-admin-1920x1080.png) |
| Membro de empresa | Uma identidade de empresa sem vínculo de plataforma recebe a mensagem de acesso indisponível. A lista e o menu ficam ausentes. | [1366 × 900](sem-acesso-1366x900.png) · [1920 × 1080](sem-acesso-1920x1080.png) |

- **Perfis apresentados:** Administrador da plataforma e Consulta de equipe. A simulação cobre a atribuição de perfis predefinidos.
- **Premissas para confirmar:** edição do e-mail fica fora da primeira entrega, e a primeira senha ainda precisa de um fluxo aprovado. O cadastro simulado marca a troca de senha como pendente. Nenhuma credencial é gerada ou exibida.
- **Referência visual:** [Configuração no padrão do ERP](../config-erp/README.md) e [telas horizontais](../telas-horizontais.md). A simulação usa tabela de largura inteira, grade de 12 colunas e status com texto. No cadastro e na edição, as ações ficam juntas no rodapé, com a ação destrutiva por último.
