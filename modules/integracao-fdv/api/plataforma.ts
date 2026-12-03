/**
 * Plugin de plataforma da Integração FDV (portal `/config`, ADR 0013 seções 2 a 5; T-0056): a credencial do conector, a configuração
 * do envio e a operação (carga completa e retomar) saem do BKO do tenant e passam a ser só do superadmin, em `/v1/plataforma`.
 *
 * - Banco: o repositório chama SÓ as funções `integracao_fdv.portal_*` (0038, SECURITY DEFINER; o papel `macuxierp_config` não lê
 *   tabela do módulo). Elas revalidam a sessão do superadmin, travam a empresa alvo e gravam a auditoria na mesma transação.
 * - Regras no domain (`planejarTrocaCredencial`, `validarConfiguracao`, `decidirCargaCompleta`, `decidirRetomar`, `prefixoExibido`);
 *   a função do banco só confere de novo a pré-condição mínima (`MXI03`).
 * - A chave do conector é só de escrita: cifrada aqui (AES-256-GCM, AAD = `:id` da empresa ALVO) e some. Nunca vai a log, resposta,
 *   auditoria, evento nem erro. O módulo não lê variável de ambiente: a apps/api injeta a chave mestra.
 * - Erros do banco: sobem crus para o `erroDaPlataforma` da apps/api (`P0002`→404, `23514`/`MXI04`→422, demais `MXI*`→409). O plugin só devolve o 422
 *   `RN-CORE-02` da conferência prévia por `modulo_licenciado` do `portal_ler` (ADR 0013 seção 2).
 * - O `PUT /credencial` não tem `Idempotency-Key` (o hash do corpo levaria a chave); a troca é idempotente por si e o `p_anterior_id`
 *   recusa a troca baseada em leitura velha (`MXI02`).
 */
