# ADR 0025 — Hierarquia de usuários: o usuário é o mestre, o vendedor vira projeção e a carteira ganha histórico

- **Status:** Aceita no desenho (30/11/2026). A implementação é a T-0151 (v0.3.38), na ordem da seção 9. Pontos H3, H4 e H5 decididos pelo Alexandre em 30/11/2026 (~16h00; seção 10).
- **Data:** 30/11/2026, 15h20 (Manaus)
- **Dono:** engenheiro-software
- **Tarefa:** T-0151. Simulação aprovada: `docs/design/simulacoes/menu-empresa-acesso/LEIA-ME.md` (branch `nuvem/simulacao-menu-empresa-acesso`), seções 9, 10 e 15.
- **Origem:** decisão do Alexandre (30/11/2026, por volta de 11h20, Manaus), "H1 a / H2 sim", literal: "Vendedor, é um usuario do erp. cada cliente é atrelado ao vendedor, que é um usuario do sistema. então nao posso ter uma tabela equipe e carteira. tenho que ter o usuario "FULANO DE TAL", perfil "vendedor" com o supervisor xxx. esse supervisor é um usuario do erp, perfil supervisor, com o gerente xxxx. o vnededor fulano de tal atrelado ao supervisor xxx, tem automaticamente o gerente xxxx atrelado a ele. isso é hieraquia."
- **Altera:** RN-CORE-01 (dois perfis novos), a matriz de permissões do doc 03, a ADR 0022 §2 (quem não conta licença), a D7 da T-0007 (carteira) e o menu "Equipe e carteira" do cadastros (sai).
- **Numeração:** a ADR 0024 e a migração 0095 estão reservadas à T-0143 (quadro). Este desenho saiu primeiro como "0024" no branch `nuvem/T-0151-engenheiro-software-hierarquia` (f16c243), que fica só como registro; vale este arquivo.
- **Não altera:** o contrato do Hub v1 (só acréscimo opcional, enviado depois que o FDV aceitar; seção 6), as ADRs 0010 e 0021 e o `cliente.vendedor_id`.

## Contexto
Hoje há dois cadastros de gente: `plataforma.usuario` (0002, 0033: e-mail e `senha_hash` obrigatórios, perfil num CHECK fixo) e `cadastros.vendedor` (0004: `codigo`, `nome`, `filial_id`, `usuario_id` opcional, único por tenant). A carteira é o `cadastros.cliente.vendedor_id`, e o mesmo `vendedor_id` está no pedido (0012), na nota (pelo payload do pedido), nos eventos do faturamento, no Hub (`vendedor_external_id`) e em cerca de 54 arquivos. Não existe superior, histórico de carteira nem retrato da hierarquia no pedido.

O Alexandre decidiu um cadastro só (Acesso › Usuários), com perfil, superior imediato, gerente herdado e "Acessa o sistema". Há seis sessões paralelas no ERP (cabeçalho, itens de preço, tela de integração, menu T-0152, copiar chave T-0143 e fiscal T-0145b), então o desenho busca o menor diff e o menor risco.

## Opções
- **(a) O usuário é o mestre e o `cadastros.vendedor` vira projeção 1:1 dele**, sem tela própria. O `cliente.vendedor_id`, o pedido, a nota, o Hub, o espelho e o `external_id` continuam como estão.
- **(b) Trocar o `vendedor_id` do cliente (e do pedido) pelo `usuario_id`** e apagar o `cadastros.vendedor`. Mexe nos ~54 arquivos, na FK do cliente, nos eventos `@1` do cadastros, do pedido e do faturamento, na tradução de chaves do Hub (ADR 0010) e no espelho, em paralelo às seis sessões. Um módulo ainda teria de guardar id de outro schema como referência principal.
- **(c) Manter dois cadastros, ligados por `usuario_id` opcional** (como hoje). Contraria o literal ("nao posso ter uma tabela equipe e carteira").

## Decisão
**Opção (a)**, com a convenção de **mesmo UUID**: todo vendedor novo e todo vendedor migrado tem `cadastros.vendedor.id = plataforma.usuario.id`. Só o vendedor que **já** estava ligado a um usuário (com `usuario_id` preenchido) mantém ids diferentes, ligados pelo `usuario_id`. Para quem lê, o vendedor é um usuário; para as tabelas, nada que já existe muda de chave.

Motivos: diff mínimo (os 54 arquivos seguem com `vendedor_id`); o FDV v1.0.43 não vê diferença; o `external_id` do vendedor e a ADR 0010 continuam valendo; nenhum módulo lê o schema `plataforma` (a hierarquia chega por porta do core, seção 5); e a troca pela opção (b) continua possível no futuro, porque os ids já coincidem.

### 1. Modelo de dados

#### 1.1 `plataforma.usuario` (banco-dados, migração do schema `plataforma`)
| Coluna / regra | Definição |
|---|---|
| `perfil` | CHECK passa a aceitar `supervisor` e `administrativo` (além dos 7 de hoje). |
| `acessa_sistema` | `boolean NOT NULL DEFAULT true`. As linhas que já existem ficam `true`. |
| `email` | passa a aceitar nulo; o CHECK de formato continua quando preenchido. O índice `usuario_email_global_uq` (0079) não muda (nulo não colide). |
| `senha_hash` | passa a aceitar nulo; o CHECK `$argon2id$` continua quando preenchido. |
| CHECK `usuario_acesso_ck` | `NOT acessa_sistema OR (email IS NOT NULL AND senha_hash IS NOT NULL)`. |
| CHECK `usuario_sem_acesso_perfil_ck` | `acessa_sistema OR perfil IN ('vendedor','supervisor','gerente','administrativo')`. Administrador, faturista, fiscal, leitura e analista de implantação sempre acessam (a trava do último administrador, 0081, continua certa). |
| `telefone` | `text NULL`, só dígitos, 10 ou 11 (`^[0-9]{10,11}$`); está na tela 8 da simulação. Dado pessoal: nunca em log, evento nem auditoria. |
| `superior_id` | `uuid NULL`, FK `(tenant_id, superior_id) → plataforma.usuario (tenant_id, id)`; CHECK `superior_id <> id`. Índice `(tenant_id, superior_id) WHERE deleted_at IS NULL`. |
| Gatilho `usuario_sem_ciclo` | defesa em profundidade da RN-CORE-44: no INSERT/UPDATE de `superior_id`, sobe a cadeia (no máximo 10 passos) e recusa (`check_violation`, `MXU10`) se voltar ao próprio id. A API recusa antes, com 422. |
| Gatilho `usuario_sem_acesso_revoga` | quando `acessa_sistema` vai a `false`: `senha_hash = NULL`, `deve_trocar_senha = false` e revoga as sessões vivas do usuário na mesma transação. |

