/**
 * Perfis da equipe da plataforma e matriz de permissões (T-0165, ADR 0012 emenda §1-C; RN-CORE-53 a RN-CORE-55).
 * Fonte única para a apps/api, a apps/web, o modulo-core e os testes. Sem Node: serve à apps/web.
 *
 * - Três perfis fixos, sem perfil novo pela tela: Master (`superadmin`, nível 3, só pelo `operador.sh`), Administrador
 *   (`administrador`, 2) e Analista (`consulta_equipe`, 1). Os códigos antigos ficam (migração 0110 aditiva).
 * - Matriz assunto × verbo (`MatrizPermissoesPlataforma`) de Administrador e Analista, editável só pelo Master (tela
 *   Perfis); o Master tem tudo, sempre. A matriz vigente vem do banco a cada pedido (`superadmin_sessao_por_token`,
 *   coluna `permissoes`); `MATRIZ_PADRAO_PLATAFORMA` é o padrão semeado pela 0110.
 * - Travas fixas (fora da matriz, nem o Master desliga): `podeAgirSobrePlataforma` (hierarquia, RN-CORE-54) e
 *   `parTravadoPlataforma` (D3: o Analista nunca cria, edita ou inativa conta da plataforma).
 * O banco revalida tudo (0110: `exigir_permissao_plataforma`, `exigir_pode_agir`; MXS13 e MXS16).
 */
import { z } from 'zod';

/** Identidades de plataforma (ADR 0012 §1-C §1), distintas dos perfis do tenant. */
export const PerfilPlataforma = z.enum(['superadmin', 'administrador', 'consulta_equipe']);
export type PerfilPlataforma = z.infer<typeof PerfilPlataforma>;

/** Rótulos da tela (RN-CORE-53): só os rótulos mudaram na T-0165; os códigos ficaram. */
export const ROTULO_PERFIL_PLATAFORMA: Readonly<Record<PerfilPlataforma, string>> = Object.freeze({
  superadmin: 'Master',
  administrador: 'Administrador',
  consulta_equipe: 'Analista',
});

/** Hierarquia (RN-CORE-54): Master 3 > Administrador 2 > Analista 1 (a mesma da `nivel_perfil_plataforma` da 0110). */
export const NIVEL_PERFIL_PLATAFORMA: Readonly<Record<PerfilPlataforma, number>> = Object.freeze({
  superadmin: 3,
  administrador: 2,
  consulta_equipe: 1,
});

/**
 * Perfis que a tela cria e concede ("+ Novo" e seletor de perfil), na ordem da tela. O Master nunca aparece (RN-CORE-53):
 * nasce só pelo `operador.sh`. São também os perfis da matriz editável (tela Perfis).
 */
export const PERFIS_PLATAFORMA_DA_TELA = Object.freeze(['administrador', 'consulta_equipe'] as const);
export const PerfilPlataformaDaTela = z.enum(PERFIS_PLATAFORMA_DA_TELA);
export type PerfilPlataformaDaTela = z.infer<typeof PerfilPlataformaDaTela>;

/** Assuntos da matriz, na ordem da tela Perfis (lista fechada; a mesma da `assuntos_plataforma()` da 0110). */
export const ASSUNTOS_PLATAFORMA = Object.freeze(['empresas', 'usuarios_plataforma', 'usuarios_clientes', 'integracao', 'auditoria', 'notificacoes'] as const);
export type AssuntoPlataforma = (typeof ASSUNTOS_PLATAFORMA)[number];
/** Verbos da matriz, na ordem da tela (a mesma da `verbos_plataforma()` da 0110). */
export const VERBOS_PLATAFORMA = Object.freeze(['ver', 'criar', 'editar', 'inativar'] as const);
export type VerboPlataforma = (typeof VERBOS_PLATAFORMA)[number];

export const ROTULO_ASSUNTO_PLATAFORMA: Readonly<Record<AssuntoPlataforma, string>> = Object.freeze({
  empresas: 'Empresas',
  usuarios_plataforma: 'Usuários da plataforma',
  usuarios_clientes: 'Usuários dos clientes',
  integracao: 'Integração',
  auditoria: 'Auditoria',
  notificacoes: 'Notificações',
});
export const ROTULO_VERBO_PLATAFORMA: Readonly<Record<VerboPlataforma, string>> = Object.freeze({
  ver: 'Ver',
  criar: 'Criar',
  editar: 'Editar',
  inativar: 'Inativar',
});

/** Um par (assunto, verbo) da matriz. */
export interface ParPermissaoPlataforma {
  assunto: AssuntoPlataforma;
  verbo: VerboPlataforma;
}

