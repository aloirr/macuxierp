# ADR 0028 — Banco de Dados gerenciado no portal Superadmin (`/plataforma › Banco de Dados`)

- **Data:** 05/12/2026 (Manaus, UTC−4)
- **Status:** Aprovado e em implementação (Frente D — Macuxi ERP; alinhado à ADR 0090 do Macuxi FDV)
- **Dono:** `engenheiro-software` (parceria com `banco-dados`, `engenheiro-apps`, `designer-ux`, `design-de-marca`, `corretor-redundancias`)
- **Referências:** `RF-BD-01` a `RF-BD-14`, `RN-BD-01` a `RN-BD-16`, ADR 0003 (deploy na VM do FDV), ADR 0012 §7-A (TOTP obrigatório do Superadmin), ADR 0024 §3 (confirmação de senha)

---

## 1. Contexto

O Macuxi ERP (`/opt/macuxierp`) convive com o Macuxi FDV (`/opt/macuxi`) na mesma VM de produção (`macuxi-prod-se1`) sobre PostgreSQL 16 gerenciado (DBaaS em VPC privada com TLS obrigatório). Até hoje:

1. O portal Superadmin não exibia telemetria em tempo real de saúde do banco, latência, uso de disco/conexões, maiores tabelas, última migração ou integridade dos papéis `macuxierp_*`.
2. Trocar o servidor PostgreSQL (migração de instância, expansão de volume ou separação física entre banco do ERP e do FDV) exigia acesso SSH à VM e edição manual dos arquivos/secrets, com risco de sobrescrita silenciosa no deploy seguinte porque `scripts/deploy/producao/ambiente-vm.sh` copiava incondicionalmente `banco.env`, `admin.env` e `certs/dbaas-ca.pem` de `/opt/macuxi`.
3. Uma migração completa de dados entre servidores exigia operação manual arriscada de pausa de worker, `pg_dump`/`pg_restore` sem `SUPERUSER`, conferência de integridade e rollback manual em caso de falha.

---

## 2. Decisão Arquitetural

### 2.1. Controlador local mínimo no host (`macuxi-erp-dbctl`) sobre Unix socket dedicado

Opções descartadas:
- **Montar `/var/run/docker.sock` na API:** equivaleria a dar `root` no host a um contêiner exposto à internet, violando `cap_drop: [ALL]`, `no-new-privileges:true` e o isolamento ERP ↔ FDV.
- **Disparar workflow do GitHub Actions a partir da API:** exigiria token de escrita no GitHub na API, trafegaria credenciais de banco pela API externa e não ofereceria diagnóstico instantâneo nem rollback sub-minuto.

Opção escolhida:
- Serviço systemd mínimo e exclusivo do ERP `macuxi-erp-dbctl.service` no host (zero colisão com o FDV), sem nenhuma porta TCP, rodando como `User=$USUARIO`, `Group=<GID 1000>` e `SupplementaryGroups=docker` (nunca `root`), com sandboxing systemd (`NoNewPrivileges=yes`, `PrivateTmp=yes`, `ProtectSystem=strict`, `ReadWritePaths=/etc/macuxi/erp /opt/macuxierp /var/lock/macuxi-producao-vm.lock /var/log/macuxi-erp-dbctl /run/macuxi-erp-dbctl`).
- Socket Unix dedicado exclusivo do ERP: `/run/macuxi-erp-dbctl/erp.sock` (`0660`, grupo GID `1000` para compatibilidade com o usuário `node` UID/GID `1000` do contêiner `macuxierp-api`). O `compose.yml` monta o **diretório** `/run/macuxi-erp-dbctl:/run/macuxi-erp-dbctl` **apenas** em `macuxierp-api` (nunca em `macuxierp-worker` nem `macuxierp-web`), garantindo continuidade mesmo após reinício do daemon. O controlador do ERP opera exclusivamente sobre `/etc/macuxi/erp/` e `/opt/macuxierp/`.
- Protocolo JSON fechado (uma linha JSON por mensagem, limite 128 KiB, timeout de leitura 5 s) aceitando apenas os 7 verbos fechados: `status`, `testar`, `preparar`, `copiar`, `operacao`, `ativar` e `reverter`. Proibido shell livre, caminhos arbitrários ou flags extras.

### 2.2. Armazenamento cifrado fora do código (`0600`)

