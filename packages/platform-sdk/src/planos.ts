/**
 * Planos e licenças do Macuxi ERP (T-0054, ADR 0022; RN-PLA-01, 02, 04, 05 e 06).
 * - O catálogo comercial é dado do banco (`plataforma.plano`), nunca constante em código (RN-PLA-01).
 * - Sem limite de NF-e em nenhum plano (regra 7).
 * - Todas as regras de conferência e valor são funções puras em centavos inteiros.
 */
import { z } from 'zod';
import { MODULOS, type ModuloId } from './modulo';

const Id = z.string().uuid();
const Instante = z.string().datetime();

export const MODALIDADES_PLANO = ['por_usuario', 'combo_fdv', 'interno'] as const;
export const ModalidadePlano = z.enum(MODALIDADES_PLANO);
export type ModalidadePlano = z.infer<typeof ModalidadePlano>;

export const CICLOS_ASSINATURA = ['mensal', 'anual'] as const;
export const CicloAssinatura = z.enum(CICLOS_ASSINATURA);
export type CicloAssinatura = z.infer<typeof CicloAssinatura>;

export const ISENCOES_LICENCA = ['equipe_macuxi', 'servico_integracao', 'implantacao'] as const;
export const IsencaoLicenca = z.enum(ISENCOES_LICENCA);
export type IsencaoLicenca = z.infer<typeof IsencaoLicenca>;

export const ITENS_LICENCA = ['usuarios', 'filiais_emissoras'] as const;
export const ItemLicenca = z.enum(ITENS_LICENCA);
export type ItemLicenca = z.infer<typeof ItemLicenca>;

export const CODIGOS_ERRO_PLANOS = Object.freeze({
  licencasEsgotadas: 'LICENCAS_ESGOTADAS',
  testeVencido: 'TESTE_VENCIDO',
  planoAbaixoDoUso: 'PLANO_ABAIXO_DO_USO',
  planoInativo: 'PLANO_INATIVO',
  adicionalNaoVendido: 'ADICIONAL_NAO_VENDIDO',
  adicionalNaoContratado: 'ADICIONAL_NAO_CONTRATADO',
} as const);
export type CodigoErroPlano = (typeof CODIGOS_ERRO_PLANOS)[keyof typeof CODIGOS_ERRO_PLANOS];

export const MENSAGEM_ADICIONAL_FDV_NAO_CONTRATADO = 'A integração com o Macuxi FDV não está no plano desta empresa.';
export const MENSAGEM_TESTE_VENCIDO = 'O período de teste terminou. Fale com a Macuxi para continuar cadastrando.';
export const MENSAGEM_PLANO_ABAIXO_DO_USO = 'O plano escolhido não comporta o uso atual da empresa.';
export const MENSAGEM_PLANO_INATIVO = 'O plano escolhido não está mais ativo.';
export const MENSAGEM_ADICIONAL_NAO_VENDIDO = 'O adicional informado não está disponível neste plano.';

export function mensagemLicencasEsgotadas(item: ItemLicenca): string {
  const rotulo = item === 'usuarios' ? 'usuário' : 'filial emissora';
  return `O plano da empresa não tem mais licenças de ${rotulo}. Fale com a Macuxi para ampliar.`;
}

export const AdicionalCatalogoSchema = z.object({
  codigo: z.string().min(1).max(40),
  preco_unitario_centavos: z.number().int().min(0),
  unit_plano_centavos: z.number().int().min(0).optional(),
  incluidos: z.number().int().min(0).default(0),
});
export type AdicionalCatalogo = z.infer<typeof AdicionalCatalogoSchema>;

export const PlanoSchema = z.object({
  id: Id,
  codigo: z.string().min(2).max(40),
  versao: z.number().int().min(1),
  nome: z.string().min(2).max(80),
  ordem: z.number().int(),
  ativo: z.boolean(),
  modalidade: ModalidadePlano,
  preco_mensal_centavos: z.number().int().min(0),
  preco_por_vendedor_centavos: z.number().int().min(0),
  minimo_mensal_centavos: z.number().int().min(0),
  limite_usuarios: z.number().int().min(1).nullable(),
  limite_filiais_emissoras: z.number().int().min(1).nullable(),
  modulos: z.array(z.enum(MODULOS)),
  adicionais: z.array(AdicionalCatalogoSchema),
  meses_gratis_anual: z.number().int().min(0).max(11),
  dias_teste: z.number().int().min(0),
  cobranca: z.boolean(),
});
export type Plano = z.infer<typeof PlanoSchema>;