const VerbosPlataforma = z.object({ ver: z.boolean(), criar: z.boolean(), editar: z.boolean(), inativar: z.boolean() }).strict();
/** Matriz completa de um perfil: os 6 assuntos × os 4 verbos (formato do jsonb da 0110). */
export const MatrizPermissoesPlataforma = z
  .object({
    empresas: VerbosPlataforma,
    usuarios_plataforma: VerbosPlataforma,
    usuarios_clientes: VerbosPlataforma,
    integracao: VerbosPlataforma,
    auditoria: VerbosPlataforma,
    notificacoes: VerbosPlataforma,
  })
  .strict();
export type MatrizPermissoesPlataforma = z.infer<typeof MatrizPermissoesPlataforma>;

/** Matriz parcial do `PUT /perfis` (só os pares enviados mudam, como a `perfis_editar` da 0110). */
const VerbosParcial = VerbosPlataforma.partial().optional();
export const MatrizPermissoesParcialPlataforma = z
  .object({
    empresas: VerbosParcial,
    usuarios_plataforma: VerbosParcial,
    usuarios_clientes: VerbosParcial,
    integracao: VerbosParcial,
    auditoria: VerbosParcial,
    notificacoes: VerbosParcial,
  })
  .strict();
export type MatrizPermissoesParcialPlataforma = z.infer<typeof MatrizPermissoesParcialPlataforma>;

/** Monta a matriz completa a partir de uma regra por par. */
export function montarMatrizPlataforma(permitido: (par: ParPermissaoPlataforma) => boolean): MatrizPermissoesPlataforma {
  const linha = (assunto: AssuntoPlataforma) =>
    Object.fromEntries(VERBOS_PLATAFORMA.map((verbo) => [verbo, permitido({ assunto, verbo })])) as Record<VerboPlataforma, boolean>;
  return Object.fromEntries(ASSUNTOS_PLATAFORMA.map((a) => [a, linha(a)])) as MatrizPermissoesPlataforma;
}

/**
 * D3 (trava fixa, RN-CORE-54): o Analista nunca cria, edita ou inativa conta da plataforma; nem o Master liga o par.
 * Igual à `par_travado` da 0110.
 */
export function parTravadoPlataforma(perfil: PerfilPlataforma, par: ParPermissaoPlataforma): boolean {
  return perfil === 'consulta_equipe' && par.assunto === 'usuarios_plataforma' && par.verbo !== 'ver';
}

/** A matriz do Master: tudo, sempre (RN-CORE-53). */
export const MATRIZ_MASTER_PLATAFORMA: MatrizPermissoesPlataforma = Object.freeze(montarMatrizPlataforma(() => true));

/**
 * Padrão da ADR 0012 §1-C §2 (o mesmo da semente da 0110): o Administrador com tudo; o Analista vê tudo e, nos usuários
 * dos clientes, cria, edita e inativa.
 */
export const MATRIZ_PADRAO_PLATAFORMA: Readonly<Record<PerfilPlataforma, MatrizPermissoesPlataforma>> = Object.freeze({
  superadmin: MATRIZ_MASTER_PLATAFORMA,
  administrador: Object.freeze(montarMatrizPlataforma(() => true)),
  consulta_equipe: Object.freeze(montarMatrizPlataforma(({ assunto, verbo }) => verbo === 'ver' || assunto === 'usuarios_clientes')),
});

/**
 * O par vale na matriz vigente do perfil? Ordem: Master tem tudo → trava D3 → matriz. Sem matriz (API anterior à 0110
 * ou leitura indisponível), o padrão do perfil. Função pura.
 */
export function permiteParPlataforma(perfil: PerfilPlataforma, par: ParPermissaoPlataforma, matriz?: MatrizPermissoesPlataforma): boolean {
  if (perfil === 'superadmin') return true;
  if (parTravadoPlataforma(perfil, par)) return false;
  return (matriz ?? MATRIZ_PADRAO_PLATAFORMA[perfil])[par.assunto][par.verbo];
}

/**
 * O que se faz sobre uma conta da plataforma (equipe), para a hierarquia (RN-CORE-54). `criar` e `conceder` olham o
 * perfil concedido (o `alvo.perfil` é o novo perfil); os outros olham a conta.
 */
export const ACOES_SOBRE_CONTA_PLATAFORMA = Object.freeze(['criar', 'conceder', 'editar', 'inativar', 'trocar_email', 'enviar_senha_temporaria'] as const);
export type AcaoSobreContaPlataforma = (typeof ACOES_SOBRE_CONTA_PLATAFORMA)[number];

/** Por que a hierarquia recusou (vai a `detalhes.motivo` do 403 `HIERARQUIA` só quando a API decide antes do banco). */
export const MOTIVOS_HIERARQUIA_PLATAFORMA = Object.freeze(['alvo_master', 'analista', 'nivel_acima', 'propria_conta'] as const);
export type MotivoHierarquiaPlataforma = (typeof MOTIVOS_HIERARQUIA_PLATAFORMA)[number];