import {
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  ConfigurarIntegracaoPlataformaEntrada,
  DefinirCredencialPlataformaEntrada,
  EntidadeEnvioFdv,
  ErroApi,
  ErroLoteFdv,
  ErrosLoteFdvPlataforma,
  IntegracaoFdvPlataforma,
  IntegracaoFdvRenomeada,
  IntegracaoFdvRevogada,
  LogCadastroFdvPlataforma,
  MENSAGEM_SEM_CREDENCIAL_FDV,
  MonitorConectorFdv,
  MotivoEnvioParadoFdv,
  OrigemEnvioFdv,
  ResumoCadastrosFdv,
  RenomearIntegracaoFdvEntrada,
  RevogarIntegracaoFdvEntrada,
  RespostaReprocessarFdv,
  UltimoSinalFdv,
  CHAVE_MESTRA_CRUA,
  aadDoTenant,
  abrirChaveCopiada,
  cifrarCampo,
  definirPluginPlataforma,
  definirRotaPlataforma,
  erros,
  falhaEnvioFdv,
  integracaoFdvLigada,
  type PluginPlataforma,
  type RespostaAceitoFdv,
  type RespostaRetomadaFdv,
  type RespostaTestarPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { z } from 'zod';
import { entidadeDaRota } from './operacao';
import {
  EVENTOS, EVENTO_CARGA_INICIAL, EntidadeHub, EstadoLote, LigacoesResposta, MotivoPausa, MSG_SEM_LICENCA,
} from '../contracts';
import { montarContatoSaida, validarNomeIntegracao, decidirCargaCompleta, decidirRetomar, entidadesParaCargaInicial, montarLogPlataforma, montarMonitor, planejarTrocaCredencial, prefixoExibido, proximaTentativaEm, validarConfiguracao } from '../domain';

const Uuid = z.string().uuid();
const Instante = z.string().datetime();

/** Cadastros que o `portal_*` devolve: os 11 da F2 (`ENTIDADES_ENVIO_FDV` do SDK, com o `catalogo_no`). */
const EntidadeDoBanco = EntidadeEnvioFdv;

/** O jsonb do `portal_ler` (0038): os insumos crus. A falha do cadastro sai do `falhaEnvioFdv` do SDK, aqui. */
const EstadoPortal = z.object({
  empresa_id: Uuid,
  modulo_licenciado: z.boolean(),
  credencial: z
    .object({
      id: Uuid,
      conector_id: z.string(),
      ambiente: DefinirCredencialPlataformaEntrada.shape.ambiente,
      chave_prefixo: z.string().min(1).max(8),
      /** Nome editável da integração (0111); nulo = padrão da tela. */
      nome: z.string().nullable().optional(),
      criada_em: Instante,
    })
    .nullable(),
  /** v0.3.46 (I1): lista de saídas ativas da empresa (opcional para dublês antigos). */
  credenciais: z
    .array(
      z.object({
        id: Uuid,
        conector_id: z.string(),
        ambiente: DefinirCredencialPlataformaEntrada.shape.ambiente,
        chave_prefixo: z.string().min(1).max(8),
        nome: z.string().nullable().optional(),
        criada_em: Instante,
        ultimo_uso_em: Instante.nullable().optional(),
        entidades_habilitadas: z.array(EntidadeDoBanco),
        limite_registros_lote: z.number().int(),
      }),
    )
    .optional(),
  entidades_habilitadas: z.array(EntidadeDoBanco),
  limite_registros_lote: z.number().int().nullable(),
  /** Chave de topo do banco: `sinal` (no contrato do portal vira `ultimo_sinal`). */
  sinal: UltimoSinalFdv.nullable(),
  cadastros: z.array(
    z.object({
      entidade: EntidadeDoBanco,
      pausada_motivo: MotivoPausa.nullable(),
      /** 0109 (EP1): a pausa; senão `lote_recusado` ou `lote_falhou`; senão nulo. Nunca erro por linha. */
      envio_parado_motivo: MotivoEnvioParadoFdv.nullable().optional(),
      /** Desde quando a pausa existe (0073); base de `proxima_tentativa_em` nas pausas sondáveis. */
      pausada_em: Instante.nullable(),
      lote_em_voo: z.boolean(),
      ultimo_envio_em: Instante.nullable(),
      ultimo_lote: z.object({ estado: z.string(), erro_codigo: z.string().nullable(), em: Instante }).nullable(),
      erros_abertos: z.number().int().min(0),
    }),
  ),
});
export type EstadoPortal = z.infer<typeof EstadoPortal>;

/**
 * Insumos crus do Monitor (`portal_monitor`, banco-dados): credencial ativa, sinal aceito e fila. Sem dado de negócio.
 * O `pausada_motivo` e o estado do último lote vêm no Log; o texto e a falha saem do SDK e do catálogo.
 */
const InsumosMonitorPortal = z.object({
  credencial_ativa: z.boolean(),
  conector_id: z.string().nullable(),
  habilitadas: z.number().int().min(0),
  ultimo_sinal_aceito_em: Instante.nullable(),
  fila: z.object({ lotes: z.number().int().min(0), linhas: z.number().int().min(0) }),
});
export type InsumosMonitorPortal = z.infer<typeof InsumosMonitorPortal>;

/**
 * Insumos crus do Log (`portal_log`): os envios recentes e os erros JÁ AGRUPADOS por código e campo, com a contagem. A função do
 * banco não devolve `external_id`, nome nem payload (ADR 0013); este `parse` descarta qualquer chave a mais.
 */
const InsumosLogPortal = z.object({
  envios: z.array(
    z.object({
      /** T-0145a (0103): o lote, para o "Ver erros", e os aceitos pelo Hub (RN-INF-13; nulo sem resposta do Hub). */
      id: Uuid.optional(),
      aceitos: z.number().int().min(0).nullable().optional(),
      em: Instante,
      estado: z.string(),
      registros: z.number().int().min(0),
      com_erro: z.number().int().min(0),
      origem: OrigemEnvioFdv,
    }),
  ),
  erros: z.array(z.object({ codigo: z.string(), campo: z.string().nullable(), quantidade: z.number().int().min(1) })),
  total_erros: z.number().int().min(0),
  pausada_motivo: MotivoPausa.nullable(),
});
export type InsumosLogPortal = z.infer<typeof InsumosLogPortal>;

/**
 * Insumos crus da Ligação (`portal_ligacoes`, 0088; T-0131): os mesmos números do `lerLigacoes` do BKO. A situação do Contato
 * não vem do banco: depende do relógio e sai do `situacaoConectorFdv` do SDK. Sem chave, corpo de lote nem dado pessoal.
 */
const InsumosLigacoesPortal = z.object({
  contato: z.object({
    credencial_ativa: z.boolean(),
    conector_id: z.string().nullable(),
    ambiente: DefinirCredencialPlataformaEntrada.shape.ambiente.nullable(),
    chave_prefixo: z.string().max(8).nullable(),
    habilitadas: z.number().int().min(0),
    ultimo_contato_em: Instante.nullable(),
  }),
  contadores: z.object({ enviados: z.coerce.number().int().min(0), aceitos: z.coerce.number().int().min(0) }),
  envios: z.array(
    z.object({
      id: Uuid,
      entidade: EntidadeHub,
      estado: EstadoLote,
      registros: z.coerce.number().int().min(0),
      aceitos: z.number().int().min(0).nullable(),
      com_erro: z.number().int().min(0).nullable(),
      enviado_em: Instante.nullable(),
      concluido_em: Instante.nullable(),
    }),
  ),
  envios_cortados: z.boolean(),
});
export type InsumosLigacoesPortal = z.infer<typeof InsumosLigacoesPortal>;

/**
 * Insumos crus de `portal_cadastros` (0103, T-0145a): a saída já tem a forma pública do SDK (`ResumoCadastrosFdv`); o
 * `parse` descarta qualquer chave a mais. Sem chave, external_id nem dado pessoal.
 */
const InsumosCadastrosPortal = ResumoCadastrosFdv;
export type InsumosCadastrosPortal = z.infer<typeof InsumosCadastrosPortal>;

/**
 * Insumos crus de `portal_lote_erros` (0103, T-0145a; emenda da ADR 0013): o lote e até 200 erros por indice. O `registro` já sai
 * mascarado da função (11 ou 14 dígitos = `***` + 4 últimos); aqui o `parse` descarta nome, valor de campo e payload se vierem.
 */
const InsumosLoteErrosPortal = z.object({
  lote: z.object({ id: Uuid, entidade: EntidadeEnvioFdv, em: Instante, registros: z.number().int().min(0), com_erro: z.number().int().min(0) }),
  total_erros: z.number().int().min(0),
  erros: z.array(ErroLoteFdv),
});
export type InsumosLoteErrosPortal = z.infer<typeof InsumosLoteErrosPortal>;

const ResultadoReprocessarPortal = z.object({ falhas: z.number().int().min(0), pendentes: z.number().int().min(0), pedido_em: z.union([Instante, z.date()]) });

/** Porta do banco do portal: uma função SQL por método. O dublê dos testes unitários implementa esta interface. */
export interface RepositorioPortalIntegracaoFdv {
  ler(tx: Transacao, tenant: string): Promise<EstadoPortal>;
  definirCredencial(
    tx: Transacao,
    p: {
      tenant: string;
      anterior_id: string | null;
      conector_id: string;
      ambiente: string;
      chave_cifrada: Buffer;
      chave_prefixo: string;
      chave_mestra_versao: number;
      zerar_espelho: boolean;
      evento_carga_inicial: Record<string, unknown> | null;
      /** Primeira credencial: `[]` explícito (os cadastros são ligados um por um, no `PUT /configuracao`). Troca: a lista da ativa, explícita (a função copia da ativa; a 0038 recusa NULL). */
      entidades: string[];
      request_id: string;
    },
  ): Promise<EstadoPortal>;
  configurar(
    tx: Transacao,
    p: { tenant: string; entidades: string[]; limite: number; evento_carga_inicial: Record<string, unknown> | null; antes: string[]; request_id: string },
  ): Promise<EstadoPortal>;
  configurarCredencial?(
    tx: Transacao,
    p: { tenant: string; credencial_id: string; entidades: string[]; limite: number; evento_carga_inicial: Record<string, unknown> | null; antes: string[]; request_id: string },
  ): Promise<EstadoPortal>;
  testar(tx: Transacao, p: { tenant: string; request_id: string }): Promise<Date | string>;
  cargaCompleta(tx: Transacao, p: { tenant: string; entidade: string; request_id: string }): Promise<void>;
  retomar(tx: Transacao, p: { tenant: string; entidade: string; request_id: string }): Promise<RespostaRetomadaFdv>;
  /** T-0086 §2: só leitura, sem auditoria. */
  monitor(tx: Transacao, tenant: string): Promise<InsumosMonitorPortal>;
  /** T-0086 §4: só leitura, sem auditoria; só códigos, campos e contagens. */
  log(tx: Transacao, p: { tenant: string; entidade: EntidadeEnvioFdv }): Promise<InsumosLogPortal>;
  /** T-0145a (RN-INF-14): só leitura, sem auditoria; uma linha por cadastro da F2 com a última carga. */
  cadastros(tx: Transacao, tenant: string): Promise<InsumosCadastrosPortal>;
  /** T-0145a: só leitura, sem auditoria; os erros de UM lote da empresa. Lote de outra empresa ou inexistente = `P0002`. */
  loteErros(tx: Transacao, p: { tenant: string; lote: string }): Promise<InsumosLoteErrosPortal>;
  /** T-0131: só leitura, sem auditoria; os números da ligação ERP → Macuxi FDV, sem a situação do Contato. */
  ligacoes(tx: Transacao, tenant: string): Promise<InsumosLigacoesPortal>;
  /** T-0143 (ADR 0024 §5.8, RN-CORE-42): a função audita a cópia (sem o valor) e devolve o cifrado da credencial ativa; sem ativa, `MXI01` (409). */
  copiar(tx: Transacao, p: { tenant: string; request_id: string }): Promise<CifradoCopiavel>;
  copiarPorId?(tx: Transacao, p: { tenant: string; credencial_id: string; request_id: string }): Promise<CifradoCopiavel>;
  /** T-0166 (0111): renomeia a credencial ativa; `credencial_id` é a lida pela tela (outra = `MXI02`, 409). Audita. */
  renomear(tx: Transacao, p: { tenant: string; credencial_id: string; nome: string; request_id: string }): Promise<IntegracaoFdvRenomeada>;
  /** T-0166 (0111): revoga a credencial ativa na hora, mesmo sem licença do módulo (medida de segurança). Audita. */
  revogar(tx: Transacao, p: { tenant: string; credencial_id: string; request_id: string }): Promise<IntegracaoFdvRevogada>;
  /** T-0086 §3: marca para envio só falha e pendente; com lote em voo a função recusa (`MXI03`, 409). Audita. */
  reprocessar(tx: Transacao, p: { tenant: string; entidade: EntidadeEnvioFdv; request_id: string }): Promise<{ falhas: number; pendentes: number; pedido_em: Date | string }>;
}

/** O que a `portal_credencial_copiar` (0095) devolve: o cifrado (a chave mestra crua, versão em `chave_mestra_versao`) e nada mais. */
export const CifradoCopiavel = z.object({ credencial_id: Uuid, chave_cifrada: z.instanceof(Buffer).nullable(), chave_mestra_versao: z.number().int().min(1) });
export type CifradoCopiavel = z.infer<typeof CifradoCopiavel>;


async function funcao<L>(tx: Transacao, sql: string, parametros: readonly unknown[]): Promise<L> {
  const [l] = await tx.consultar<{ r: L }>(sql, parametros);
  if (!l) throw new Error('função do portal sem retorno');
  return l.r;
}

/** Adaptador SQL: chama só `integracao_fdv.portal_*`, nunca tabela. */
export const repositorioPortalSql: RepositorioPortalIntegracaoFdv = {
  async ler(tx, tenant) {
    return EstadoPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_ler($1::uuid) AS r', [tenant]));
  },
  async definirCredencial(tx, p) {
    // p_limite fica no DEFAULT (5.000 na primeira; a troca copia da ativa). p_entidades sempre explícito (`[]` na primeira: nada ligado)
    const r = await funcao(
      tx,
      `SELECT integracao_fdv.portal_credencial_definir($1::uuid, $2::uuid, $3, $4, $5::bytea, $6, $7::int, $8::boolean, $9::jsonb, $10, $11::text[]) AS r`,
      [
        p.tenant, p.anterior_id, p.conector_id, p.ambiente, p.chave_cifrada, p.chave_prefixo, p.chave_mestra_versao, p.zerar_espelho,
        p.evento_carga_inicial === null ? null : JSON.stringify(p.evento_carga_inicial), p.request_id,
        p.entidades,
      ],
    );
    return EstadoPortal.parse(r);
  },
  async configurar(tx, p) {
    // 6 argumentos (0042): p_antes é a lista lida no portal_ler; se mudou (comparação por conjunto) a função dá MXI02 sem efeito (a apps/api mapeia para 409).
    return EstadoPortal.parse(
      await funcao(
        tx,
        'SELECT integracao_fdv.portal_configurar($1::uuid, $2::text[], $3::int, $4, $5::jsonb, $6::text[]) AS r',
        [p.tenant, p.entidades, p.limite, p.request_id, p.evento_carga_inicial === null ? null : JSON.stringify(p.evento_carga_inicial), p.antes],
      ),
    );
  },
  async configurarCredencial(tx, p) {
    return EstadoPortal.parse(
      await funcao(
        tx,
        'SELECT integracao_fdv.portal_configurar_credencial($1::uuid, $2::uuid, $3::text[], $4::int, $5, $6::jsonb, $7::text[]) AS r',
        [p.tenant, p.credencial_id, p.entidades, p.limite, p.request_id, p.evento_carga_inicial === null ? null : JSON.stringify(p.evento_carga_inicial), p.antes],
      ),
    );
  },
  testar(tx, p) {
    return funcao<Date | string>(tx, 'SELECT integracao_fdv.portal_testar($1::uuid, $2) AS r', [p.tenant, p.request_id]);
  },
  async cargaCompleta(tx, p) {
    await funcao(tx, 'SELECT integracao_fdv.portal_carga_completa($1::uuid, $2, $3) AS r', [p.tenant, p.entidade, p.request_id]);
  },
  async retomar(tx, p) {
    const r = await funcao<{ retomada: boolean }>(tx, 'SELECT integracao_fdv.portal_retomar($1::uuid, $2, $3) AS r', [p.tenant, p.entidade, p.request_id]);
    return { retomada: r.retomada === true };
  },
  async monitor(tx, tenant) {
    return InsumosMonitorPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_monitor($1::uuid) AS r', [tenant]));
  },
  async log(tx, p) {
    return InsumosLogPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_log($1::uuid, $2) AS r', [p.tenant, p.entidade]));
  },
  async cadastros(tx, tenant) {
    return InsumosCadastrosPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_cadastros($1::uuid) AS r', [tenant]));
  },
  async loteErros(tx, p) {
    return InsumosLoteErrosPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_lote_erros($1::uuid, $2::uuid) AS r', [p.tenant, p.lote]));
  },
  async ligacoes(tx, tenant) {
    return InsumosLigacoesPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_ligacoes($1::uuid) AS r', [tenant]));
  },
  async copiar(tx, p) {
    const [l] = await tx.consultar<Record<string, unknown>>(
      'SELECT credencial_id, chave_cifrada, chave_mestra_versao FROM integracao_fdv.portal_credencial_copiar($1::uuid, $2)',
      [p.tenant, p.request_id],
    );
    if (!l) throw new Error('função do portal sem retorno');
    return CifradoCopiavel.parse(l);
  },
  async copiarPorId(tx, p) {
    const [l] = await tx.consultar<Record<string, unknown>>(
      'SELECT credencial_id, chave_cifrada, chave_mestra_versao FROM integracao_fdv.portal_credencial_copiar_id($1::uuid, $2::uuid, $3)',
      [p.tenant, p.credencial_id, p.request_id],
    );
    if (!l) throw new Error('função do portal sem retorno');
    return CifradoCopiavel.parse(l);
  },
  async renomear(tx, p) {
    return IntegracaoFdvRenomeada.parse(await funcao(tx, 'SELECT integracao_fdv.portal_credencial_renomear($1::uuid, $2::uuid, $3, $4) AS r', [p.tenant, p.credencial_id, p.nome, p.request_id]));
  },
  async revogar(tx, p) {
    return IntegracaoFdvRevogada.parse(await funcao(tx, 'SELECT integracao_fdv.portal_credencial_revogar($1::uuid, $2::uuid, $3) AS r', [p.tenant, p.credencial_id, p.request_id]));
  },
  async reprocessar(tx, p) {
    return ResultadoReprocessarPortal.parse(await funcao(tx, 'SELECT integracao_fdv.portal_reprocessar($1::uuid, $2, $3) AS r', [p.tenant, p.entidade, p.request_id]));
  },
};

/** O jsonb do banco no formato público do portal (`IntegracaoFdvPlataforma`): a validação do Zod confere a derivação de `ligada`. */
export function paraPlataforma(e: EstadoPortal): IntegracaoFdvPlataforma {
  const c = e.credencial;
  const habilitadas = e.entidades_habilitadas;
  const cadastros = e.cadastros;
  return IntegracaoFdvPlataforma.parse({
    empresa_id: e.empresa_id,
    modulo_licenciado: e.modulo_licenciado,
    credencial_id: c?.id ?? null,
    nome: c?.nome ?? null,
    ...(e.credenciais !== undefined ? { credenciais: e.credenciais } : {}),
    conector_id: c?.conector_id ?? null,
    ambiente: c?.ambiente ?? null,
    chave_prefixo: c?.chave_prefixo ?? null,
    criada_em: c?.criada_em ?? null,
    entidades_habilitadas: habilitadas,
    limite_registros_lote: e.limite_registros_lote,
    cadastros: cadastros.map((k) => ({
      entidade: k.entidade,
      ligada: integracaoFdvLigada({ credencial_id: c?.id ?? null, entidades_habilitadas: habilitadas }, k.entidade),
      ultimo_envio_em: k.ultimo_envio_em,
      falha: falhaEnvioFdv({ pausada_motivo: k.pausada_motivo, ultimo_lote_estado: k.ultimo_lote?.estado ?? null, erros_abertos: k.erros_abertos }),
      lote_em_voo: k.lote_em_voo,
      proxima_tentativa_em: proximaTentativaEm(k.pausada_motivo, k.pausada_em)?.toISOString() ?? null,
    })),
    ultimo_sinal: e.sinal ? { ...e.sinal, ultimo_codigo: e.sinal.ultimo_codigo ?? null } : null,
  });
}

export interface DependenciasPlataformaIntegracaoFdv {
  /** `MACUXIERP_CHAVE_INTEGRACAO` já lida pela apps/api (32 bytes). `null` = ausente: só o `PUT /credencial` responde 503. */
  chaveIntegracao: Buffer | null;
  /** Versão gravada em `credencial.chave_mestra_versao` (o worker abre pela versão). Padrão 1. */
  chaveVersao?: number;
  /** Só para teste: o padrão é o adaptador SQL (`portal_*`). */
  repo?: RepositorioPortalIntegracaoFdv;
}

const CHAVE_AUSENTE = (): ErroApi =>
  new ErroApi(503, 'CHAVE_INTEGRACAO_AUSENTE', 'O cadastro da credencial está indisponível: a chave de criptografia do servidor não foi configurada. Fale com o suporte.');

function copiarChaveIntegracao(chave: Buffer | null): Buffer | null {
  if (chave === null) return null;
  if (!Buffer.isBuffer(chave) || chave.length !== 32) throw new Error('chaveIntegracao da integração-fdv deve ter 32 bytes');
  return Buffer.from(chave);
}

const idDaRota = (params: Record<string, string>): string => {
  const r = Uuid.safeParse(params.id);
  if (!r.success) throw erros.validacao({ id: 'UUID inválido' });
  return r.data;
};

const loteDaRota = (params: Record<string, string>): string => {
  const r = Uuid.safeParse(params.lote);
  if (!r.success) throw erros.validacao({ lote: 'UUID inválido' });
  return r.data;
};

const MSG_LOTE_EM_VOO = 'Este cadastro está enviando agora. Espere terminar.';
const semModulo = () => erros.regra('RN-CORE-02', MSG_SEM_LICENCA, undefined, { codigo: 'modulo_desligado' });

export function criarPluginPlataformaIntegracaoFdv(deps: DependenciasPlataformaIntegracaoFdv): PluginPlataforma {
  const chaveIntegracao = copiarChaveIntegracao(deps.chaveIntegracao);
  const versaoDaChave = deps.chaveVersao ?? 1;
  const repo = deps.repo ?? repositorioPortalSql;

  /** Lê o estado e recusa (422 `RN-CORE-02`) a escrita em empresa sem o módulo licenciado. */
  const lerLicenciado = async (tx: Transacao, tenant: string): Promise<EstadoPortal> => {
    const estado = await repo.ler(tx, tenant);
    if (!estado.modulo_licenciado) throw semModulo();
    return estado;
  };
  const exigirCredencial = (e: EstadoPortal) => {
    if (!e.credencial) throw erros.conflito(MENSAGEM_SEM_CREDENCIAL_FDV);
    return e.credencial;
  };
  const C = CAMINHOS_INTEGRACAO_FDV_PLATAFORMA;

  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.ler,
      acao: 'plataforma.integracao_fdv.ver',
      async executar(c, { params }) {
        const estado = await repo.ler(c.tx, idDaRota(params));
        return { corpo: paraPlataforma(estado) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.credencial,
      acao: 'plataforma.integracao_fdv.configurar',
      corpo: DefinirCredencialPlataformaEntrada,
      async executar(c, { corpo, params }) {
        const tenant = idDaRota(params);
        if (!chaveIntegracao) throw CHAVE_AUSENTE();
        const atual = await lerLicenciado(c.tx, tenant);
        const lista = atual.credenciais;
        let alvo: { id: string; conector_id: string; ambiente: DefinirCredencialPlataformaEntrada['ambiente']; entidades_habilitadas: EntidadeEnvioFdv[] } | null = null;
        if (corpo.anterior_id === null) {
          alvo = null;
        } else if (typeof corpo.anterior_id === 'string') {
          const achado = lista?.find((x) => x.id === corpo.anterior_id) ?? (atual.credencial?.id === corpo.anterior_id ? { ...atual.credencial, entidades_habilitadas: atual.entidades_habilitadas } : null);
          if (!achado) throw erros.conflito('A credencial mudou; recarregue a página.');
          alvo = achado;
        } else {
          // Compatibilidade: sem anterior_id, encontra pelo mesmo conector_id ou usa a única credencial existente
          const mesmoConector = lista?.find((x) => x.conector_id === corpo.conector_id);
          if (mesmoConector) alvo = mesmoConector;
          else if ((!lista || lista.length <= 1) && atual.credencial) alvo = { ...atual.credencial, entidades_habilitadas: atual.entidades_habilitadas };
        }
        const plano = planejarTrocaCredencial(
          alvo ? { conector_id: alvo.conector_id, ambiente: alvo.ambiente } : null,
          { conector_id: corpo.conector_id, ambiente: corpo.ambiente },
        );
        // AAD = a empresa ALVO (`:id`), nunca o tenant de referência da sessão de plataforma
        const chave_cifrada = cifrarCampo({ chave: chaveIntegracao, tenantId: aadDoTenant(tenant), claro: corpo.chave });
        const entidadesAtuais = alvo?.entidades_habilitadas ?? [];
        const ligadas = plano.zerarEspelho ? entidadesParaCargaInicial([], entidadesAtuais) : null;
        const evento = ligadas ? EVENTOS[EVENTO_CARGA_INICIAL].parse({ entidades: ligadas }) : null;
        const estado = await repo.definirCredencial(c.tx, {
            tenant,
            anterior_id: alvo?.id ?? null,
            conector_id: corpo.conector_id,
            ambiente: corpo.ambiente,
            chave_cifrada,
            chave_prefixo: prefixoExibido(corpo.chave),
            chave_mestra_versao: versaoDaChave,
            zerar_espelho: plano.zerarEspelho,
            evento_carga_inicial: evento,
            entidades: plano.primeira ? [] : [...entidadesAtuais],
            request_id: c.request_id,
          });
        // T-0166: com `nome`, define e renomeia na mesma transação (a falha de um desfaz o outro); sem `nome`, a troca herda o da ativa (0111)
        const recemCriadaId = estado.credenciais?.find((x) => x.conector_id === corpo.conector_id)?.id ?? estado.credencial?.id ?? null;
        if (corpo.nome !== undefined && recemCriadaId) {
          const nome = validarNomeIntegracao(corpo.nome); // a API revalida o que o banco também confere (23514)
          if (!nome.ok) throw erros.validacao({ nome: nome.mensagem });
          const r = await repo.renomear(c.tx, { tenant, credencial_id: recemCriadaId, nome: nome.nome, request_id: c.request_id });
          if (estado.credencial?.id === recemCriadaId) estado.credencial = { ...estado.credencial, nome: r.nome };
          if (estado.credenciais) estado.credenciais = estado.credenciais.map((x) => (x.id === recemCriadaId ? { ...x, nome: r.nome } : x));
        }
        return { status: plano.primeira ? 201 : 200, corpo: paraPlataforma(estado) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.testar,
      // IN3 (T-0166): Testar conexão é ação de leitura (o Analista pode); a função do banco audita o pedido
      acao: 'plataforma.integracao_fdv.ver',
      idempotencia: 'opcional',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        exigirCredencial(await lerLicenciado(c.tx, tenant));
        const pedido = await repo.testar(c.tx, { tenant, request_id: c.request_id });
        const corpo: RespostaTestarPlataforma = { aceito: true, pedido_em: new Date(pedido).toISOString() };
        return { status: 202, corpo };
      },
    }),
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.configuracao,
      acao: 'plataforma.integracao_fdv.configurar',
      corpo: ConfigurarIntegracaoPlataformaEntrada,
      idempotencia: 'opcional',
      async executar(c, { corpo, params }) {
        const tenant = idDaRota(params);
        const violacoes = validarConfiguracao(corpo); // a API revalida o que o Zod já barrou
        if (violacoes.length > 0) throw erros.regra(violacoes[0]!.rn, violacoes[0]!.mensagem, Object.fromEntries(violacoes.map((v) => [v.campo, v.mensagem])));
        const antes = await lerLicenciado(c.tx, tenant);
        exigirCredencial(antes);
        if (corpo.credencial_id && repo.configurarCredencial) {
          const alvo = antes.credenciais?.find((x) => x.id === corpo.credencial_id) ?? (antes.credencial?.id === corpo.credencial_id ? { entidades_habilitadas: antes.entidades_habilitadas } : null);
          if (!alvo) throw erros.conflito('A credencial mudou; recarregue a página.');
          const ligadas = entidadesParaCargaInicial(alvo.entidades_habilitadas, corpo.entidades_habilitadas);
          const evento = ligadas ? EVENTOS[EVENTO_CARGA_INICIAL].parse({ entidades: ligadas }) : null;
          const estado = await repo.configurarCredencial(c.tx, { tenant, credencial_id: corpo.credencial_id, entidades: corpo.entidades_habilitadas, limite: corpo.limite_registros_lote, evento_carga_inicial: evento, antes: alvo.entidades_habilitadas, request_id: c.request_id });
          return { corpo: paraPlataforma(estado) };
        }
        const ligadas = entidadesParaCargaInicial(antes.entidades_habilitadas, corpo.entidades_habilitadas);
        const evento = ligadas ? EVENTOS[EVENTO_CARGA_INICIAL].parse({ entidades: ligadas }) : null;
        const estado = await repo.configurar(c.tx, { tenant, entidades: corpo.entidades_habilitadas, limite: corpo.limite_registros_lote, evento_carga_inicial: evento, antes: antes.entidades_habilitadas, request_id: c.request_id });
        return { corpo: paraPlataforma(estado) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.cargaCompleta,
      acao: 'plataforma.integracao_fdv.operar',
      idempotencia: 'obrigatoria',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        const entidade = entidadeDaRota(params.entidade);
        const atual = await lerLicenciado(c.tx, tenant);
        exigirCredencial(atual);
        const decisao = decidirCargaCompleta({
          habilitada: atual.entidades_habilitadas.includes(entidade),
          loteEmVoo: atual.cadastros.find((k) => k.entidade === entidade)?.lote_em_voo ?? false,
        });
        if (!decisao.ok) {
          if (decisao.codigo === 'lote_em_voo') throw erros.conflito(decisao.mensagem);
          throw erros.regra('RN-INF-02', decisao.mensagem, { entidade: decisao.mensagem }, { codigo: decisao.codigo });
        }
        await repo.cargaCompleta(c.tx, { tenant, entidade, request_id: c.request_id });
        const corpo: RespostaAceitoFdv = { aceito: true };
        return { status: 202, corpo };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.retomar,
      acao: 'plataforma.integracao_fdv.operar',
      idempotencia: 'opcional',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        const entidade = entidadeDaRota(params.entidade);
        const atual = await lerLicenciado(c.tx, tenant);
        const pausa = atual.cadastros.find((k) => k.entidade === entidade)?.pausada_motivo ?? null;
        if (decidirRetomar(pausa).acao === 'nada') {
          const nada: RespostaRetomadaFdv = { retomada: false };
          return { corpo: nada };
        }
        return { corpo: await repo.retomar(c.tx, { tenant, entidade, request_id: c.request_id }) };
      },
    }),
    // ---- T-0143: copiar a chave (ADR 0024, RN-CORE-42). A apps/api confere sessão, perfil, senha e limite antes daqui. ----
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.copiar,
      acao: 'plataforma.integracao_fdv.configurar',
      confirmarSenha: true,
      corpo: z.object({ credencial_id: Uuid.optional() }).strict(),
      async executar(c, { corpo, params }) {
        const tenant = idDaRota(params);
        if (!chaveIntegracao) throw CHAVE_AUSENTE();
        exigirCredencial(await lerLicenciado(c.tx, tenant)); // licença (RN-CORE-02) e credencial ativa (409) antes do banco auditar
        const r = corpo.credencial_id && repo.copiarPorId
          ? await repo.copiarPorId(c.tx, { tenant, credencial_id: corpo.credencial_id, request_id: c.request_id })
          : await repo.copiar(c.tx, { tenant, request_id: c.request_id });
        // a chave do FDV segue cifrada com a mestra crua (ADR 0024 §2.4); AAD = a empresa ALVO. Ilegível ou de outra versão = 422 RN-CORE-42.
        return {
          corpo: abrirChaveCopiada({ chave: chaveIntegracao, finalidade: CHAVE_MESTRA_CRUA, tenantId: tenant, linha: r, versao: versaoDaChave, ctx: c }),
        };
      },
    }),
    // ---- T-0086: operação nas telas (Monitor, Log, Reprocessar) ----
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.monitor,
      acao: 'plataforma.integracao_fdv.ver',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        await lerLicenciado(c.tx, tenant);
        const i = await repo.monitor(c.tx, tenant);
        const corpo: MonitorConectorFdv = montarMonitor({
          ...i,
          ultimo_sinal_aceito_em: i.ultimo_sinal_aceito_em ? new Date(i.ultimo_sinal_aceito_em) : null,
          agora: c.agora,
        });
        return { corpo };
      },
    }),
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.log,
      acao: 'plataforma.integracao_fdv.ver',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        const entidade = entidadeDaRota(params.entidade);
        await lerLicenciado(c.tx, tenant);
        const i = await repo.log(c.tx, { tenant, entidade });
        // ADR 0013: só código, campo e contagem; `montarLogPlataforma` passa pelo Zod do SDK, que descarta o resto
        const corpo: LogCadastroFdvPlataforma = montarLogPlataforma({
          entidade,
          lidoEm: c.agora,
          envios: i.envios.map((e) => ({ ...e, em: new Date(e.em) })), // repassa id e aceitos (T-0145a)
          erros: i.erros,
          totalErros: i.total_erros,
          motivo: falhaEnvioFdv({ pausada_motivo: i.pausada_motivo, ultimo_lote_estado: i.envios[0]?.estado ?? null, erros_abertos: i.total_erros })?.motivo ?? null,
        });
        return { corpo };
      },
    }),
    // ---- T-0145a (RN-INF-14): a tabela por cadastro e o "Ver erros" de um lote ----
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.cadastros,
      acao: 'plataforma.integracao_fdv.ver',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        const estado = await lerLicenciado(c.tx, tenant);
        const resumo = await repo.cadastros(c.tx, tenant);
        const motivos = new Map(estado.cadastros.map(cadastro => [cadastro.entidade, cadastro.envio_parado_motivo]));
        const corpo = ResumoCadastrosFdv.parse({
          ...resumo,
          cadastros: resumo.cadastros.map(cadastro => {
            const motivo = motivos.get(cadastro.entidade);
            return motivo ? { ...cadastro, envio_parado_motivo: motivo } : cadastro;
          }),
        });
        return { corpo };
      },
    }),
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.loteErros,
      acao: 'plataforma.integracao_fdv.ver',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        const lote = loteDaRota(params);
        await lerLicenciado(c.tx, tenant);
        let i: InsumosLoteErrosPortal;
        try {
          i = await repo.loteErros(c.tx, { tenant, lote });
        } catch (e) {
          // lote de outra empresa, excluído ou inexistente: a função não diz qual dos três (não vaza existência)
          if ((e as { code?: string } | null)?.code === 'P0002') throw erros.naoEncontrado('Lote');
          throw e;
        }
        // ADR 0013 (emenda T-0145a): o `registro` já vem mascarado da função; o Zod do SDK descarta o resto
        const corpo: ErrosLoteFdvPlataforma = ErrosLoteFdvPlataforma.parse({
          lote_id: i.lote.id,
          entidade: i.lote.entidade,
          em: i.lote.em,
          registros: i.lote.registros,
          com_erro: i.lote.com_erro,
          total_erros: i.total_erros,
          erros: i.erros,
        });
        return { corpo };
      },
    }),
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.ligacoes,
      acao: 'plataforma.integracao_fdv.ver',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        await lerLicenciado(c.tx, tenant);
        const i = await repo.ligacoes(c.tx, tenant);
        const k = i.contato;
        const corpo: LigacoesResposta = LigacoesResposta.parse({
          saida: {
            // a situação sai do SDK (situacaoConectorFdv), como no BKO (montarContatoSaida)
            contato: montarContatoSaida({
              credencial: k.credencial_ativa && k.conector_id && k.ambiente ? { conector_id: k.conector_id, ambiente: k.ambiente, chave_prefixo: k.chave_prefixo ?? '', habilitadas: k.habilitadas } : null,
              ultimo_aceito_em: k.ultimo_contato_em,
              agora: c.agora,
            }),
            contadores: i.contadores,
            envios: i.envios,
            envios_cortados: i.envios_cortados,
          },
        });
        return { corpo };
      },
    }),
    // ---- T-0166: nome editável e Revogar do FDV. O perfil (Administrador/Master) e o tenant saem da apps/api; a função SQL revalida. ----
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.nome,
      acao: 'plataforma.integracao_fdv.configurar',
      corpo: RenomearIntegracaoFdvEntrada,
      idempotencia: 'opcional',
      async executar(c, { corpo, params }) {
        const tenant = idDaRota(params);
        const nome = validarNomeIntegracao(corpo.nome); // a API revalida o que o banco também confere (23514)
        if (!nome.ok) throw erros.validacao({ nome: nome.mensagem });
        exigirCredencial(await lerLicenciado(c.tx, tenant)); // licença (RN-CORE-02) e credencial ativa (409) antes do banco auditar
        const corpoResposta: IntegracaoFdvRenomeada = await repo.renomear(c.tx, { tenant, credencial_id: corpo.credencial_id, nome: nome.nome, request_id: c.request_id });
        return { corpo: corpoResposta };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.revogar,
      acao: 'plataforma.integracao_fdv.configurar',
      corpo: RevogarIntegracaoFdvEntrada,
      idempotencia: 'opcional',
      async executar(c, { corpo, params }) {
        const tenant = idDaRota(params);
        // sem `lerLicenciado`: revogar vale mesmo com o módulo desligado ou a empresa suspensa (segurança). Sem credencial ativa, 409 (MXI01).
        exigirCredencial(await repo.ler(c.tx, tenant));
        const corpoResposta: IntegracaoFdvRevogada = await repo.revogar(c.tx, { tenant, credencial_id: corpo.credencial_id, request_id: c.request_id });
        return { corpo: corpoResposta };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.reprocessar,
      acao: 'plataforma.integracao_fdv.operar',
      idempotencia: 'obrigatoria',
      async executar(c, { params }) {
        const tenant = idDaRota(params);
        const entidade = entidadeDaRota(params.entidade);
        const atual = await lerLicenciado(c.tx, tenant);
        exigirCredencial(atual);
        // dois envios do mesmo cadastro nunca andam juntos: com lote em voo a tela mostra "Enviando…" e não chama
        if (atual.cadastros.find((k) => k.entidade === entidade)?.lote_em_voo) throw erros.conflito(MSG_LOTE_EM_VOO);
        const r = await repo.reprocessar(c.tx, { tenant, entidade, request_id: c.request_id });
        const corpo: RespostaReprocessarFdv = RespostaReprocessarFdv.parse({ entidade, falhas: r.falhas, pendentes: r.pendentes, pedido_em: new Date(r.pedido_em).toISOString() });
        return { corpo };
      },
    }),
  ]);
}