export const ListaPlanosSchema = z.object({
  planos: z.array(PlanoSchema),
});
export type ListaPlanos = z.infer<typeof ListaPlanosSchema>;

export const AdicionaisContratadosSchema = z.record(z.string().min(1).max(40), z.number().int().min(0));
export type AdicionaisContratados = z.infer<typeof AdicionaisContratadosSchema>;

export const MedidorLicencaSchema = z.object({
  contratado: z.number().int().min(0).nullable(),
  em_uso: z.number().int().min(0),
});
export type MedidorLicenca = z.infer<typeof MedidorLicencaSchema>;

export const AssinaturaSchema = z.object({
  id: Id,
  tenant_id: Id,
  plano_id: Id,
  ciclo: CicloAssinatura,
  adicionais: AdicionaisContratadosSchema,
  teste_ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  paga: z.boolean(),
  vendedores_fdv: z.number().int().min(0).nullable(),
  vendedores_fdv_em: Instante.nullable(),
});
export type Assinatura = z.infer<typeof AssinaturaSchema>;

export const FichaAssinaturaSchema = z.object({
  id: Id,
  tenant_id: Id,
  plano: PlanoSchema,
  ciclo: CicloAssinatura,
  adicionais: AdicionaisContratadosSchema,
  teste_ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  teste_vencido: z.boolean(),
  paga: z.boolean(),
  vendedores_fdv: z.number().int().min(0).nullable(),
  vendedores_fdv_em: Instante.nullable(),
  usuarios: MedidorLicencaSchema,
  filiais_emissoras: MedidorLicencaSchema,
  modulos_do_plano: z.array(z.enum(MODULOS)),
  valor_mensal_centavos: z.number().int().min(0),
  valor_anual_centavos: z.number().int().min(0),
});
export type FichaAssinatura = z.infer<typeof FichaAssinaturaSchema>;

export const TrocarPlanoSchema = z
  .object({
    plano_id: Id,
    ciclo: CicloAssinatura,
    adicionais: AdicionaisContratadosSchema.default({}),
    vendedores_fdv: z.number().int().min(0).nullable().optional(),
    pedido_id: Id.optional(),
  })
  .strict();
export type TrocarPlanoEntrada = z.infer<typeof TrocarPlanoSchema>;

export const MODOS_INICIO_ASSINATURA = ['ativa', 'teste_14_dias', 'piloto'] as const;
export const ModoInicioAssinatura = z.enum(MODOS_INICIO_ASSINATURA);
export type ModoInicioAssinatura = z.infer<typeof ModoInicioAssinatura>;

export const CriarAssinaturaSchema = z
  .object({
    plano_id: Id,
    ciclo: CicloAssinatura,
    adicionais: AdicionaisContratadosSchema.default({}),
    teste: z.boolean().default(false),
    vendedores_fdv: z.number().int().min(0).nullable().optional(),
    modo_inicio: ModoInicioAssinatura.optional(),
    pedido_id: Id.optional(),
  })
  .strict();
export type CriarAssinaturaEntrada = z.infer<typeof CriarAssinaturaSchema>;

export const MarcarIsencaoLicencaSchema = z
  .object({
    isencao_licenca: IsencaoLicenca.nullable(),
  })
  .strict();
export type MarcarIsencaoLicencaEntrada = z.infer<typeof MarcarIsencaoLicencaSchema>;

export const CAMINHOS_PLANOS_PLATAFORMA = Object.freeze({
  planos: '/planos',
  criarEmpresaComPlano: '/empresas-com-plano',
  assinatura: '/empresas/:id/assinatura',
  isencaoLicenca: '/empresas/:id/usuarios/:usuario_id/isencao-licenca',
} as const);

export const CAMINHO_CORE_ASSINATURA = '/assinatura';
export const CAMINHO_CORE_PLANOS = '/planos';

/** Bandeira `MACUXIERP_PLANOS` (ADR 0022 §7): desligada por padrão; liga só com `'1'`. */
export function planosLigados(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.MACUXIERP_PLANOS?.trim() === '1';
}

export interface SituacaoLicencasTenant {
  teste_vencido: boolean;
  usuarios_contratados: number | null;
  usuarios_em_uso: number;
  filiais_emissoras_contratadas: number | null;
  filiais_emissoras_em_uso: number;
}

export interface ViolacaoLicencaItem {
  item: ItemLicenca;
  contratado: number;
  em_uso: number;
}