O **gerente não é coluna**: é calculado (RN-CORE-45). A função `plataforma.hierarquia_do_usuario(p_id uuid)` (SQL, `STABLE`, `SECURITY INVOKER`, sob RLS) devolve `(usuario_id, perfil, superior_id, supervisor_id, gerente_id)`, e `plataforma.subordinados(p_id uuid)` devolve os ids abaixo dele (diretos e indiretos, vivos), por CTE recursiva com limite de 10 níveis. Só a API do core as chama.

#### 1.2 Histórico de superior: `plataforma.usuario_superior_historico`
Colunas da regra 5 (`id`, `tenant_id`, `created_at`, `updated_at`, `deleted_at`, `external_id`; RLS por `controle.preparar_tabela`) mais `usuario_id uuid NOT NULL`, `superior_de uuid NULL`, `superior_para uuid NULL`, `perfil text NOT NULL` (o perfil do usuário na hora), `alterado_em timestamptz NOT NULL DEFAULT now()`, `alterado_por uuid NULL` (usuário do tenant), `superadmin_id uuid NULL` (portal) e CHECK de um autor só (como a `auditoria_um_autor` da 0033). FK `(tenant_id, usuario_id)` para o usuário. **Só INSERT**: sem GRANT de UPDATE nem DELETE para app e worker.

Quem grava é um gatilho `AFTER INSERT OR UPDATE OF superior_id` em `plataforma.usuario` (só quando o valor muda; a criação grava `superior_de = NULL`, a linha "Criado (Vendedor)" da tela). O autor vem de `current_setting('app.usuario_id', true)` (posto pela API do core com `set_config(..., true)` na transação, ao lado do `app.tenant_id`) ou da sessão de superadmin já usada pela 0033; sem os dois, fica nulo (migração, integração). O gatilho garante que nenhum caminho esquece o histórico.

#### 1.3 `cadastros.vendedor` vira projeção (banco-dados, migração do schema `cadastros`)
- Sem coluna nova. Depois da migração de dados (seção 2), `usuario_id` passa a `NOT NULL` e o índice único parcial `vendedor_usuario_uq` (0004) vira total sobre os vivos.
- `codigo` continua obrigatório e único: no vendedor criado pelo BKO, a projeção gera o próximo número livre do tenant (maior `codigo` só de dígitos + 1, sob `pg_advisory_xact_lock` do tenant); no vendedor que chega por carga ou integração, vem da origem.
- `filial_id` = a filial atual do vendedor, se ainda estiver em `usuario.filial_ids`; senão, a primeira da lista (RN-CORE-40 garante ao menos uma).
- Ninguém escreve no `cadastros.vendedor` a não ser a projeção (seção 5.2) e a entrada de carga/integração do cadastros (que chama a porta do core antes; seção 5.3).

#### 1.4 Histórico de carteira: `cadastros.carteira_movimento`
Colunas da regra 5 mais `cliente_id uuid NOT NULL`, `vendedor_de uuid NULL`, `vendedor_para uuid NULL`, `movimento text NOT NULL CHECK (movimento IN ('transferir','acrescentar','retirar','cadastro'))`, `lote_id uuid NULL` (agrupa uma ação do BKO), `ocorrido_em timestamptz NOT NULL DEFAULT now()`, `autor_id uuid NULL` (usuário do tenant; nulo em carga e integração), `origem text NOT NULL CHECK (origem IN ('bko','carga','integracao','migracao'))`. CHECK `vendedor_de IS DISTINCT FROM vendedor_para`. FKs `(tenant_id, cliente_id)` e `(tenant_id, vendedor_de|para)` dentro do schema. Índices `(tenant_id, vendedor_de, ocorrido_em DESC)`, `(tenant_id, vendedor_para, ocorrido_em DESC)` e `(tenant_id, cliente_id, ocorrido_em DESC)`. Só INSERT.

Gravação por gatilho `AFTER INSERT OR UPDATE OF vendedor_id ON cadastros.cliente` (só quando muda): `movimento` sai de `de`/`para` (nulo → valor = `acrescentar` ou `cadastro` no INSERT; valor → nulo = `retirar`; valor → valor = `transferir`), e `lote_id`, `autor_id` e `origem` vêm de `current_setting('app.carteira_lote', true)`, `current_setting('app.usuario_id', true)` e `current_setting('app.carteira_origem', true)` (padrão `bko` com autor, `carga` sem autor). Assim, a edição do cliente, a carga, a entrada da integração e as rotas da carteira caem todas no histórico.

#### 1.5 Retrato da hierarquia no pedido e na nota (RN-CAD-22)
- `pedido.pedido`: `supervisor_id uuid NULL`, `gerente_id uuid NULL` (ids de `plataforma.usuario`, opacos, sem FK entre schemas) e `hierarquia_em timestamptz NULL`. O `vendedor_id` que já existe é o vendedor do momento. GRANT de UPDATE nas três colunas para o app (a mesma lista da 0012:237).
- `faturamento.nota`: `vendedor_id uuid NULL`, `supervisor_id uuid NULL`, `gerente_id uuid NULL`, gravados **na emissão**, copiados do pedido; depois de autorizada, a nota não muda (regra 7). Hoje a nota lê `p.payload->>'vendedor_id'` (`modules/faturamento/api/sql.ts:39`); com a coluna, a leitura passa a ser da nota.
- **Meta:** não existe tabela de meta na v1 (sem migração). Quando existir, grava o mesmo trio do momento, com a mesma porta.
- `pedido.decisao.perfil` (0012:210) **não** ganha os perfis novos: só administrador e gerente aprovam.

