/**
 * Contratos do portal `/config` para a Integração FDV (ADR 0013, T-0056): a credencial do conector
 * e a configuração do envio e a OPERAÇÃO (carga completa e retomar, ADR 0013 seção 2) saem do BKO do
 * tenant e passam a ser só do superadmin. O BKO fica só com a leitura, por cadastro (`StatusIntegracaoFdvTenant`).
 *
 * Por que aqui, e não em `modules/integracao-fdv/contracts`: o SDK não importa módulo (fronteira), e a rota de plataforma
 * é consumida pela apps/web (portal) e pelo plugin de plataforma do módulo, como os demais contratos do portal
 * (`portal-config.ts`). O módulo passa a REEXPORTAR estes Zod e constantes (`CredencialEntrada`,
 * `ConfiguracaoEntrada`, `MotivoPausa`, `AmbienteHub`, `LIMITE_REGISTROS_LOTE` e a parte F2 de `ENTIDADES_HUB` viram
 * reexport daqui). Regra 3: tipos só de Zod. Sem Node: serve à apps/web.
 *
 * - A chave do conector é só de escrita: entra em `DefinirCredencialPlataformaEntrada`, é cifrada na API (AES-256-GCM,
 *   AAD = tenant alvo, `MACUXIERP_CHAVE_INTEGRACAO`) e nunca volta; a resposta traz só o prefixo e as datas.
 * - Nada de dado pessoal nem de mensagem do Hub: o último sinal leva só datas, o HTTP e a parada por versão; a falha
 *   do cadastro leva só o código do motivo e o da ação sugerida (o texto sai do catálogo da tela).
 * - "Ligada" é POR CADASTRO (decisão do PO, 23/11 12h43): credencial ativa e o cadastro habilitado.
 */
import { z } from 'zod';
import { PADRAO_UUID } from './banco';
import { AMBIENTES_HUB } from './hub';
import { CodigoErroFdv } from './erros-fdv';

const Id = z.string().regex(PADRAO_UUID);
const Instante = z.string().datetime();

/**
 * Entidades que o conector envia nesta fase (F2), na ordem de carga (RN-INF-02), com o `catalogo_no` depois do `vendedor`
 * (contração da T-0146 na T-0166, CT1; ordem do FDV em 40f5752). O módulo reexporta (`ENTIDADES_HUB` de
 * `modules/integracao-fdv/contracts/hub.ts` = `[...ENTIDADES_ENVIO_FDV, ...demais]`); no banco, `integracao_fdv.portal_entidades_f2()` (0112).
 */
export const ENTIDADES_ENVIO_FDV = [
  'filial',
  'vendedor',
  'catalogo_no',
  'forma_pagamento',
  'prazo_pagamento',
  'produto',
  'produto_unidade',
  'preco',
  'estoque',
  'cliente',
  'cliente_endereco',
] as const;
export const EntidadeEnvioFdv = z.enum(ENTIDADES_ENVIO_FDV);
/**
 * @deprecated Contraída na T-0166: use `ENTIDADES_ENVIO_FDV`, que já traz o `catalogo_no`. Alias por uma versão, até o
 * modulo-cadastros e o modulo-integracao-fdv trocarem os imports; sai na versão seguinte.
 */
export const ENTIDADES_ENVIO_FDV_CATALOGO = ENTIDADES_ENVIO_FDV;
export type EntidadeEnvioFdv = z.infer<typeof EntidadeEnvioFdv>;

/** Teto de registros por lote do Hub (doc 06). O `LIMITE_REGISTROS_LOTE` do módulo passa a ser reexport deste valor. */
export const LIMITE_REGISTROS_LOTE_FDV = 5000;

/** Mensagem do 409 `MXI01` (ação que exige a credencial ativa): a API e o módulo usam a mesma (ADR 0013 §2). */
export const MENSAGEM_SEM_CREDENCIAL_FDV = 'Salve a chave do conector antes.';

/** Ambiente do Hub do FDV (não é o ambiente fiscal da SEFAZ): `AMBIENTES_HUB` da porta do Hub. */
export const AmbienteIntegracaoFdv = z.enum(AMBIENTES_HUB);
export type AmbienteIntegracaoFdv = z.infer<typeof AmbienteIntegracaoFdv>;