export type ResultadoConferenciaNovo =
  | { ok: true }
  | { ok: false; codigo: 'TESTE_VENCIDO' }
  | { ok: false; codigo: 'LICENCAS_ESGOTADAS'; detalhes: ViolacaoLicencaItem };

/**
 * RN-PLA-04: confere se o tenant pode adicionar/reativar `delta` (padrão 1) de `usuarios` ou `filiais_emissoras`.
 * Sem assinatura (`null`), nunca trava.
 */
export function conferirNovoUsuario(
  situacao: SituacaoLicencasTenant | null | undefined,
  mudanca: { item: ItemLicenca; delta?: number } = { item: 'usuarios', delta: 1 },
): ResultadoConferenciaNovo {
  if (!situacao) return { ok: true };
  const delta = mudanca.delta ?? 1;
  if (delta <= 0) return { ok: true };
  if (situacao.teste_vencido) {
    return { ok: false, codigo: CODIGOS_ERRO_PLANOS.testeVencido };
  }
  const contratado =
    mudanca.item === 'usuarios' ? situacao.usuarios_contratados : situacao.filiais_emissoras_contratadas;
  const emUso = mudanca.item === 'usuarios' ? situacao.usuarios_em_uso : situacao.filiais_emissoras_em_uso;
  if (contratado !== null && emUso + delta > contratado) {
    return {
      ok: false,
      codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas,
      detalhes: { item: mudanca.item, contratado, em_uso: emUso },
    };
  }
  return { ok: true };
}

export type ResultadoTrocaPlano =
  | { ok: true }
  | { ok: false; codigo: 'PLANO_ABAIXO_DO_USO'; itens: ViolacaoLicencaItem[] };

/**
 * RN-PLA-05: confere se o plano novo + adicionais comporta o uso atual sem desativar nada.
 */
export function conferirTrocaDePlano(
  planoNovo: Pick<Plano, 'limite_usuarios' | 'limite_filiais_emissoras'>,
  adicionaisNovos: AdicionaisContratados,
  usoAtual: { usuarios_em_uso: number; filiais_emissoras_em_uso: number },
): ResultadoTrocaPlano {
  const itens: ViolacaoLicencaItem[] = [];
  const limUsuarios =
    planoNovo.limite_usuarios === null
      ? null
      : planoNovo.limite_usuarios + Math.max(0, Math.trunc(adicionaisNovos.usuario_extra ?? 0));
  const limFiliais =
    planoNovo.limite_filiais_emissoras === null
      ? null
      : planoNovo.limite_filiais_emissoras + Math.max(0, Math.trunc(adicionaisNovos.filial_extra ?? 0));

  if (limUsuarios !== null && usoAtual.usuarios_em_uso > limUsuarios) {
    itens.push({ item: 'usuarios', contratado: limUsuarios, em_uso: usoAtual.usuarios_em_uso });
  }
  if (limFiliais !== null && usoAtual.filiais_emissoras_em_uso > limFiliais) {
    itens.push({
      item: 'filiais_emissoras',
      contratado: limFiliais,
      em_uso: usoAtual.filiais_emissoras_em_uso,
    });
  }
  if (itens.length > 0) {
    return { ok: false, codigo: CODIGOS_ERRO_PLANOS.planoAbaixoDoUso, itens };
  }
  return { ok: true };
}

/**
 * RN-PLA-06: valor mensal em centavos inteiros.
 * - `interno` / `cobranca = false`: 0.
 * - `por_usuario`: `preco_mensal_centavos` + Σ(qtd × preco_unitario_centavos).
 * - `combo_fdv`: max(`minimo_mensal_centavos`, vendedoresFdv × `preco_por_vendedor_centavos`) + adicionais.
 */
export function valorMensal(
  plano: Pick<
    Plano,
    'modalidade' | 'cobranca' | 'preco_mensal_centavos' | 'preco_por_vendedor_centavos' | 'minimo_mensal_centavos' | 'adicionais'
  >,
  adicionais: AdicionaisContratados = {},
  vendedoresFdv = 0,
): number {
  if (plano.modalidade === 'interno' || !plano.cobranca) return 0;
  const base =
    plano.modalidade === 'combo_fdv'
      ? Math.max(plano.minimo_mensal_centavos, Math.max(0, Math.trunc(vendedoresFdv)) * plano.preco_por_vendedor_centavos)
      : plano.preco_mensal_centavos;
  let extras = 0;
  for (const item of plano.adicionais) {
    const qtd = Math.max(0, Math.trunc(adicionais[item.codigo] ?? 0));
    extras += qtd * item.preco_unitario_centavos;
  }
  return base + extras;
}