### 2. Migração de dados (idempotente; banco-dados, migração do schema `cadastros`, depois da do `plataforma`)
Numa transação, com `lock_timeout = '5s'`:
1. Para cada `cadastros.vendedor` com `usuario_id IS NULL`: `INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email, senha_hash, filial_ids, ativo, external_id, created_at, deleted_at) VALUES (v.id, v.tenant_id, v.nome, 'vendedor', false, NULL, NULL, ARRAY[v.filial_id], <vivo>, v.external_id, v.created_at, v.deleted_at) ON CONFLICT (id) DO NOTHING`. O inativo do vendedor vira `ativo = false`; o excluído leva o mesmo `deleted_at`.
2. `UPDATE cadastros.vendedor SET usuario_id = id WHERE usuario_id IS NULL`.
3. Vendedor ligado a usuário de outro perfil (gerente que vende, por exemplo): **não muda nada**. A migração só conta e informa (`RAISE NOTICE` com a quantidade por tenant, sem nome). O administrador decide na tela (trocar o perfil ou transferir a carteira).
4. `ALTER TABLE cadastros.vendedor ALTER COLUMN usuario_id SET NOT NULL`.
5. Histórico inicial da carteira: uma linha `movimento = 'cadastro'`, `origem = 'migracao'`, por cliente com vendedor, `ON CONFLICT DO NOTHING` por `(tenant_id, cliente_id) WHERE origem = 'migracao'` (índice único parcial), para a aba Carteira não nascer vazia.

Reexecutar não cria nada (passos 1, 2 e 5 com conflito ignorado; 4 é idempotente). O e-mail dos vendedores não existe hoje, então nenhum dado pessoal novo é copiado.

### 3. Regras (texto para o doc 03; os números ficam reservados)
- **RN-CORE-43 Superior com o perfil certo.** O superior imediato é opcional e, quando preenchido, é um usuário vivo e ativo da mesma empresa, de nível maior que o do usuário. Níveis: 1 = vendedor, administrativo, faturista, fiscal e leitura; 2 = supervisor; 3 = gerente. Vendedor aceita supervisor ou gerente; supervisor aceita só gerente; administrativo, faturista, fiscal e leitura aceitam supervisor ou gerente; gerente, administrador e analista de implantação não têm superior. Fora disso, 422 "Escolha um superior com perfil {perfis aceitos}.". Trocar o perfil, inativar ou excluir quem tem subordinados vivos é recusado com 422 "Troque o superior dos {n} subordinados antes.". A tela oferece só os superiores válidos e a API revalida. Toda troca de superior vai ao histórico (de, para, quando, quem).
- **RN-CORE-44 Sem ciclo.** Ninguém é superior de si mesmo nem de quem está acima dele na cadeia. Pelos níveis da RN-CORE-43 o ciclo já não cabe; mesmo assim a API confere a cadeia (422 "Esse superior criaria um ciclo na hierarquia.") e o banco recusa como defesa.
- **RN-CORE-45 Gerente herdado.** O gerente do usuário é calculado, nunca digitado: é o superior, se ele for gerente; senão, o superior do superior, se for gerente; senão, nenhum. O supervisor do momento segue a mesma regra com o perfil supervisor. Na tela, o Gerente é texto só de leitura, que aparece depois de escolher o superior. Trocar o gerente de um supervisor muda, na hora, o gerente de todos os vendedores dele (não há cópia a atualizar).
- **RN-CORE-46 Usuário sem acesso.** "Acessa o sistema: não" vale só para vendedor, supervisor, gerente e administrativo. O usuário sem acesso não tem senha, não precisa de e-mail, não entra no BKO nem no /config (o login responde como credencial inválida, sem dizer o motivo), **não conta licença** (ADR 0022 §2) e continua valendo para carteira, hierarquia, pedido e nota. Desligar o acesso apaga a senha e encerra as sessões na mesma transação. Ligar o acesso exige e-mail (único global, ADR 0021) e gera a senha provisória do fluxo de hoje; com o limite de usuários do plano, ligar o acesso passa pela mesma trava de criar usuário. O vendedor que chega pela carga ou pela integração entra sem acesso.
- **RN-CAD-21 Carteira.** A carteira de um vendedor é o conjunto de clientes com ele no campo Vendedor. Só usuário de perfil vendedor recebe cliente. Transferir (selecionados ou a carteira inteira), acrescentar e retirar gravam, por cliente, o histórico datado: de, para, quando, quem e a origem (BKO, carga, integração). O histórico não se edita nem se apaga. Trocar o perfil de um vendedor com carteira é recusado com 422 "Transfira a carteira antes de trocar o perfil.". Inativar o vendedor não esvazia a carteira. Quem vê segue a RN-CORE-47. Quem transfere, acrescenta e retira: o administrador, em qualquer carteira; o gerente e o supervisor, só entre os vendedores da própria equipe (RN-CORE-47); fora da equipe, 403 (seção 10, H5).
- **RN-CORE-47 Escopo da equipe** (seção 10, H4). Clientes, pedidos, notas e, quando existirem, metas: o vendedor vê só os da própria carteira; o supervisor e o gerente veem os dos vendedores e supervisores abaixo deles na hierarquia, diretos e indiretos (`PortaHierarquia.subordinados`); o administrador e os perfis sem equipe (faturista, fiscal, administrativo e leitura) veem tudo. A API aplica o escopo em toda leitura e revalida na escrita.
- **RN-CAD-22 Retrato da hierarquia.** O pedido grava o vendedor, o supervisor e o gerente do momento em que entra no ERP (criado no BKO ou recebido do FDV) e de novo só quando o vendedor do pedido muda antes da aprovação. Na emissão, a nota copia o trio do pedido (seção 10, H3). Mudar a hierarquia ou a carteira depois não muda pedido nem nota já gravados. A meta, quando existir, segue a mesma regra.