```text
/etc/macuxi/erp/
├── dbctl-master.key                      # 0600 — 32 bytes AES-256-GCM própria do ERP (gerada/migrada no preparar-vm.sh)
├── banco-gerenciado.env.enc              # 0600 — AES-256-GCM (IV 12B + tag 16B + ciphertext, AAD="macuxi-dbctl:erp:v1")
├── banco-gerenciado.meta.json            # 0640 — metadados sem segredo (origem, host, porta, banco, volume_gib, tls_modo, atualizado_em_utc)
├── dbaas-ca.pem                          # 0644 — CA pública opcional
└── banco-anterior/                       # 0700 — snapshot atômico para rollback automático e reversão sob demanda

/opt/macuxi-erp-dbctl/                    # scripts instalados do controlador do ERP
/var/log/macuxi-erp-dbctl/
└── auditoria.jsonl                       # 0640 — log local append-only sem segredos
```

As credenciais do banco gerenciado são materializadas atomicamente (`tmp` + `chmod 600` + `fsync` + `rename`) em `/opt/macuxierp/{banco,admin}.env` e `certs/dbaas-ca.pem`, preservando compatibilidade transparente com `compose.yml`, `banco.sh` e `implantar.sh`.

### 2.3. Verbo `copiar` (cópia completa assíncrona em 4 etapas reais) e trava pré-`ativar`

Para permitir migração assistida com segurança máxima (complemento aprovado pelo dono do produto em 05/12/2026):

1. **Confirmação forte obrigatória:** `copiar`, `ativar`, `reverter` e `preparar` (modo completo) exigem revalidação da **Senha atual do Master (Argon2id)** + **código 2FA/TOTP de 6 dígitos** (RFC 6238, janela ±1, anti-reuso via `plataforma.superadmin_totp_confirmar`).
2. **Proteção contra sobrescrita:** se o banco destino já contiver tabelas/dados, `copiar` exige `confirmar_sobrescrita: true` explícito; sem ele retorna `409 DESTINO_COM_DADOS`.
3. **Execução assíncrona em 4 etapas** consultável em `GET /v1/plataforma/banco/operacoes/:id`:
   - **Etapa 1 — Validar destino:** TLS obrigatório, PostgreSQL 16.x, privilégios `CREATEDB`/`CREATEROLE`, checagem de tabelas existentes e espaço livre no destino ≥ tamanho do banco atual.
   - **Etapa 2 — Pausar workers:** adquire `flock` exclusivo em `/var/lock/macuxi-producao-vm.lock` e pausa temporariamente o `macuxierp-worker` para proteger o banco atual durante o snapshot consistente.
   - **Etapa 3 — Papéis e cópia:** cria o banco/extensões se necessário e copia 100% via `pg_dump --format=custom --no-owner --no-privileges` / `pg_restore --no-owner --no-privileges` (sem depender de `SUPERUSER` no DBaaS), aplicando os verificadores SCRAM-SHA-256 dos papéis locais da VM (`gerados.env`).
   - **Etapa 4 — Conferência pós-cópia:** compara contagem de linhas das tabelas principais origem × destino, confere última migração em `controle.migracao` e integridade dos papéis/`pg_auth_members`, e retoma o `macuxierp-worker` no banco atual.
4. **Falha segura:** qualquer erro em qualquer etapa retoma imediatamente o `macuxierp-worker` no banco atual, limpa diretórios temporários (`0700`), mantém o banco atual 100% intacto e grava motivo sanitizado sem jamais vazar senhas ou strings de conexão.
5. **Trava pré-`ativar`:** `ativar` exige `operacao_id` válido (TTL 30 min) vinculado ao hash SHA-256 canônico dos mesmos parâmetros de destino, proveniente de `testar` bem-sucedido (ou `preparar`/`copiar` concluído) para aquele host/porta/banco.

### 2.4. Rollback automático (≤ 30 s) e reversão sob demanda (`reverter`)

- Antes da virada em `ativar`, o `macuxi-erp-dbctl` adquire `/var/lock/macuxi-producao-vm.lock` e salva snapshot atômico em `/etc/macuxi/erp/banco-anterior/`.
- Após recriar `macuxierp-api` e `macuxierp-worker`, o controlador valida `GET /v1/saude` (`banco: "ok"`), sanidade de conexão e estado do worker em até **30 segundos**. Qualquer falha restaura automaticamente `banco-anterior/`, reinicia `api`/`worker` no banco anterior, confirma saúde, audita `plataforma.banco.rollback` e devolve `503 ROLLBACK_EXECUTADO`.
- Enquanto `/etc/macuxi/erp/banco-anterior/` existir e o banco anterior responder em TLS, o Master pode acionar `POST /v1/plataforma/banco/reverter` (com Senha + 2FA/TOTP) para voltar sob demanda.