/** RN-PLA-06: valor anual em centavos inteiros = `(12 - meses_gratis_anual) * valorMensal(...)`. */
export function valorAnual(
  plano: Pick<
    Plano,
    | 'modalidade'
    | 'cobranca'
    | 'preco_mensal_centavos'
    | 'preco_por_vendedor_centavos'
    | 'minimo_mensal_centavos'
    | 'adicionais'
    | 'meses_gratis_anual'
  >,
  adicionais: AdicionaisContratados = {},
  vendedoresFdv = 0,
): number {
  const mensal = valorMensal(plano, adicionais, vendedoresFdv);
  if (mensal === 0) return 0;
  return (12 - plano.meses_gratis_anual) * mensal;
}

/**
 * RN-PLA-06: data final do teste (`YYYY-MM-DD`, inclusive) = `inicioNoFuso + (diasTeste - 1)`.
 * Ex.: `fimDoTeste('2026-11-28', 14)` → `'2026-12-11'`. Com `diasTeste <= 0`, devolve `null`.
 */
export function fimDoTeste(inicioNoFuso: string, diasTeste: number): string | null {
  if (diasTeste <= 0) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(inicioNoFuso);
  if (!m) throw new RangeError('fimDoTeste: data fora do formato YYYY-MM-DD');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + (diasTeste - 1));
  return d.toISOString().slice(0, 10);
}

/** RN-PLA-01: módulos incluídos na assinatura (`core` sempre presente + `integracao-fdv` se adicional contratado). */
export function modulosDaAssinatura(
  plano: Pick<Plano, 'modulos'>,
  adicionais: AdicionaisContratados = {},
): ModuloId[] {
  const conjunto = new Set<ModuloId>(['core', ...plano.modulos]);
  if ((adicionais.integracao_fdv ?? 0) > 0) {
    conjunto.add('integracao-fdv');
  }
  return MODULOS.filter((m) => conjunto.has(m));
}

/** RN-PLA-04: verifica se o plano + adicionais contratados incluem `integracao-fdv`. */
export function assinaturaPermiteIntegracaoFdv(
  plano: Pick<Plano, 'modulos'>,
  adicionais: AdicionaisContratados = {},
): boolean {
  return modulosDaAssinatura(plano, adicionais).includes('integracao-fdv');
}

/** Percentual do preço unitário adicional sobre o unitário do pacote (+15%, RN-PLA-06). */
export const PERCENTUAL_ADICIONAL_PACOTE = 115;

/** Códigos de adicionais que pertencem ao pacote do plano (usuários e filiais emissoras). */
export const CODIGOS_ADICIONAL_PACOTE = Object.freeze(['usuario_extra', 'filial_extra'] as const);

/**
 * RN-PLA-06: calcula o preço unitário adicional (+15%) em centavos inteiros com arredondamento HALF_UP
 * (`(unitPlanoCentavos * 115 + 50) / 100` em aritmética inteira BigInt, zero float).
 */
export function calcularUnitarioAdicionalCentavos(unitPlanoCentavos: number): number {
  const base = Math.max(0, Math.trunc(unitPlanoCentavos));
  return Number((BigInt(base) * BigInt(PERCENTUAL_ADICIONAL_PACOTE) + 50n) / 100n);
}

export interface ComposicaoUnitariaPlano {
  usuarioCentavos: number;
  filialCentavos: number;
}

/**
 * RN-PLA-01 / RN-PLA-06: obtém o preço unitário no pacote para Usuários BKO e Filiais emissoras (centavos inteiros).
 * Prioriza `unit_plano_centavos` vindo do catálogo no banco (`plataforma.plano.adicionais`); quando ausente (versões
 * legadas), deriva proporcionalmente em centavos inteiros na razão 6:11 (usuário:filial).
 */