### 4. Permissões dos perfis novos (matriz do doc 03 e `PERMISSOES` do SDK)
| Ação | supervisor | administrativo |
|---|---|---|
| Ver (`cadastros.ver`, `pedido.ver`, `faturamento.ver`, `fiscal.ver`, `core.empresa.ver`, `core.perfil.ver`) | ✔, com o escopo da equipe (RN-CORE-47) | ✔ (tudo) |
| Transferir, acrescentar e retirar carteira (`cadastros.carteira.transferir`) | ✔, só na própria equipe (RN-CAD-21, RN-CORE-47) | |
| Clientes e produtos (editar), movimentar estoque | | ✔ |
| Lançar pedido manual | | ✔ |
| Baixar título | | ✔ |
| Preços e crédito, aprovar e cancelar pedido, emitir NF-e, regras fiscais, usuários, A1, integração | | |

Os dois entram em `PERFIS_V1` (não herdam nada por padrão: cada linha da `PERMISSOES` lista o perfil). `cadastros.carteira.transferir` = administrador, gerente e supervisor; a `PERMISSOES` só diz **se** o perfil pode, e o **escopo** (a própria equipe para gerente e supervisor, 403 fora dela) fica no domain e na API do cadastros. O gerente passa a ver só a própria equipe (RN-CORE-47) nas leituras de clientes, pedidos e notas, também por filtro do módulo: a `PERMISSOES` não muda para ele. A gestão de usuário e de superior continua com `core.usuario.gerir` = administrador.

### 5. Contratos
#### 5.1 Core (`modules/core/contracts/index.ts`, dono modulo-core; texto proposto)
```ts
// RN-CORE-43 a 46 (ADR 0025)
export const NIVEL_HIERARQUIA: Readonly<Record<Perfil, 1 | 2 | 3 | null>> = { vendedor: 1, administrativo: 1, faturista: 1, fiscal: 1, leitura: 1, supervisor: 2, gerente: 3, administrador: null, analista_implantacao: null };
export const PERFIS_SEM_ACESSO_PERMITIDO = ['vendedor', 'supervisor', 'gerente', 'administrativo'] as const;
export const ResumoUsuario = z.object({ id: Id, nome: z.string(), external_id: z.string().max(64).nullable() });
export type ResumoUsuario = z.infer<typeof ResumoUsuario>;

// Usuario ganha (aditivo; email passa a nullable):
//   email: z.string().email().nullable(), acessa_sistema: z.boolean(), telefone: z.string().regex(/^\d{10,11}$/).nullable(),
//   superior: ResumoUsuario.nullable(), gerente: ResumoUsuario.nullable()   // gerente = RN-CORE-45, só leitura
// UsuarioCriarCorpo ganha: acessa_sistema: z.boolean().default(true), email: EmailUsuario.optional(),
//   telefone: z.string().regex(/^\d{10,11}$/).optional(), superior_id: Id.nullable().default(null)
//   (o domain recusa acessa_sistema sem e-mail com 422; RN-CORE-46)
// camposUsuarioEditar ganha: acessa_sistema, email (só quando ligar o acesso), telefone (nullable), superior_id: Id.nullable()

export const HistoricoSuperiorItem = z.object({
  id: Id, superior_de: ResumoUsuario.nullable(), superior_para: ResumoUsuario.nullable(), perfil: Perfil,
  alterado_em: Instante, alterado_por_nome: z.string().nullable(),
});
export const ListaHistoricoSuperior = paginaDe(HistoricoSuperiorItem);

export const HierarquiaDoUsuario = z.object({
  usuario_id: Id, perfil: Perfil, superior_id: Id.nullable(), supervisor_id: Id.nullable(), gerente_id: Id.nullable(),
});
export type HierarquiaDoUsuario = z.infer<typeof HierarquiaDoUsuario>;

/** Porta pública da hierarquia (RN-CORE-45): cadastros, pedido e faturamento consultam sem ler o schema plataforma. */
export interface PortaHierarquia {
  hierarquiaDe(usuario_id: string): Promise<HierarquiaDoUsuario | null>;
  /** Ids vivos abaixo do usuário (diretos e indiretos); filtro opcional por perfil. Escopo da equipe do supervisor e do gerente (RN-CORE-47). */
  subordinados(usuario_id: string, perfil?: Perfil): Promise<string[]>;
  resumos(ids: readonly string[]): Promise<ResumoUsuario[]>;
  /** RN-CORE-46: cria (ou devolve) o usuário vendedor sem acesso com o id dado (= id do vendedor). Idempotente. */
  garantirVendedorSemAcesso(dados: { id: string; nome: string; filial_id: string; external_id: string | null; ativo: boolean }): Promise<void>;
}

/** Ouvinte síncrono, na mesma transação, de todo usuário gravado (a projeção do vendedor no cadastros). */
export const UsuarioGravado = z.object({
  id: Id, perfil: Perfil, perfil_anterior: Perfil.nullable(), nome: z.string(), filial_ids: z.array(Id),
  ativo: z.boolean(), excluido: z.boolean(), external_id: z.string().max(64).nullable(),
  /** true quando só a hierarquia acima mudou (republicar o vendedor ao FDV). */
  so_hierarquia: z.boolean(),
});
export type UsuarioGravado = z.infer<typeof UsuarioGravado>;
export interface OuvinteUsuarioGravado { usuarioGravado(u: UsuarioGravado): Promise<void> }

// Evento (aditivo no @1; nunca nome, e-mail nem telefone):
// EventoUsuarioAlterado ganha acessa_sistema: z.boolean().optional(), superior_id: Id.nullable().optional()
```
O `Perfil` do core já vem de `PERFIS` do SDK: os dois perfis novos chegam por lá. O enum maior é aditivo para os leitores do monorepo (todos usam o mesmo SDK) e nenhum consumidor fora do ERP lê eventos do core; por isso fica no `@1`, sem versão nova.