/** Código do conector no Hub: o CHECK de `integracao_fdv.credencial.conector_id` (0007). */
export const PADRAO_CONECTOR_FDV = /^[A-Za-z0-9_-]{1,64}$/;
export const ConectorIdFdv = z.string().regex(PADRAO_CONECTOR_FDV, 'Código do conector: 1 a 64 letras, dígitos, "_" ou "-"');

/** Teto do nome da integração: o CHECK `credencial_nome_check` e `entrada_credencial_nome_check` (0113). */
export const NOME_INTEGRACAO_MAX = 80;
const semControle = (v: string): boolean => [...v].every((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f);
/**
 * Nome editável da integração (T-0166, decisão do Alexandre de 01/12): o FDV e a `/entrada` usam o mesmo. Sai sem espaço
 * nas pontas, com 1 a 80 caracteres e sem caractere de controle, a mesma regra de `plataforma.portal_nome_integracao`
 * (0113; lá o erro é 23514 `nome_invalido`). Nulo na leitura = a tela mostra o nome padrão. Não é dado pessoal: é o
 * rótulo da integração, como "Sistema do cliente → ERP".
 */
export const NomeIntegracao = z
  .string()
  .trim()
  .min(1, 'Informe o nome')
  .max(NOME_INTEGRACAO_MAX, `O nome tem no máximo ${NOME_INTEGRACAO_MAX} caracteres`)
  .refine(semControle, 'O nome não aceita caractere de controle');
export type NomeIntegracao = z.infer<typeof NomeIntegracao>;

/**
 * `PUT /v1/plataforma/empresas/:id/integracao-fdv/credencial`. Mesmo formato do `CredencialEntrada` do módulo (que passa a
 * ser reexport deste). Sem `Idempotency-Key`: o hash do corpo levaria a chave (a troca é idempotente por si).
 * Erro de validação devolve só o campo e a mensagem fixa, nunca o valor. `nome` (T-0166, opcional): criar já com nome =
 * `portal_credencial_definir` e `portal_credencial_renomear` na mesma transação; ausente = a troca herda o nome (0113).
 */
export const DefinirCredencialPlataformaEntrada = z.object({
  conector_id: ConectorIdFdv,
  chave: z.string().regex(/^\S+$/, 'A chave não tem espaços').min(32, 'A chave tem pelo menos 32 caracteres').max(512, 'A chave tem no máximo 512 caracteres'),
  ambiente: AmbienteIntegracaoFdv,
  nome: NomeIntegracao.optional(),
  /** v0.3.46 (I1): null explícito cria nova saída; UUID troca a credencial específica; ausente mantém troca padrão. */
  anterior_id: Id.nullable().optional(),
});
export type DefinirCredencialPlataformaEntrada = z.infer<typeof DefinirCredencialPlataformaEntrada>;

/**
 * `PUT /v1/plataforma/empresas/:id/integracao-fdv/configuracao` (RN-INF-02): liga e desliga o envio por cadastro
 * (`entidades_habilitadas`, lista vazia = nada é enviado) e o teto por lote. Mesmo formato do `ConfiguracaoEntrada` do
 * módulo, mais a recusa de entidade repetida (o `validarConfiguracao` do domain já recusa; aqui o portal erra antes).
 */
export const ConfigurarIntegracaoPlataformaEntrada = z.object({
  credencial_id: Id.optional(),
  entidades_habilitadas: z
    .array(EntidadeEnvioFdv)
    .max(ENTIDADES_ENVIO_FDV.length)
    .refine((es) => new Set(es).size === es.length, 'Cadastro repetido'),
  limite_registros_lote: z.number().int().min(1).max(LIMITE_REGISTROS_LOTE_FDV),
});
export type ConfigurarIntegracaoPlataformaEntrada = z.infer<typeof ConfigurarIntegracaoPlataformaEntrada>;

/** Último sinal do conector (a resposta do "Testar" aparece aqui, a partir do `pedido_em`). Sem `politica_versao` nem mensagem do Hub. */
export const UltimoSinalFdv = z.object({
  ultimo_envio_em: Instante.nullable(),
  ultimo_aceito_em: Instante.nullable(),
  ultimo_http: z.number().int().min(100).max(599).nullable(),
  parado_por_versao: z.boolean(),
  /**
   * v0.3.18 (25 B): o código que o Hub devolveu no último sinal recusado (`integracao_fdv.sinal.ultimo_codigo`, 0074); só
   * o código, nunca a mensagem. Opcional na leitura enquanto o módulo não manda (expand).
   */
  ultimo_codigo: CodigoErroFdv.nullable().optional(),
});
export type UltimoSinalFdv = z.infer<typeof UltimoSinalFdv>;

/**
 * Um cadastro está ligado quando há credencial ativa e ele está em `entidades_habilitadas` (sem coluna própria: é
 * derivado, por cadastro; decisão do PO, 23/11 12h43).
 */
export function integracaoFdvLigada(
  c: { credencial_id: string | null; entidades_habilitadas: readonly string[] },
  entidade: EntidadeEnvioFdv,
): boolean {
  return c.credencial_id !== null && c.entidades_habilitadas.includes(entidade);
}

/**
 * Motivo da falha de envio de um cadastro: as pausas do conector (`MotivoPausa` do módulo, reexport de
 * `z.enum(MOTIVOS_PAUSA_FDV)`), o último lote `falhou` (o próximo ciclo reenvia com geração nova) ou `recusado` pelo Hub, e erros por linha
 * abertos (dado do cadastro no ERP). Só o código: nunca a mensagem do Hub, o lote, a linha nem o `external_id`.
 */
export const MOTIVOS_PAUSA_FDV = ['credencial', 'licenca_fdv', 'licenca_erp', 'versao', 'envelope', 'idempotencia', 'topologia'] as const;
export const MOTIVOS_FALHA_ENVIO_FDV = [...MOTIVOS_PAUSA_FDV, 'lote_recusado', 'lote_falhou', 'erros_por_linha'] as const;
export const MotivoFalhaEnvioFdv = z.enum(MOTIVOS_FALHA_ENVIO_FDV);
export type MotivoFalhaEnvioFdv = z.infer<typeof MotivoFalhaEnvioFdv>;
/**
 * Motivo do selo "Envio parado" (T-0166, EP1, RN-INF-14): a pausa do conector ou o último lote recusado/falhou, o
 * `envio_parado_motivo` do `portal_estado` (0111). Sem `erros_por_linha`: erro por linha é só a coluna "Com erro".
 */
export const MOTIVOS_ENVIO_PARADO_FDV = MOTIVOS_FALHA_ENVIO_FDV.filter(
  (m): m is Exclude<MotivoFalhaEnvioFdv, 'erros_por_linha'> => m !== 'erros_por_linha',
) as [Exclude<MotivoFalhaEnvioFdv, 'erros_por_linha'>, ...Exclude<MotivoFalhaEnvioFdv, 'erros_por_linha'>[]];
export const MotivoEnvioParadoFdv = z.enum(MOTIVOS_ENVIO_PARADO_FDV);
export type MotivoEnvioParadoFdv = z.infer<typeof MotivoEnvioParadoFdv>;

/** Ação sugerida para a falha. As de `ACOES_FDV_SO_DO_PORTAL` o BKO mostra como "Fale com o suporte Macuxi". */
export const ACOES_SUGERIDAS_FDV = [
  'corrigir_cadastros',
  'aguardar_retentativa',
  'regularizar_licenca',
  'corrigir_credencial',
  'atualizar_conector',
  'retomar',
  'acionar_suporte',
] as const;
export const AcaoSugeridaFdv = z.enum(ACOES_SUGERIDAS_FDV);
export type AcaoSugeridaFdv = z.infer<typeof AcaoSugeridaFdv>;
/** Só o superadmin resolve, no `/config` (credencial, retomar, análise do lote recusado) ou a Macuxi (versão do conector). */
export const ACOES_FDV_SO_DO_PORTAL: readonly AcaoSugeridaFdv[] = Object.freeze(['corrigir_credencial', 'atualizar_conector', 'retomar', 'acionar_suporte']);

/**
 * Ação sugerida por motivo (fonte única: o `portal_ler`, o status do BKO e as telas usam esta tabela). `null` = sem ação
 * sugerida: a `licenca_erp` (42 A, contract; o expand entrou na v0.3.19) só se resolve na licença do ERP, fora do alcance
 * de quem lê o status.
 */
export const ACAO_SUGERIDA_POR_MOTIVO_FDV: Readonly<Record<MotivoFalhaEnvioFdv, AcaoSugeridaFdv | null>> = Object.freeze({
  credencial: 'corrigir_credencial',
  licenca_fdv: 'regularizar_licenca',
  licenca_erp: null,
  versao: 'atualizar_conector',
  envelope: 'retomar',
  idempotencia: 'retomar',
  topologia: 'retomar',
  lote_recusado: 'acionar_suporte',
  lote_falhou: 'aguardar_retentativa',
  erros_por_linha: 'corrigir_cadastros',
});

export const FalhaEnvioFdv = z
  .object({ motivo: MotivoFalhaEnvioFdv, acao: AcaoSugeridaFdv.nullable() })
  .refine((f) => ACAO_SUGERIDA_POR_MOTIVO_FDV[f.motivo] === f.acao, { path: ['acao'], message: 'A ação sugerida é a do motivo' });
export type FalhaEnvioFdv = z.infer<typeof FalhaEnvioFdv>;

/**
 * Falha do cadastro, por precedência: pausa do conector → último lote `recusado` → último lote `falhou` → erros por linha
 * abertos. Nada disso = `null`. Pura: o módulo a usa para montar o status (BKO) e conferir o `portal_ler` (portal).
 */
export function falhaEnvioFdv(e: {
  pausada_motivo: (typeof MOTIVOS_PAUSA_FDV)[number] | null;
  ultimo_lote_estado: string | null;
  erros_abertos: number;
}): FalhaEnvioFdv | null {
  let motivo: MotivoFalhaEnvioFdv | null = null;
  if (e.pausada_motivo) motivo = e.pausada_motivo;
  else if (e.ultimo_lote_estado === 'recusado') motivo = 'lote_recusado';
  else if (e.ultimo_lote_estado === 'falhou') motivo = 'lote_falhou';
  else if (e.erros_abertos > 0) motivo = 'erros_por_linha';
  return motivo ? { motivo, acao: ACAO_SUGERIDA_POR_MOTIVO_FDV[motivo] } : null;
}

/** Um cadastro na leitura (BKO e portal): ligado ou não, último envio e a falha, se houver. */
export const CadastroIntegracaoFdv = z.object({
  entidade: EntidadeEnvioFdv,
  ligada: z.boolean(),
  ultimo_envio_em: Instante.nullable(),
  falha: FalhaEnvioFdv.nullable(),
  /**
   * v0.3.18 (25 B): quando a sondagem de 30 min tenta de novo o cadastro pausado por `credencial` ou `licenca_fdv`; nulo
   * (ou ausente, expand) nas outras situações.
   */
  proxima_tentativa_em: Instante.nullable().optional(),
});
export type CadastroIntegracaoFdv = z.infer<typeof CadastroIntegracaoFdv>;

/**
 * Um cadastro no portal: o do BKO mais `lote_em_voo` (há lote do cadastro nos `ESTADOS_EM_VOO` do módulo, lido pelo
 * `portal_ler`). O domain recusa a carga completa com lote em voo (409 `CONFLITO`) antes de chamar a função; se o estado
 * mudar entre a leitura e a escrita, a função confere de novo (`MXI03`). Só o portal: o BKO do tenant não leva o campo.
 */
export const CadastroIntegracaoFdvPlataforma = CadastroIntegracaoFdv.extend({ lote_em_voo: z.boolean() });
export type CadastroIntegracaoFdvPlataforma = z.infer<typeof CadastroIntegracaoFdvPlataforma>;

/**
 * As pausas que a sondagem de 30 min retoma sozinha (25 B). Fonte única (RD-2356): o refine da leitura
 * (`proxima_tentativa_em`) pergunta pelo `ehMotivoSondavelFdv`; o `ehMotivoSondavel` do domain do integracao-fdv passa a
 * ser ele (troca do dono, depois deste PR).
 */
export const MOTIVOS_SONDAVEIS_FDV = Object.freeze(['credencial', 'licenca_fdv'] as const satisfies readonly (typeof MOTIVOS_PAUSA_FDV)[number][]);
const MOTIVOS_COM_SONDAGEM_FDV: ReadonlySet<string> = new Set(MOTIVOS_SONDAVEIS_FDV);
/** "O motivo é sondável?" (RD-2356): a pergunta numa função só, para o domain e para o refine. `null`/ausente = não. */
export function ehMotivoSondavelFdv(motivo: string | null | undefined): boolean {
  return motivo != null && MOTIVOS_COM_SONDAGEM_FDV.has(motivo);
}

/** Os 10 cadastros da F2, um por linha, na ordem de `ENTIDADES_ENVIO_FDV` (a tela não precisa ordenar nem completar). */
function conferirCadastros(cadastros: readonly CadastroIntegracaoFdv[], ctx: z.RefinementCtx, ligadaEsperada?: (e: EntidadeEnvioFdv) => boolean): void {
  const ordem = cadastros.map((c) => c.entidade).join(',');
  if (ordem !== ENTIDADES_ENVIO_FDV.join(',')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cadastros'], message: 'Um item por cadastro da F2, na ordem de carga' });
    return;
  }
  cadastros.forEach((c, i) => {
    if (c.proxima_tentativa_em && !ehMotivoSondavelFdv(c.falha?.motivo)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cadastros', i, 'proxima_tentativa_em'], message: 'Próxima tentativa só na pausa por credencial ou licença do FDV' });
    }
  });
  if (!ligadaEsperada) return;
  cadastros.forEach((c, i) => {
    if (c.ligada !== ligadaEsperada(c.entidade)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cadastros', i, 'ligada'], message: 'ligada é derivada da credencial e do cadastro habilitado' });
    }
  });
}

const CAMPOS_DA_CREDENCIAL = ['credencial_id', 'conector_id', 'ambiente', 'chave_prefixo', 'criada_em'] as const;

/**
 * A Integração FDV de uma empresa como o superadmin vê (`GET .../integracao-fdv` e a resposta das escritas). Sem
 * credencial ativa: os campos da credencial e o limite ficam nulos, a lista de habilitados vazia e todo cadastro
 * desligado. Nunca a chave nem o cifrado: só o prefixo (até 8 caracteres) e as datas.
 */
export const CredencialSaidaFdv = z.object({
  id: Id,
  conector_id: ConectorIdFdv,
  ambiente: AmbienteIntegracaoFdv,
  chave_prefixo: z.string().min(1).max(8),
  nome: NomeIntegracao.nullable().optional(),
  criada_em: Instante,
  ultimo_uso_em: Instante.nullable().optional(),
  entidades_habilitadas: z.array(EntidadeEnvioFdv),
  limite_registros_lote: z.number().int().min(1).max(LIMITE_REGISTROS_LOTE_FDV),
});
export type CredencialSaidaFdv = z.infer<typeof CredencialSaidaFdv>;

export const IntegracaoFdvPlataforma = z
  .object({
    empresa_id: Id,
    /** O módulo `integracao-fdv` está licenciado e ativo na empresa; sem ele, as escritas são 422 `RN-CORE-02`. */
    modulo_licenciado: z.boolean(),
    credencial_id: Id.nullable(),
    conector_id: ConectorIdFdv.nullable(),
    ambiente: AmbienteIntegracaoFdv.nullable(),
    chave_prefixo: z.string().min(1).max(8).nullable(),
    criada_em: Instante.nullable(),
    /**
     * T-0166: o nome editável da integração (`credencial.nome` do `portal_ler`, 0113); nulo = nome padrão da tela; sem
     * credencial, sempre nulo. Opcional enquanto o módulo não manda (expand).
     */
    nome: NomeIntegracao.nullable().optional(),
    /** v0.3.46 (I1): lista completa das credenciais de saída ativas na empresa (opcional por compatibilidade). */
    credenciais: z.array(CredencialSaidaFdv).optional(),
    /** Entrada do formulário de configuração (o `PUT .../configuracao` grava esta lista). */
    entidades_habilitadas: z.array(EntidadeEnvioFdv),
    limite_registros_lote: z.number().int().min(1).max(LIMITE_REGISTROS_LOTE_FDV).nullable(),
    /** Por cadastro: `ligada` derivada (`integracaoFdvLigada`), último envio, falha com a ação sugerida e `lote_em_voo`. */
    cadastros: z.array(CadastroIntegracaoFdvPlataforma),
    ultimo_sinal: UltimoSinalFdv.nullable(),
  })
  .superRefine((r, ctx) => {
    const comCredencial = r.credencial_id !== null;
    for (const campo of CAMPOS_DA_CREDENCIAL) {
      if ((r[campo] !== null) !== comCredencial) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [campo], message: 'Credencial incompleta' });
    }
    if (!comCredencial && r.nome != null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nome'], message: 'Nome só com credencial ativa' });
    if ((r.limite_registros_lote !== null) !== comCredencial) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['limite_registros_lote'], message: 'O limite existe só com credencial ativa' });
    }
    if (!comCredencial && r.entidades_habilitadas.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['entidades_habilitadas'], message: 'Cadastros habilitados só com credencial ativa' });
    }
    conferirCadastros(r.cadastros, ctx, (e) => integracaoFdvLigada(r, e));
  });