export type ResultadoHierarquiaPlataforma = { ok: true } | { ok: false; motivo: MotivoHierarquiaPlataforma };

/** Código do 403 da trava fixa da hierarquia (o `MXS16` da 0110 vira este código na API). */
export const CODIGO_HIERARQUIA = 'HIERARQUIA';
export const MENSAGEM_HIERARQUIA = 'Você não pode agir sobre esta conta.';

/**
 * Travas fixas da equipe (RN-CORE-53 e RN-CORE-54; ADR 0012 §1-C §3), fora da matriz e na ordem da `exigir_pode_agir`
 * da 0110:
 * 1. a conta (ou o perfil concedido) Master nunca pela tela;
 * 2. o Analista nunca age sobre conta da plataforma (D3);
 * 3. ninguém age sobre nível acima do seu nem concede perfil acima do seu (o Administrador age sobre Administrador);
 * 4. ninguém age sobre a própria conta (perfil, situação, e-mail e senha temporária; a própria senha só pela troca).
 * `criar` não tem alvo com id. A permissão da matriz é outra checagem (`permiteParPlataforma`). Função pura.
 */
export function podeAgirSobrePlataforma(
  ator: { id: string; perfil: PerfilPlataforma },
  alvo: { id?: string | undefined; perfil: PerfilPlataforma },
  acao: AcaoSobreContaPlataforma,
): ResultadoHierarquiaPlataforma {
  if (alvo.perfil === 'superadmin') return { ok: false, motivo: 'alvo_master' };
  if (ator.perfil === 'consulta_equipe') return { ok: false, motivo: 'analista' };
  if (NIVEL_PERFIL_PLATAFORMA[alvo.perfil] > NIVEL_PERFIL_PLATAFORMA[ator.perfil]) return { ok: false, motivo: 'nivel_acima' };
  if (acao !== 'criar' && alvo.id !== undefined && alvo.id.toLowerCase() === ator.id.toLowerCase()) return { ok: false, motivo: 'propria_conta' };
  return { ok: true };
}

// ---- Tela Perfis (só o Master; RN-CORE-55) ----

/** Caminhos relativos a `/v1/plataforma` (apps/api, apps/web e testes). */
export const CAMINHOS_PERFIS_PLATAFORMA = Object.freeze({
  /** `GET`: `PerfisPlataformaResposta`, no-store. Só o Master (403 `PERFIL_SEM_PERMISSAO`). */
  ler: '/perfis',
  /**
   * `PUT`: `EditarPerfilPlataformaEntrada` → `PerfilPlataformaMatriz` (a matriz vigente do perfil), `Idempotency-Key`
   * obrigatória. Par travado em `true`: 422 `REGRA_PLATAFORMA` com `detalhes.codigo` = `par_travado`.
   */
  editar: '/perfis',
});

/** Um par travado da tela (o checkbox fica desligado e sem edição). */
export const ParPermissaoPlataformaSchema = z.object({ assunto: z.enum(ASSUNTOS_PLATAFORMA), verbo: z.enum(VERBOS_PLATAFORMA) }).strict();

/** A matriz vigente de um perfil editável, com os pares travados (D3). */
export const PerfilPlataformaMatriz = z.object({
  perfil: PerfilPlataformaDaTela,
  permissoes: MatrizPermissoesPlataforma,
  travados: z.array(ParPermissaoPlataformaSchema),
});
export type PerfilPlataformaMatriz = z.infer<typeof PerfilPlataformaMatriz>;

/** `GET /v1/plataforma/perfis`: Administrador e Analista, nessa ordem. O Master não aparece (tudo, sempre). */
export const PerfisPlataformaResposta = z.object({ perfis: z.array(PerfilPlataformaMatriz) });
export type PerfisPlataformaResposta = z.infer<typeof PerfisPlataformaResposta>;

/** `PUT /v1/plataforma/perfis`: um perfil editável e os pares que mudam (parcial). */
export const EditarPerfilPlataformaEntrada = z.object({ perfil: PerfilPlataformaDaTela, permissoes: MatrizPermissoesParcialPlataforma }).strict();
export type EditarPerfilPlataformaEntrada = z.infer<typeof EditarPerfilPlataformaEntrada>;

/** Os pares travados do perfil (para a tela e a resposta do `GET`/`PUT /perfis`). */
export function paresTravadosPlataforma(perfil: PerfilPlataforma): ParPermissaoPlataforma[] {
  return ASSUNTOS_PLATAFORMA.flatMap((assunto) => VERBOS_PLATAFORMA.map((verbo) => ({ assunto, verbo }))).filter((p) => parTravadoPlataforma(perfil, p));
}