Rotas do core (todas `core.usuario.gerir`, salvo a de leitura da hierarquia, `core.perfil.ver`):
- `GET /v1/core/usuarios` (filtros novos: `perfil`, `superior_id`, `acessa_sistema`) e `GET /v1/core/usuarios/:id` com `superior`, `gerente` e `acessa_sistema`;
- `POST /v1/core/usuarios` e `PATCH /v1/core/usuarios/:id` com `acessa_sistema`, `email`, `telefone` e `superior_id` (sem acesso, a resposta é `Usuario`, sem senha provisória);
- `GET /v1/core/usuarios/:id/superiores-validos` (lista para o seletor, RN-CORE-43);
- `GET /v1/core/usuarios/:id/historico-superior` (`ListaHistoricoSuperior`);
- `GET /v1/core/usuarios/resumo` (`core.perfil.ver`; a lista enxuta para seletores e para a Parâmetros › Carteira, seção 5.3.1). Existe porque a `GET /v1/core/usuarios` é `core.usuario.gerir` (só administrador) e devolve e-mail, e o gerente, que transfere carteira, precisa da lista de vendedores sem ver dado pessoal. Tipos:
```ts
export const ConsultaUsuariosResumo = ConsultaLista.extend({ perfil: Perfil.optional() }); // busca: nome ou external_id; inativos=true traz os inativos
export const UsuarioResumoItem = z.object({ id: Id, nome: z.string(), perfil: Perfil, acessa_sistema: z.boolean(), situacao: SituacaoUsuario });
export const ListaUsuariosResumo = paginaDe(UsuarioResumoItem); // sem e-mail nem telefone
```
  O usuário sem acesso **entra** na lista (é o caso comum do vendedor). Escopo da RN-CORE-47: o vendedor recebe só ele mesmo; o supervisor e o gerente, ele e os `subordinados`; os demais, todos.

#### 5.2 Projeção do vendedor (cadastros)
`criarProjecaoVendedor` (em `modules/cadastros/api`) implementa `OuvinteUsuarioGravado`: perfil `vendedor` = upsert do `cadastros.vendedor` por `usuario_id` ou `id` (mesmo UUID), com nome, filial, inativo e exclusão; saída do perfil vendedor com carteira = erro de negócio 422 (RN-CAD-21), que desfaz a transação do core; saída sem carteira = o vendedor fica excluído (`deleted_at`). Toda mudança publica `cadastros.vendedor.alterado@1`, inclusive com `so_hierarquia`, para o FDV receber o novo supervisor. O apps/api liga o ouvinte ao core (como faz com a `PortaA1`).

#### 5.3 Cadastros (`modules/cadastros/contracts/index.ts`, dono modulo-cadastros)
- `Vendedor` (e `cadastros.vendedor.alterado@1`) ganha, aditivo: `supervisor: ResumoUsuario.nullable().optional()` e `gerente: ResumoUsuario.nullable().optional()`.
- Novos tipos e rotas: lista final na seção 5.3.1 (contrato combinado com a T-0152).
  - Saem, depois que a tela nova estiver no ar: `POST/PATCH/DELETE /v1/cadastros/vendedores` (o `GET` fica para filtros e listas) e `POST /v1/cadastros/carteira/transferir`.
- Evento novo `cadastros.carteira.alterada@2` (`agregado_id` = `lote_id`) = `{ lote_id, movimento, para: Uuid | null, itens: [{ cliente_id, de: Uuid | null }] }` (ids de vendedor; `.coord/contratos/eventos.md`, "Hierarquia de usuários"). É versão nova porque o `@1` não aceita `para` nulo (retirar). Durante a v0.3.38 o cadastros publica os dois (o `@1` só quando `de` e `para` existem); o `@1` sai na versão seguinte, depois que o integracao-fdv consumir o `@2`. A troca do cliente continua indo ao FDV pelo `cadastros.cliente.alterado@1`, como hoje.
- A entrada de vendedor pela carga ou integração (0071) chama `PortaHierarquia.garantirVendedorSemAcesso` com o id do vendedor antes de gravar o `usuario_id`.

##### 5.3.1 Contrato combinado com a T-0152 (Parâmetros › Carteira)
A T-0152 (sessão paralela, `engenheiro-apps`) só consome a API; quem implementa é o `modulo-core` (rota 1) e o `modulo-cadastros` (rotas 2 a 7). Valem o `/v1/<modulo>`, a validação por Zod, o 422 com `codigo` RN e a checagem de perfil, tenant e **licença do módulo `cadastros`** (rotas 2 a 7; a rota 1 é do `core`, sempre licenciado). A carteira é chaveada pelo **usuário**: o cadastros acha o vendedor pelo `usuario_id` (404 quando o usuário não é vendedor; 403 quando está fora do escopo da RN-CORE-47).

**Paginação:** a padrão do SDK, **por cursor** (`ConsultaLista`/`paginaDe` de `@macuxierp/platform-sdk/listas`: `?limite=50` (1 a 200), `?cursor=<id do último>`, resposta `{ itens, proximo_cursor }`). Não há `pagina` nem `total` dentro da lista (RD-0003, `CHAVES_FORA_DO_CONTRATO`); o "6 de 14" vem da rota de resumo (4), com os mesmos filtros.