### 2.5. Convivência com os scripts de deploy e Escape Hatch operacional

- `scripts/deploy/producao/ambiente-vm.sh`: ao detectar `/etc/macuxi/erp/banco-gerenciado.env.enc`, **não** sobrescreve `banco.env`, `admin.env` nem `certs/dbaas-ca.pem` a partir de `/opt/macuxi`; executa `/opt/macuxi-erp-dbctl/dbctl-materializar.sh` e copia do FDV apenas `segredos.env` (S3).
- `scripts/deploy/producao/banco.sh`: resolve `MACUXIERP_BANCO` com precedência `banco.env` > `.env` > `macuxierp`.
- `scripts/deploy/producao/preparar-vm.sh`: garante Node.js 22 LTS e `postgresql-client-16` (`psql`/`pg_dump`/`pg_restore`) no host sem reiniciar o Docker, prepara `/etc/macuxi/erp` e `/var/log/macuxi-erp-dbctl`, migra ou gera `/etc/macuxi/erp/dbctl-master.key` (`0600`), instala `/opt/macuxi-erp-dbctl/`, remove unit legada `macuxi-dbctl.service`, garante grupo GID `1000`, sobe `macuxi-erp-dbctl.service` e valida com sonda JSON `status` (falha explícita com `exit 1` se indisponível).
- `scripts/deploy/producao/implantar.sh`: após subir e conferir `api`/`web`, executa sonda real de dentro do contêiner `macuxierp-api` no socket `/run/macuxi-erp-dbctl/erp.sock`; falha aciona rollback automático.
- Os arquivos do controlador ficam planos em `scripts/deploy/producao/dbctl-*`, aproveitando o `scp scripts/deploy/producao/*` já existente em `.github/workflows/producao-publicar.yml` sem exigir alterações de governança no workflow.
- **Escape hatch via SSH:** remover `/etc/macuxi/erp/banco-gerenciado.env.enc` e `banco-gerenciado.meta.json` faz o próximo deploy voltar automaticamente a herdar de `/opt/macuxi`.

---

## 3. Contratos HTTP (`/v1/plataforma/banco/*`)

Todas as rotas exigem sessão de plataforma válida de **Master (`superadmin`)**, cabeçalho anti-CSRF `x-macuxierp-config: 1` nas escritas e devolvem `Cache-Control: no-store`:

- `GET /v1/plataforma/banco/status` — telemetria SQL (`plataforma.bd_monitoramento()`, migração 0130) + estado do `macuxi-erp-dbctl`.
- `POST /v1/plataforma/banco/testar` — valida conexão TLS, PG 16, privilégios, espaço e presença de dados no destino (rate limit 10 req/min); emite `operacao_id`.
- `POST /v1/plataforma/banco/preparar` — prepara novo banco (`superadmin` ou `completo`, este último exigindo Senha + 2FA/TOTP).
- `POST /v1/plataforma/banco/copiar` — inicia cópia assíncrona em 4 etapas (exige Senha + 2FA/TOTP e `confirmar_sobrescrita: true` se destino tiver dados); retorna `202 Accepted`.
- `GET /v1/plataforma/banco/operacoes/:id` — acompanha progresso das 4 etapas e conferência pós-cópia.
- `POST /v1/plataforma/banco/ativar` — efetiva troca na VM com trava global e rollback automático ≤ 30 s (exige `operacao_id` validado + Senha + 2FA/TOTP).
- `POST /v1/plataforma/banco/reverter` — reverte sob demanda para o banco anterior (exige Senha + 2FA/TOTP).

---

## 4. Segurança e Privacidade (Regra 8 / Regra 9)

- Exclusivo do perfil Master (`superadmin`), validado na API e revalidado no PostgreSQL (`plataforma.exigir_perfil_master()` → `MXS13`).
- Proteção SSRF/rota: bloqueio de `localhost`, loopback, link-local/metadata (`169.254.0.0/16`) e rotas locais/Docker (`ip -o route get`).
- TLS obrigatório sempre; `ca_pem` validado via `openssl x509 -noout` com rejeição explícita de `PRIVATE KEY`.
- Auditoria dupla (`plataforma.bd_auditar` no banco + `/var/log/macuxi-erp-dbctl/auditoria.jsonl` no host) com recusa em banco e sanitização em código contra qualquer senha, token, chave ou string de conexão.