export type IntegracaoFdvPlataforma = z.infer<typeof IntegracaoFdvPlataforma>;

/**
 * Vista SÓ LEITURA do BKO do tenant (`GET /v1/integracao-fdv/status`, ação `integracao-fdv.ver`): por cadastro, ligada ou
 * desligada, último envio e falha (motivo e ação sugerida). Leva o conector, o ambiente e o prefixo da chave (mitigação
 * do risco da ADR 0013: a empresa vê se alguém trocou a credencial), sem o id da credencial, sem a lista de habilitados
 * (já está em `ligada`) e sem limite: nada ali é editável pelo tenant. Sem credencial: os três nulos e tudo desligado.
 */
export const StatusIntegracaoFdvTenant = z
  .object({
    conector_id: ConectorIdFdv.nullable(),
    ambiente: AmbienteIntegracaoFdv.nullable(),
    chave_prefixo: z.string().min(1).max(8).nullable(),
    cadastros: z.array(CadastroIntegracaoFdv),
    ultimo_sinal: UltimoSinalFdv.nullable(),
  })
  .superRefine((r, ctx) => {
    const comCredencial = r.conector_id !== null;
    for (const campo of ['ambiente', 'chave_prefixo'] as const) {
      if ((r[campo] !== null) !== comCredencial) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [campo], message: 'Credencial incompleta' });
    }
    conferirCadastros(r.cadastros, ctx, comCredencial ? undefined : () => false);
  });