| # | Rota | Ação | Entrada | Saída |
|---|---|---|---|---|
| 1 | `GET /v1/core/usuarios/resumo?perfil=vendedor` | `core.perfil.ver` | `ConsultaUsuariosResumo` (`perfil`, `busca` por nome, `inativos`, paginação) | `ListaUsuariosResumo` (`id`, `nome`, `perfil`, `acessa_sistema`, `situacao`), inclusive sem acesso (5.1) |
| 2 | `GET /v1/cadastros/carteira/:usuario_id` | `cadastros.ver` + escopo RN-CORE-47 | `CarteiraConsulta` | `ListaCarteira` |
| 3 | `GET /v1/cadastros/carteira/:usuario_id/historico` | `cadastros.ver` + escopo | `ConsultaPaginada` | `ListaMovimentosCarteira` |
| 4 | `GET /v1/cadastros/carteira/:usuario_id/resumo` | `cadastros.ver` + escopo | `CarteiraConsulta` sem paginação | `CarteiraResumo` |
| 5 | `POST /v1/cadastros/carteira/:usuario_id/transferir` | `cadastros.carteira.transferir` + escopo RN-CAD-21 | `CarteiraTransferir` + `Idempotency-Key` | `CarteiraResultado` |
| 6 | `POST /v1/cadastros/carteira/:usuario_id/acrescentar` | `cadastros.carteira.transferir` + escopo RN-CAD-21 | `CarteiraAcrescentar` + `Idempotency-Key` | `CarteiraResultado` |
| 7 | `POST /v1/cadastros/carteira/:usuario_id/retirar` | `cadastros.carteira.transferir` + escopo RN-CAD-21 | `CarteiraRetirar` + `Idempotency-Key` | `CarteiraResultado` |

```ts
// modules/cadastros/contracts/index.ts (dono modulo-cadastros)
export const CarteiraConsulta = ConsultaLista.extend({ filial_id: Uuid.optional() });
//   busca: nome, código ou CNPJ (só dígitos, comparação por prefixo); inativos=true traz os clientes inativos
export const ClienteDaCarteira = z.object({
  id: Uuid, nome: z.string(), codigo: z.string().nullable(),
  documento: z.string().regex(/^\d{14}$/).nullable(), // CNPJ só de PJ; pessoa física = null (CPF não sai, LGPD)
  cidade: z.string().nullable(), uf: z.string().length(2).nullable(), bloqueado: z.boolean(), inativo: z.boolean(),
});
export const ListaCarteira = paginaDe(ClienteDaCarteira);
export const CarteiraResumo = z.object({
  total: z.number().int().nonnegative(),       // clientes vivos da carteira, sem filtro
  encontrados: z.number().int().nonnegative(), // com busca, filial_id e inativos aplicados
  bloqueados: z.number().int().nonnegative(),
});
const IdsClientes = z.array(Uuid).min(1).max(5000);
export const CarteiraTransferir = z.object({ para_usuario_id: Uuid, cliente_ids: IdsClientes.optional() }).strict(); // ausente = a carteira inteira
export const CarteiraAcrescentar = z.object({ cliente_ids: IdsClientes }).strict(); // cliente sem vendedor ou de outro (o histórico guarda o `de`)
export const CarteiraRetirar = z.object({ cliente_ids: IdsClientes }).strict();      // os clientes ficam sem vendedor
export const CarteiraResultado = z.object({ lote_id: Uuid, quantidade: z.number().int().nonnegative() }); // quantidade = clientes que mudaram
export const MovimentoCarteira = z.object({
  id: Uuid,                     // = lote_id; sem lote (carga, integração, edição do cliente), o id da linha
  lote_id: Uuid.nullable(),
  ocorrido_em: Instante,        // quando
  movimento: z.enum(['transferir', 'acrescentar', 'retirar', 'cadastro']),
  de: ResumoUsuario.nullable(), para: ResumoUsuario.nullable(), // o "outro" é o lado que não é o :usuario_id
  quantidade: z.number().int().positive(),
  autor_nome: z.string().nullable(), // quem; nulo em carga, integração e migração
  origem: z.enum(['bko', 'carga', 'integracao', 'migracao']),
});
export const ListaMovimentosCarteira = paginaDe(MovimentoCarteira); // ordem: ocorrido_em DESC, id; o cursor é o id do último
```
Regras das rotas 5 a 7: `Idempotency-Key` obrigatório (o mesmo do SDK: a mesma chave com o mesmo corpo devolve a mesma resposta; com outro corpo, 409); uma transação por chamada; `lote_id` em `app.carteira_lote`; 422 `RN-CAD-21` quando o destino não é vendedor vivo e ativo, quando um cliente não está na carteira de origem (transferir, retirar) ou quando o destino é a própria carteira. O seletor de clientes do "Acrescentar" usa a `GET /v1/cadastros/clientes` que já existe. Escopo (RN-CAD-21 e RN-CORE-47; seção 10, H4 e H5): o administrador vê e mexe em qualquer carteira; o gerente e o supervisor veem (2 a 4) e mexem (5 a 7) só nas carteiras dos vendedores da própria equipe (`PortaHierarquia.subordinados`, diretos e indiretos). Nas rotas 5 a 7, o vendedor de origem (`:usuario_id`), o de destino (`para_usuario_id`) e, no "Acrescentar", o vendedor atual de cada cliente que já tem vendedor precisam estar na equipe; qualquer um fora dela = 403, sem gravar nada. O domain do cadastros tem a função pura do escopo (`podeMexerNaCarteira`), com teste citando RN-CAD-21 e RN-CORE-47; a API revalida.

**O que o `modulo-cadastros` muda no lote 2** (o contrato publicado no branch `nuvem/T-0151-modulo-cadastros-hierarquia`, `modules/cadastros/contracts/index.ts:361-409`, diverge deste desenho; vale este desenho, por causa da RD-0003):
1. **Tirar o `total` da `ListaCarteira`:** `export const ListaCarteira = paginaDe(ClienteDaCarteira);`, sem `.extend({ total })`. A lista paginada não leva contagem (RD-0003, `CHAVES_FORA_DO_CONTRATO` do SDK de listas); a contagem custa um `count(*)` a cada página e quebra o padrão das outras listas.
2. **Acrescentar `inativo: z.boolean()` ao `ClienteDaCarteira`** (com `inativos=true`, a tela mostra o selo "Inativo").
3. **Acrescentar o `CarteiraResumo`** (`total`, `encontrados`, `bloqueados`, como no bloco acima) e a chave `resumo: '/v1/cadastros/carteira/:usuario_id/resumo'` em `ROTAS_CARTEIRA`.
4. **Acrescentar a rota 4** `GET /v1/cadastros/carteira/:usuario_id/resumo` (`cadastros.ver` + escopo RN-CORE-47), com a mesma `CarteiraConsulta` da rota 2 sem `limite` nem `cursor`; é ela que dá o "6 de 14" (`encontrados` de `total`).
5. **Escopo de equipe** nas rotas 2 a 7 como no parágrafo acima (o gerente também é filtrado; o supervisor também transfere).
Os demais detalhes do bloco acima (`codigo` nulo, `documento` com 14 dígitos, `uf` com 2 letras, `.strict()` nas entradas, `id` e `lote_id` nulo no `MovimentoCarteira`) ficam como ajuste fino do mesmo lote, sem mudar a tela.