export function comporUnitariosNoPlano(
  plano: Pick<
    Plano,
    'modalidade' | 'preco_mensal_centavos' | 'limite_usuarios' | 'limite_filiais_emissoras' | 'adicionais'
  >,
): ComposicaoUnitariaPlano {
  if (plano.modalidade !== 'por_usuario' || plano.preco_mensal_centavos <= 0) {
    return { usuarioCentavos: 0, filialCentavos: 0 };
  }
  const adicUsuario = plano.adicionais.find((a) => a.codigo === 'usuario_extra');
  const adicFilial = plano.adicionais.find((a) => a.codigo === 'filial_extra');
  if (adicUsuario?.unit_plano_centavos !== undefined && adicFilial?.unit_plano_centavos !== undefined) {
    return {
      usuarioCentavos: Math.max(0, Math.trunc(adicUsuario.unit_plano_centavos)),
      filialCentavos: Math.max(0, Math.trunc(adicFilial.unit_plano_centavos)),
    };
  }
  const u = plano.limite_usuarios ?? 0;
  const f = plano.limite_filiais_emissoras ?? 0;
  const preco = Math.max(0, Math.trunc(plano.preco_mensal_centavos));
  if (u > 0 && f > 0) {
    const denom = BigInt(6 * u + 11 * f);
    const usuarioCentavos = Number((BigInt(preco) * 6n + denom / 2n) / denom);
    const restante = Math.max(0, preco - u * usuarioCentavos);
    const filialCentavos = Math.floor(restante / f);
    return { usuarioCentavos, filialCentavos };
  }
  if (u > 0) return { usuarioCentavos: Math.floor(preco / u), filialCentavos: 0 };
  if (f > 0) return { usuarioCentavos: 0, filialCentavos: Math.floor(preco / f) };
  return { usuarioCentavos: 0, filialCentavos: 0 };
}

export interface ResumoFinanceiroLicencas {
  planoBaseCentavos: number;
  adicionaisPacoteCentavos: number;
  qtdAdicionaisPacote: number;
  modulosAvulsosCentavos: number;
  qtdModulosAvulsos: number;
  totalMensalCentavos: number;
  totalAnualCentavos: number;
}

/**
 * RN-PLA-06: decompõe o valor mensal e anual da assinatura em 4 blocos exatos em centavos inteiros:
 * Plano atual + Licenças adicionais do pacote (+15%) + Módulos avulsos = Total mensal.
 */
export function calcularResumoFinanceiroLicencas(
  plano: Pick<
    Plano,
    | 'modalidade'
    | 'cobranca'
    | 'preco_mensal_centavos'
    | 'preco_por_vendedor_centavos'
    | 'minimo_mensal_centavos'
    | 'adicionais'
    | 'meses_gratis_anual'
  >,
  adicionais: AdicionaisContratados = {},
  vendedoresFdv = 0,
): ResumoFinanceiroLicencas {
  if (plano.modalidade === 'interno' || !plano.cobranca) {
    return {
      planoBaseCentavos: 0,
      adicionaisPacoteCentavos: 0,
      qtdAdicionaisPacote: 0,
      modulosAvulsosCentavos: 0,
      qtdModulosAvulsos: 0,
      totalMensalCentavos: 0,
      totalAnualCentavos: 0,
    };
  }
  const planoBaseCentavos =
    plano.modalidade === 'combo_fdv'
      ? Math.max(plano.minimo_mensal_centavos, Math.max(0, Math.trunc(vendedoresFdv)) * plano.preco_por_vendedor_centavos)
      : plano.preco_mensal_centavos;

  let adicionaisPacoteCentavos = 0;
  let qtdAdicionaisPacote = 0;
  let modulosAvulsosCentavos = 0;
  let qtdModulosAvulsos = 0;

  for (const item of plano.adicionais) {
    const qtd = Math.max(0, Math.trunc(adicionais[item.codigo] ?? 0));
    if (qtd === 0) continue;
    const subtotal = qtd * item.preco_unitario_centavos;
    if ((CODIGOS_ADICIONAL_PACOTE as readonly string[]).includes(item.codigo)) {
      adicionaisPacoteCentavos += subtotal;
      qtdAdicionaisPacote += qtd;
    } else {
      modulosAvulsosCentavos += subtotal;
      qtdModulosAvulsos += qtd;
    }
  }

  const totalMensalCentavos = planoBaseCentavos + adicionaisPacoteCentavos + modulosAvulsosCentavos;
  const totalAnualCentavos = totalMensalCentavos === 0 ? 0 : (12 - plano.meses_gratis_anual) * totalMensalCentavos;

  return {
    planoBaseCentavos,
    adicionaisPacoteCentavos,
    qtdAdicionaisPacote,
    modulosAvulsosCentavos,
    qtdModulosAvulsos,
    totalMensalCentavos,
    totalAnualCentavos,
  };
}

