import type {
  AdicionaisContratados,
  FichaAssinatura,
  LicencaModuloPlataforma,
  ManifestoModulo,
  ModuloId,
  Perfil,
  Plano,
} from '@macuxierp/platform-sdk';
import {
  calcularResumoFinanceiroLicencas,
  calcularUnitarioAdicionalCentavos,
  CODIGOS_ADICIONAL_PACOTE,
  comporUnitariosNoPlano,
  MODULOS,
  MODULOS_BASE,
  type ResumoFinanceiroLicencas,
} from '@macuxierp/platform-sdk';
import { NOMES_MODULOS } from '@/lib/nomes-modulos';

/**
 * Modelo puro da tela de Licenças (Superadmin e BKO — Tabela Padrão Modelo 1, SYS-07).
 * - Selo só na exceção: `regular` é texto limpo; `no_limite` (aviso), `excedida` (erro), `vencida` (erro) e `inativa` (neutro) usam selo.
 * - Zero dados inventados: contagens, franquias e preços vêm exclusivamente da API/catálogo real em centavos inteiros.
 */
export type SituacaoLicencaLinha = 'regular' | 'no_limite' | 'excedida' | 'vencida' | 'inativa';

export interface LinhaLicencaTela {
  modulo: ModuloId;
  nome: string;
  ativo: boolean;
  validoAte: string | null | undefined;
  usuariosEmUso: number | null;
  contratadas: number | null;
  situacao: SituacaoLicencaLinha;
  pendente?: boolean;
}

export interface UsuarioResumoLicenca {
  perfil: Perfil;
  situacao: string;
  isencao_licenca?: string | null;
}

/** Módulos exibidos/gerenciáveis na tela de Licenças (exclui o `core`, base obrigatória). */
export const MODULOS_LICENCIADOS: readonly ModuloId[] = MODULOS.filter((m) => !MODULOS_BASE.includes(m));

/** Nome amigável do módulo na tela de Licenças (independente de marca de terceiros). */
export const nomeModuloLicenca = (m: ModuloId): string => (m === 'core' ? 'Core' : NOMES_MODULOS[m]);