#### 5.4 Pedido e faturamento
- `pedido`: o contrato do pedido (`modules/pedido/contracts/index.ts`, linhas 110, 154, 337, 355 e 383) e os eventos `pedido.*@1` ganham, aditivo e opcional, `supervisor_id: Uuid.nullable().optional()` e `gerente_id: Uuid.nullable().optional()`. O pedido acha o usuário do vendedor por um método novo na porta do cadastros que já existe (`modules/pedido/api/portas.ts:28` tem `vendedorDoUsuario`; entra o inverso, `usuarioDoVendedor`, que lê o `cadastros.vendedor.usuario_id` no lado do cadastros) e o trio pela `PortaHierarquia.hierarquiaDe`. O filtro "própria carteira" (`vendedorDoUsuario`) continua para o vendedor; o supervisor **e o gerente** ganham o filtro pela lista de `subordinados` (RN-CORE-47, seção 10, H4), na lista, no detalhe (fora da equipe = 404, como pedido de outro tenant) e na revalidação da escrita.
- `faturamento`: a lista e o detalhe das notas seguem o mesmo escopo (RN-CORE-47), filtrando pelo `vendedor_id` gravado na nota (1.5); faturista e fiscal, que emitem, veem tudo.
- `faturamento`: `BaseEventoNota` (`modules/faturamento/contracts/index.ts:82`) ganha `supervisor_id` e `gerente_id` opcionais e nulos, aditivos no `@1` (como o `totais` e o `conta_como_real`).

#### 5.5 Hub (integracao-fdv, `modules/integracao-fdv/contracts/hub.ts:87`)
`VendedorHub` ganha, só opcional: `supervisor: z.object({ external_id: ExternalId, nome: Texto(80) }).optional()` e `gerente: z.object({ external_id: ExternalId, nome: Texto(80) }).optional()`. A chave é a do Hub do usuário (`external_id ?? id`, ADR 0010). **Só é enviado depois que o FDV confirmar que o Hub aceita os campos** (o contrato do Hub v1 é validado no FDV, e um validador estrito recusaria a linha inteira); até lá, o integracao-fdv monta e descarta. O pedido que volta do FDV não muda: `vendedor_external_id` continua resolvendo o `cadastros.vendedor`. Promotor e a hierarquia dentro do FDV são do time do FDV.

### 6. Licença (ADR 0022 §2)
Entra na lista "Não contam": **o usuário com "Acessa o sistema: não"**. A `licencas_do_tenant()` (0083, ainda por vir) filtra `acessa_sistema`. No plano `combo_fdv`, o valor continua pelo vendedor ativo no FDV (o Hub informa), então o vendedor sem acesso no ERP conta lá se estiver ativo no FDV.

### 7. Login e /config
- O login do BKO só procura usuário com `acessa_sistema` (sem e-mail ou senha, nem há o que comparar). A resposta é a mesma da credencial inválida.
- O /config (`usuarios-config.ts`, 0078) continua criando só usuário com acesso; a lista dele mostra a coluna "Acessa o sistema". Editar superior pelo /config fica fora da v1.

### 8. Logs, LGPD e auditoria
Os históricos guardam ids; nome sai só na leitura. A auditoria do core (`core.usuario`) registra `superior_id` e `acessa_sistema` no antes/depois, sem e-mail nem telefone. Logs só com ids.

