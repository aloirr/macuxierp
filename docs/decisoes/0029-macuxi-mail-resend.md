# ADR 0029 — Macuxi Mail (`https://mail.macuxifdv.com.br`) com Resend, schema isolado `mail` e contêiner satélite

- **Data:** 05/12/2026 (Manaus, UTC−4)
- **Status:** Aprovado pelo Alexandre (Modo Rota, 05/12/2026)
- **Frente:** Frente E — Macuxi Mail (webmail corporativo `@macuxifdv.com.br` + gestão no Superadmin `/plataforma/email`)
- **Relacionadas:** ADR 0003 (deploy na VM do FDV), ADR 0005 (cifra AES-256-GCM), ADR 0012 (portal Superadmin e perfis), ADR 0024 (subchaves HKDF-SHA256)

## Contexto

A equipe Macuxi precisa de e-mail corporativo no domínio `@macuxifdv.com.br` (contas pessoais e caixas compartilhadas como `suporte@`, `financeiro@`, `comercial@`) com webmail moderno em `https://mail.macuxifdv.com.br` e administração centralizada no Superadmin (`/plataforma/email`), mantendo custo inicial zero, histórico permanente (independente da retenção de 30 dias do provedor), isolamento total em relação ao ERP/FDV e zero exposição de porta SMTP (25/465/587/993) na VM.

## Decisão

1. **Serviço satélite no monorepo (`apps/mail`) com contêiner isolado (`macuxierp-mail`):**
   - Empacotado em imagem própria (`Dockerfile.mail`, `compose.mail.yml`), rodando na mesma VM sob `mem_limit: 256m`, `memswap_limit: 256m`, `cpus: 0.5`, `pids_limit: 128`, `cap_drop: [ALL]`, `no-new-privileges:true`, porta interna `8200` (sem porta no host) na rede do Cloudflare Tunnel com alias `macuxierp-mail`.
   - Deploy independente via `scripts/deploy/producao/implantar-mail.sh` usando `flock /var/lock/macuxi-producao-vm.lock`, sem reiniciar `macuxierp-api`, `macuxierp-worker`, `macuxierp-web` nem `/opt/macuxi` (FDV). O SMTP transacional do ERP (`/opt/macuxierp/email.env`) permanece intocado.

2. **Banco de dados isolado (migração `0131_mail_schema.sql`):**
   - Schema exclusivo `mail` com papel dedicado `macuxierp_mail` (`LOGIN`, sem `SUPERUSER`/`BYPASSRLS`/`CREATEDB`/`CREATEROLE`, zero acesso aos schemas do ERP).
   - 8 tabelas principais (`mail.conta`, `mail.caixa_compartilhada`, `mail.caixa_membro`, `mail.thread`, `mail.mensagem`, `mail.anexo`, `mail.config_resend`, `mail.evento_entrega`) + `mail.sessao`, todas com RLS ligada e falha fechada por `app.mail_conta_id`.
   - Histórico permanente gravado no PostgreSQL + anexos no S3 sob `mail/anexos/{ano}/{mes}/{uuid}`.
   - Gestão do Superadmin (`/v1/plataforma/email/*`) exclusiva do perfil Master (`superadmin`) via funções `SECURITY DEFINER` `plataforma.mail_*` (mantendo zero GRANT direto em tabelas para `macuxierp_config`).

3. **Motor Resend (Envio + Inbound Webhook) e Segurança:**
   - **Envio:** `POST https://api.resend.com/emails` com cabeçalhos RFC 5322 (`Message-ID`, `In-Reply-To`, `References`), `Para/Cc/Cco`, anexos (teto 15 MB/anexo e 25 MB/e-mail) e assinatura automática.
   - **Recebimento Inbound:** `POST /webhook/resend` com verificação criptográfica **Svix** obrigatória (`svix-id`, `svix-timestamp` ±5 min, `svix-signature` HMAC-SHA256 sobre corpo bruto), idempotência por `(resend_email_id, tipo_evento)` e por caixa dona, hidratação via Received Emails API e Attachments API.
   - **Cofre cifrado:** chave mestra dedicada `MACUXIERP_CHAVE_MAIL` (32 bytes, gerada por `ambiente-vm.sh`), derivando subchaves HKDF-SHA256 (`mail.resend.api_key@v1`, `mail.resend.webhook_secret@v1`, `mail.conta.totp@v1`) + AES-256-GCM. Nenhum segredo retorna em HTTP ou aparece em logs.
   - **Anexos seguros:** validação de extensão + *magic bytes* com bloqueio total de executáveis/scripts (`.exe`, `.bat`, `.cmd`, `.com`, `.msi`, `.scr`, `.pif`, `.js`, `.mjs`, `.cjs`, `.vbs`, `.ps1`, `.sh`, `.jar`, `.dll`, `.hta`, `.svg`), download autenticado com `Content-Disposition: attachment` e `X-Content-Type-Options: nosniff`.
   - **Sanitização de HTML e privacidade:** allowlist estrita bloqueando `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `on*`, `javascript:`, `data:text/html`; imagens externas bloqueadas por padrão até clique explícito em `"Carregar imagens"`.
   - **Autenticação isolada de funcionário:** `@macuxifdv.com.br` + Argon2id, troca obrigatória no 1º acesso, 2FA TOTP opcional e cookie `mx_mail` (`HttpOnly; Secure; SameSite=Lax`) isolado — funcionário nunca acessa `/plataforma` nem o BKO do ERP.

## Consequências

- **Positivas:** custo inicial US$ 0/mês (Resend Free: 3.000 envios/mês, 100/dia + Inbound incluso), zero Postfix/Dovecot/porta 25, isolamento criptográfico e de banco entre funcionários e ERP, deploy independente sem parada.
- **Limitações conhecidas:** ao superar 100 envios/dia ou 3.000/mês, basta ativar o plano Resend Pro sem mudança de código ou infraestrutura.