/** Formata centavos inteiros como BRL determinístico (ex.: `29000` -> `R$ 290,00`, `12650` -> `R$ 126,50`). */
export function formatarReaisCentavos(centavos: number): string {
  const sinal = centavos < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(centavos));
  const inteiros = Math.floor(abs / 100);
  const fracao = String(abs % 100).padStart(2, '0');
  const formatado = String(inteiros).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sinal}R$ ${formatado},${fracao}`;
}

/**
 * Conta usuários ativos (não inativos) cujo perfil tem acesso ao módulo segundo o manifesto real.
 * Se a lista de usuários não estiver disponível (`null`), retorna `null` (exibido como `—`).
 */
export function contarUsuariosDoModulo(
  modulo: ModuloId,
  usuarios: readonly UsuarioResumoLicenca[] | null,
  manifestos: readonly Pick<ManifestoModulo, 'id' | 'perfis'>[],
): number | null {
  if (usuarios === null) return null;
  const manifesto = manifestos.find((m) => m.id === modulo);
  if (!manifesto) return null;
  const perfis = new Set<Perfil>(manifesto.perfis);
  return usuarios.filter((u) => u.situacao !== 'inativo' && perfis.has(u.perfil)).length;
}

/** Calcula a situação da linha conforme SYS-07 (selo só na exceção). */
export function calcularSituacaoLicenca(entrada: {
  ativo: boolean;
  vencida: boolean;
  testeVencido: boolean;
  usuariosEmUso: number | null;
  contratadas: number | null;
}): SituacaoLicencaLinha {
  if (!entrada.ativo) return 'inativa';
  if (entrada.vencida) return 'vencida';
  if (entrada.testeVencido) return 'excedida';
  if (entrada.contratadas !== null && entrada.usuariosEmUso !== null) {
    if (entrada.usuariosEmUso > entrada.contratadas) return 'excedida';
    if (entrada.usuariosEmUso === entrada.contratadas && entrada.contratadas > 0) return 'no_limite';
  }
  return 'regular';
}

export const ROTULO_SITUACAO_LINHA: Readonly<Record<SituacaoLicencaLinha, string>> = {
  regular: 'Regular',
  no_limite: 'No limite',
  excedida: 'Excedida',
  vencida: 'Vencida',
  inativa: 'Inativa',
};

export const CLASSE_SELO_SITUACAO: Readonly<Record<Exclude<SituacaoLicencaLinha, 'regular'>, string>> = {
  no_limite: 'selo-aviso',
  excedida: 'selo-erro',
  vencida: 'selo-aviso',
  inativa: 'selo-inativo',
};

export function formatarUsuariosModulo(qtd: number | null): string {
  if (qtd === null) return '—';
  return qtd === 1 ? '1 usuário' : `${qtd} usuários`;
}

export function formatarContratadas(contratadas: number | null): string {
  return contratadas === null ? 'Ilimitado' : String(contratadas);
}

/** Confere se uma data `valido_ate` já venceu em relação a `agora`. */
export function licencaVencida(validoAte: string | null | undefined, agora: Date = new Date()): boolean {
  if (!validoAte) return false;
  const ts = Date.parse(validoAte);
  return Number.isFinite(ts) && ts <= agora.getTime();
}

/**
 * Monta as linhas do modo legado (sem assinatura) no Superadmin a partir de `empresa.modulos` e `usuarios`.
 */
export function montarLinhasPlataforma(entrada: {
  modulosSalvos: readonly LicencaModuloPlataforma[];
  marcados: ReadonlySet<ModuloId>;
  usuarios: readonly UsuarioResumoLicenca[] | null;
  assinatura: FichaAssinatura | null;
  manifestos: readonly Pick<ManifestoModulo, 'id' | 'perfis'>[];
  agora?: Date;
}): LinhaLicencaTela[] {
  const agora = entrada.agora ?? new Date();
  const contratadas = entrada.assinatura?.usuarios.contratado ?? null;
  const testeVencido = entrada.assinatura?.teste_vencido === true;
  const emUsoAssinatura = entrada.assinatura?.usuarios.em_uso ?? null;
  const mapaSalvos = new Map(entrada.modulosSalvos.map((m) => [m.modulo, m]));

  return MODULOS_LICENCIADOS.flatMap((modulo): LinhaLicencaTela[] => {
    const salvo = mapaSalvos.get(modulo);
    const ativoSalvo = salvo?.ativo === true;
    const ativoAtual = entrada.marcados.has(modulo);
    const pendente = ativoSalvo !== ativoAtual;
    if (!ativoAtual && !pendente) return [];
    const validoAte = salvo?.valido_ate ?? null;
    const vencida = ativoAtual && licencaVencida(validoAte, agora);
    const usuariosModulo = contarUsuariosDoModulo(modulo, entrada.usuarios, entrada.manifestos);
    const usuariosReferencia = usuariosModulo ?? emUsoAssinatura;
    const situacao = calcularSituacaoLicenca({
      ativo: ativoAtual,
      vencida,
      testeVencido,
      usuariosEmUso: emUsoAssinatura ?? usuariosReferencia,
      contratadas,
    });
    return [
      {
        modulo,
        nome: nomeModuloLicenca(modulo),
        ativo: ativoAtual,
        validoAte,
        usuariosEmUso: usuariosReferencia,
        contratadas,
        situacao,
        pendente,
      },
    ];
  });
}

/** Monta as linhas do modo legado (sem assinatura) no BKO a partir de `/v1/core/licencas` (ou `eu.modulos`). */
export function montarLinhasBko(entrada: {
  licencas: readonly { modulo: ModuloId; ativo: boolean; validoAte: string | null | undefined }[];
  assinatura: FichaAssinatura | null;
  agora?: Date;
}): LinhaLicencaTela[] {
  const agora = entrada.agora ?? new Date();
  const contratadas = entrada.assinatura?.usuarios.contratado ?? null;
  const emUso = entrada.assinatura?.usuarios.em_uso ?? null;
  const testeVencido = entrada.assinatura?.teste_vencido === true;

  return entrada.licencas.map((l) => {
    const vencida = l.ativo && licencaVencida(l.validoAte, agora);
    const situacao = calcularSituacaoLicenca({
      ativo: l.ativo,
      vencida,
      testeVencido,
      usuariosEmUso: emUso,
      contratadas,
    });
    return {
      modulo: l.modulo,
      nome: nomeModuloLicenca(l.modulo),
      ativo: l.ativo,
      validoAte: l.validoAte,
      usuariosEmUso: emUso,
      contratadas,
      situacao,
    };
  });
}

/* ===============================================================================================
 * Modelo Comercial da Nova Tela de Licenças (Stepper −/+ em todas as linhas, Adicionais +15%,
 * Composição Unitária no Pacote e Bloco de 4 KPIs — paridade Superadmin e BKO).
 * =============================================================================================== */

export type TipoLinhaComercial = 'plano' | 'avulso';

export interface LinhaLicencaComercial {
  id: string;
  codigoAdicional: string;
  nome: string;
  singular: string;
  plural: string;
  tipo: TipoLinhaComercial;
  subtitulo: string;
  /** Piso do stepper (`franquiaPlano` para itens do plano, `0` para avulsos; `null` = ilimitado). */
  piso: number | null;
  franquiaPlano: number | null;
  unitPlanoCentavos: number | null;
  unitAdicionalCentavos: number;
  emUso: number;
  contratadas: number | null;
  salvoContratadas: number | null;
  qtdAdicionais: number;
  subtotalCentavos: number;
  alterado: boolean;
  situacao: SituacaoLicencaLinha;
  excedida: boolean;
  podeAjustarStepper: boolean;
  rotuloGerenciar: string;
  entidadeSingular: string;
  entidadePlural: string;
  /** Destino sugerido para `Gerenciar ...` (chave de navegação). */
  alvoGerenciar: 'usuarios' | 'filiais' | 'integracao';
}

export interface MetadadosAvulso {
  nome: string;
  singular: string;
  plural: string;
  subAvulso: string;
  rotuloGerenciar: string;
  entidadeSingular: string;
  entidadePlural: string;
  alvoGerenciar: 'usuarios' | 'filiais' | 'integracao';
}

const METADADOS_AVULSO: Readonly<Record<string, MetadadosAvulso>> = {
  integracao_fdv: {
    nome: 'Integração (API / Conector)',
    singular: 'Integração',
    plural: 'Integrações',
    subAvulso: 'Módulo avulso · por conexão',
    rotuloGerenciar: 'Gerenciar integrações',
    entidadeSingular: 'conexão',
    entidadePlural: 'conexões',
    alvoGerenciar: 'integracao',
  },
};

export function metadadosModuloAvulso(codigo: string): MetadadosAvulso {
  return (
    METADADOS_AVULSO[codigo] ?? {
      nome: codigo,
      singular: codigo,
      plural: codigo,
      subAvulso: 'Módulo avulso',
      rotuloGerenciar: 'Gerenciar módulo',
      entidadeSingular: 'unidade',
      entidadePlural: 'unidades',
      alvoGerenciar: 'integracao',
    }
  );
}

/** Rótulo amigável de adicional para o modal de troca de plano (sem menção a marca externa). */
export const ROTULO_ADICIONAL_COMERCIAL: Readonly<Record<string, string>> = {
  usuario_extra: 'Usuário BKO adicional',
  filial_extra: 'Filial emissora adicional',
  integracao_fdv: 'Integração (API / Conector)',
};

/** Nomes amigáveis dos módulos inclusos no plano (exclui o `core`). */
export function nomesModulosInclusos(plano: Pick<Plano, 'modulos'>): string[] {
  return plano.modulos.filter((m) => m !== 'core').map(nomeModuloLicenca);
}

/** Resumo curto da franquia do plano para o 1º KPI (`PLANO ATUAL`). */
export function resumoFranquiaPlano(
  plano: Pick<Plano, 'limite_usuarios' | 'limite_filiais_emissoras' | 'modalidade'>,
): string {
  if (plano.limite_usuarios === null && plano.limite_filiais_emissoras === null) {
    return 'Usuários e filiais ilimitados';
  }
  const u = plano.limite_usuarios;
  const f = plano.limite_filiais_emissoras;
  const partes: string[] = [];
  if (u !== null) partes.push(u === 1 ? '1 Usuário BKO' : `${u} Usuários BKO`);
  else partes.push('Usuários ilimitados');
  if (f !== null) partes.push(f === 1 ? '1 Filial emissora' : `${f} Filiais emissoras`);
  else partes.push('Filiais ilimitadas');
  return partes.join(' · ');
}

/** Extrai o mapa inicial `{ [linhaId]: contratadas }` salvo na assinatura atual. */
export function quantidadesSalvasDaAssinatura(assinatura: FichaAssinatura): Record<string, number> {
  const plano = assinatura.plano;
  const mapa: Record<string, number> = {};
  if (plano.limite_usuarios !== null) {
    mapa.usuarios_bko = plano.limite_usuarios + Math.max(0, Math.trunc(assinatura.adicionais.usuario_extra ?? 0));
  }
  if (plano.limite_filiais_emissoras !== null) {
    mapa.filiais_emissoras =
      plano.limite_filiais_emissoras + Math.max(0, Math.trunc(assinatura.adicionais.filial_extra ?? 0));
  }
  for (const adic of plano.adicionais) {
    if ((CODIGOS_ADICIONAL_PACOTE as readonly string[]).includes(adic.codigo)) continue;
    mapa[adic.codigo] = Math.max(0, Math.trunc(assinatura.adicionais[adic.codigo] ?? 0));
  }
  return mapa;
}

/**
 * Converte o estado atual dos steppers de volta no objeto `adicionais` da assinatura (`PUT .../assinatura`),
 * garantindo que o tipo do plano NUNCA muda ao aumentar ou diminuir steppers.
 */
export function montarAdicionaisDosSteppers(
  assinatura: FichaAssinatura,
  quantidades: Readonly<Record<string, number>>,
): AdicionaisContratados {
  const plano = assinatura.plano;
  const saida: Record<string, number> = {};
  const codigosPermitidos = new Set(plano.adicionais.map((a) => a.codigo));

  if (plano.limite_usuarios !== null && codigosPermitidos.has('usuario_extra')) {
    const q = quantidades.usuarios_bko ?? plano.limite_usuarios;
    const extra = Math.max(0, Math.trunc(q) - plano.limite_usuarios);
    if (extra > 0) saida.usuario_extra = extra;
  }
  if (plano.limite_filiais_emissoras !== null && codigosPermitidos.has('filial_extra')) {
    const q = quantidades.filiais_emissoras ?? plano.limite_filiais_emissoras;
    const extra = Math.max(0, Math.trunc(q) - plano.limite_filiais_emissoras);
    if (extra > 0) saida.filial_extra = extra;
  }
  for (const adic of plano.adicionais) {
    if ((CODIGOS_ADICIONAL_PACOTE as readonly string[]).includes(adic.codigo)) continue;
    const q = Math.max(0, Math.trunc(quantidades[adic.codigo] ?? 0));
    if (q > 0) saida[adic.codigo] = q;
  }
  return saida;
}

export interface ResultadoModeloComercial {
  linhas: LinhaLicencaComercial[];
  excedidas: LinhaLicencaComercial[];
  alteracoesPendentes: number;
  adicionaisAtuais: AdicionaisContratados;
  resumo: ResumoFinanceiroLicencas;
  detalhesAdicionais: string[];
  detalhesAvulsos: string[];
}

/**
 * Monta todas as linhas comerciais, exceções, alterações pendentes e os 4 KPIs a partir da assinatura
 * real + estado corrente dos steppers (100% centavos inteiros, zero float).
 */
export function montarModeloComercialLicencas(entrada: {
  assinatura: FichaAssinatura;
  quantidades: Readonly<Record<string, number>>;
  modulosAtivos?: readonly ModuloId[];
}): ResultadoModeloComercial {
  const { assinatura, quantidades } = entrada;
  const plano = assinatura.plano;
  const salvas = quantidadesSalvasDaAssinatura(assinatura);
  const unitarios = comporUnitariosNoPlano(plano);
  const adicionaisCatalogo = new Map(plano.adicionais.map((a) => [a.codigo, a]));
  const modulosAtivosSet = new Set<ModuloId>(entrada.modulosAtivos ?? assinatura.modulos_do_plano);

  const linhas: LinhaLicencaComercial[] = [];

  // 1. Usuários BKO (item do plano)
  {
    const franquia = plano.limite_usuarios;
    const adicCat = adicionaisCatalogo.get('usuario_extra');
    const unitAdic =
      adicCat?.preco_unitario_centavos ??
      (unitarios.usuarioCentavos > 0 ? calcularUnitarioAdicionalCentavos(unitarios.usuarioCentavos) : 0);
    const salvo = franquia === null ? null : (salvas.usuarios_bko ?? franquia);
    const atual = franquia === null ? null : Math.max(franquia, Math.trunc(quantidades.usuarios_bko ?? salvo ?? franquia));
    const qtdAdic = franquia === null || atual === null ? 0 : Math.max(0, atual - franquia);
    const subtotalCentavos = qtdAdic * unitAdic;
    const alterado = salvo !== null && atual !== null && atual !== salvo;
    const emUso = assinatura.usuarios.em_uso;
    const situacao = calcularSituacaoLicenca({
      ativo: true,
      vencida: false,
      testeVencido: assinatura.teste_vencido,
      usuariosEmUso: emUso,
      contratadas: atual,
    });
    const subtitulo =
      franquia === null
        ? 'Sem limite no plano'
        : unitarios.usuarioCentavos > 0
          ? `No plano: ${franquia} un · ${formatarReaisCentavos(unitarios.usuarioCentavos)}/un`
          : `No plano: ${franquia} un`;
    linhas.push({
      id: 'usuarios_bko',
      codigoAdicional: 'usuario_extra',
      nome: 'Usuários BKO',
      singular: 'Usuário BKO',
      plural: 'Usuários BKO',
      tipo: 'plano',
      subtitulo,
      piso: franquia,
      franquiaPlano: franquia,
      unitPlanoCentavos: unitarios.usuarioCentavos > 0 ? unitarios.usuarioCentavos : null,
      unitAdicionalCentavos: unitAdic,
      emUso,
      contratadas: atual,
      salvoContratadas: salvo,
      qtdAdicionais: qtdAdic,
      subtotalCentavos,
      alterado,
      situacao,
      excedida: atual !== null && emUso > atual,
      podeAjustarStepper: franquia !== null && Boolean(adicCat),
      rotuloGerenciar: 'Gerenciar usuários',
      entidadeSingular: 'usuário',
      entidadePlural: 'usuários',
      alvoGerenciar: 'usuarios',
    });
  }

  // 2. Filiais emissoras (NF-e) (item do plano)
  {
    const franquia = plano.limite_filiais_emissoras;
    const adicCat = adicionaisCatalogo.get('filial_extra');
    const unitAdic =
      adicCat?.preco_unitario_centavos ??
      (unitarios.filialCentavos > 0 ? calcularUnitarioAdicionalCentavos(unitarios.filialCentavos) : 0);
    const salvo = franquia === null ? null : (salvas.filiais_emissoras ?? franquia);
    const atual =
      franquia === null ? null : Math.max(franquia, Math.trunc(quantidades.filiais_emissoras ?? salvo ?? franquia));
    const qtdAdic = franquia === null || atual === null ? 0 : Math.max(0, atual - franquia);
    const subtotalCentavos = qtdAdic * unitAdic;
    const alterado = salvo !== null && atual !== null && atual !== salvo;
    const emUso = assinatura.filiais_emissoras.em_uso;
    const situacao = calcularSituacaoLicenca({
      ativo: true,
      vencida: false,
      testeVencido: assinatura.teste_vencido,
      usuariosEmUso: emUso,
      contratadas: atual,
    });
    const subtitulo =
      franquia === null
        ? 'Sem limite no plano'
        : unitarios.filialCentavos > 0
          ? `No plano: ${franquia} un · ${formatarReaisCentavos(unitarios.filialCentavos)}/un`
          : `No plano: ${franquia} un`;
    linhas.push({
      id: 'filiais_emissoras',
      codigoAdicional: 'filial_extra',
      nome: 'Filiais emissoras (NF-e)',
      singular: 'Filial',
      plural: 'Filiais',
      tipo: 'plano',
      subtitulo,
      piso: franquia,
      franquiaPlano: franquia,
      unitPlanoCentavos: unitarios.filialCentavos > 0 ? unitarios.filialCentavos : null,
      unitAdicionalCentavos: unitAdic,
      emUso,
      contratadas: atual,
      salvoContratadas: salvo,
      qtdAdicionais: qtdAdic,
      subtotalCentavos,
      alterado,
      situacao,
      excedida: atual !== null && emUso > atual,
      podeAjustarStepper: franquia !== null && Boolean(adicCat),
      rotuloGerenciar: 'Gerenciar filiais',
      entidadeSingular: 'filial',
      entidadePlural: 'filiais',
      alvoGerenciar: 'filiais',
    });
  }

  // 3. Módulos avulsos vendidos no catálogo do plano (ex.: Integração no Essencial)
  for (const adic of plano.adicionais) {
    if ((CODIGOS_ADICIONAL_PACOTE as readonly string[]).includes(adic.codigo)) continue;
    const meta = metadadosModuloAvulso(adic.codigo);
    const salvo = salvas[adic.codigo] ?? 0;
    const atual = Math.max(0, Math.trunc(quantidades[adic.codigo] ?? salvo));
    const alterado = atual !== salvo;
    const emUso =
      adic.codigo === 'integracao_fdv' ? (modulosAtivosSet.has('integracao-fdv') || salvo > 0 ? 1 : 0) : salvo > 0 ? 1 : 0;
    const subtotalCentavos = atual * adic.preco_unitario_centavos;
    const situacao: SituacaoLicencaLinha =
      atual === 0 && emUso === 0
        ? 'inativa'
        : emUso > atual
          ? 'excedida'
          : emUso === atual && atual > 0
            ? 'no_limite'
            : 'regular';
    linhas.push({
      id: adic.codigo,
      codigoAdicional: adic.codigo,
      nome: meta.nome,
      singular: meta.singular,
      plural: meta.plural,
      tipo: 'avulso',
      subtitulo: meta.subAvulso,
      piso: 0,
      franquiaPlano: null,
      unitPlanoCentavos: null,
      unitAdicionalCentavos: adic.preco_unitario_centavos,
      emUso,
      contratadas: atual,
      salvoContratadas: salvo,
      qtdAdicionais: atual,
      subtotalCentavos,
      alterado,
      situacao,
      excedida: emUso > atual,
      podeAjustarStepper: true,
      rotuloGerenciar: meta.rotuloGerenciar,
      entidadeSingular: meta.entidadeSingular,
      entidadePlural: meta.entidadePlural,
      alvoGerenciar: meta.alvoGerenciar,
    });
  }

  const adicionaisAtuais = montarAdicionaisDosSteppers(assinatura, quantidades);
  const resumo = calcularResumoFinanceiroLicencas(plano, adicionaisAtuais, assinatura.vendedores_fdv ?? 0);

  const detalhesAdicionais: string[] = [];
  const detalhesAvulsos: string[] = [];
  for (const l of linhas) {
    if (l.tipo === 'plano' && l.qtdAdicionais > 0) {
      detalhesAdicionais.push(`+${l.qtdAdicionais} ${l.qtdAdicionais === 1 ? l.singular : l.plural}`);
    } else if (l.tipo === 'avulso' && l.qtdAdicionais > 0) {
      detalhesAvulsos.push(`${l.qtdAdicionais} ${l.qtdAdicionais === 1 ? l.singular : l.plural}`);
    }
  }

  return {
    linhas,
    excedidas: linhas.filter((l) => l.excedida),
    alteracoesPendentes: linhas.filter((l) => l.alterado).length,
    adicionaisAtuais,
    resumo,
    detalhesAdicionais,
    detalhesAvulsos,
  };
}
