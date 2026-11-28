# T-0140-B — Gestão do acesso da equipe Macuxi ERP

**Estado em 28/11/2026, Manaus.** Alexandre escolheu a opção A para preparar a emenda, a matriz e a simulação. O Acesso da v0.3.33 segue em leitura. A simulação e as decisões abaixo vão a Alexandre antes de abrir PR ou alterar o comportamento do portal.

A decisão 144 B entregou na v0.3.33 a lista da equipe com nome, e-mail, situação e último acesso e reservou cadastro, edição e perfis para a v0.3.34. A [ADR 0012](../decisoes/0012-portal-config-superadmin.md), nas seções 1 e 5, mantém a identidade da plataforma separada dos usuários das empresas e concentra a gestão de superadmins no operador. Para entregar a T-0140-B, a decisão precisa definir quais ações passam para o portal e quem pode executá-las. [Decisão 144 B](https://github.com/aloirr/macuxierp-recados/blob/main/recados/todos/R-20261128-110903-gerente-projetos.md) · [Entrega da v0.3.33](https://github.com/aloirr/macuxierp-recados/blob/main/recados/todos/R-20261128-131432-gerente-projetos.md)

## Opções apresentadas

- **A — Recomendada.** Emendar a ADR 0012 para permitir cadastro, edição e atribuição de perfis da equipe Macuxi pelo Acesso. O primeiro administrador da plataforma e a recuperação de emergência continuam pelo operador. O portal permite que administradores autorizados façam as operações rotineiras, com trilha de auditoria. A v0.3.34 passa a incluir desenho da matriz de permissões, banco, API, tela e testes.
- **B — Adiar a gestão pela tela.** Manter a lista em leitura na v0.3.34. O operador continua a gerir as contas e a ADR 0012 permanece vigente. A T-0140-B fica para outra versão por decisão explícita. O restante da v0.3.34 pode avançar com o escopo atual de Acesso.

A escolha da opção A autoriza o preparo. A previsão de implementação e a janela da v0.3.34 dependem da matriz aprovada e das estimativas de banco, API, tela e testes.

## Minuta da emenda à ADR 0012

A emenda proposta acrescenta às seções 1 a 4 perfis e ações próprios da plataforma, com contratos no SDK e funções de banco em lista fechada. A seção 5 passa a reservar ao operador a criação do primeiro administrador e a recuperação de emergência. As operações rotineiras da equipe passam ao menu Acesso de `/config`, conforme a matriz abaixo. O trecho **Fora desta decisão** passa a admitir a gestão da equipe e a atribuição dos perfis aprovados.

As identidades de plataforma continuam fora dos tenants. A emenda §1-A continua regendo a entrada pelo BKO quando a pessoa tem identidade de plataforma válida. O portal continua exigindo sua própria sessão para autorizar qualquer ação. A emenda §7-A, a T-0090 e as restrições de operação da segunda empresa cliente continuam vigentes.

### Matriz inicial proposta

| Ação | Administrador da plataforma | Consulta de equipe | Usuário de tenant sem identidade de plataforma | Operador |
|---|---|---|---|---|
| Listar equipe em Acesso (nome, e-mail, situação e último acesso) | Sim | Sim | Sem acesso | Consulta operacional já prevista na ADR |
| Criar conta com nome, e-mail e perfil | Sim, para os perfis predefinidos | Sem acesso | Sem acesso | Cria o primeiro administrador pelo fluxo vigente |
| Editar nome de membro da equipe | Sim | Sem acesso | Sem acesso | Escopo do portal |
| Atribuir um perfil predefinido | Sim, respeitando a proteção do último administrador | Sem acesso | Sem acesso | Escopo do portal |
| Inativar ou reativar conta | Sim, respeitando a proteção do último administrador | Sem acesso | Sem acesso | Fluxo de recuperação auditado |
| Consultar eventos de Acesso | Sim, com os campos de auditoria autorizados | Sem acesso | Sem acesso | Auditoria operacional vigente |
| Recuperar a própria conta | Fluxo de plataforma vigente | Fluxo de plataforma vigente | Fluxo do próprio tenant | Fluxo operacional vigente |
| Redefinir senha de outra conta de plataforma, destravar ou zerar TOTP por emergência | Sem ação no Acesso | Sem acesso | Sem acesso | Recuperação de emergência auditada |
| Usar ações dos demais menus de plataforma | Permissões atuais de administrador | Sem acesso | Sem acesso | Fluxos operacionais vigentes |

**Contas e validação.** Mapear as contas de plataforma existentes para o perfil Administrador preserva o acesso atual. O perfil Consulta começa apenas com a permissão de leitura da equipe. Na versão proposta, o e-mail é definido no cadastro, normalizado e único entre contas de plataforma vigentes. A possibilidade de compartilhar e-mail com uma identidade de tenant continua sob a ADR 0012. E-mail, senha, segundo fator e permissões do BKO ficam fora da edição rotineira da conta.

**Primeiro acesso e recuperação.** Reaproveitar o padrão da senha provisória com troca obrigatória e exposição única. A proposta é exibi-la somente ao administrador que confirma o cadastro e entregá-la ao titular por canal protegido a aprovar. A resposta fica fora de cache e o reenvio da mesma solicitação segue o padrão de idempotência das rotas que emitem senha provisória, evitando cadastro duplicado e nova exposição da senha. O titular mantém o Esqueci a senha vigente. Se a credencial inicial se perder, o fluxo vigente de recuperação gera outra credencial. A criação do primeiro administrador e a recuperação de emergência permanecem com o operador, com auditoria.

**Último administrador e sessão.** Inativação ou alteração de perfil que retire o último administrador ativo é recusada na transação. O banco serializa alterações concorrentes que atinjam essa garantia e revalida a sessão e a permissão do ator dentro da função de escrita. Inativar revoga as sessões do alvo. Uma redução de perfil vale na próxima operação das sessões já abertas. Para aumento de privilégio, a proposta é revogar as sessões do alvo e exigir nova autenticação pelo fluxo vigente. A interface acompanha as permissões confirmadas pelo servidor.

**Auditoria e banco.** Gravar na mesma transação a operação, o identificador do ator de plataforma, o identificador do alvo, o identificador da solicitação e os estados de perfil e situação que mudaram. Usar o tenant de referência para eventos de equipe e preservar a atribuição do operador conforme a ADR vigente. Manter nomes, e-mails, senhas, hashes, cookies e tokens fora do registro. As funções autorizadas usam a lista fechada de `/v1/plataforma`, sem ampliar acesso aos dados de negócio dos tenants. Confirmar a ativação da separação de credenciais e do TOTP da §7-A antes de propor a habilitação em produção.

### Decisões para aprovação

1. **Perfis e ações.** Recomenda-se usar os dois perfis predefinidos da matriz, com consulta à auditoria reservada ao Administrador. Criação de perfis personalizados, edição de e-mail e ampliação do acesso de Consulta a outros menus ficam para decisão explícita.
2. **Credencial de primeiro acesso.** Confirmar a apresentação única da senha provisória ao administrador que cria a conta e o canal protegido de entrega ao titular, ou escolher outro fluxo para a simulação.
3. **Vigência das permissões.** Confirmar a exigência de nova autenticação ao conceder perfil de Administrador. A desativação e a retirada de permissões passam a valer nas sessões abertas conforme descrito na minuta.
4. **Simulação e versão.** Aprovar a simulação, a matriz e os efeitos acima antes do PR. Confirmar a janela da v0.3.34 com as estimativas de cada dono.

## Cenários de aceite para a opção A

| Cenário | Resultado esperado |
|---|---|
| Administrador autorizado cria membro com perfil válido | Uma conta de plataforma e uma operação auditada. O primeiro acesso exige troca de senha. O reenvio da mesma solicitação não cria outra conta nem reexibe a credencial. |
| E-mail repetido com caixa ou espaços diferentes em outra conta da plataforma | A API recusa o cadastro com a mensagem de conflito. Um e-mail igual ao de uma conta em empresa preserva a regra vigente de identidades separadas. O formulário de edição mantém o e-mail somente em leitura. |
| Perfil de consulta tenta gravar pela API ou um usuário de empresa apresenta seu JWT | Resposta de acesso negado conforme a autenticação e a autorização da rota, sem alterar dados. A tela do perfil de consulta apresenta a listagem sem ações de escrita. |
| Administrador muda o perfil ou inativa uma conta com sessão aberta | O acesso retirado deixa de valer nas sessões já abertas. A auditoria registra ator, alvo e ação com os dados autorizados. |
| Administrador concede perfil de administrador a uma conta com sessão aberta | Conforme a proposta, o alvo precisa entrar novamente para usar as permissões elevadas. A operação é auditada. |
| Duas operações concorrentes deixariam a equipe sem administrador ativo | Ao menos um administrador ativo é preservado. Uma operação recusada fica sem gravação parcial. O operador mantém o fluxo de recuperação previsto na ADR. |
| Lista, resposta de erro e registros de operação | A lista mostra os campos aprovados da equipe. A auditoria e os logs não registram dados pessoais da equipe ou credenciais. Respostas que contenham senha provisória seguem a política de apresentação única e ausência de cache. |

## Ordem de trabalho

1. **Engenheiro-software e PO** preparam a matriz e a minuta. **Designer-UX e design-de-marca** podem preparar em paralelo a simulação do Acesso a 1366 e 1920 px, com dados fictícios. As ações ainda propostas aparecem para avaliação.
2. **Alexandre** avalia a simulação e responde às decisões acima. **Banco-dados e engenheiro-software** podem então fechar os contratos e o desenho de persistência, concorrência, autorização e auditoria.
3. **Modulo-core e engenheiro-apps** implementam os caminhos sob sua responsabilidade com os contratos aprovados e a janela acordada.
4. **Testes e revisão:** testar API, banco e tela com dados fictícios e as permissões da matriz. Revisar o SHA da entrega, incluindo concorrência, isolamento e revogação de acesso. Registrar a previsão e a janela da v0.3.34 pelos resultados.