export type StatusIntegracaoFdvTenant = z.infer<typeof StatusIntegracaoFdvTenant>;

/**
 * Formatos de resposta da operação, os mesmos do módulo (`RespostaAceito` e `RespostaRetomada` de
 * `modules/integracao-fdv/contracts/credencial.ts` passam a ser reexport destes).
 */
export const RespostaAceitoFdv = z.object({ aceito: z.literal(true) });
export type RespostaAceitoFdv = z.infer<typeof RespostaAceitoFdv>;
/** `false` quando o cadastro não estava pausado (nada a retomar). */
export const RespostaRetomadaFdv = z.object({ retomada: z.boolean() });
export type RespostaRetomadaFdv = z.infer<typeof RespostaRetomadaFdv>;

/**
 * `202` de `POST .../integracao-fdv/credencial/testar`: o pedido antecipa o sinal do conector; o resultado aparece em
 * `ultimo_sinal` a partir de `pedido_em` (ISO UTC). Mesmo formato do `RespostaTestar` do módulo.
 */
export const RespostaTestarPlataforma = RespostaAceitoFdv.extend({ pedido_em: Instante });
export type RespostaTestarPlataforma = z.infer<typeof RespostaTestarPlataforma>;

/**
 * T-0166 (nome editável): `PUT .../integracao-fdv/credencial/nome` (ação `plataforma.integracao_fdv.configurar`), pela
 * `integracao_fdv.portal_credencial_renomear` (0113). `credencial_id` é a que a tela leu: outra = 409 (`MXI02`); sem
 * ativa = 409 (`MXI01`); nome fora da regra = 400. Mesmo nome = nada muda nem audita. Resposta: `IntegracaoFdvRenomeada`.
 */