### 9. Divisão por dono e ordem
| # | Dono | O que faz | Arquivos |
|---|---|---|---|
| 1 | banco-dados | Três migrações, na ordem: `plataforma` (1.1, 1.2, funções da hierarquia, login), `cadastros` (1.3, 1.4, migração da seção 2), `pedido`/`faturamento` (1.5, GRANTs). Testes `*.db.test.ts` de CHECKs, ciclo, históricos, idempotência da migração e RLS. | `db/migrations/NNNN_plataforma_hierarquia.sql`, `NNNN_cadastros_vendedor_projecao.sql`, `NNNN_pedido_faturamento_hierarquia.sql` (as próximas livres depois da 0096, na hora do PR; a 0095 está reservada à T-0143), `docs/banco/README.md`. O CHECK `usuario_perfil_check` (0033:118) ganha `supervisor` e `administrativo`; o `pedido.decisao.perfil` (0012:210) não muda (1.5). |
| 2 | engenheiro-software | **Lote 1 (feito):** `PERFIS_V1`, `ROTULOS_PERFIL` e `PERMISSOES` (seção 4) com o teste da matriz; `.coord/contratos/eventos.md` (`cadastros.carteira.alterada@2` e os acréscimos). **Lote 2 (depois do 3):** ligação no apps/api da `PortaHierarquia` e do `OuvinteUsuarioGravado`, na transação corrente da rota (`@macuxierp/platform-sdk/transacao-corrente`, porque as portas não levam `tx`). O worker (lote da `/entrada/v1`) fica sem a porta até o papel `macuxierp_worker` poder criar o usuário sem acesso (pedido ao banco-dados). Em paralelo ao 1; o merge do lote 1 vem depois do 1, porque o SDK passa a oferecer perfis que o CHECK de hoje recusa. Os manifestos com lista fixa de perfis (`modules/pedido/manifest.ts:8`, `modules/faturamento/manifest.ts:8`, `modules/fiscal/manifest.ts:8`) não recebem os perfis novos sozinhos: cada dono acrescenta supervisor e administrativo (o §4 dá aos dois o `.ver` dos três módulos), porque o `core` e o `cadastros` já usam `PERFIS_V1`/`PERFIS`. | `packages/platform-sdk/src/modulo.ts`, `permissoes.ts`, `permissoes.test.ts`, `apps/api/src/modulos.ts`, `.coord/contratos/eventos.md` |
| 3 | modulo-core | Contratos (5.1); domain `avaliarSuperior` (RN-CORE-43/44), `gerenteHerdado` (RN-CORE-45), `avaliarAcesso` (RN-CORE-46) com teste antes; API das rotas de usuários, `historico-superior`, `superiores-validos`, `criarPortaHierarquia`, chamada dos ouvintes, `set_config('app.usuario_id')`, login. | `modules/core/contracts/index.ts`, `modules/core/domain/*`, `modules/core/api/rotas.ts`, `modules/core/api/porta-hierarquia.ts`, `modules/core/web/listas.ts` |
| 4 | modulo-cadastros | Contratos (5.3); `criarProjecaoVendedor`; rotas da carteira; `carteira.alterada@2`; escopo da equipe (RN-CORE-47) nas rotas 2 a 7, com `podeMexerNaCarteira` no domain; entrada de vendedor pela porta; manifesto sem "Equipe e carteira"; retirada das rotas de escrita de vendedor (no fim). | `modules/cadastros/contracts/index.ts`, `modules/cadastros/api/rotas.ts`, `modules/cadastros/api/projecao-vendedor.ts`, `modules/cadastros/api/carteira.ts`, `modules/cadastros/domain/carteira.ts`, `modules/cadastros/manifest.ts` |
| 5 | modulo-pedido | Retrato (RN-CAD-22) na criação, no recebimento do FDV e na troca de vendedor; contratos e eventos aditivos; escopo da equipe do supervisor e do gerente (RN-CORE-47); `perfis` do manifesto. | `modules/pedido/contracts/index.ts`, `modules/pedido/api/servico.ts`, `recebedor.ts`, `sql.ts`, `portas.ts`, `modules/pedido/manifest.ts` |
| 6 | modulo-faturamento | Trio na emissão, lido do pedido; evento aditivo; leitura da nota pela coluna; escopo da equipe na lista e no detalhe das notas (RN-CORE-47). | `modules/faturamento/contracts/index.ts`, `modules/faturamento/api/emissao.ts`, `sql.ts`, `eventos.ts` |
| 7 | modulo-integracao-fdv | `VendedorHub` opcional (5.5), atrás da confirmação do FDV; consumo do `carteira.alterada@2`. | `modules/integracao-fdv/contracts/hub.ts`, `modules/integracao-fdv/api/*`, `modules/integracao-fdv/manifest.ts` |
| 8 | engenheiro-apps | Telas 6, 8, 9, 11, 15 e 16 da simulação (lista de Usuários, janela Editar/Novo com Dados cadastrais e Carteira, Transferir), Parâmetros › Carteira, retirada da tela "Equipe e carteira". Depois da T-0152 (menu) no main. | `apps/web/src/lib/telas/*` (inclui `cadastros-outros/condicoes-equipe.ts`), `apps/web/src/lib/menu*.ts` |
| 9 | testes | Ciclo, perfil do superior, gerente herdado, sem acesso (login e licença), retrato no pedido e na nota, escopo da equipe (supervisor e gerente, RN-CORE-47), transferência fora da equipe = 403, histórico de carteira, tenant. | `tests/*` |

Ordem: 1 e 2 juntos → 3 → 4 → 5, 6 e 7 em paralelo → 8 → 9 e revisão final do engenheiro-software. A migração de dados (seção 2) sai na mesma versão que a projeção (4), porque o `usuario_id NOT NULL` e o "mesmo UUID" dependem dela.

### 10. Decisões do Alexandre
Resposta do Alexandre em 30/11/2026, por volta de 16h00 (Manaus), literal: **"H3 copia do pedido / H4 só a equipe dele / H5 sim, só na equipe dele"**.
- **H3 — Retrato na nota:** a nota copia o trio (vendedor, supervisor e gerente) do **pedido** na emissão; não grava a hierarquia do momento da emissão (RN-CAD-22; seções 1.5 e 5.4).
- **H4 — Escopo do gerente:** o gerente vê **só a equipe dele**: os supervisores e vendedores abaixo dele na hierarquia, diretos e indiretos, como o supervisor. O administrador vê tudo; os perfis sem equipe (faturista, fiscal, administrativo e leitura) veem tudo. Vale para clientes, pedidos, notas e metas (RN-CORE-47 nova; seções 3, 5.1, 5.3.1 e 5.4).
- **H5 — Transferir carteira:** o supervisor transfere **só entre os vendedores da equipe dele**; o gerente, só na equipe dele; o administrador, em qualquer carteira. Fora da equipe = 403 (RN-CAD-21). `cadastros.carteira.transferir` passa a incluir o `supervisor` na `PERMISSOES` do SDK; o escopo fica no domain e na API do cadastros (seções 4 e 5.3.1).

## Consequências
- A tela "Equipe e carteira" e as rotas de escrita de vendedor saem; o vendedor só nasce como usuário (ou pela carga/integração, sem acesso).
- Os 54 arquivos com `vendedor_id` não mudam de significado: o `vendedor_id` é o id do vendedor, igual ao id do usuário em todo vendedor novo ou migrado.
- A hierarquia é calculada (sem cópia a manter em dia), e o retrato fica só no pedido e na nota.
- O FDV v1.0.43 não muda; o acréscimo do `VendedorHub` espera o "aceito" do FDV.
- A troca futura para "cliente aponta para o usuário" (opção b) fica barata, porque os ids já coincidem.
