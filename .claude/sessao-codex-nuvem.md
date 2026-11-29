# Prova da sessão principal de Alexandre no Codex em nuvem

O gerente pode receber o pedido de PR ou de merge comum no chat do projeto. Para reconhecer o papel `alexandre` em um squash de `aloirr/macuxierp`, o guardião aceita uma declaração de origem emitida pelo executor de nuvem que recebeu a chamada. O executor identifica o usuário e o papel da sessão principal a partir dos seus próprios registros. Subagentes não recebem essa declaração. O nome da conversa, uma variável de ambiente, uma mensagem copiada, a branch e o trailer são insuficientes para identificar a origem.

## Formato da prova

O emissor assina com Ed25519 os bytes UTF-8 exatos de `mensagem` e envia a assinatura em base64url sem padding no campo `assinatura`. A mensagem é um objeto JSON com estes campos:

| Campo | Conteúdo assinado |
|---|---|
| tipo | macuxi.codex.merge-comum.v1 |
| papel, sessao, conta | alexandre, principal, aloirr |
| repositorio, base, metodo | aloirr/macuxierp, main, squash |
| pr, sha | Número positivo do PR e SHA completo do head |
| session_id, turn_id, tool_use_id | Identificadores que o executor atribuiu à conversa, ao turno e à chamada |
| emitidaEm, expiraEm | Instantes em milissegundos Unix, com até dois minutos de validade |

## Integração no executor

O executor fornece a chave pública Ed25519 de confiança e os identificadores da chamada diretamente ao guardião. A chave privada fica no emissor, inacessível aos agentes. A rota confere a chamada com `verificarProvaCodex` em `.claude/hooks/verificar-prova-codex.mjs`, verifica a conta GitHub com a credencial exata da operação e consome o identificador da chamada uma única vez antes do squash. O executor impede que outra sessão use a autorização. Um resultado positivo do verificador comprova apenas a declaração assinada.

O guardião continua responsável por classificar todos os arquivos do PR, inclusive os caminhos anteriores de renomeações, conferir o SHA, o CI do PR e do main, os pareceres e as autorizações próprias do projeto. PR de governança segue o rito de governança. Uma rota que não comprove a origem ou a credencial da operação bloqueia o merge como Alexandre.

Esta proposta define o verificador e o contrato da rota de nuvem. A ativação depende de um emissor com acesso autenticado à origem real da chamada e de uma rota que aplique o contrato completo.