export const RenomearIntegracaoFdvEntrada = z.object({ credencial_id: Id, nome: NomeIntegracao }).strict();
export type RenomearIntegracaoFdvEntrada = z.infer<typeof RenomearIntegracaoFdvEntrada>;
export const IntegracaoFdvRenomeada = z.object({ id: Id, nome: NomeIntegracao }).strict();
export type IntegracaoFdvRenomeada = z.infer<typeof IntegracaoFdvRenomeada>;

/**
 * T-0166 (Revogar do FDV na fase 1): `POST .../integracao-fdv/credencial/revogar` com corpo `{ credencial_id }` (ação
 * `plataforma.integracao_fdv.configurar`), pela `integracao_fdv.portal_credencial_revogar` (0113), no molde do revogar da
 * `/entrada`. Vale na hora, com a empresa suspensa ou sem licença (medida de segurança): a chave cifrada é anulada e o
 * worker, sem credencial ativa, adia sem chamar o Hub. `credencial_id` diferente da ativa = 409 (`MXI02`); sem ativa = 409
 * (`MXI01`). A próxima credencial nasce como a primeira (sem nome e com a configuração vazia).
 */
export const RevogarIntegracaoFdvEntrada = z.object({ credencial_id: Id }).strict();
export type RevogarIntegracaoFdvEntrada = z.infer<typeof RevogarIntegracaoFdvEntrada>;
export const IntegracaoFdvRevogada = z.object({ id: Id, revogada_em: Instante }).strict();
export type IntegracaoFdvRevogada = z.infer<typeof IntegracaoFdvRevogada>;

