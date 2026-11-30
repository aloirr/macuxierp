# ADR 0023 — Sessão que expira por inatividade (BKO e /config)

- **Status:** Aceita (30/11/2026). Aprovada pelo Alexandre com a RN-CORE-41.
- **Data:** 30/11/2026, 09h52 (Manaus)
- **Dono:** engenheiro-software
- **Tarefa:** T-0141 (v0.3.35). Banco: migração 0094 (banco-dados), depois da 0093 da T-0140-B.
- **Origem:** decisão do Alexandre (30/11/2026, literal): "L1 sim / L2 sim / coloque 1 hora sem uso para eles, e ai desloga"; "S2 sim" (texto do limite, sem "Continuar") e "S3 A" (sessões abertas com mais de 12 h caem no primeiro refresh depois da publicação).
- **Altera:** a ADR 0012 §1 e §2 (o /config vencia com **30 min** sem uso; passa a **60 min**) e o desenho T-0002 §2 (o refresh de 30 dias deixa de ser a única barreira do BKO).
- **Molde:** o mesmo trio do FDV (T-0211): constante no `platform-sdk`, hook de cliente único e recusa no servidor.

## Contexto
O BKO tem acesso JWT de 15 min sem estado e refresh de 30 dias: quem deixa a aba aberta fica logado por um mês. O /config tem token opaco conferido no banco, com 30 min sem uso e máximo de 8 h. Não havia aviso antes do fim nem motivo no 401.

## Decisão
1. **Tempos** (fonte única: `packages/platform-sdk/src/sessao-inatividade.ts`):
   - `SESSAO_OCIOSA_MAX_MS` = 1 h sem uso, no BKO e no /config;
   - `SESSAO_MAXIMA_BKO_MS` = 12 h depois do login; `SESSAO_MAXIMA_CONFIG_MS` = 8 h (`VALIDADE_SESSAO_CONFIG_MS`, sem mudança);
   - `SESSAO_AVISO_ANTES_MS` = aviso 2 min antes do fim;
   - `SESSAO_TOQUE_MS` = 30 s entre duas gravações do último uso (e validade do cache da API).
2. **Regra no servidor**, pela função pura `avaliarSessao` (RN-CORE-41): o instante exato do fim já é expirado, e `limite` vem antes de `inatividade`. O banco guarda o início e o último uso:
   - BKO: `plataforma.sessao` ganha `iniciada_em` e `ultimo_uso_em`, copiados a cada giro do refresh; o JWT ganha a claim `sid` (a família); a API confere a família a cada requisição, com cache de 30 s;
   - /config: usa o `created_at`, o `ultimo_uso_em` e o `expira_em` que já existem; a `sessao_superadmin_valida` troca 30 por 60 min.
3. **Uso** é a requisição que a pessoa dispara. Não contam: o refresh, a situação da sessão, o sair e o GET com o cabeçalho `x-macuxi-segundo-plano: 1` (`CABECALHO_SEGUNDO_PLANO`; numa escrita ele é ignorado). Função `contaComoUso`.
4. **Rotas novas:** `GET /v1/auth/sessao` e `POST /v1/auth/sessao/continuar` (BKO, prova pelo cookie de refresh); `GET /v1/plataforma/auth/sessao` e `POST /v1/plataforma/auth/sessao/continuar` (/config, com o CSRF do portal). A situação (`SituacaoSessaoResposta`) traz o `agora` do servidor; "Continuar" conta como uso e não reabre sessão expirada.
5. **Erro:** 401 `SESSAO_EXPIRADA` com `detalhes.motivo` `inatividade` ou `limite`. A sessão é revogada na mesma transação. A revogada continua `NAO_AUTENTICADO`.
6. **Textos** (literais do Alexandre): "Sua sessão vai expirar" com o botão "Continuar"; "Sua sessão expirou por inatividade."; no limite, "Sua sessão chegou ao limite de tempo. Entre novamente.", sem "Continuar".
7. **Publicação (S3 A):** o backfill põe `iniciada_em` = o login real da família e `ultimo_uso_em` = agora. A sessão com mais de 12 h cai no primeiro refresh; as outras ganham 1 h. O JWT antigo, sem `sid`, vale até vencer (15 min no máximo).

## Consequências
- Mudança aditiva no contrato HTTP: o status continua 401; código, motivo e rotas são novos. Sem evento de domínio.
- O /config passa de 30 para 60 min sem uso: quem está dentro só ganha tempo. O máximo de 8 h não muda.
- O BKO ganha uma transação curta por requisição quando o cache de 30 s vence (no máximo 2 escritas por minuto por sessão). Se o p95 subir mais de 5 ms, o cache vai a 60 s.
- O último uso pode ficar até 30 s atrasado; "Continuar" grava sem esse limite.
- Consulta periódica nova na web tem de mandar o cabeçalho de segundo plano, senão a sessão nunca expira; um teste de fonte da apps/web cobre.
- Abrir o /config pelo BKO exige a sessão do BKO ativa, e o /config termina no menor entre 8 h e o fim das 12 h do BKO.
- Logs com `tenant_id`, `usuario_id`, `motivo` e `request_id`; sem e-mail, token nem IP.

## Referências
ADR 0012 (§1 e §2) · ADR 0021 · desenho T-0002 §2 · RN-CORE-41 · `packages/platform-sdk/src/sessao-inatividade.ts` · `apps/api/src/auth/` · migrações 0033, 0076 e 0094.