/** Caminhos relativos a `/v1/plataforma` (fonte única para o plugin do módulo, a apps/web e os testes de isolamento). */
export const CAMINHOS_INTEGRACAO_FDV_PLATAFORMA = Object.freeze({
  ler: '/empresas/:id/integracao-fdv',
  /** PUT: definir ou trocar a chave. */
  credencial: '/empresas/:id/integracao-fdv/credencial',
  /** T-0166: POST revogar, corpo `RevogarIntegracaoFdvEntrada` → `IntegracaoFdvRevogada`. */
  revogar: '/empresas/:id/integracao-fdv/credencial/revogar',
  /** T-0166: PUT renomear (`RenomearIntegracaoFdvEntrada` → `IntegracaoFdvRenomeada`). */
  nome: '/empresas/:id/integracao-fdv/credencial/nome',
  testar: '/empresas/:id/integracao-fdv/credencial/testar',
  configuracao: '/empresas/:id/integracao-fdv/configuracao',
  cargaCompleta: '/empresas/:id/integracao-fdv/entidades/:entidade/carga-completa',
  retomar: '/empresas/:id/integracao-fdv/entidades/:entidade/retomar',
  /** T-0086 (`portal-integracao-operacao.ts`): Monitor, Reprocessar (só falhas e pendentes) e Log por cadastro. */
  monitor: '/empresas/:id/integracao-fdv/monitor',
  reprocessar: '/empresas/:id/integracao-fdv/entidades/:entidade/reprocessar',
  log: '/empresas/:id/integracao-fdv/entidades/:entidade/log',
  /** T-0131 (RN-INF-13): a ligação ERP → Macuxi FDV no /config, pela `integracao_fdv.portal_ligacoes` (0088); resposta `LigacoesResposta`. */
  ligacoes: '/empresas/:id/integracao-fdv/ligacoes',
  /** T-0145a (RN-INF-14): a tabela por cadastro (`ResumoCadastrosFdv`) e o "Ver erros" do lote (`ErrosLoteFdvPlataforma`). */
  cadastros: '/empresas/:id/integracao-fdv/cadastros',
  loteErros: '/empresas/:id/integracao-fdv/lotes/:lote/erros',
  /** T-0143 (ADR 0024 §1.2, RN-CORE-42): copiar a chave ERP → Macuxi FDV no /config, só Administração e com a senha confirmada. */
  copiar: '/empresas/:id/integracao-fdv/credencial/copiar',
});
